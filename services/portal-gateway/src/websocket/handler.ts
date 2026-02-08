// ─── WebSocket Connection Handler ───
//
// Bun-native WebSocket handlers wired into Bun.serve() in index.ts.
// WebSocket upgrade is handled directly by Bun's server.upgrade() on the /ws
// path before requests reach Hono. Three connection types are supported:
//
//   1. Portal stations  - physical installations that bridge OnionDAO to Null City
//   2. Dashboard observers - real-time city monitoring UI
//   3. Visitors         - direct communication with residents

import type { ServerWebSocket } from "bun";
import {
  handleSessionMessage,
  handleSessionClose,
} from "./portal-session.js";
import type { PortalSessionData } from "../services/portal.js";

// Track all active WebSocket connections
const activeConnections = new Set<ServerWebSocket<PortalSessionData>>();

/**
 * Called when a new WebSocket connection is established.
 * The connection is unauthenticated at this point; the client must send
 * a portal_connect, dashboard_connect, or visitor_auth message to identify itself.
 */
export function onWebSocketOpen(ws: ServerWebSocket<PortalSessionData>): void {
  activeConnections.add(ws);
  console.log(`[ws] New connection (total: ${activeConnections.size})`);
}

/**
 * Called when a message arrives on an established WebSocket connection.
 * Delegates to the session handler for authentication and message routing.
 */
export function onWebSocketMessage(
  ws: ServerWebSocket<PortalSessionData>,
  message: string | Buffer
): void {
  handleSessionMessage(ws, message);
}

/**
 * Called when a WebSocket connection is closed (by either side).
 * Cleans up portal/dashboard/visitor connection state.
 */
export function onWebSocketClose(ws: ServerWebSocket<PortalSessionData>): void {
  activeConnections.delete(ws);
  handleSessionClose(ws);
  console.log(`[ws] Connection closed (total: ${activeConnections.size})`);
}

/**
 * Returns the current number of active WebSocket connections across all types.
 */
export function getActiveConnectionCount(): number {
  return activeConnections.size;
}
