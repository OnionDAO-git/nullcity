// ─── NATS Event Subscription -> WebSocket Forwarding ───
//
// Subscribes to Null City events via NATS JetStream and forwards them to
// connected WebSocket clients based on their type and subscribed locations.

import type { EventBus } from "@worldbox/events";
import { SUBJECTS } from "@worldbox/events";
import type {
  NullCityEvent,
  ResidentMovedEvent,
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
  type PortalSessionData,
} from "../services/portal.js";
import type {
  RoomMessageEvent,
  ResidentEnteredEvent,
  ResidentLeftEvent,
  ActivityUpdateEvent,
  ServerMessage,
} from "./portal-session.js";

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

function handleResidentMoved(event: ResidentMovedEvent): void {
  // Notify the location the resident left
  const leftMsg: ResidentLeftEvent = {
    type: "resident_left",
    residentId: event.residentId,
    name: event.residentId, // name lookup would require DB query; use ID as fallback
  };
  broadcastToLocation(event.from, leftMsg);

  // Notify the location the resident entered
  const enteredMsg: ResidentEnteredEvent = {
    type: "resident_entered",
    residentId: event.residentId,
    name: event.residentId,
  };
  broadcastToLocation(event.to, enteredMsg);

  // Forward to dashboards as activity
  broadcastToDashboards({
    type: "activity_update",
    event,
  });
}

function handleMessageBroadcast(event: MessageBroadcastEvent): void {
  const roomMsg: RoomMessageEvent = {
    type: "room_message",
    messageId: event.messageId,
    from: event.from,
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

function handleMessageDirect(event: MessageDirectEvent): void {
  // If the recipient is a visitor, forward to them
  if (event.to.startsWith("visitor-")) {
    sendToVisitor(event.to, {
      type: "room_message",
      from: event.from,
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
    (event) => {
      switch (event.type) {
        case "resident.moved":
          handleResidentMoved(event as ResidentMovedEvent);
          break;
        case "message.broadcast":
          handleMessageBroadcast(event as MessageBroadcastEvent);
          break;
        case "message.direct":
          handleMessageDirect(event as MessageDirectEvent);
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
