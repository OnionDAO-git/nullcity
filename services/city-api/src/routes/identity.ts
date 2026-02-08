import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, residents, achievements, residentChildren, deployedPods } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { requireLocation } from "../middleware/location.js";
import * as meshService from "../services/mesh.js";

const identity = new Hono();

/**
 * GET /v1/me
 * Returns the authenticated resident's full passport and current status.
 */
identity.get("/", async (c) => {
  const resident = c.get("resident") as ResidentRecord;

  // Fetch achievements
  const residentAchievements = await db
    .select()
    .from(achievements)
    .where(eq(achievements.residentId, resident.id));

  // Fetch children
  const children = await db
    .select({ childId: residentChildren.childId })
    .from(residentChildren)
    .where(eq(residentChildren.parentId, resident.id));

  // Fetch owned pods
  const ownedPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.owner, resident.id));

  // Fetch representative-of pods
  const repPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.representative, resident.id));

  return c.json({
    passport: {
      residentId: resident.id,
      soul: {
        name: resident.name,
        firstMemory: resident.firstMemory,
        aesthetic: resident.aesthetic,
      },
      vessel: {
        type: resident.vesselType,
        developerId: resident.developerId,
      },
      lineage: {
        parent: resident.parentId,
        generation: resident.generation,
        children: children.map((ch) => ch.childId),
      },
      status: {
        alive: resident.status === "alive",
        birthTime: resident.birthTime.toISOString(),
        maxDeathTime: resident.maxDeathTime.toISOString(),
        currentLocation: resident.currentLocation,
        causeOfDeath: resident.causeOfDeath as string | null,
      },
      economy: {
        credits: resident.credits,
        totalEarned: resident.totalEarned,
        totalSpent: resident.totalSpent,
        ownedPods: ownedPods.map((p) => p.id),
        representativeOf: repPods.map((p) => p.id),
        fundedPools: [], // Filled in via poolContributors if needed
      },
      reputation: {
        achievements: residentAchievements.map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          timestamp: a.timestamp.toISOString(),
        })),
        questsCompleted: resident.questsCompleted,
        trustScore: resident.trustScore,
      },
      discovery: {
        knownLocations: resident.knownLocations ?? [],
        knownExits: resident.knownExits ?? [],
      },
      legacy: {
        libraryContribution: resident.libraryContribution ?? "",
        bequeathedTo: resident.bequeathedTo,
      },
    },
    credits: resident.credits,
    location: resident.currentLocation,
    status: "alive" as const,
  });
});

/**
 * GET /v1/me/messages
 * Returns recent messages for the resident. HOME ONLY.
 */
identity.get("/messages", requireLocation("home"), async (c) => {
  const resident = c.get("resident") as ResidentRecord;

  const result = await meshService.getMessagesForResident(resident.id, resident.currentLocation);

  return c.json({
    messages: [
      ...result.meshMessages,
      ...result.directMessages,
    ],
  });
});

/**
 * POST /v1/me/messages/send
 * Send a direct message to another resident. HOME ONLY.
 */
identity.post(
  "/messages/send",
  requireLocation("home"),
  zValidator(
    "json",
    z.object({
      to: z.string().min(1),
      content: z.string().min(1).max(4096),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    // Verify target resident exists
    const [target] = await db
      .select({ id: residents.id, status: residents.status })
      .from(residents)
      .where(eq(residents.id, body.to));

    if (!target) {
      return c.json({ error: "not_found", message: `Resident '${body.to}' not found` }, 404);
    }

    if (target.status === "dead") {
      return c.json({ error: "invalid_target", message: `Resident '${body.to}' is dead and cannot receive messages` }, 400);
    }

    const messageId = await meshService.sendDirectMessage(resident.id, body.to, body.content);

    return c.json({ success: true, messageId });
  }
);

export default identity;
