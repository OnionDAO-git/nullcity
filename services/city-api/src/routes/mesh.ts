import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, residents, residentLocations } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { requireCredits } from "../middleware/credits.js";
import { ECONOMY } from "@worldbox/types";
import * as meshService from "../services/mesh.js";
import * as geographyService from "../services/geography.js";
import * as economyService from "../services/economy.js";

const mesh = new Hono();

/**
 * GET /v1/mesh/messages
 * Return recent visible messages for the resident's current room.
 */
mesh.get("/messages", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);

  const result = await meshService.getMessagesForResident(
    resident.id,
    resident.currentLocation,
    limit
  );

  const allMessages = [...result.meshMessages, ...result.directMessages]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, limit);

  return c.json({ messages: allMessages });
});

/**
 * POST /v1/mesh/broadcast
 * Broadcast a message to all residents at the same location.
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
    const resident = c.get("resident") as ResidentRecord;
    const { content } = c.req.valid("json");

    const messageId = await meshService.broadcast(
      resident.id,
      resident.currentLocation,
      content
    );

    return c.json({ success: true, messageId, location: resident.currentLocation });
  }
);

/**
 * POST /v1/mesh/whisper
 * Whisper a message to a specific resident at the same location.
 * Free. Target resident must be at the same location.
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
    const resident = c.get("resident") as ResidentRecord;
    const { to, content } = c.req.valid("json");

    // Verify target resident exists
    const [target] = await db
      .select({ id: residents.id, status: residents.status, currentLocation: residents.currentLocation })
      .from(residents)
      .where(eq(residents.id, to));

    if (!target) {
      return c.json({ error: "not_found", message: `Resident '${to}' not found` }, 404);
    }

    if (target.status === "dead") {
      return c.json({ error: "invalid_target", message: `Resident '${to}' is dead` }, 400);
    }

    // Verify target is at the same location
    if (target.currentLocation !== resident.currentLocation) {
      return c.json(
        {
          error: "not_co_located",
          message: `Resident '${to}' is not at your current location. Whispers require co-location.`,
        },
        400
      );
    }

    const messageId = await meshService.whisper(
      resident.id,
      to,
      resident.currentLocation,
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
    const resident = c.get("resident") as ResidentRecord;
    const { content } = c.req.valid("json");

    // Deduct shout cost
    const deductResult = await economyService.deduct(
      resident.id,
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
    const exits = geographyService.getExits(resident.currentLocation, resident.id, resident.knownExits ?? []);
    const adjacentLocations = exits.map((exit) => exit.targetPod);

    const messageId = await meshService.shout(
      resident.id,
      resident.currentLocation,
      content,
      adjacentLocations
    );

    return c.json({
      success: true,
      messageId,
      cost: ECONOMY.SHOUT_COST,
      reachedLocations: [resident.currentLocation, ...adjacentLocations],
    });
  }
);

export default mesh;
