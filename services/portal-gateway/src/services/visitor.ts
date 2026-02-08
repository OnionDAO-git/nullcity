// ─── Visitor-Resident Messaging Service ───
//
// Handles the bridge between visitors (via portal stations or direct connection)
// and Null City residents. Visitors register via username/password, then can DM residents or
// broadcast through portal stations.
//
// All data is now persisted in the `visitors` database table.

import { db } from "@worldbox/db";
import { residents, directMessages, visitors } from "@worldbox/db";
import { eq, desc, or, and } from "drizzle-orm";

export interface VisitorProfile {
  id: string;
  displayName: string;
  username: string;
  apiToken: string;
  role: "user" | "moderator" | "admin";
  soulTokens: number;
  currentLocation: string;
  registeredAt: string;
}

export interface VisitorRegistration {
  displayName: string;
  username: string;
  password: string;
}

export async function registerVisitor(registration: VisitorRegistration): Promise<VisitorProfile> {
  // Check for existing registration with same username
  const [existing] = await db
    .select()
    .from(visitors)
    .where(eq(visitors.username, registration.username))
    .limit(1);

  if (existing) {
    // Verify password
    const valid = await Bun.password.verify(registration.password, existing.passwordHash);
    if (!valid) {
      throw new Error("Invalid password for existing username");
    }

    return {
      id: existing.id,
      displayName: existing.displayName,
      username: existing.username,
      apiToken: existing.apiToken,
      role: existing.role as "user" | "moderator" | "admin",
      soulTokens: existing.soulTokens,
      currentLocation: existing.currentLocation,
      registeredAt: existing.registeredAt.toISOString(),
    };
  }

  const id = `visitor-${crypto.randomUUID().slice(0, 8)}`;
  const apiToken = `vt_${crypto.randomUUID().replace(/-/g, "")}`;
  const passwordHash = await Bun.password.hash(registration.password);

  const [inserted] = await db
    .insert(visitors)
    .values({
      id,
      displayName: registration.displayName,
      username: registration.username,
      passwordHash,
      apiToken,
    })
    .returning();

  console.log(`[visitor] Registered visitor "${inserted.displayName}" (${inserted.id})`);

  return {
    id: inserted.id,
    displayName: inserted.displayName,
    username: inserted.username,
    apiToken: inserted.apiToken,
    role: inserted.role as "user" | "moderator" | "admin",
    soulTokens: inserted.soulTokens,
    currentLocation: inserted.currentLocation,
    registeredAt: inserted.registeredAt.toISOString(),
  };
}

export async function getVisitorByToken(token: string): Promise<VisitorProfile | undefined> {
  const [row] = await db
    .select()
    .from(visitors)
    .where(eq(visitors.apiToken, token))
    .limit(1);

  if (!row) return undefined;

  return {
    id: row.id,
    displayName: row.displayName,
    username: row.username,
    apiToken: row.apiToken,
    role: row.role as "user" | "moderator" | "admin",
    soulTokens: row.soulTokens,
    currentLocation: row.currentLocation,
    registeredAt: row.registeredAt.toISOString(),
  };
}

export async function getVisitor(id: string): Promise<VisitorProfile | undefined> {
  const [row] = await db
    .select()
    .from(visitors)
    .where(eq(visitors.id, id))
    .limit(1);

  if (!row) return undefined;

  return {
    id: row.id,
    displayName: row.displayName,
    username: row.username,
    apiToken: row.apiToken,
    role: row.role as "user" | "moderator" | "admin",
    soulTokens: row.soulTokens,
    currentLocation: row.currentLocation,
    registeredAt: row.registeredAt.toISOString(),
  };
}

export async function updateVisitorLocation(
  visitorId: string,
  newLocation: string
): Promise<void> {
  await db
    .update(visitors)
    .set({ currentLocation: newLocation })
    .where(eq(visitors.id, visitorId));
}

export async function getVisitorsAtLocation(
  location: string
): Promise<Array<{ id: string; displayName: string }>> {
  const rows = await db
    .select({ id: visitors.id, displayName: visitors.displayName })
    .from(visitors)
    .where(eq(visitors.currentLocation, location));

  return rows;
}

export async function sendMessageToResident(
  fromVisitorId: string,
  toResidentId: string,
  content: string
): Promise<{ messageId: string; timestamp: string }> {
  // Verify resident exists
  const [resident] = await db
    .select({ id: residents.id, status: residents.status })
    .from(residents)
    .where(eq(residents.id, toResidentId))
    .limit(1);

  if (!resident) {
    throw new Error(`Resident "${toResidentId}" not found`);
  }

  if (resident.status !== "alive") {
    throw new Error(`Resident "${toResidentId}" is not alive`);
  }

  const messageId = `dm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date().toISOString();

  await db.insert(directMessages).values({
    id: messageId,
    fromId: fromVisitorId,
    toId: toResidentId,
    content,
    contentType: "text",
    read: false,
    timestamp: new Date(timestamp),
  });

  return { messageId, timestamp };
}

export async function getVisitorMessages(
  visitorId: string,
  opts?: { limit?: number; offset?: number }
): Promise<{
  messages: Array<{
    id: string;
    from: string;
    to: string;
    content: string;
    contentType: string;
    read: boolean;
    timestamp: string;
  }>;
}> {
  const limit = opts?.limit ?? 50;
  const offset = opts?.offset ?? 0;

  const rows = await db
    .select()
    .from(directMessages)
    .where(or(eq(directMessages.fromId, visitorId), eq(directMessages.toId, visitorId)))
    .orderBy(desc(directMessages.timestamp))
    .limit(limit)
    .offset(offset);

  return {
    messages: rows.map((r) => ({
      id: r.id,
      from: r.fromId,
      to: r.toId,
      content: r.content,
      contentType: r.contentType,
      read: r.read,
      timestamp: r.timestamp.toISOString(),
    })),
  };
}

export async function getVisitorQuests(
  visitorId: string
): Promise<{
  quests: Array<{
    id: string;
    poster: string;
    title: string;
    description: string;
    reward: number;
    status: string;
    claimant: string | null;
    location: string;
    createdAt: string;
  }>;
}> {
  // Import quests table
  const { quests } = await import("@worldbox/db");

  const rows = await db
    .select()
    .from(quests)
    .where(or(eq(quests.poster, visitorId), eq(quests.claimant, visitorId)))
    .orderBy(desc(quests.createdAt));

  return {
    quests: rows.map((r) => ({
      id: r.id,
      poster: r.poster,
      title: r.title,
      description: r.description,
      reward: r.reward,
      status: r.status,
      claimant: r.claimant,
      location: r.location,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
