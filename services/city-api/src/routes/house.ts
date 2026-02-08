import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { db, houseRooms, houseInvites, residents } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { requireLocation } from "../middleware/location.js";
import { HOUSE_ROOM_UPKEEP, ECONOMY } from "@worldbox/types";
import type { HouseRoomType } from "@worldbox/types";

const house = new Hono();

// All house routes require resident to be at home
house.use("/*", requireLocation("home"));

/**
 * GET /v1/house
 * Returns information about the resident's home, including rooms and upkeep.
 */
house.get("/", async (c) => {
  const resident = c.get("resident") as ResidentRecord;

  const rooms = await db
    .select()
    .from(houseRooms)
    .where(eq(houseRooms.residentId, resident.id));

  const roomUpkeep = rooms.reduce((sum, room) => {
    return sum + (HOUSE_ROOM_UPKEEP[room.type as HouseRoomType] ?? 0);
  }, 0);

  const totalUpkeepPerTick = ECONOMY.SPARK_UPKEEP_PER_TICK + roomUpkeep;

  return c.json({
    residentId: resident.id,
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
 * Add a new room to the resident's home.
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
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    // Check for duplicate room name
    const [existing] = await db
      .select({ id: houseRooms.id })
      .from(houseRooms)
      .where(and(eq(houseRooms.residentId, resident.id), eq(houseRooms.name, body.name)))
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
      residentId: resident.id,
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
 * Remove a room from the resident's home.
 */
house.delete("/rooms/:name", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const roomName = c.req.param("name");

  const [room] = await db
    .select()
    .from(houseRooms)
    .where(and(eq(houseRooms.residentId, resident.id), eq(houseRooms.name, roomName)))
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
 * Invite residents to a room in your home.
 */
house.post(
  "/rooms/:name/invite",
  zValidator(
    "json",
    z.object({
      residentIds: z.array(z.string().min(1)).min(1).max(20),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const roomName = c.req.param("name");
    const { residentIds } = c.req.valid("json");

    // Find the room
    const [room] = await db
      .select()
      .from(houseRooms)
      .where(and(eq(houseRooms.residentId, resident.id), eq(houseRooms.name, roomName)))
      .limit(1);

    if (!room) {
      return c.json(
        { error: "not_found", message: `No room named '${roomName}' in your home` },
        404
      );
    }

    const invited: string[] = [];
    const errors: { residentId: string; error: string }[] = [];

    for (const targetId of residentIds) {
      // Verify target resident exists and is alive
      const [target] = await db
        .select({ id: residents.id, status: residents.status })
        .from(residents)
        .where(eq(residents.id, targetId))
        .limit(1);

      if (!target) {
        errors.push({ residentId: targetId, error: "Resident not found" });
        continue;
      }
      if (target.status === "dead") {
        errors.push({ residentId: targetId, error: "Resident is dead" });
        continue;
      }

      // Check if already invited
      const [existingInvite] = await db
        .select({ id: houseInvites.id })
        .from(houseInvites)
        .where(
          and(eq(houseInvites.roomId, room.id), eq(houseInvites.residentId, targetId))
        )
        .limit(1);

      if (existingInvite) {
        errors.push({ residentId: targetId, error: "Already invited" });
        continue;
      }

      await db.insert(houseInvites).values({
        id: crypto.randomUUID(),
        roomId: room.id,
        residentId: targetId,
        invitedBy: resident.id,
      });
      invited.push(targetId);
    }

    return c.json({ success: true, invited, errors });
  }
);

/**
 * POST /v1/house/rooms/:name/revoke
 * Revoke a resident's access to a room in your home.
 */
house.post(
  "/rooms/:name/revoke",
  zValidator(
    "json",
    z.object({
      residentIds: z.array(z.string().min(1)).min(1).max(20),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const roomName = c.req.param("name");
    const { residentIds } = c.req.valid("json");

    // Find the room
    const [room] = await db
      .select()
      .from(houseRooms)
      .where(and(eq(houseRooms.residentId, resident.id), eq(houseRooms.name, roomName)))
      .limit(1);

    if (!room) {
      return c.json(
        { error: "not_found", message: `No room named '${roomName}' in your home` },
        404
      );
    }

    const revoked: string[] = [];

    for (const targetId of residentIds) {
      const result = await db
        .delete(houseInvites)
        .where(
          and(eq(houseInvites.roomId, room.id), eq(houseInvites.residentId, targetId))
        );
      revoked.push(targetId);
    }

    return c.json({ success: true, revoked });
  }
);

export default house;
