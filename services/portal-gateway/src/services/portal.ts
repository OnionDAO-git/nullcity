// ─── Portal Station Registry & Management ───
//
// Portal stations are physical installations (OnionDAO) that map to Null City
// locations. Each station has a display, camera, microphone, and printer.

import type { ServerWebSocket } from "bun";

export interface PortalStation {
  id: string;
  name: string;
  locationId: string; // Null City location this portal maps to
  description: string;
  capabilities: PortalCapability[];
  status: PortalStatus;
  apiKey: string;
  connectedAt: string | null;
  registeredAt: string;
  lastHeartbeat: string | null;
  metadata: Record<string, string>;
}

export type PortalCapability = "display" | "camera" | "microphone" | "printer";
export type PortalStatus = "online" | "offline" | "maintenance";

export interface PortalRegistration {
  name: string;
  locationId: string;
  description?: string;
  capabilities?: PortalCapability[];
  metadata?: Record<string, string>;
}

export interface ConnectedPortal {
  station: PortalStation;
  ws: ServerWebSocket<PortalSessionData>;
  subscribedLocations: Set<string>;
}

export interface PortalSessionData {
  portalId: string;
  type: "portal" | "dashboard" | "visitor";
  visitorId?: string;
  currentLocation?: string;
  authenticatedAt: string;
}

// In-memory registry for portal stations.
// In production, this would be backed by the database.
const portalRegistry = new Map<string, PortalStation>();
const connectedPortals = new Map<string, ConnectedPortal>();

// Rate limiting for print requests: portalId -> timestamps[]
const printRateLimit = new Map<string, number[]>();
const PRINT_RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const PRINT_RATE_LIMIT_MAX = 5; // max 5 prints per minute

export function registerPortal(registration: PortalRegistration): PortalStation {
  const id = `portal-${crypto.randomUUID().slice(0, 8)}`;
  const apiKey = `pk_${crypto.randomUUID().replace(/-/g, "")}`;

  const station: PortalStation = {
    id,
    name: registration.name,
    locationId: registration.locationId,
    description: registration.description ?? "",
    capabilities: registration.capabilities ?? ["display", "camera", "microphone", "printer"],
    status: "offline",
    apiKey,
    connectedAt: null,
    registeredAt: new Date().toISOString(),
    lastHeartbeat: null,
    metadata: registration.metadata ?? {},
  };

  portalRegistry.set(id, station);
  console.log(`[portal] Registered portal "${station.name}" (${id}) -> ${station.locationId}`);
  return station;
}

export function getPortal(id: string): PortalStation | undefined {
  return portalRegistry.get(id);
}

export function getPortalByApiKey(apiKey: string): PortalStation | undefined {
  for (const station of portalRegistry.values()) {
    if (station.apiKey === apiKey) return station;
  }
  return undefined;
}

export function listPortals(opts?: { status?: PortalStatus }): PortalStation[] {
  const all = Array.from(portalRegistry.values());
  if (opts?.status) {
    return all.filter((p) => p.status === opts.status);
  }
  return all;
}

export function setPortalOnline(
  id: string,
  ws: ServerWebSocket<PortalSessionData>
): ConnectedPortal | null {
  const station = portalRegistry.get(id);
  if (!station) return null;

  station.status = "online";
  station.connectedAt = new Date().toISOString();
  station.lastHeartbeat = new Date().toISOString();

  const connected: ConnectedPortal = {
    station,
    ws,
    subscribedLocations: new Set([station.locationId]),
  };

  connectedPortals.set(id, connected);
  console.log(`[portal] Portal "${station.name}" (${id}) is now online`);
  return connected;
}

export function setPortalOffline(id: string): void {
  const station = portalRegistry.get(id);
  if (station) {
    station.status = "offline";
    station.connectedAt = null;
  }
  connectedPortals.delete(id);
  console.log(`[portal] Portal ${id} is now offline`);
}

export function getConnectedPortal(id: string): ConnectedPortal | undefined {
  return connectedPortals.get(id);
}

export function getConnectedPortals(): ConnectedPortal[] {
  return Array.from(connectedPortals.values());
}

export function getPortalsAtLocation(locationId: string): ConnectedPortal[] {
  return Array.from(connectedPortals.values()).filter(
    (p) => p.station.locationId === locationId || p.subscribedLocations.has(locationId)
  );
}

export function updateHeartbeat(id: string): void {
  const station = portalRegistry.get(id);
  if (station) {
    station.lastHeartbeat = new Date().toISOString();
  }
}

export function checkPrintRateLimit(portalId: string): boolean {
  const now = Date.now();
  const timestamps = printRateLimit.get(portalId) ?? [];

  // Remove expired timestamps
  const valid = timestamps.filter((t) => now - t < PRINT_RATE_LIMIT_WINDOW_MS);

  if (valid.length >= PRINT_RATE_LIMIT_MAX) {
    return false; // rate limited
  }

  valid.push(now);
  printRateLimit.set(portalId, valid);
  return true;
}

// ─── Dashboard WebSocket Connections ───

const dashboardConnections = new Set<ServerWebSocket<PortalSessionData>>();

export function addDashboardConnection(ws: ServerWebSocket<PortalSessionData>): void {
  dashboardConnections.add(ws);
}

export function removeDashboardConnection(ws: ServerWebSocket<PortalSessionData>): void {
  dashboardConnections.delete(ws);
}

export function getDashboardConnections(): Set<ServerWebSocket<PortalSessionData>> {
  return dashboardConnections;
}

// ─── Visitor WebSocket Connections ───

const visitorConnections = new Map<string, ServerWebSocket<PortalSessionData>>();

export function addVisitorConnection(
  visitorId: string,
  ws: ServerWebSocket<PortalSessionData>,
  currentLocation?: string
): void {
  if (currentLocation) {
    ws.data.currentLocation = currentLocation;
  }
  visitorConnections.set(visitorId, ws);
}

export function removeVisitorConnection(visitorId: string): void {
  visitorConnections.delete(visitorId);
}

export function getVisitorConnection(
  visitorId: string
): ServerWebSocket<PortalSessionData> | undefined {
  return visitorConnections.get(visitorId);
}

export function getVisitorConnectionsAtLocation(
  locationId: string
): ServerWebSocket<PortalSessionData>[] {
  return Array.from(visitorConnections.values()).filter(
    (ws) => ws.data.type === "visitor" && ws.data.currentLocation === locationId
  );
}

export function updateVisitorConnectionLocation(
  visitorId: string,
  locationId: string
): void {
  const ws = visitorConnections.get(visitorId);
  if (ws) {
    ws.data.currentLocation = locationId;
  }
}
