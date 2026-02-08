import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, and, desc, sql } from "drizzle-orm";
import {
  db,
  residents,
  achievements,
  residentChildren,
  deployedPods,
  vouches,
  quests,
} from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import * as economyService from "../services/economy.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { QuestPostedEvent, QuestCompletedEvent } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setSocialEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Resident Passport & Vouching ───
// Mounted at /v1/residents

export const residentsRouter = new Hono();

/**
 * GET /v1/residents/:id/passport
 * View another resident's public passport.
 */
residentsRouter.get("/:id/passport", async (c) => {
  const targetId = c.req.param("id");

  const [target] = await db
    .select()
    .from(residents)
    .where(eq(residents.id, targetId))
    .limit(1);

  if (!target) {
    return c.json({ error: "not_found", message: `Resident '${targetId}' not found` }, 404);
  }

  const residentAchievements = await db
    .select()
    .from(achievements)
    .where(eq(achievements.residentId, targetId));

  const children = await db
    .select({ childId: residentChildren.childId })
    .from(residentChildren)
    .where(eq(residentChildren.parentId, targetId));

  const ownedPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.owner, targetId));

  return c.json({
    residentId: target.id,
    soul: {
      name: target.name,
      firstMemory: target.firstMemory,
      aesthetic: target.aesthetic,
    },
    vessel: {
      type: target.vesselType,
      developerId: target.developerId,
    },
    lineage: {
      parent: target.parentId,
      generation: target.generation,
      children: children.map((ch) => ch.childId),
    },
    status: {
      alive: target.status === "alive",
      birthTime: target.birthTime.toISOString(),
      maxDeathTime: target.maxDeathTime.toISOString(),
      currentLocation: target.currentLocation,
      causeOfDeath: target.causeOfDeath,
    },
    economy: {
      credits: target.credits,
      totalEarned: target.totalEarned,
      totalSpent: target.totalSpent,
      ownedPods: ownedPods.map((p) => p.id),
      representativeOf: [],
      fundedPools: [],
    },
    reputation: {
      achievements: residentAchievements.map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        timestamp: a.timestamp.toISOString(),
      })),
      questsCompleted: target.questsCompleted,
      trustScore: target.trustScore,
    },
    discovery: {
      knownLocations: target.knownLocations ?? [],
      knownExits: [],
    },
    legacy: {
      libraryContribution: target.libraryContribution ?? "",
      bequeathedTo: target.bequeathedTo,
    },
  });
});

/**
 * POST /v1/residents/:id/vouch
 * Vouch for another resident. Increases their trust score.
 */
residentsRouter.post(
  "/:id/vouch",
  zValidator(
    "json",
    z.object({
      message: z.string().max(512).optional(),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const targetId = c.req.param("id");
    const body = c.req.valid("json");

    if (targetId === resident.id) {
      return c.json({ error: "invalid_vouch", message: "Cannot vouch for yourself" }, 400);
    }

    const [target] = await db
      .select({ id: residents.id, status: residents.status, trustScore: residents.trustScore })
      .from(residents)
      .where(eq(residents.id, targetId))
      .limit(1);

    if (!target) {
      return c.json({ error: "not_found", message: `Resident '${targetId}' not found` }, 404);
    }

    if (target.status === "dead") {
      return c.json({ error: "invalid_target", message: `Resident '${targetId}' is dead` }, 400);
    }

    const [existingVouch] = await db
      .select({ id: vouches.id })
      .from(vouches)
      .where(and(eq(vouches.fromResident, resident.id), eq(vouches.toResident, targetId)))
      .limit(1);

    if (existingVouch) {
      return c.json(
        { error: "duplicate_vouch", message: `You have already vouched for resident '${targetId}'` },
        409
      );
    }

    const vouchId = crypto.randomUUID();

    await db.insert(vouches).values({
      id: vouchId,
      fromResident: resident.id,
      toResident: targetId,
      message: body.message ?? null,
    });

    const newTrustScore = Math.min(1.0, target.trustScore + 0.05);
    await db
      .update(residents)
      .set({ trustScore: newTrustScore })
      .where(eq(residents.id, targetId));

    return c.json({
      success: true,
      vouchId,
      from: resident.id,
      to: targetId,
      message: body.message ?? null,
    });
  }
);

// ─── Quest Board ───
// Mounted at /v1/quest-board

export const questBoardRouter = new Hono();

/**
 * GET /v1/quest-board
 */
questBoardRouter.get("/", async (c) => {
  const openQuests = await db
    .select()
    .from(quests)
    .where(eq(quests.status, "open"))
    .orderBy(desc(quests.createdAt));

  return c.json({
    quests: openQuests.map((q) => ({
      id: q.id,
      poster: q.poster,
      title: q.title,
      description: q.description,
      reward: q.reward,
      deadline: q.deadline?.toISOString() ?? null,
      status: q.status,
      claimant: q.claimant,
      location: q.location,
      createdAt: q.createdAt.toISOString(),
    })),
  });
});

/**
 * POST /v1/quest-board/submit
 */
questBoardRouter.post(
  "/submit",
  zValidator(
    "json",
    z.object({
      title: z.string().min(1).max(128),
      description: z.string().min(1).max(2048),
      reward: z.number().positive(),
      deadline: z.string().datetime().optional(),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    if (resident.credits < body.reward) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `Quest reward of ${body.reward} credits exceeds your balance of ${resident.credits}`,
        },
        402
      );
    }

    const deductResult = await economyService.deduct(
      resident.id,
      body.reward,
      "quest_reward",
      `Quest escrow: ${body.title}`
    );

    if (!deductResult.success) {
      return c.json({ error: "escrow_failed", message: deductResult.error }, 400);
    }

    const questId = crypto.randomUUID();

    await db.insert(quests).values({
      id: questId,
      poster: resident.id,
      title: body.title,
      description: body.description,
      reward: body.reward,
      deadline: body.deadline ? new Date(body.deadline) : null,
      status: "open",
      location: resident.currentLocation,
    });

    if (eventBus) {
      await eventBus.publish(SUBJECTS.QUEST_POSTED, {
        type: "quest.posted",
        questId,
        poster: resident.id,
        title: body.title,
        reward: body.reward,
        location: resident.currentLocation,
        timestamp: new Date().toISOString(),
      } satisfies QuestPostedEvent);
    }

    return c.json(
      {
        success: true,
        questId,
        title: body.title,
        reward: body.reward,
        escrowed: true,
      },
      201
    );
  }
);

/**
 * POST /v1/quest-board/:id/claim
 */
questBoardRouter.post("/:id/claim", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const questId = c.req.param("id");

  const [quest] = await db
    .select()
    .from(quests)
    .where(eq(quests.id, questId))
    .limit(1);

  if (!quest) {
    return c.json({ error: "not_found", message: `Quest '${questId}' not found` }, 404);
  }

  if (quest.status !== "open") {
    return c.json(
      { error: "invalid_status", message: `Quest is '${quest.status}', not open` },
      400
    );
  }

  if (quest.poster === resident.id) {
    return c.json({ error: "invalid_claim", message: "Cannot claim your own quest" }, 400);
  }

  if (quest.deadline && new Date() > quest.deadline) {
    await db.update(quests).set({ status: "expired" }).where(eq(quests.id, questId));
    return c.json({ error: "expired", message: "This quest has expired" }, 400);
  }

  await db
    .update(quests)
    .set({ status: "claimed", claimant: resident.id })
    .where(eq(quests.id, questId));

  return c.json({
    success: true,
    questId,
    claimant: resident.id,
    message: `You have claimed the quest '${quest.title}'`,
  });
});

/**
 * POST /v1/quest-board/:id/complete
 */
questBoardRouter.post("/:id/complete", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const questId = c.req.param("id");

  const [quest] = await db
    .select()
    .from(quests)
    .where(eq(quests.id, questId))
    .limit(1);

  if (!quest) {
    return c.json({ error: "not_found", message: `Quest '${questId}' not found` }, 404);
  }

  if (quest.poster !== resident.id) {
    return c.json({ error: "forbidden", message: "Only the quest poster can mark it as complete" }, 403);
  }

  if (quest.status !== "claimed") {
    return c.json(
      { error: "invalid_status", message: `Quest is '${quest.status}', not claimed` },
      400
    );
  }

  if (!quest.claimant) {
    return c.json({ error: "no_claimant", message: "Quest has no claimant" }, 400);
  }

  const transferResult = await economyService.transfer(
    "system",
    quest.claimant,
    quest.reward,
    "quest_reward",
    `Quest reward: ${quest.title}`
  );

  if (!transferResult.success) {
    return c.json({ error: "transfer_failed", message: transferResult.error }, 500);
  }

  await db.update(quests).set({ status: "completed" }).where(eq(quests.id, questId));

  // Increment completer's questsCompleted
  await db
    .update(residents)
    .set({ questsCompleted: sql`${residents.questsCompleted} + 1` })
    .where(eq(residents.id, quest.claimant));

  if (eventBus) {
    await eventBus.publish(SUBJECTS.QUEST_COMPLETED, {
      type: "quest.completed",
      questId,
      completer: quest.claimant,
      poster: resident.id,
      reward: quest.reward,
      timestamp: new Date().toISOString(),
    } satisfies QuestCompletedEvent);
  }

  return c.json({
    success: true,
    questId,
    completer: quest.claimant,
    reward: quest.reward,
    message: `Quest '${quest.title}' completed. ${quest.reward} credits transferred to ${quest.claimant}.`,
  });
});

// Default export for backward compat - not used with new structure
export default residentsRouter;
