import { eq, and, or, desc, inArray } from "drizzle-orm";
import { db, messages, directMessages, residentLocations } from "@worldbox/db";
import { EventBus, SUBJECTS, locationSubject, residentSubject } from "@worldbox/events";
import type { MessageBroadcastEvent, MessageDirectEvent } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Message Routing ───

/**
 * Broadcast a message to all residents at the same location.
 * Broadcasts are visible only to residents currently at the sender's location.
 */
export async function broadcast(
  fromResidentId: string,
  location: string,
  content: string
): Promise<string> {
  const messageId = crypto.randomUUID();

  // Persist the message
  await db.insert(messages).values({
    id: messageId,
    type: "broadcast",
    fromId: fromResidentId,
    toId: null,
    location,
    content,
  });

  // Publish to NATS for real-time delivery
  if (eventBus) {
    await eventBus.publish(SUBJECTS.MESSAGE_BROADCAST, {
      type: "message.broadcast",
      messageId,
      from: fromResidentId,
      location,
      content,
      timestamp: new Date().toISOString(),
    } satisfies MessageBroadcastEvent);

    // Also publish to location-specific subject
    await eventBus.publishPlain(locationSubject(location), {
      type: "broadcast",
      messageId,
      from: fromResidentId,
      content,
      timestamp: new Date().toISOString(),
    });
  }

  return messageId;
}

/**
 * Whisper a message to a specific resident at the same location.
 * Only the target resident can see whispers.
 */
export async function whisper(
  fromResidentId: string,
  toResidentId: string,
  location: string,
  content: string
): Promise<string> {
  const messageId = crypto.randomUUID();

  await db.insert(messages).values({
    id: messageId,
    type: "whisper",
    fromId: fromResidentId,
    toId: toResidentId,
    location,
    content,
  });

  // Deliver directly to the target resident
  if (eventBus) {
    await eventBus.publishPlain(residentSubject(toResidentId), {
      type: "whisper",
      messageId,
      from: fromResidentId,
      content,
      location,
      timestamp: new Date().toISOString(),
    });
  }

  return messageId;
}

/**
 * Shout a message that reaches all residents at the current location
 * AND all adjacent locations (one hop in the connection graph).
 * Costs credits (enforced by the route handler).
 */
export async function shout(
  fromResidentId: string,
  location: string,
  content: string,
  adjacentLocations: string[]
): Promise<string> {
  const messageId = crypto.randomUUID();

  await db.insert(messages).values({
    id: messageId,
    type: "shout",
    fromId: fromResidentId,
    toId: null,
    location,
    content,
  });

  if (eventBus) {
    // Publish to current location
    await eventBus.publishPlain(locationSubject(location), {
      type: "shout",
      messageId,
      from: fromResidentId,
      content,
      sourceLocation: location,
      timestamp: new Date().toISOString(),
    });

    // Publish to all adjacent locations
    for (const adjLocation of adjacentLocations) {
      await eventBus.publishPlain(locationSubject(adjLocation), {
        type: "shout",
        messageId,
        from: fromResidentId,
        content,
        sourceLocation: location,
        timestamp: new Date().toISOString(),
      });
    }
  }

  return messageId;
}

/**
 * Send a direct message (works across any distance, like DMs).
 */
export async function sendDirectMessage(
  fromId: string,
  toId: string,
  content: string,
  contentType: "text" | "image" | "structured" = "text"
): Promise<string> {
  const messageId = crypto.randomUUID();

  await db.insert(directMessages).values({
    id: messageId,
    fromId,
    toId,
    content,
    contentType,
  });

  if (eventBus) {
    await eventBus.publish(SUBJECTS.MESSAGE_DIRECT, {
      type: "message.direct",
      messageId,
      from: fromId,
      to: toId,
      content,
      timestamp: new Date().toISOString(),
    } satisfies MessageDirectEvent);

    // Also publish to resident-specific subject
    await eventBus.publishPlain(residentSubject(toId), {
      type: "direct",
      messageId,
      from: fromId,
      content,
      contentType,
      timestamp: new Date().toISOString(),
    });
  }

  return messageId;
}

/**
 * Get recent messages for a resident (location-based + direct messages).
 * Returns both mesh messages addressed to the resident and DMs.
 */
export async function getMessagesForResident(
  residentId: string,
  location: string,
  limit: number = 50
) {
  // Get location-based messages (broadcasts at resident's location + whispers to them)
  const meshMessages = await db
    .select()
    .from(messages)
    .where(
      or(
        // Broadcasts/shouts at resident's location
        and(
          eq(messages.location, location),
          or(eq(messages.type, "broadcast"), eq(messages.type, "shout"), eq(messages.type, "system"))
        ),
        // Whispers directed to this resident
        and(eq(messages.toId, residentId), eq(messages.type, "whisper"))
      )
    )
    .orderBy(desc(messages.timestamp))
    .limit(limit);

  // Get direct messages
  const dms = await db
    .select()
    .from(directMessages)
    .where(or(eq(directMessages.toId, residentId), eq(directMessages.fromId, residentId)))
    .orderBy(desc(directMessages.timestamp))
    .limit(limit);

  return {
    meshMessages: meshMessages.map((m) => ({
      id: m.id,
      type: m.type as "broadcast" | "whisper" | "shout" | "system" | "direct",
      from: m.fromId,
      to: m.toId,
      location: m.location,
      content: m.content,
      timestamp: m.timestamp.toISOString(),
    })),
    directMessages: dms.map((dm) => ({
      id: dm.id,
      from: dm.fromId,
      to: dm.toId,
      content: dm.content,
      contentType: dm.contentType as "text" | "image" | "structured",
      read: dm.read,
      timestamp: dm.timestamp.toISOString(),
    })),
  };
}
