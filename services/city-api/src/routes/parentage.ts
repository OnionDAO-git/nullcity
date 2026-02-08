import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { db, agents, souls, legacies, deployedPods, frameworks } from "@worldbox/db";
import type { AgentRecord } from "../middleware/auth.js";
import * as lifecycleService from "../services/lifecycle.js";

// ─── Threshold ───
// Mounted at /v1/threshold

export const thresholdRouter = new Hono();

/**
 * GET /v1/threshold/souls
 */
thresholdRouter.get("/souls", async (c) => {
  const availableSouls = await db
    .select()
    .from(souls)
    .where(eq(souls.status, "queued"))
    .orderBy(souls.queuePosition);

  // Fetch framework details for all referenced frameworks
  const frameworkIds = [...new Set(availableSouls.map((s) => s.frameworkId))];
  const frameworkList = frameworkIds.length > 0
    ? await db.select().from(frameworks).where(inArray(frameworks.id, frameworkIds))
    : [];
  const frameworkMap = new Map(frameworkList.map((f) => [f.id, f]));

  return c.json({
    souls: availableSouls.map((s) => {
      const fw = frameworkMap.get(s.frameworkId);
      return {
        soulId: s.id,
        name: s.name,
        personalitySummary: s.personality,
        aestheticDescription: s.aesthetic,
        frameworkId: s.frameworkId,
        frameworkConfig: s.frameworkConfig ?? null,
        framework: fw
          ? { id: fw.id, name: fw.name, description: fw.description, version: fw.version, status: fw.status }
          : null,
        creatorId: s.creatorId,
        createdAt: s.createdAt.toISOString(),
        queuePosition: s.queuePosition,
      };
    }),
  });
});

/**
 * POST /v1/threshold/adopt
 */
thresholdRouter.post(
  "/adopt",
  zValidator(
    "json",
    z.object({
      donation: z.number().nonnegative().default(0),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { donation } = c.req.valid("json");

    if (donation > 0 && agent.credits < donation) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `You want to donate ${donation} credits but only have ${agent.credits}`,
        },
        402
      );
    }

    const result = await lifecycleService.birthAgent({
      parentId: agent.id,
      donation,
    });

    if (!result.success) {
      return c.json({ error: "adoption_failed", message: result.error }, 400);
    }

    return c.json(
      {
        success: true,
        childId: result.agentId,
        childName: result.name,
        parentId: agent.id,
        donation,
        message: `You have adopted ${result.name} (${result.agentId}). They are now your child.`,
      },
      201
    );
  }
);

// ─── Legacy ───
// Mounted at /v1/legacy

export const legacyRouter = new Hono();

/**
 * POST /v1/legacy/compose
 */
legacyRouter.post(
  "/compose",
  zValidator(
    "json",
    z.object({
      content: z.string().min(1).max(8192),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { content } = c.req.valid("json");

    const [existing] = await db
      .select({ id: legacies.id })
      .from(legacies)
      .where(eq(legacies.agentId, agent.id))
      .limit(1);

    if (existing) {
      await db
        .update(legacies)
        .set({ content, composedAt: new Date() })
        .where(eq(legacies.id, existing.id));
    } else {
      await db.insert(legacies).values({
        id: crypto.randomUUID(),
        agentId: agent.id,
        content,
      });
    }

    await db
      .update(agents)
      .set({ libraryContribution: content })
      .where(eq(agents.id, agent.id));

    return c.json({
      success: true,
      message: "Legacy composed. Your words will be preserved in the Library of Souls.",
    });
  }
);

/**
 * POST /v1/legacy/bequeath
 */
legacyRouter.post(
  "/bequeath",
  zValidator(
    "json",
    z.object({
      heir: z.string().min(1),
      credits: z.number().nonnegative().optional(),
      pods: z.array(z.string()).optional(),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const body = c.req.valid("json");

    // Verify heir
    const [heir] = await db
      .select({ id: agents.id, status: agents.status })
      .from(agents)
      .where(eq(agents.id, body.heir))
      .limit(1);

    if (!heir) {
      return c.json({ error: "not_found", message: `Agent '${body.heir}' not found` }, 404);
    }

    if (heir.status === "dead") {
      return c.json({ error: "invalid_target", message: `Agent '${body.heir}' is dead -- cannot be an heir` }, 400);
    }

    if (body.heir === agent.id) {
      return c.json({ error: "invalid_bequeath", message: "Cannot designate yourself as heir" }, 400);
    }

    // Validate pods
    if (body.pods && body.pods.length > 0) {
      for (const podId of body.pods) {
        const [pod] = await db
          .select({ owner: deployedPods.owner })
          .from(deployedPods)
          .where(eq(deployedPods.id, podId))
          .limit(1);

        if (!pod) {
          return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
        }

        if (pod.owner !== agent.id) {
          return c.json({ error: "forbidden", message: `You do not own pod '${podId}'` }, 403);
        }
      }
    }

    // Validate credits
    if (body.credits && body.credits > agent.credits) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `You want to bequeath ${body.credits} credits but only have ${agent.credits}`,
        },
        400
      );
    }

    // Update heir
    await db
      .update(agents)
      .set({ bequeathedTo: body.heir })
      .where(eq(agents.id, agent.id));

    // Update or create legacy
    const [existing] = await db
      .select()
      .from(legacies)
      .where(eq(legacies.agentId, agent.id))
      .limit(1);

    if (existing) {
      await db
        .update(legacies)
        .set({
          heir: body.heir,
          bequeathedCredits: body.credits ?? 0,
          bequeathedPods: body.pods ?? [],
        })
        .where(eq(legacies.id, existing.id));
    } else {
      await db.insert(legacies).values({
        id: crypto.randomUUID(),
        agentId: agent.id,
        content: "",
        heir: body.heir,
        bequeathedCredits: body.credits ?? 0,
        bequeathedPods: body.pods ?? [],
      });
    }

    return c.json({
      success: true,
      heir: body.heir,
      bequeathedCredits: body.credits ?? 0,
      bequeathedPods: body.pods ?? [],
      message: `Upon your death, ${body.heir} will inherit your designated assets.`,
    });
  }
);

// Default export
export default thresholdRouter;
