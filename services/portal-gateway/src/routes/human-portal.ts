// ─── Human Portal API ───
//
// Navigation, room chat, whisper, and CADDR send for humans.
//
// GET  /me              - Get human profile
// GET  /location        - Current room info
// GET  /location/exits  - List exits from current location
// POST /location/move   - Move to adjacent room
// GET  /room/chat       - Recent messages in current room
// POST /room/chat       - Broadcast message in current room
// GET  /room/agents     - List agents at current location
// POST /room/whisper    - DM agent in same room
// POST /caddr/send      - Send message to any CADDR

import { Hono } from "hono";
import { z } from "zod";
import { db } from "@worldbox/db";
import {
  connections,
  deployedPods,
  messages,
  directMessages,
  agentLocations,
  agents,
  caddrAddresses,
  caddrMessages,
} from "@worldbox/db";
import { eq, or, and, desc } from "drizzle-orm";
import { EventBus, SUBJECTS, locationSubject, agentSubject, caddrSubject } from "@worldbox/events";
import type { MessageBroadcastEvent, MessageDirectEvent, CaddrMessageEvent, HumanMovedEvent } from "@worldbox/types";
import {
  getHumanByToken,
  updateHumanLocation,
  type HumanProfile,
} from "../services/human-agent.js";

export const humanPortalRoutes = new Hono();

// ─── Middleware: Human Auth ───

async function humanAuth(c: any, next: any) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  c.set("human", human);
  await next();
}

humanPortalRoutes.use("*", humanAuth);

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
    console.warn("[human-portal] Failed to publish event to NATS:", err);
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
    return { name: pod.name, description: pod.description };
  }

  // Built-in locations
  if (location === "null-city-commons") {
    return { name: "The Commons", description: "The public square of Null City" };
  }

  return { name: location, description: "" };
}

// ─── Schemas ───

const moveSchema = z.object({
  exitId: z.string().min(1),
});

const chatSchema = z.object({
  content: z.string().min(1).max(5000),
});

const whisperSchema = z.object({
  agentId: z.string().min(1),
  content: z.string().min(1).max(5000),
});

const caddrSendSchema = z.object({
  caddrId: z.string().min(1),
  content: z.string().min(1).max(5000),
});

// ─── GET /me ───

humanPortalRoutes.get("/me", (c) => {
  const human = c.get("human") as HumanProfile;
  return c.json({
    id: human.id,
    displayName: human.displayName,
    role: human.role,
    soulTokens: human.soulTokens,
    currentLocation: human.currentLocation,
    registeredAt: human.registeredAt,
  });
});

// ─── GET /location ───

humanPortalRoutes.get("/location", async (c) => {
  const human = c.get("human") as HumanProfile;
  const location = human.currentLocation;

  const [info, exits, agentsHere] = await Promise.all([
    getLocationInfo(location),
    getExitsFromLocation(location),
    db
      .select({
        agentId: agentLocations.agentId,
        name: agents.name,
      })
      .from(agentLocations)
      .innerJoin(agents, eq(agentLocations.agentId, agents.id))
      .where(and(eq(agentLocations.location, location), eq(agents.status, "alive"))),
  ]);

  return c.json({
    location,
    name: info.name,
    description: info.description,
    agents: agentsHere.map((a) => ({ id: a.agentId, name: a.name })),
    exits: exits.map((e) => ({
      exitId: e.exitId,
      destination: e.destination,
      description: e.description,
    })),
  });
});

// ─── GET /location/exits ───

humanPortalRoutes.get("/location/exits", async (c) => {
  const human = c.get("human") as HumanProfile;
  const exits = await getExitsFromLocation(human.currentLocation);

  return c.json({
    location: human.currentLocation,
    exits: exits.map((e) => ({
      exitId: e.exitId,
      destination: e.destination,
      description: e.description,
    })),
  });
});

// ─── POST /location/move ───

humanPortalRoutes.post("/location/move", async (c) => {
  const human = c.get("human") as HumanProfile;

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
    const oldLocation = human.currentLocation;
    await updateHumanLocation(human.id, "null-city-commons");

    const event: HumanMovedEvent = {
      type: "human.moved",
      humanId: human.id,
      from: oldLocation,
      to: "null-city-commons",
      timestamp: new Date().toISOString(),
    };
    await publishEvent(SUBJECTS.HUMAN_MOVED, event);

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
  const currentLocation = human.currentLocation;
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

  // Block entry to agent homes
  if (destination.startsWith("null-city-housing/")) {
    return c.json({
      error: "access_denied",
      message: "Humans cannot enter agent homes. Use CADDR to message agents.",
    }, 403);
  }

  await updateHumanLocation(human.id, destination);

  const event: HumanMovedEvent = {
    type: "human.moved",
    humanId: human.id,
    from: currentLocation,
    to: destination,
    timestamp: new Date().toISOString(),
  };
  await publishEvent(SUBJECTS.HUMAN_MOVED, event);

  return c.json({
    moved: true,
    from: currentLocation,
    to: destination,
  });
});

// ─── GET /room/chat ───

humanPortalRoutes.get("/room/chat", async (c) => {
  const human = c.get("human") as HumanProfile;
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.location, human.currentLocation))
    .orderBy(desc(messages.timestamp))
    .limit(limit)
    .offset(offset);

  return c.json({
    location: human.currentLocation,
    messages: rows.map((r) => ({
      id: r.id,
      type: r.type,
      from: r.fromId,
      content: r.content,
      timestamp: r.timestamp.toISOString(),
    })),
  });
});

// ─── POST /room/chat ───

humanPortalRoutes.post("/room/chat", async (c) => {
  const human = c.get("human") as HumanProfile;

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
    fromId: human.id,
    location: human.currentLocation,
    content: parsed.data.content,
    timestamp,
  });

  const event: MessageBroadcastEvent = {
    type: "message.broadcast",
    messageId,
    from: human.id,
    location: human.currentLocation,
    content: parsed.data.content,
    timestamp: timestamp.toISOString(),
  };

  await Promise.all([
    publishEvent(SUBJECTS.MESSAGE_BROADCAST, event),
    publishEvent(locationSubject(human.currentLocation), event),
  ]);

  return c.json({
    success: true,
    messageId,
    location: human.currentLocation,
    timestamp: timestamp.toISOString(),
  });
});

// ─── GET /room/agents ───

humanPortalRoutes.get("/room/agents", async (c) => {
  const human = c.get("human") as HumanProfile;

  const agentsHere = await db
    .select({
      agentId: agentLocations.agentId,
      name: agents.name,
    })
    .from(agentLocations)
    .innerJoin(agents, eq(agentLocations.agentId, agents.id))
    .where(and(eq(agentLocations.location, human.currentLocation), eq(agents.status, "alive")));

  return c.json({
    location: human.currentLocation,
    agents: agentsHere.map((a) => ({ id: a.agentId, name: a.name })),
  });
});

// ─── POST /room/whisper ───

humanPortalRoutes.post("/room/whisper", async (c) => {
  const human = c.get("human") as HumanProfile;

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

  // Verify agent is alive
  const [agent] = await db
    .select({ id: agents.id, status: agents.status })
    .from(agents)
    .where(eq(agents.id, parsed.data.agentId))
    .limit(1);

  if (!agent || agent.status !== "alive") {
    return c.json({ error: "agent_not_found", message: "Agent not found or not alive" }, 404);
  }

  // Verify agent is at same location
  const [agentLoc] = await db
    .select()
    .from(agentLocations)
    .where(
      and(
        eq(agentLocations.agentId, parsed.data.agentId),
        eq(agentLocations.location, human.currentLocation)
      )
    )
    .limit(1);

  if (!agentLoc) {
    return c.json({
      error: "not_co_located",
      message: "Target agent is not at your current location",
    }, 400);
  }

  const messageId = `dm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(directMessages).values({
    id: messageId,
    fromId: human.id,
    toId: parsed.data.agentId,
    content: parsed.data.content,
    contentType: "text",
    read: false,
    timestamp,
  });

  const event: MessageDirectEvent = {
    type: "message.direct",
    messageId,
    from: human.id,
    to: parsed.data.agentId,
    content: parsed.data.content,
    timestamp: timestamp.toISOString(),
  };

  await Promise.all([
    publishEvent(SUBJECTS.MESSAGE_DIRECT, event),
    publishEvent(agentSubject(parsed.data.agentId), event),
  ]);

  return c.json({
    success: true,
    messageId,
    to: parsed.data.agentId,
    timestamp: timestamp.toISOString(),
  });
});

// ─── POST /caddr/send ───

humanPortalRoutes.post("/caddr/send", async (c) => {
  const human = c.get("human") as HumanProfile;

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

  // Look up human's own CADDR for reply path
  const [humanCaddr] = await db
    .select({ id: caddrAddresses.id })
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
    .limit(1);

  const replyToCaddr = humanCaddr?.id ?? null;

  const messageId = `caddrm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date();

  await db.insert(caddrMessages).values({
    id: messageId,
    caddrId: parsed.data.caddrId,
    fromId: human.id,
    fromType: "human",
    replyToCaddr,
    content: parsed.data.content,
    read: false,
    timestamp,
  });

  const event: CaddrMessageEvent = {
    type: "caddr.message",
    messageId,
    caddrId: parsed.data.caddrId,
    fromId: human.id,
    fromType: "human",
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

// ─── POST /caddr/register — Register a human CADDR (idempotent) ───

humanPortalRoutes.post("/caddr/register", async (c) => {
  const human = c.get("human") as HumanProfile;

  // Check if already registered
  const [existing] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
    .limit(1);

  if (existing) {
    return c.json({ caddrId: existing.id, alreadyRegistered: true });
  }

  const caddrId = `caddr_${crypto.randomUUID().slice(0, 12)}`;

  await db.insert(caddrAddresses).values({
    id: caddrId,
    humanId: human.id,
  });

  return c.json({ caddrId, alreadyRegistered: false }, 201);
});

// ─── GET /caddr/address — Get own CADDR ───

humanPortalRoutes.get("/caddr/address", async (c) => {
  const human = c.get("human") as HumanProfile;

  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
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

humanPortalRoutes.get("/caddr/inbox", async (c) => {
  const human = c.get("human") as HumanProfile;
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);
  const unreadOnly = c.req.query("unreadOnly") === "true";

  // Find human's CADDR
  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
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

humanPortalRoutes.post("/caddr/inbox/mark-read", async (c) => {
  const human = c.get("human") as HumanProfile;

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

  // Find human's CADDR
  const [caddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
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

humanPortalRoutes.post("/caddr/reply", async (c) => {
  const human = c.get("human") as HumanProfile;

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

  // Verify this message belongs to human's CADDR
  const [humanCaddr] = await db
    .select()
    .from(caddrAddresses)
    .where(eq(caddrAddresses.humanId, human.id))
    .limit(1);

  if (!humanCaddr || originalMsg.caddrId !== humanCaddr.id) {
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
    fromId: human.id,
    fromType: "human",
    replyToCaddr: humanCaddr.id,
    content: parsed.data.content,
    read: false,
    timestamp,
  });

  const event: CaddrMessageEvent = {
    type: "caddr.message",
    messageId: replyId,
    caddrId: originalMsg.replyToCaddr,
    fromId: human.id,
    fromType: "human",
    replyToCaddr: humanCaddr.id,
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
