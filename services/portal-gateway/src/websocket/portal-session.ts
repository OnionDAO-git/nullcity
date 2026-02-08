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
  addHumanConnection,
  removeHumanConnection,
} from "../services/portal.js";
import { getHumanByToken, sendMessageToAgent } from "../services/human-agent.js";
import { broadcastToLocation, broadcastToDashboards } from "./events.js";

// ─── WebSocket Message Types (Client -> Server) ───

export interface PortalConnectMessage {
  type: "portal_connect";
  portalId: string;
  apiKey: string;
}

export interface HumanAuthMessage {
  type: "human_auth";
  token: string;
}

export interface DashboardConnectMessage {
  type: "dashboard_connect";
  apiKey?: string;
}

export interface HumanMessagePayload {
  type: "human_message";
  to: string; // agentId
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
  | HumanAuthMessage
  | DashboardConnectMessage
  | HumanMessagePayload
  | PortalBroadcastMessage
  | CameraFeedMessage
  | HeartbeatMessage;

// ─── WebSocket Message Types (Server -> Client) ───

export interface RoomMessageEvent {
  type: "room_message";
  from: string;
  content: string;
  timestamp: string;
}

export interface AgentEnteredEvent {
  type: "agent_entered";
  agentId: string;
  name: string;
}

export interface AgentLeftEvent {
  type: "agent_left";
  agentId: string;
  name: string;
}

export interface PrintRequestEvent {
  type: "print_request";
  agentId: string;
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
  sessionType: "portal" | "dashboard" | "human";
  portalId?: string;
  humanId?: string;
}

export type ServerMessage =
  | RoomMessageEvent
  | AgentEnteredEvent
  | AgentLeftEvent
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
    case "human_auth":
      handleHumanAuth(ws, message);
      break;
    case "human_message":
      handleHumanMessage(ws, message);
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

async function handleHumanAuth(ws: ServerWebSocket<PortalSessionData>, msg: HumanAuthMessage): Promise<void> {
  const human = await getHumanByToken(msg.token);
  if (!human) {
    sendError(ws, "auth_failed", "Invalid human token");
    return;
  }

  ws.data = {
    portalId: `human-${human.id}`,
    type: "human",
    humanId: human.id,
    authenticatedAt: new Date().toISOString(),
  };

  addHumanConnection(human.id, ws);

  const response: AuthenticatedEvent = {
    type: "authenticated",
    sessionType: "human",
    humanId: human.id,
  };
  ws.send(JSON.stringify(response));

  console.log(`[ws] Human "${human.displayName}" (${human.id}) authenticated`);
}

async function handleHumanMessage(
  ws: ServerWebSocket<PortalSessionData>,
  msg: HumanMessagePayload
): Promise<void> {
  if (ws.data.type !== "human" || !ws.data.humanId) {
    sendError(ws, "not_authenticated", "Must authenticate as human first");
    return;
  }

  try {
    const result = await sendMessageToAgent(ws.data.humanId, msg.to, msg.content);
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
  // any agent perception systems subscribed to this location.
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
    case "human":
      if (ws.data.humanId) {
        removeHumanConnection(ws.data.humanId);
        console.log(`[ws] Human ${ws.data.humanId} disconnected`);
      }
      break;
  }
}

function sendError(ws: ServerWebSocket<PortalSessionData>, code: string, message: string): void {
  const error: ErrorEvent = { type: "error", code, message };
  ws.send(JSON.stringify(error));
}
