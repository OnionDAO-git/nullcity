// ─── Human-Agent Messaging Service ───
//
// Handles the bridge between humans (via portal stations or direct connection)
// and Null City agents. Humans register via OAuth, then can DM agents or
// broadcast through portal stations.
//
// All data is now persisted in the `humans` database table.

import { db } from "@worldbox/db";
import { agents, directMessages, humans } from "@worldbox/db";
import { eq, desc, or, and } from "drizzle-orm";

export interface HumanProfile {
  id: string;
  displayName: string;
  authProvider: string;
  authProviderId: string;
  apiToken: string;
  role: "user" | "moderator" | "admin";
  soulTokens: number;
  currentLocation: string;
  registeredAt: string;
}

export interface HumanRegistration {
  displayName: string;
  authProvider: string;
  authProviderId: string;
}

export async function registerHuman(registration: HumanRegistration): Promise<HumanProfile> {
  // Check for existing registration with same auth provider + ID
  const [existing] = await db
    .select()
    .from(humans)
    .where(
      and(
        eq(humans.authProvider, registration.authProvider),
        eq(humans.authProviderId, registration.authProviderId)
      )
    )
    .limit(1);

  if (existing) {
    return {
      id: existing.id,
      displayName: existing.displayName,
      authProvider: existing.authProvider,
      authProviderId: existing.authProviderId,
      apiToken: existing.apiToken,
      role: existing.role as "user" | "moderator" | "admin",
      soulTokens: existing.soulTokens,
      currentLocation: existing.currentLocation,
      registeredAt: existing.registeredAt.toISOString(),
    };
  }

  const id = `human-${crypto.randomUUID().slice(0, 8)}`;
  const apiToken = `ht_${crypto.randomUUID().replace(/-/g, "")}`;

  const [inserted] = await db
    .insert(humans)
    .values({
      id,
      displayName: registration.displayName,
      authProvider: registration.authProvider,
      authProviderId: registration.authProviderId,
      apiToken,
    })
    .returning();

  console.log(`[human-agent] Registered human "${inserted.displayName}" (${inserted.id})`);

  return {
    id: inserted.id,
    displayName: inserted.displayName,
    authProvider: inserted.authProvider,
    authProviderId: inserted.authProviderId,
    apiToken: inserted.apiToken,
    role: inserted.role as "user" | "moderator" | "admin",
    soulTokens: inserted.soulTokens,
    currentLocation: inserted.currentLocation,
    registeredAt: inserted.registeredAt.toISOString(),
  };
}

export async function getHumanByToken(token: string): Promise<HumanProfile | undefined> {
  const [row] = await db
    .select()
    .from(humans)
    .where(eq(humans.apiToken, token))
    .limit(1);

  if (!row) return undefined;

  return {
    id: row.id,
    displayName: row.displayName,
    authProvider: row.authProvider,
    authProviderId: row.authProviderId,
    apiToken: row.apiToken,
    role: row.role as "user" | "moderator" | "admin",
    soulTokens: row.soulTokens,
    currentLocation: row.currentLocation,
    registeredAt: row.registeredAt.toISOString(),
  };
}

export async function getHuman(id: string): Promise<HumanProfile | undefined> {
  const [row] = await db
    .select()
    .from(humans)
    .where(eq(humans.id, id))
    .limit(1);

  if (!row) return undefined;

  return {
    id: row.id,
    displayName: row.displayName,
    authProvider: row.authProvider,
    authProviderId: row.authProviderId,
    apiToken: row.apiToken,
    role: row.role as "user" | "moderator" | "admin",
    soulTokens: row.soulTokens,
    currentLocation: row.currentLocation,
    registeredAt: row.registeredAt.toISOString(),
  };
}

export async function updateHumanLocation(
  humanId: string,
  newLocation: string
): Promise<void> {
  await db
    .update(humans)
    .set({ currentLocation: newLocation })
    .where(eq(humans.id, humanId));
}

export async function getHumansAtLocation(
  location: string
): Promise<Array<{ id: string; displayName: string }>> {
  const rows = await db
    .select({ id: humans.id, displayName: humans.displayName })
    .from(humans)
    .where(eq(humans.currentLocation, location));

  return rows;
}

export async function sendMessageToAgent(
  fromHumanId: string,
  toAgentId: string,
  content: string
): Promise<{ messageId: string; timestamp: string }> {
  // Verify agent exists
  const [agent] = await db
    .select({ id: agents.id, status: agents.status })
    .from(agents)
    .where(eq(agents.id, toAgentId))
    .limit(1);

  if (!agent) {
    throw new Error(`Agent "${toAgentId}" not found`);
  }

  if (agent.status !== "alive") {
    throw new Error(`Agent "${toAgentId}" is not alive`);
  }

  const messageId = `dm-${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = new Date().toISOString();

  await db.insert(directMessages).values({
    id: messageId,
    fromId: fromHumanId,
    toId: toAgentId,
    content,
    contentType: "text",
    read: false,
    timestamp: new Date(timestamp),
  });

  return { messageId, timestamp };
}

export async function getHumanMessages(
  humanId: string,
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
    .where(or(eq(directMessages.fromId, humanId), eq(directMessages.toId, humanId)))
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

export async function getHumanQuests(
  humanId: string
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
    .where(or(eq(quests.poster, humanId), eq(quests.claimant, humanId)))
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
