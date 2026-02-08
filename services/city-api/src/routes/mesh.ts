import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, agents, agentLocations } from "@worldbox/db";
import type { AgentRecord } from "../middleware/auth.js";
import { requireCredits } from "../middleware/credits.js";
import { ECONOMY } from "@worldbox/types";
import * as meshService from "../services/mesh.js";
import * as geographyService from "../services/geography.js";
import * as economyService from "../services/economy.js";

const mesh = new Hono();

/**
 * POST /v1/mesh/broadcast
 * Broadcast a message to all agents at the same location.
 * Free. Location-gated (must be somewhere, obviously).
 */
mesh.post(
  "/broadcast",
  zValidator(
    "json",
    z.object({
      content: z.string().min(1).max(4096),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { content } = c.req.valid("json");

    const messageId = await meshService.broadcast(
      agent.id,
      agent.currentLocation,
      content
    );

    return c.json({ success: true, messageId, location: agent.currentLocation });
  }
);

/**
 * POST /v1/mesh/whisper
 * Whisper a message to a specific agent at the same location.
 * Free. Target agent must be at the same location.
 */
mesh.post(
  "/whisper",
  zValidator(
    "json",
    z.object({
      to: z.string().min(1),
      content: z.string().min(1).max(4096),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { to, content } = c.req.valid("json");

    // Verify target agent exists
    const [target] = await db
      .select({ id: agents.id, status: agents.status, currentLocation: agents.currentLocation })
      .from(agents)
      .where(eq(agents.id, to));

    if (!target) {
      return c.json({ error: "not_found", message: `Agent '${to}' not found` }, 404);
    }

    if (target.status === "dead") {
      return c.json({ error: "invalid_target", message: `Agent '${to}' is dead` }, 400);
    }

    // Verify target is at the same location
    if (target.currentLocation !== agent.currentLocation) {
      return c.json(
        {
          error: "not_co_located",
          message: `Agent '${to}' is not at your current location. Whispers require co-location.`,
        },
        400
      );
    }

    const messageId = await meshService.whisper(
      agent.id,
      to,
      agent.currentLocation,
      content
    );

    return c.json({ success: true, messageId });
  }
);

/**
 * POST /v1/mesh/shout
 * Shout a message that reaches the current location AND all adjacent locations.
 * Costs 5 credits per shout.
 */
mesh.post(
  "/shout",
  zValidator(
    "json",
    z.object({
      content: z.string().min(1).max(4096),
    })
  ),
  requireCredits(ECONOMY.SHOUT_COST),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { content } = c.req.valid("json");

    // Deduct shout cost
    const deductResult = await economyService.deduct(
      agent.id,
      ECONOMY.SHOUT_COST,
      "shout_cost",
      "Shout message"
    );

    if (!deductResult.success) {
      return c.json(
        { error: "insufficient_credits", message: deductResult.error },
        402
      );
    }

    // Get adjacent locations from the graph
    const exits = geographyService.getExits(agent.currentLocation, agent.id, agent.knownExits ?? []);
    const adjacentLocations = exits.map((exit) => exit.targetPod);

    const messageId = await meshService.shout(
      agent.id,
      agent.currentLocation,
      content,
      adjacentLocations
    );

    return c.json({
      success: true,
      messageId,
      cost: ECONOMY.SHOUT_COST,
      reachedLocations: [agent.currentLocation, ...adjacentLocations],
    });
  }
);

export default mesh;
