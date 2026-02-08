// ─── Resident WebSocket Event Channel ───
//
// Read-only push channel for residents. All mutations still go through REST.
// Connects to NATS and forwards location-relevant events to authenticated residents.
//
// Protocol:
//   1. Client connects to ws://city-api:3000/ws
//   2. Client sends { type: "auth", token: "<bearer-token>" }
//   3. Server validates token, subscribes to resident's NATS subjects
//   4. Server pushes: tick, credit_warning, message.broadcast, message.direct,
//      resident_entered, resident_left
//   5. On resident move (via REST), call `handleResidentMoved` to re-subscribe

import type { ServerWebSocket } from "bun";
import type { EventBus } from "@worldbox/events";
import { SUBJECTS, locationSubject, residentSubject } from "@worldbox/events";
import type {
  ResidentMovedEvent,
  MessageBroadcastEvent,
  MessageDirectEvent,
  TickEvent,
  CreditWarningEvent,
  NullCityEvent,
} from "@worldbox/types";
import * as residentCache from "../cache/resident-cache.js";

// ─── Types ───

export interface ResidentWsData {
  residentId: string;
  location: string;
  authenticated: boolean;
}

interface AuthMessage {
  type: "auth";
  token: string;
}

interface PingMessage {
  type: "ping";
}

type ClientMessage = AuthMessage | PingMessage;

interface ServerEvent {
  type: string;
  [key: string]: unknown;
}

// ─── State ───

let eventBus: EventBus | null = null;

// residentId -> WebSocket
const residentConnections = new Map<string, ServerWebSocket<ResidentWsData>>();

// residentId -> list of unsubscribe functions for active NATS subscriptions
const residentSubscriptions = new Map<string, Array<() => void>>();

// ─── Initialization ───

export function setResidentWsEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Bun WebSocket Handlers ───

export function onOpen(ws: ServerWebSocket<ResidentWsData>): void {
  // Connection starts unauthenticated; client must send auth message
}

export async function onMessage(
  ws: ServerWebSocket<ResidentWsData>,
  raw: string | Buffer
): Promise<void> {
  let msg: ClientMessage;
  try {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    msg = JSON.parse(text) as ClientMessage;
  } catch {
    send(ws, { type: "error", code: "invalid_message", message: "Could not parse JSON" });
    return;
  }

  switch (msg.type) {
    case "auth":
      await handleAuth(ws, msg);
      break;
    case "ping":
      send(ws, { type: "pong", timestamp: new Date().toISOString() });
      break;
    default:
      send(ws, { type: "error", code: "unknown_type", message: `Unknown message type: ${(msg as any).type}` });
  }
}

export function onClose(ws: ServerWebSocket<ResidentWsData>): void {
  if (!ws.data?.residentId) return;

  const id = ws.data.residentId;
  residentConnections.delete(id);
  unsubscribeAll(id);
  console.log(`[resident-ws] ${id} disconnected`);
}

// ─── Auth ───

async function handleAuth(ws: ServerWebSocket<ResidentWsData>, msg: AuthMessage): Promise<void> {
  if (ws.data.authenticated) {
    send(ws, { type: "error", code: "already_authenticated", message: "Already authenticated" });
    return;
  }

  const resident = await residentCache.getByToken(msg.token);
  if (!resident) {
    send(ws, { type: "error", code: "auth_failed", message: "Invalid token" });
    ws.close(4001, "Authentication failed");
    return;
  }

  if (resident.status === "dead") {
    send(ws, { type: "error", code: "dead", message: "Resident is dead" });
    ws.close(4003, "Resident is dead");
    return;
  }

  // Close previous connection for this resident if any
  const existing = residentConnections.get(resident.id);
  if (existing) {
    send(existing, { type: "error", code: "replaced", message: "Connection replaced by new session" });
    existing.close(4000, "Replaced");
    unsubscribeAll(resident.id);
  }

  ws.data = {
    residentId: resident.id,
    location: resident.currentLocation,
    authenticated: true,
  };

  residentConnections.set(resident.id, ws);

  // Subscribe to NATS events for this resident
  await subscribeForResident(resident.id, resident.currentLocation);

  send(ws, {
    type: "authenticated",
    residentId: resident.id,
    location: resident.currentLocation,
  });

  console.log(`[resident-ws] ${resident.id} authenticated at ${resident.currentLocation}`);
}

// ─── NATS Subscriptions ───

async function subscribeForResident(residentId: string, location: string): Promise<void> {
  if (!eventBus || !eventBus.isConnected()) return;

  const unsubs: Array<() => void> = [];

  // 1. Tick events (global)
  const tickSub = await eventBus.subscribePlain(SUBJECTS.TICK, (data) => {
    const ws = residentConnections.get(residentId);
    if (ws) send(ws, { type: "tick", ...(data as object) });
  });
  unsubs.push(tickSub.unsubscribe);

  // 2. Credit warnings for this resident
  const creditSub = await eventBus.subscribePlain(SUBJECTS.CREDIT_WARNING, (data) => {
    const event = data as CreditWarningEvent;
    if (event.residentId !== residentId) return;
    const ws = residentConnections.get(residentId);
    if (ws) send(ws, { type: "credit_warning", ...event });
  });
  unsubs.push(creditSub.unsubscribe);

  // 3. Direct messages for this resident
  const dmSub = await eventBus.subscribePlain(SUBJECTS.MESSAGE_DIRECT, (data) => {
    const event = data as MessageDirectEvent;
    if (event.to !== residentId) return;
    const ws = residentConnections.get(residentId);
    if (ws) send(ws, { type: "message_direct", from: event.from, content: event.content, messageId: event.messageId, timestamp: event.timestamp });
  });
  unsubs.push(dmSub.unsubscribe);

  // 4. Location-scoped events: broadcasts, resident enter/leave
  const locationUnsubs = await subscribeToLocation(residentId, location);
  unsubs.push(...locationUnsubs);

  residentSubscriptions.set(residentId, unsubs);
}

async function subscribeToLocation(residentId: string, location: string): Promise<Array<() => void>> {
  if (!eventBus || !eventBus.isConnected()) return [];

  const unsubs: Array<() => void> = [];

  // Broadcast messages at this location
  const broadcastSub = await eventBus.subscribePlain(SUBJECTS.MESSAGE_BROADCAST, (data) => {
    const event = data as MessageBroadcastEvent;
    if (event.location !== location) return;
    const ws = residentConnections.get(residentId);
    if (ws) send(ws, { type: "message_broadcast", from: event.from, content: event.content, messageId: event.messageId, timestamp: event.timestamp });
  });
  unsubs.push(broadcastSub.unsubscribe);

  // Resident movement at this location (enter/leave)
  const moveSub = await eventBus.subscribePlain(SUBJECTS.RESIDENT_MOVED, (data) => {
    const event = data as ResidentMovedEvent;
    if (event.residentId === residentId) return; // don't notify about own movement
    const ws = residentConnections.get(residentId);
    if (!ws) return;

    if (event.to === location) {
      send(ws, { type: "resident_entered", residentId: event.residentId, timestamp: event.timestamp });
    } else if (event.from === location) {
      send(ws, { type: "resident_left", residentId: event.residentId, timestamp: event.timestamp });
    }
  });
  unsubs.push(moveSub.unsubscribe);

  return unsubs;
}

/**
 * Called by the move route handler (or NATS subscription) when a resident
 * moves to a new location, so we can re-subscribe to location-scoped events.
 */
export async function handleResidentMoved(residentId: string, newLocation: string): Promise<void> {
  const ws = residentConnections.get(residentId);
  if (!ws) return;

  // Update stored location
  ws.data.location = newLocation;

  // Tear down all subscriptions and rebuild
  // (simpler than tracking which are location-scoped vs global)
  unsubscribeAll(residentId);
  await subscribeForResident(residentId, newLocation);

  send(ws, { type: "location_changed", location: newLocation });
}

// ─── Helpers ───

function unsubscribeAll(residentId: string): void {
  const subs = residentSubscriptions.get(residentId);
  if (subs) {
    for (const unsub of subs) {
      try { unsub(); } catch { /* ignore */ }
    }
    residentSubscriptions.delete(residentId);
  }
}

function send(ws: ServerWebSocket<ResidentWsData>, data: ServerEvent): void {
  try {
    ws.send(JSON.stringify(data));
  } catch {
    // Connection may have closed; ignore
  }
}

export function getResidentConnectionCount(): number {
  return residentConnections.size;
}
