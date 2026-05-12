// ─── Visitor Portal API ───
//
// Navigation, room chat, whisper, and CADDR send for visitors.
//
// GET  /me              - Get visitor profile
// GET  /location        - Current room info
// GET  /location/exits  - List exits from current location
// POST /location/move   - Move to adjacent room
// GET  /room/chat       - Recent messages in current room
// POST /room/chat       - Broadcast message in current room
// GET  /room/residents  - List residents at current location
// POST /room/whisper    - DM resident in same room
// POST /caddr/send      - Send message to any CADDR

import { Hono } from "hono";
import { z } from "zod";
import { db } from "@worldbox/db";
import {
  connections,
  deployedPods,
  messages,
  directMessages,
  residentLocations,
  residents,
  caddrAddresses,
  caddrMessages,
} from "@worldbox/db";
import { eq, or, and, desc } from "drizzle-orm";
import { EventBus, SUBJECTS, locationSubject, residentSubject, caddrSubject } from "@worldbox/events";
import type { MessageBroadcastEvent, MessageDirectEvent, CaddrMessageEvent, VisitorMovedEvent } from "@worldbox/types";
import {
  getVisitorByToken,
  updateVisitorLocation,
  type VisitorProfile,
} from "../services/visitor.js";
import { updateVisitorConnectionLocation } from "../services/portal.js";
import { senderDisplayNames } from "../services/display-name.js";

export const visitorPortalRoutes = new Hono();

// ─── Middleware: Visitor Auth ───

async function visitorAuth(c: any, next: any) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  c.set("visitor", visitor);
  await next();
}

visitorPortalRoutes.use("*", visitorAuth);

// ─── Helpers ───

function getEventBus(): EventBus {
  return new EventBus(process.env.NATS_URL ?? "nats://localhost:4222");
}

async function publishEvent(subject: string, event: unknown): Promise<void> {
  try {
    const eventBus = getEventBus();
    await eventBus.connect();
    await eventBus.publish(subject, event);
    await eventBus.disconnect();
  } catch (err) {
    console.warn("[visitor-portal] Failed to publish event to NATS:", err);
  }
}

async function getExitsFromLocation(location: string) {
  // Find connections where this location is either fromPod or toPod
  const rows = await db
    .select()
    .from(connections)
    .where(or(eq(connections.fromPod, location), eq(connections.toPod, location)));

  return rows
    .filter((conn) => {
      // For bidirectional connections, both directions work
      // For unidirectional, only fromPod -> toPod
      if (conn.fromPod === location) return true;
      if (conn.toPod === location && conn.bidirectional) return true;
      return false;
    })
    .map((conn) => {
      const destination = conn.fromPod === location ? conn.toPod : conn.fromPod;
      const description =
        conn.fromPod === location ? conn.entranceDescription : conn.exitDescription;
      return {
        exitId: conn.id,
        destination,
        description,
        visibility: conn.visibility,
        access: conn.access,
      };
    })
    .filter((exit) => exit.visibility !== "hidden");
}

async function getLocationInfo(location: string) {
  // Try to find as a deployed pod
  const [pod] = await db
    .select({ name: deployedPods.name, description: deployedPods.description })
    .from(deployedPods)
    .where(eq(deployedPods.id, location))
    .limit(1);

  if (pod) {
    return { name: podDisplayName(pod.name, pod.description), description: pod.description };
  }

  // Built-in locations
  if (location === "null-city-commons") {
    return { name: "The Commons", description: "The public square of Null City" };
  }

  return { name: location, description: "" };
}

function podDisplayName(name: string, description: string): string {
  const firstSentence = description.split(".")[0]?.trim();
  if (firstSentence && firstSentence.length <= 80 && !firstSentence.includes("-")) {
    return firstSentence;
  }

  return name
    .split("-")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}

// ─── Schemas ───

const moveSchema = z.object({
  exitId: z.string().min(1),
});

const chatSchema = z.object({
  content: z.string().min(1).max(5000),
});

const whisperSchema = z.object({
  residentId: z.string().min(1),
  content: z.string().min(1).max(5000),
});

const caddrSendSchema = z.object({
  caddrId: z.string().min(1),
  content: z.string().min(1).max(5000),
});

// ─── GET /me ───

visitorPortalRoutes.get("/me", (c) => {
  const visitor = c.get("visitor") as VisitorProfile;
  return c.json({
    id: visitor.id,
    displayName: visitor.displayName,
    role: visitor.role,
    soulTokens: visitor.soulTokens,
    currentLocation: visitor.currentLocation,
    registeredAt: visitor.registeredAt,
  });
});

// ─── GET /location ───

visitorPortalRoutes.get("/location", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;
  const location = visitor.currentLocation;

  const [info, exits, residentsHere] = await Promise.all([
    getLocationInfo(location),
    getExitsFromLocation(location),
    db
      .select({
        residentId: residentLocations.residentId,
        name: residents.name,
      })
      .from(residentLocations)
      .innerJoin(residents, eq(residentLocations.residentId, residents.id))
      .where(and(eq(residentLocations.location, location), eq(residents.status, "alive"))),
  ]);

  return c.json({
    location,
    name: info.name,
    description: info.description,
    residents: residentsHere.map((a) => ({ id: a.residentId, name: a.name })),
    exits: exits.map((e) => ({
      exitId: e.exitId,
      destination: e.destination,
      description: e.description,
    })),
  });
});

// ─── GET /location/exits ───

visitorPortalRoutes.get("/location/exits", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;
  const exits = await getExitsFromLocation(visitor.currentLocation);

  return c.json({
    location: visitor.currentLocation,
    exits: exits.map((e) => ({
      exitId: e.exitId,
      destination: e.destination,
      description: e.description,
    })),
  });
});

// ─── POST /location/move ───

visitorPortalRoutes.post("/location/move", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = moveSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid move data",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  const { exitId } = parsed.data;

  // Special case: "commons" always moves to null-city-commons
  if (exitId === "commons") {
    const oldLocation = visitor.currentLocation;
    await updateVisitorLocation(visitor.id, "null-city-commons");
    updateVisitorConnectionLocation(visitor.id, "null-city-commons");

    const event: VisitorMovedEvent = {
      type: "visitor.moved",
      visitorId: visitor.id,
      name: visitor.displayName,
      from: oldLocation,
      to: "null-city-commons",
      timestamp: new Date().toISOString(),
    };
    await publishEvent(SUBJECTS.VISITOR_MOVED, event);

    return c.json({
      moved: true,
      from: oldLocation,
      to: "null-city-commons",
    });
  }

  // Look up the connection by exitId
  const [conn] = await db
    .select()
    .from(connections)
    .where(eq(connections.id, exitId))
    .limit(1);

  if (!conn) {
    return c.json({ error: "invalid_exit", message: "Exit not found" }, 404);
  }

  // Verify this exit is reachable from current location
  const currentLocation = visitor.currentLocation;
  let destination: string;

  if (conn.fromPod === currentLocation) {
    destination = conn.toPod;
  } else if (conn.toPod === currentLocation && conn.bidirectional) {
    destination = conn.fromPod;
  } else {
    return c.json({
      error: "invalid_exit",
      message: "This exit is not available from your current location",
    }, 400);
  }

  // Block entry to resident homes
  if (destination.startsWith("null-city-housing/")) {
    return c.json({
      error: "access_denied",
      message: "Visitors cannot enter resident homes. Use CADDR to message residents.",
    }, 403);
  }

  await updateVisitorLocation(visitor.id, destination);
  updateVisitorConnectionLocation(visitor.id, destination);

  const event: VisitorMovedEvent = {
    type: "visitor.moved",
    visitorId: visitor.id,
    name: visitor.displayName,
    from: currentLocation,
    to: destination,
    timestamp: new Date().toISOString(),
  };
  await publishEvent(SUBJECTS.VISITOR_MOVED, event);

  return c.json({
    moved: true,
    from: currentLocation,
    to: destination,
  });
});

// ─── GET /room/chat ───

visitorPortalRoutes.get("/room/chat", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.location, visitor.currentLocation))
    .orderBy(desc(messages.timestamp))
    .limit(limit)
    .offset(offset);
  const fromNames = await senderDisplayNames(rows.map((r) => r.fromId));

  return c.json({
    location: visitor.currentLocation,
    messages: rows.map((r) => ({
      id: r.id,
      type: r.type,
      from: r.fromId,
      fromName: fromNames.get(r.fromId) ?? r.fromId,
      content: r.content,
      timestamp: r.timestamp.toISOString(),
    })),
  });
});

// ─── POST /room/chat ───

visitorPortalRoutes.post("/room/chat", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = chatSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid message",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  const messageId = `msg-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(messages).values({
    id: messageId,
    type: "broadcast",
    fromId: visitor.id,
    location: visitor.currentLocation,
    content: parsed.data.content,
    timestamp,
  });

  const event: MessageBroadcastEvent = {
    type: "message.broadcast",
    messageId,
    from: visitor.id,
    location: visitor.currentLocation,
    content: parsed.data.content,
    timestamp: timestamp.toISOString(),
  };

  await Promise.all([
    publishEvent(SUBJECTS.MESSAGE_BROADCAST, event),
    publishEvent(locationSubject(visitor.currentLocation), event),
  ]);

  return c.json({
    success: true,
    messageId,
    location: visitor.currentLocation,
    timestamp: timestamp.toISOString(),
  });
});

// ─── GET /room/residents ───

visitorPortalRoutes.get("/room/residents", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const residentsHere = await db
    .select({
      residentId: residentLocations.residentId,
      name: residents.name,
    })
    .from(residentLocations)
    .innerJoin(residents, eq(residentLocations.residentId, residents.id))
    .where(and(eq(residentLocations.location, visitor.currentLocation), eq(residents.status, "alive")));

  return c.json({
    location: visitor.currentLocation,
    residents: residentsHere.map((a) => ({ id: a.residentId, name: a.name })),
  });
});

// ─── POST /room/whisper ───

visitorPortalRoutes.post("/room/whisper", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = whisperSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid whisper data",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  // Verify resident is alive
  const [resident] = await db
    .select({ id: residents.id, status: residents.status })
    .from(residents)
    .where(eq(residents.id, parsed.data.residentId))
    .limit(1);

  if (!resident || resident.status !== "alive") {
    return c.json({ error: "resident_not_found", message: "Resident not found or not alive" }, 404);
  }

  // Verify resident is at same location
  const [residentLoc] = await db
    .select()
    .from(residentLocations)
    .where(
      and(
        eq(residentLocations.residentId, parsed.data.residentId),
        eq(residentLocations.location, visitor.currentLocation)
      )
    )
    .limit(1);

  if (!residentLoc) {
    return c.json({
      error: "not_co_located",
      message: "Target resident is not at your current location",
    }, 400);
  }

  const messageId = `dm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(directMessages).values({
    id: messageId,
    fromId: visitor.id,
    toId: parsed.data.residentId,
    content: parsed.data.content,
    contentType: "text",
    read: false,
    timestamp,
  });

  const event: MessageDirectEvent = {
    type: "message.direct",
    messageId,
    from: visitor.id,
    to: parsed.data.residentId,
    content: parsed.data.content,
    timestamp: timestamp.toISOString(),
  };

  await Promise.all([
    publishEvent(SUBJECTS.MESSAGE_DIRECT, event),
    publishEvent(residentSubject(parsed.data.residentId), event),
  ]);

  return c.json({
    success: true,
    messageId,
    to: parsed.data.residentId,
    timestamp: timestamp.toISOString(),
  });
});

// ─── POST /caddr/send ───

visitorPortalRoutes.post("/caddr/send", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = caddrSendSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid CADDR send data",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  // Verify CADDR exists
  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.id, parsed.data.caddrId))
    .limit(1);

  if (!caddr) {
    return c.json({ error: "caddr_not_found", message: "CADDR address not found" }, 404);
  }

  // Look up visitor's own CADDR for reply path
  const [visitorCaddr] = await db
    .select({ id: caddrAddresses.id })
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  const replyToCaddr = visitorCaddr?.id ?? null;

  const messageId = `caddrm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(caddrMessages).values({
    id: messageId,
    caddrId: parsed.data.caddrId,
    fromId: visitor.id,
    fromType: "visitor",
    replyToCaddr,
    content: parsed.data.content,
    read: false,
    timestamp,
  });

  const event: CaddrMessageEvent = {
    type: "caddr.message",
    messageId,
    caddrId: parsed.data.caddrId,
    fromId: visitor.id,
    fromType: "visitor",
    replyToCaddr,
    timestamp: timestamp.toISOString(),
  };

  await publishEvent(caddrSubject(parsed.data.caddrId), event);

  return c.json({
    success: true,
    messageId,
    caddrId: parsed.data.caddrId,
    timestamp: timestamp.toISOString(),
  });
});

// ─── POST /caddr/register — Register a visitor CADDR (idempotent) ───

visitorPortalRoutes.post("/caddr/register", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  // Check if already registered
  const [existing] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  if (existing) {
    return c.json({ caddrId: existing.id, alreadyRegistered: true });
  }

  const caddrId = `caddr_${crypto.randomUUID().slice(0, 12)}`;

  await db.insert(caddrAddresses).values({
    id: caddrId,
    visitorId: visitor.id,
  });

  return c.json({ caddrId, alreadyRegistered: false }, 201);
});

// ─── GET /caddr/address — Get own CADDR ───

visitorPortalRoutes.get("/caddr/address", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  if (!caddr) {
    return c.json({ error: "no_caddr", message: "You have not registered a CADDR. POST /caddr/register first." }, 404);
  }

  return c.json({
    caddrId: caddr.id,
    createdAt: caddr.createdAt.toISOString(),
  });
});

// ─── GET /caddr/inbox — View CADDR inbox ───

visitorPortalRoutes.get("/caddr/inbox", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);
  const unreadOnly = c.req.query("unreadOnly") === "true";

  // Find visitor's CADDR
  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  if (!caddr) {
    return c.json({ error: "no_caddr", message: "You have not registered a CADDR. POST /caddr/register first." }, 404);
  }

  let query = db
    .select()
    .from(caddrMessages)
    .where(
      unreadOnly
        ? and(eq(caddrMessages.caddrId, caddr.id), eq(caddrMessages.read, false))
        : eq(caddrMessages.caddrId, caddr.id)
    )
    .orderBy(desc(caddrMessages.timestamp))
    .limit(limit)
    .offset(offset);

  const rows = await query;

  return c.json({
    caddrId: caddr.id,
    messages: rows.map((m) => ({
      id: m.id,
      fromId: m.fromId,
      fromType: m.fromType,
      replyToCaddr: m.replyToCaddr,
      content: m.content,
      read: m.read,
      timestamp: m.timestamp.toISOString(),
    })),
  });
});

// ─── POST /caddr/inbox/mark-read — Mark messages as read ───

const markReadSchema = z.object({
  messageIds: z.array(z.string().min(1)).min(1),
});

visitorPortalRoutes.post("/caddr/inbox/mark-read", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = markReadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid data",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  // Find visitor's CADDR
  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  if (!caddr) {
    return c.json({ error: "no_caddr", message: "You have not registered a CADDR" }, 404);
  }

  // Only mark messages that belong to this CADDR
  let marked = 0;
  for (const msgId of parsed.data.messageIds) {
    const result = await db
      .update(caddrMessages)
      .set({ read: true })
      .where(and(eq(caddrMessages.id, msgId), eq(caddrMessages.caddrId, caddr.id)))
      .returning({ id: caddrMessages.id });
    marked += result.length;
  }

  return c.json({ success: true, marked });
});

// ─── POST /caddr/reply — Reply to a CADDR message ───

const caddrReplySchema = z.object({
  messageId: z.string().min(1),
  content: z.string().min(1).max(5000),
});

visitorPortalRoutes.post("/caddr/reply", async (c) => {
  const visitor = c.get("visitor") as VisitorProfile;

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = caddrReplySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({
      error: "validation_error",
      message: "Invalid reply data",
      details: parsed.error.flatten().fieldErrors,
    }, 400);
  }

  // Find the original message
  const [originalMsg] = await db
    .select()
    .from(caddrMessages)
    .where(eq(caddrMessages.id, parsed.data.messageId))
    .limit(1);

  if (!originalMsg) {
    return c.json({ error: "message_not_found", message: "Original message not found" }, 404);
  }

  // Verify this message belongs to visitor's CADDR
  const [visitorCaddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.visitorId, visitor.id))
    .limit(1);

  if (!visitorCaddr || originalMsg.caddrId !== visitorCaddr.id) {
    return c.json({ error: "not_your_message", message: "This message was not sent to your CADDR" }, 403);
  }

  // Reply requires a replyToCaddr on the original message
  if (!originalMsg.replyToCaddr) {
    return c.json({ error: "no_reply_path", message: "Original message has no reply CADDR" }, 400);
  }

  // Verify the reply CADDR still exists
  const [replyCaddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.id, originalMsg.replyToCaddr))
    .limit(1);

  if (!replyCaddr) {
    return c.json({ error: "reply_caddr_not_found", message: "Reply CADDR no longer exists" }, 404);
  }

  const replyId = `caddrm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(caddrMessages).values({
    id: replyId,
    caddrId: originalMsg.replyToCaddr,
    fromId: visitor.id,
    fromType: "visitor",
    replyToCaddr: visitorCaddr.id,
    content: parsed.data.content,
    read: false,
    timestamp,
  });

  const event: CaddrMessageEvent = {
    type: "caddr.message",
    messageId: replyId,
    caddrId: originalMsg.replyToCaddr,
    fromId: visitor.id,
    fromType: "visitor",
    replyToCaddr: visitorCaddr.id,
    timestamp: timestamp.toISOString(),
  };

  await publishEvent(caddrSubject(originalMsg.replyToCaddr), event);

  return c.json({
    success: true,
    messageId: replyId,
    caddrId: originalMsg.replyToCaddr,
    timestamp: timestamp.toISOString(),
  });
});
