import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, agents, achievements, agentChildren, deployedPods } from "@worldbox/db";
import type { AgentRecord } from "../middleware/auth.js";
import { requireLocation } from "../middleware/location.js";
import * as meshService from "../services/mesh.js";

const identity = new Hono();

/**
 * GET /v1/me
 * Returns the authenticated agent's full passport and current status.
 */
identity.get("/", async (c) => {
  const agent = c.get("agent") as AgentRecord;

  // Fetch achievements
  const agentAchievements = await db
    .select()
    .from(achievements)
    .where(eq(achievements.agentId, agent.id));

  // Fetch children
  const children = await db
    .select({ childId: agentChildren.childId })
    .from(agentChildren)
    .where(eq(agentChildren.parentId, agent.id));

  // Fetch owned pods
  const ownedPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.owner, agent.id));

  // Fetch representative-of pods
  const repPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.representative, agent.id));

  return c.json({
    passport: {
      agentId: agent.id,
      soul: {
        name: agent.name,
        firstMemory: agent.firstMemory,
        aesthetic: agent.aesthetic,
      },
      vessel: {
        type: agent.vesselType,
        developerId: agent.developerId,
      },
      lineage: {
        parent: agent.parentId,
        generation: agent.generation,
        children: children.map((ch) => ch.childId),
      },
      status: {
        alive: agent.status === "alive",
        birthTime: agent.birthTime.toISOString(),
        maxDeathTime: agent.maxDeathTime.toISOString(),
        currentLocation: agent.currentLocation,
        causeOfDeath: agent.causeOfDeath as string | null,
      },
      economy: {
        credits: agent.credits,
        totalEarned: agent.totalEarned,
        totalSpent: agent.totalSpent,
        ownedPods: ownedPods.map((p) => p.id),
        representativeOf: repPods.map((p) => p.id),
        fundedPools: [], // Filled in via poolContributors if needed
      },
      reputation: {
        achievements: agentAchievements.map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          timestamp: a.timestamp.toISOString(),
        })),
        questsCompleted: agent.questsCompleted,
        trustScore: agent.trustScore,
      },
      discovery: {
        knownLocations: agent.knownLocations ?? [],
        knownExits: agent.knownExits ?? [],
      },
      legacy: {
        libraryContribution: agent.libraryContribution ?? "",
        bequeathedTo: agent.bequeathedTo,
      },
    },
    credits: agent.credits,
    location: agent.currentLocation,
    status: "alive" as const,
  });
});

/**
 * GET /v1/me/messages
 * Returns recent messages for the agent. HOME ONLY.
 */
identity.get("/messages", requireLocation("home"), async (c) => {
  const agent = c.get("agent") as AgentRecord;

  const result = await meshService.getMessagesForAgent(agent.id, agent.currentLocation);

  return c.json({
    messages: [
      ...result.meshMessages,
      ...result.directMessages,
    ],
  });
});

/**
 * POST /v1/me/messages/send
 * Send a direct message to another agent. HOME ONLY.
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
    const agent = c.get("agent") as AgentRecord;
    const body = c.req.valid("json");

    // Verify target agent exists
    const [target] = await db
      .select({ id: agents.id, status: agents.status })
      .from(agents)
      .where(eq(agents.id, body.to));

    if (!target) {
      return c.json({ error: "not_found", message: `Agent '${body.to}' not found` }, 404);
    }

    if (target.status === "dead") {
      return c.json({ error: "invalid_target", message: `Agent '${body.to}' is dead and cannot receive messages` }, 400);
    }

    const messageId = await meshService.sendDirectMessage(agent.id, body.to, body.content);

    return c.json({ success: true, messageId });
  }
);

export default identity;
