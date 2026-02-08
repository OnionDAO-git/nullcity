// ─── Portal Station REST Endpoints ───
//
// POST /v1/portals/register     - Register a new portal station
// GET  /v1/portals              - List active portals
// GET  /v1/portals/:id/activity - Get recent activity for a portal's location
// POST /v1/portals/:id/broadcast - Visitor broadcasts to portal's room
// POST /v1/portals/:id/print    - Resident print request (rate limited)

import { Hono } from "hono";
import { z } from "zod";
import { db } from "@worldbox/db";
import { messages } from "@worldbox/db";
import { eq, desc } from "drizzle-orm";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { MessageBroadcastEvent } from "@worldbox/types";
import {
  registerPortal,
  getPortal,
  listPortals,
  getConnectedPortal,
  checkPrintRateLimit,
  type PortalRegistration,
} from "../services/portal.js";
import { broadcastToLocation } from "../websocket/events.js";
import type { PrintRequestEvent, RoomMessageEvent } from "../websocket/portal-session.js";

export const portalRoutes = new Hono();

// ─── Schemas ───

const registerPortalSchema = z.object({
  name: z.string().min(1).max(100),
  locationId: z.string().min(1),
  description: z.string().optional(),
  capabilities: z
    .array(z.enum(["display", "camera", "microphone", "printer"]))
    .optional(),
  metadata: z.record(z.string()).optional(),
});

const broadcastSchema = z.object({
  content: z.string().min(1).max(2000),
  senderName: z.string().optional(),
});

const printRequestSchema = z.object({
  residentId: z.string().min(1),
  content: z.string().min(1).max(10000),
  type: z.enum(["text", "image"]),
});

// ─── POST /register ───

portalRoutes.post("/register", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = registerPortalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "validation_error",
        message: "Invalid registration data",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  const station = registerPortal(parsed.data as PortalRegistration);

  return c.json(
    {
      id: station.id,
      name: station.name,
      locationId: station.locationId,
      apiKey: station.apiKey,
      capabilities: station.capabilities,
      registeredAt: station.registeredAt,
    },
    201
  );
});

// ─── GET / ───

portalRoutes.get("/", (c) => {
  const status = c.req.query("status") as "online" | "offline" | "maintenance" | undefined;
  const portals = listPortals(status ? { status } : undefined);

  return c.json({
    portals: portals.map((p) => ({
      id: p.id,
      name: p.name,
      locationId: p.locationId,
      description: p.description,
      capabilities: p.capabilities,
      status: p.status,
      connectedAt: p.connectedAt,
      registeredAt: p.registeredAt,
      lastHeartbeat: p.lastHeartbeat,
    })),
    total: portals.length,
  });
});

// ─── GET /:id/activity ───

portalRoutes.get("/:id/activity", async (c) => {
  const portalId = c.req.param("id");
  const station = getPortal(portalId);

  if (!station) {
    return c.json({ error: "not_found", message: `Portal "${portalId}" not found` }, 404);
  }

  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  // Fetch recent messages at this portal's location from the database
  const recentMessages = await db
    .select()
    .from(messages)
    .where(eq(messages.location, station.locationId))
    .orderBy(desc(messages.timestamp))
    .limit(limit)
    .offset(offset);

  return c.json({
    portalId: station.id,
    locationId: station.locationId,
    activity: recentMessages.map((m) => ({
      id: m.id,
      type: m.type,
      from: m.fromId,
      to: m.toId,
      content: m.content,
      timestamp: m.timestamp.toISOString(),
    })),
    total: recentMessages.length,
  });
});

// ─── POST /:id/broadcast ───

portalRoutes.post("/:id/broadcast", async (c) => {
  const portalId = c.req.param("id");
  const station = getPortal(portalId);

  if (!station) {
    return c.json({ error: "not_found", message: `Portal "${portalId}" not found` }, 404);
  }

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = broadcastSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "validation_error",
        message: "Invalid broadcast data",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  const senderName = parsed.data.senderName ?? `Portal: ${station.name}`;
  const timestamp = new Date().toISOString();

  // Broadcast to all WebSocket clients watching this location
  const roomMsg: RoomMessageEvent = {
    type: "room_message",
    from: senderName,
    content: parsed.data.content,
    timestamp,
  };
  broadcastToLocation(station.locationId, roomMsg);

  // Store in the messages table
  const messageId = `portal-msg-${crypto.randomUUID().slice(0, 12)}`;
  await db.insert(messages).values({
    id: messageId,
    type: "broadcast",
    fromId: portalId,
    toId: null,
    location: station.locationId,
    content: parsed.data.content,
    read: false,
    timestamp: new Date(timestamp),
  });

  return c.json({
    success: true,
    messageId,
    locationId: station.locationId,
    timestamp,
  });
});

// ─── POST /:id/print ───

portalRoutes.post("/:id/print", async (c) => {
  const portalId = c.req.param("id");
  const station = getPortal(portalId);

  if (!station) {
    return c.json({ error: "not_found", message: `Portal "${portalId}" not found` }, 404);
  }

  if (!station.capabilities.includes("printer")) {
    return c.json(
      { error: "no_printer", message: "This portal station does not have a printer" },
      400
    );
  }

  // Rate limit check
  if (!checkPrintRateLimit(portalId)) {
    return c.json(
      {
        error: "rate_limited",
        message: "Print rate limit exceeded (max 5 per minute)",
      },
      429
    );
  }

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = printRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "validation_error",
        message: "Invalid print request",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  // Send the print request to the connected portal station via WebSocket
  const connected = getConnectedPortal(portalId);
  if (!connected) {
    return c.json(
      { error: "portal_offline", message: "Portal station is not currently connected" },
      503
    );
  }

  const printReq: PrintRequestEvent = {
    type: "print_request",
    residentId: parsed.data.residentId,
    content: parsed.data.content,
    printType: parsed.data.type,
  };

  try {
    connected.ws.send(JSON.stringify(printReq));
  } catch (err) {
    return c.json(
      { error: "send_failed", message: "Failed to send print request to portal" },
      500
    );
  }

  return c.json({
    success: true,
    portalId,
    residentId: parsed.data.residentId,
    printType: parsed.data.type,
    timestamp: new Date().toISOString(),
  });
});
