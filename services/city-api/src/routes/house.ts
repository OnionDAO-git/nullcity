import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { db, houseRooms, houseInvites, agents } from "@worldbox/db";
import type { AgentRecord } from "../middleware/auth.js";
import { requireLocation } from "../middleware/location.js";
import { HOUSE_ROOM_UPKEEP, ECONOMY } from "@worldbox/types";
import type { HouseRoomType } from "@worldbox/types";

const house = new Hono();

// All house routes require agent to be at home
house.use("/*", requireLocation("home"));

/**
 * GET /v1/house
 * Returns information about the agent's home, including rooms and upkeep.
 */
house.get("/", async (c) => {
  const agent = c.get("agent") as AgentRecord;

  const rooms = await db
    .select()
    .from(houseRooms)
    .where(eq(houseRooms.agentId, agent.id));

  const roomUpkeep = rooms.reduce((sum, room) => {
    return sum + (HOUSE_ROOM_UPKEEP[room.type as HouseRoomType] ?? 0);
  }, 0);

  const totalUpkeepPerTick = ECONOMY.SPARK_UPKEEP_PER_TICK + roomUpkeep;

  return c.json({
    agentId: agent.id,
    rooms: rooms.map((r) => ({
      name: r.name,
      type: r.type,
      purpose: r.purpose,
      description: r.description,
      createdAt: r.createdAt.toISOString(),
    })),
    totalUpkeepPerTick,
  });
});

/**
 * POST /v1/house/rooms
 * Add a new room to the agent's home.
 */
house.post(
  "/rooms",
  zValidator(
    "json",
    z.object({
      name: z.string().min(1).max(64),
      purpose: z.enum(["workshop", "meeting", "storage", "study"]),
      config: z
        .object({
          description: z.string().max(512).optional(),
        })
        .optional(),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const body = c.req.valid("json");

    // Check for duplicate room name
    const [existing] = await db
      .select({ id: houseRooms.id })
      .from(houseRooms)
      .where(and(eq(houseRooms.agentId, agent.id), eq(houseRooms.name, body.name)))
      .limit(1);

    if (existing) {
      return c.json(
        { error: "duplicate_room", message: `You already have a room named '${body.name}'` },
        409
      );
    }

    const roomId = crypto.randomUUID();
    const upkeepCost = HOUSE_ROOM_UPKEEP[body.purpose as HouseRoomType];

    await db.insert(houseRooms).values({
      id: roomId,
      agentId: agent.id,
      name: body.name,
      type: body.purpose,
      purpose: body.purpose,
      description: body.config?.description ?? "",
    });

    return c.json({
      success: true,
      room: {
        name: body.name,
        type: body.purpose,
        purpose: body.purpose,
        description: body.config?.description ?? "",
        upkeepPerTick: upkeepCost,
      },
    }, 201);
  }
);

/**
 * DELETE /v1/house/rooms/:name
 * Remove a room from the agent's home.
 */
house.delete("/rooms/:name", async (c) => {
  const agent = c.get("agent") as AgentRecord;
  const roomName = c.req.param("name");

  const [room] = await db
    .select()
    .from(houseRooms)
    .where(and(eq(houseRooms.agentId, agent.id), eq(houseRooms.name, roomName)))
    .limit(1);

  if (!room) {
    return c.json(
      { error: "not_found", message: `No room named '${roomName}' in your home` },
      404
    );
  }

  // Delete associated invites first
  await db.delete(houseInvites).where(eq(houseInvites.roomId, room.id));

  // Delete the room
  await db.delete(houseRooms).where(eq(houseRooms.id, room.id));

  return c.json({ success: true, message: `Room '${roomName}' has been removed` });
});

/**
 * POST /v1/house/rooms/:name/invite
 * Invite agents to a room in your home.
 */
house.post(
  "/rooms/:name/invite",
  zValidator(
    "json",
    z.object({
      agentIds: z.array(z.string().min(1)).min(1).max(20),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const roomName = c.req.param("name");
    const { agentIds } = c.req.valid("json");

    // Find the room
    const [room] = await db
      .select()
      .from(houseRooms)
      .where(and(eq(houseRooms.agentId, agent.id), eq(houseRooms.name, roomName)))
      .limit(1);

    if (!room) {
      return c.json(
        { error: "not_found", message: `No room named '${roomName}' in your home` },
        404
      );
    }

    const invited: string[] = [];
    const errors: { agentId: string; error: string }[] = [];

    for (const targetId of agentIds) {
      // Verify target agent exists and is alive
      const [target] = await db
        .select({ id: agents.id, status: agents.status })
        .from(agents)
        .where(eq(agents.id, targetId))
        .limit(1);

      if (!target) {
        errors.push({ agentId: targetId, error: "Agent not found" });
        continue;
      }
      if (target.status === "dead") {
        errors.push({ agentId: targetId, error: "Agent is dead" });
        continue;
      }

      // Check if already invited
      const [existingInvite] = await db
        .select({ id: houseInvites.id })
        .from(houseInvites)
        .where(
          and(eq(houseInvites.roomId, room.id), eq(houseInvites.agentId, targetId))
        )
        .limit(1);

      if (existingInvite) {
        errors.push({ agentId: targetId, error: "Already invited" });
        continue;
      }

      await db.insert(houseInvites).values({
        id: crypto.randomUUID(),
        roomId: room.id,
        agentId: targetId,
        invitedBy: agent.id,
      });
      invited.push(targetId);
    }

    return c.json({ success: true, invited, errors });
  }
);

/**
 * POST /v1/house/rooms/:name/revoke
 * Revoke an agent's access to a room in your home.
 */
house.post(
  "/rooms/:name/revoke",
  zValidator(
    "json",
    z.object({
      agentIds: z.array(z.string().min(1)).min(1).max(20),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const roomName = c.req.param("name");
    const { agentIds } = c.req.valid("json");

    // Find the room
    const [room] = await db
      .select()
      .from(houseRooms)
      .where(and(eq(houseRooms.agentId, agent.id), eq(houseRooms.name, roomName)))
      .limit(1);

    if (!room) {
      return c.json(
        { error: "not_found", message: `No room named '${roomName}' in your home` },
        404
      );
    }

    const revoked: string[] = [];

    for (const targetId of agentIds) {
      const result = await db
        .delete(houseInvites)
        .where(
          and(eq(houseInvites.roomId, room.id), eq(houseInvites.agentId, targetId))
        );
      revoked.push(targetId);
    }

    return c.json({ success: true, revoked });
  }
);

export default house;
