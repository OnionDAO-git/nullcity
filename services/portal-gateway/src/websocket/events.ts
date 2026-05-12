// ─── NATS Event Subscription -> WebSocket Forwarding ───
//
// Subscribes to Null City events via NATS JetStream and forwards them to
// connected WebSocket clients based on their type and subscribed locations.

import type { EventBus } from "@worldbox/events";
import { SUBJECTS } from "@worldbox/events";
import { eq } from "drizzle-orm";
import type {
  NullCityEvent,
  ResidentMovedEvent,
  VisitorMovedEvent,
  MessageBroadcastEvent,
  MessageDirectEvent,
  ResidentBornEvent,
  ResidentDiedEvent,
  TransactionEvent,
  PodDeployedEvent,
  PodShutdownEvent,
  ConnectionCreatedEvent,
  ConnectionRemovedEvent,
  QuestPostedEvent,
  QuestCompletedEvent,
} from "@worldbox/types";
import type { ServerWebSocket } from "bun";
import {
  getPortalsAtLocation,
  getConnectedPortals,
  getDashboardConnections,
  getVisitorConnection,
  getVisitorConnectionsAtLocation,
  updateVisitorConnectionLocation,
  type PortalSessionData,
} from "../services/portal.js";
import type {
  RoomMessageEvent,
  ResidentEnteredEvent,
  ResidentLeftEvent,
  VisitorEnteredEvent,
  VisitorLeftEvent,
  ActivityUpdateEvent,
  ServerMessage,
} from "./portal-session.js";

async function messageSenderDisplayName(senderId: string): Promise<string> {
  const { senderDisplayName } = await import("../services/display-name.js");
  return senderDisplayName(senderId);
}

async function locationDisplayName(locationId: string): Promise<string> {
  if (locationId === "null-city-commons") return "The Commons";
  if (locationId === "null-city-housing") return "Housing District";

  const { db, deployedPods, residents } = await import("@worldbox/db");

  if (locationId.startsWith("null-city-housing/")) {
    const residentId = locationId.slice("null-city-housing/".length);
    const [resident] = await db
      .select({ name: residents.name })
      .from(residents)
      .where(eq(residents.id, residentId))
      .limit(1);
    return resident ? `${resident.name}'s Home` : locationId;
  }

  const [pod] = await db
    .select({ name: deployedPods.name, description: deployedPods.description })
    .from(deployedPods)
    .where(eq(deployedPods.id, locationId))
    .limit(1);

  return pod ? podDisplayName(pod.name, pod.description) : locationId;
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

// ─── Broadcast Helpers ───

export function broadcastToLocation(locationId: string, message: ServerMessage): void {
  const portals = getPortalsAtLocation(locationId);
  const visitors = getVisitorConnectionsAtLocation(locationId);
  const payload = JSON.stringify(message);

  for (const portal of portals) {
    try {
      portal.ws.send(payload);
    } catch (err) {
      console.error(`[events] Error sending to portal ${portal.station.id}:`, err);
    }
  }

  for (const ws of visitors) {
    try {
      ws.send(payload);
    } catch (err) {
      console.error(`[events] Error sending to visitor ${ws.data.visitorId}:`, err);
    }
  }
}

export function broadcastToDashboards(message: ServerMessage): void {
  const dashboards = getDashboardConnections();
  const payload = JSON.stringify(message);

  for (const ws of dashboards) {
    try {
      ws.send(payload);
    } catch (err) {
      console.error("[events] Error sending to dashboard client:", err);
    }
  }
}

export function broadcastToAll(message: ServerMessage): void {
  const payload = JSON.stringify(message);

  // Send to all connected portals
  for (const portal of getConnectedPortals()) {
    try {
      portal.ws.send(payload);
    } catch (err) {
      console.error(`[events] Error sending to portal ${portal.station.id}:`, err);
    }
  }

  // Send to all dashboard connections
  broadcastToDashboards(message);
}

function sendToVisitor(visitorId: string, message: ServerMessage): void {
  const ws = getVisitorConnection(visitorId);
  if (ws) {
    try {
      ws.send(JSON.stringify(message));
    } catch (err) {
      console.error(`[events] Error sending to visitor ${visitorId}:`, err);
    }
  }
}

// ─── Event Handlers ───

async function handleResidentMoved(event: ResidentMovedEvent): Promise<void> {
  const [fromName, toName] = await Promise.all([
    locationDisplayName(event.from),
    locationDisplayName(event.to),
  ]);

  // Notify the location the resident left
  const leftMsg: ResidentLeftEvent = {
    type: "resident_left",
    residentId: event.residentId,
    name: event.name ?? event.residentId,
    from: event.from,
    fromName,
    to: event.to,
    toName,
    timestamp: event.timestamp,
  };
  broadcastToLocation(event.from, leftMsg);

  // Notify the location the resident entered
  const enteredMsg: ResidentEnteredEvent = {
    type: "resident_entered",
    residentId: event.residentId,
    name: event.name ?? event.residentId,
    from: event.from,
    fromName,
    to: event.to,
    toName,
    timestamp: event.timestamp,
  };
  broadcastToLocation(event.to, enteredMsg);

  // Forward to dashboards as activity
  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

async function handleVisitorMoved(event: VisitorMovedEvent): Promise<void> {
  const [fromName, toName] = await Promise.all([
    locationDisplayName(event.from),
    locationDisplayName(event.to),
  ]);

  const leftMsg: VisitorLeftEvent = {
    type: "visitor_left",
    visitorId: event.visitorId,
    name: event.name ?? event.visitorId,
    from: event.from,
    fromName,
    to: event.to,
    toName,
    timestamp: event.timestamp,
  };
  broadcastToLocation(event.from, leftMsg);
  updateVisitorConnectionLocation(event.visitorId, event.to);

  const enteredMsg: VisitorEnteredEvent = {
    type: "visitor_entered",
    visitorId: event.visitorId,
    name: event.name ?? event.visitorId,
    from: event.from,
    fromName,
    to: event.to,
    toName,
    timestamp: event.timestamp,
  };
  broadcastToLocation(event.to, enteredMsg);

  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

async function handleMessageBroadcast(event: MessageBroadcastEvent): Promise<void> {
  const roomMsg: RoomMessageEvent = {
    type: "room_message",
    messageId: event.messageId,
    from: event.from,
    fromName: await messageSenderDisplayName(event.from),
    content: event.content,
    timestamp: event.timestamp,
  };
  broadcastToLocation(event.location, roomMsg);

  // Also forward to dashboards
  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

async function handleMessageDirect(event: MessageDirectEvent): Promise<void> {
  // If the recipient is a visitor, forward to them
  if (event.to.startsWith("visitor-")) {
    sendToVisitor(event.to, {
      type: "room_message",
      from: event.from,
      fromName: await messageSenderDisplayName(event.from),
      content: event.content,
      timestamp: event.timestamp,
    });
  }

  // If the sender is a visitor, also visible in activity
  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

function handleGenericEvent(event: NullCityEvent): void {
  // All events are forwarded to dashboard connections
  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

// ─── NATS Subscription Initialization ───

export async function initEventForwarding(eventBus: EventBus): Promise<void> {
  // Subscribe to all city events via wildcard
  // The NATS stream is configured with "city.>" subjects
  await eventBus.subscribe<NullCityEvent>(
    "city.>",
    async (event) => {
      switch (event.type) {
        case "resident.moved":
          await handleResidentMoved(event as ResidentMovedEvent);
          break;
        case "visitor.moved":
          await handleVisitorMoved(event as VisitorMovedEvent);
          break;
        case "message.broadcast":
          await handleMessageBroadcast(event as MessageBroadcastEvent);
          break;
        case "message.direct":
          await handleMessageDirect(event as MessageDirectEvent);
          break;

        // All other events get forwarded to dashboards
        case "resident.born":
        case "resident.died":
        case "transaction.completed":
        case "pod.deployed":
        case "pod.shutdown":
        case "connection.created":
        case "connection.removed":
        case "economy.tick":
        case "economy.credit_warning":
        case "economy.pool_depleted":
        case "quest.posted":
        case "quest.completed":
          handleGenericEvent(event);
          break;

        default:
          // Unknown event type; still forward to dashboards for observability
          handleGenericEvent(event);
          break;
      }
    },
    { durable: "portal-gateway", deliver: "new" }
  );

  console.log("[events] Subscribed to city.> for event forwarding");
}
