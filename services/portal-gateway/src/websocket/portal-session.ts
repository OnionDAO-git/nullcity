// ─── Per-Portal-Station Session Management ───
//
// Manages the lifecycle of a portal station's WebSocket session: authentication,
// location binding, message routing, heartbeat, and cleanup.

import type { ServerWebSocket } from "bun";
import type { NullCityEvent } from "@worldbox/types";
import {
  type PortalSessionData,
  setPortalOnline,
  setPortalOffline,
  getConnectedPortal,
  updateHeartbeat,
  getPortalByApiKey,
  checkPrintRateLimit,
  addDashboardConnection,
  removeDashboardConnection,
  addVisitorConnection,
  removeVisitorConnection,
} from "../services/portal.js";
import { getVisitorByToken, sendMessageToResident } from "../services/visitor.js";
import { broadcastToLocation, broadcastToDashboards } from "./events.js";

// ─── WebSocket Message Types (Client -> Server) ───

export interface PortalConnectMessage {
  type: "portal_connect";
  portalId: string;
  apiKey: string;
}

export interface VisitorAuthMessage {
  type: "visitor_auth";
  token: string;
}

export interface DashboardConnectMessage {
  type: "dashboard_connect";
  apiKey?: string;
}

export interface VisitorMessagePayload {
  type: "visitor_message";
  to: string; // residentId
  content: string;
}

export interface PortalBroadcastMessage {
  type: "portal_broadcast";
  content: string;
}

export interface CameraFeedMessage {
  type: "camera_feed";
  image: string; // base64 encoded
}

export interface HeartbeatMessage {
  type: "heartbeat";
}

export type ClientMessage =
  | PortalConnectMessage
  | VisitorAuthMessage
  | DashboardConnectMessage
  | VisitorMessagePayload
  | PortalBroadcastMessage
  | CameraFeedMessage
  | HeartbeatMessage;

// ─── WebSocket Message Types (Server -> Client) ───

export interface RoomMessageEvent {
  type: "room_message";
  messageId?: string;
  from: string;
  fromName?: string;
  content: string;
  timestamp: string;
}

export interface ResidentEnteredEvent {
  type: "resident_entered";
  residentId: string;
  name: string;
  from?: string;
  fromName?: string;
  to?: string;
  toName?: string;
  timestamp?: string;
}

export interface ResidentLeftEvent {
  type: "resident_left";
  residentId: string;
  name: string;
  from?: string;
  fromName?: string;
  to?: string;
  toName?: string;
  timestamp?: string;
}

export interface VisitorEnteredEvent {
  type: "visitor_entered";
  visitorId: string;
  name: string;
  from?: string;
  fromName?: string;
  to?: string;
  toName?: string;
  timestamp?: string;
}

export interface VisitorLeftEvent {
  type: "visitor_left";
  visitorId: string;
  name: string;
  from?: string;
  fromName?: string;
  to?: string;
  toName?: string;
  timestamp?: string;
}

export interface PrintRequestEvent {
  type: "print_request";
  residentId: string;
  content: string;
  printType: "text" | "image";
}

export interface ActivityUpdateEvent {
  type: "activity_update";
  event: NullCityEvent;
}

export interface ErrorEvent {
  type: "error";
  message: string;
  code: string;
}

export interface AuthenticatedEvent {
  type: "authenticated";
  sessionType: "portal" | "dashboard" | "visitor";
  portalId?: string;
  visitorId?: string;
}

export type ServerMessage =
  | RoomMessageEvent
  | ResidentEnteredEvent
  | ResidentLeftEvent
  | VisitorEnteredEvent
  | VisitorLeftEvent
  | PrintRequestEvent
  | ActivityUpdateEvent
  | ErrorEvent
  | AuthenticatedEvent;

// ─── Session Handler ───

export function handleSessionMessage(
  ws: ServerWebSocket<PortalSessionData>,
  raw: string | Buffer
): void {
  let message: ClientMessage;

  try {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    message = JSON.parse(text) as ClientMessage;
  } catch {
    sendError(ws, "invalid_message", "Could not parse message as JSON");
    return;
  }

  switch (message.type) {
    case "portal_connect":
      handlePortalConnect(ws, message);
      break;
    case "dashboard_connect":
      handleDashboardConnect(ws, message);
      break;
    case "visitor_auth":
      handleVisitorAuth(ws, message);
      break;
    case "visitor_message":
      handleVisitorMessage(ws, message);
      break;
    case "portal_broadcast":
      handlePortalBroadcast(ws, message);
      break;
    case "camera_feed":
      handleCameraFeed(ws, message);
      break;
    case "heartbeat":
      handleHeartbeat(ws);
      break;
    default:
      sendError(ws, "unknown_type", `Unknown message type: ${(message as any).type}`);
  }
}

function handlePortalConnect(
  ws: ServerWebSocket<PortalSessionData>,
  msg: PortalConnectMessage
): void {
  const station = getPortalByApiKey(msg.apiKey);
  if (!station || station.id !== msg.portalId) {
    sendError(ws, "auth_failed", "Invalid portal ID or API key");
    return;
  }

  // Bind this WebSocket to the portal
  ws.data = {
    portalId: station.id,
    type: "portal",
    authenticatedAt: new Date().toISOString(),
  };

  setPortalOnline(station.id, ws);

  const response: AuthenticatedEvent = {
    type: "authenticated",
    sessionType: "portal",
    portalId: station.id,
  };
  ws.send(JSON.stringify(response));

  console.log(
    `[ws] Portal "${station.name}" (${station.id}) authenticated, bound to ${station.locationId}`
  );
}

function handleDashboardConnect(
  ws: ServerWebSocket<PortalSessionData>,
  msg: DashboardConnectMessage
): void {
  // Dashboard connections receive all city-wide events.
  // Optionally, require an API key for production.
  ws.data = {
    portalId: "dashboard",
    type: "dashboard",
    authenticatedAt: new Date().toISOString(),
  };

  addDashboardConnection(ws);

  const response: AuthenticatedEvent = {
    type: "authenticated",
    sessionType: "dashboard",
  };
  ws.send(JSON.stringify(response));

  console.log("[ws] Dashboard client connected");
}

async function handleVisitorAuth(ws: ServerWebSocket<PortalSessionData>, msg: VisitorAuthMessage): Promise<void> {
  const visitor = await getVisitorByToken(msg.token);
  if (!visitor) {
    sendError(ws, "auth_failed", "Invalid visitor token");
    return;
  }

  ws.data = {
    portalId: `visitor-${visitor.id}`,
    type: "visitor",
    visitorId: visitor.id,
    currentLocation: visitor.currentLocation,
    authenticatedAt: new Date().toISOString(),
  };

  addVisitorConnection(visitor.id, ws, visitor.currentLocation);

  const response: AuthenticatedEvent = {
    type: "authenticated",
    sessionType: "visitor",
    visitorId: visitor.id,
  };
  ws.send(JSON.stringify(response));

  console.log(`[ws] Visitor "${visitor.displayName}" (${visitor.id}) authenticated`);
}

async function handleVisitorMessage(
  ws: ServerWebSocket<PortalSessionData>,
  msg: VisitorMessagePayload
): Promise<void> {
  if (ws.data.type !== "visitor" || !ws.data.visitorId) {
    sendError(ws, "not_authenticated", "Must authenticate as visitor first");
    return;
  }

  try {
    const result = await sendMessageToResident(ws.data.visitorId, msg.to, msg.content);
    ws.send(
      JSON.stringify({
        type: "message_sent",
        messageId: result.messageId,
        timestamp: result.timestamp,
      })
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Failed to send message";
    sendError(ws, "message_failed", errorMsg);
  }
}

function handlePortalBroadcast(
  ws: ServerWebSocket<PortalSessionData>,
  msg: PortalBroadcastMessage
): void {
  if (ws.data.type !== "portal") {
    sendError(ws, "not_portal", "Only portal stations can broadcast");
    return;
  }

  const portal = getConnectedPortal(ws.data.portalId);
  if (!portal) {
    sendError(ws, "not_connected", "Portal not connected");
    return;
  }

  const roomMessage: RoomMessageEvent = {
    type: "room_message",
    messageId: `portal-${Date.now()}`,
    from: `[Portal: ${portal.station.name}]`,
    content: msg.content,
    timestamp: new Date().toISOString(),
  };

  // Broadcast to all clients watching this portal's location
  broadcastToLocation(portal.station.locationId, roomMessage);

  console.log(
    `[ws] Portal "${portal.station.name}" broadcast to ${portal.station.locationId}: ${msg.content.slice(0, 80)}`
  );
}

function handleCameraFeed(
  ws: ServerWebSocket<PortalSessionData>,
  msg: CameraFeedMessage
): void {
  if (ws.data.type !== "portal") {
    sendError(ws, "not_portal", "Only portal stations can send camera feeds");
    return;
  }

  const portal = getConnectedPortal(ws.data.portalId);
  if (!portal) {
    sendError(ws, "not_connected", "Portal not connected");
    return;
  }

  // Camera feeds are forwarded to the dashboard for observation and to
  // any resident perception systems subscribed to this location.
  broadcastToDashboards({
    type: "activity_update",
    event: {
      type: "message.broadcast",
      messageId: `camera-${Date.now()}`,
      from: portal.station.id,
      location: portal.station.locationId,
      content: `[Camera Feed from ${portal.station.name}]`,
      timestamp: new Date().toISOString(),
    },
  });

  console.log(
    `[ws] Camera feed received from portal "${portal.station.name}" (${msg.image.length} bytes)`
  );
}

function handleHeartbeat(ws: ServerWebSocket<PortalSessionData>): void {
  if (ws.data.type === "portal" && ws.data.portalId) {
    updateHeartbeat(ws.data.portalId);
  }
  ws.send(JSON.stringify({ type: "heartbeat_ack", timestamp: new Date().toISOString() }));
}

export function handleSessionClose(ws: ServerWebSocket<PortalSessionData>): void {
  if (!ws.data) return;

  switch (ws.data.type) {
    case "portal":
      setPortalOffline(ws.data.portalId);
      console.log(`[ws] Portal ${ws.data.portalId} disconnected`);
      break;
    case "dashboard":
      removeDashboardConnection(ws);
      console.log("[ws] Dashboard client disconnected");
      break;
    case "visitor":
      if (ws.data.visitorId) {
        removeVisitorConnection(ws.data.visitorId);
        console.log(`[ws] Visitor ${ws.data.visitorId} disconnected`);
      }
      break;
  }
}

function sendError(ws: ServerWebSocket<PortalSessionData>, code: string, message: string): void {
  const error: ErrorEvent = { type: "error", code, message };
  ws.send(JSON.stringify(error));
}
