import { sql } from "drizzle-orm";
import type { Database } from "@worldbox/db";
import { toHonchoId, type HonchoReasoningTier } from "./honcho-api.js";

export type HonchoMemoryProvider = "local" | "honcho";

type HonchoEnv = Record<string, string | undefined>;

export interface LocalHonchoPeer {
  id: string;
  workspace_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LocalHonchoSession {
  id: string;
  workspace_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LocalHonchoMessage {
  id: string;
  workspace_id: string;
  session_id: string;
  peer_id: string;
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LocalHonchoMemoryHit extends LocalHonchoMessage {
  score: number;
}

export interface AddLocalHonchoMessageInput {
  peer_id: string;
  content: string;
  metadata?: Record<string, unknown>;
  created_at?: string;
}

export interface LocalHonchoRepository {
  ensureWorkspace(workspaceId: string): Promise<void>;
  upsertPeer(workspaceId: string, peerId: string, metadata: Record<string, unknown>): Promise<LocalHonchoPeer>;
  upsertSession(workspaceId: string, sessionId: string, metadata: Record<string, unknown>): Promise<LocalHonchoSession>;
  listSessions(workspaceId: string): Promise<LocalHonchoSession[]>;
  addSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]>;
  removeSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]>;
  addMessage(message: LocalHonchoMessage): Promise<LocalHonchoMessage>;
  listMessages(workspaceId: string, sessionId: string): Promise<LocalHonchoMessage[]>;
  deleteSession(workspaceId: string, sessionId: string): Promise<void>;
  listPeerMemories(workspaceId: string, peerId: string, limit: number): Promise<LocalHonchoMemoryHit[]>;
  searchPeerMemories(workspaceId: string, peerId: string, query: string, limit: number): Promise<LocalHonchoMemoryHit[]>;
  searchSessionMemories(workspaceId: string, sessionId: string, query: string, limit: number): Promise<LocalHonchoMemoryHit[]>;
}

export function resolveHonchoProvider(env: HonchoEnv = process.env): HonchoMemoryProvider {
  const configured = env.HONCHO_MEMORY_PROVIDER?.trim().toLowerCase();

  if (configured === "local" || configured === "demo") return "local";
  if (configured === "honcho" || configured === "remote") return "honcho";

  return env.HONCHO_API_URL || env.HONCHO_API_KEY ? "honcho" : "local";
}

export function shouldChargeHonchoCredits(
  provider: HonchoMemoryProvider,
  env: HonchoEnv = process.env,
): boolean {
  if (provider === "honcho") return true;
  return env.HONCHO_LOCAL_CHARGING === "1" || env.HONCHO_LOCAL_CHARGING === "true";
}

export class LocalHonchoShim {
  constructor(private readonly repository: LocalHonchoRepository) {}

  async ensureWorkspace(workspaceId: string): Promise<string> {
    const id = toHonchoId(workspaceId);
    await this.repository.ensureWorkspace(id);
    return id;
  }

  async createPeer(
    workspaceId: string,
    name: string,
    metadata: Record<string, unknown> = {},
  ): Promise<LocalHonchoPeer> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return this.repository.upsertPeer(sanitizedWorkspaceId, toHonchoId(name), metadata);
  }

  async createSession(
    workspaceId: string,
    name: string,
    metadata: Record<string, unknown> = {},
  ): Promise<LocalHonchoSession> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return this.repository.upsertSession(sanitizedWorkspaceId, toHonchoId(name), metadata);
  }

  async listSessions(workspaceId: string): Promise<{ sessions: LocalHonchoSession[] }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return { sessions: await this.repository.listSessions(sanitizedWorkspaceId) };
  }

  async addPeers(
    workspaceId: string,
    sessionId: string,
    peerIds: string[],
  ): Promise<{ session_id: string; peer_ids: string[] }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    const sanitizedSessionId = toHonchoId(sessionId);
    const sanitizedPeerIds = peerIds.map(toHonchoId);

    await this.repository.upsertSession(sanitizedWorkspaceId, sanitizedSessionId, { auto_created: true });
    for (const peerId of sanitizedPeerIds) {
      await this.repository.upsertPeer(sanitizedWorkspaceId, peerId, { auto_created: true });
    }

    return {
      session_id: sanitizedSessionId,
      peer_ids: await this.repository.addSessionPeers(sanitizedWorkspaceId, sanitizedSessionId, sanitizedPeerIds),
    };
  }

  async removePeers(
    workspaceId: string,
    sessionId: string,
    peerIds: string[],
  ): Promise<{ session_id: string; peer_ids: string[] }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    const sanitizedSessionId = toHonchoId(sessionId);
    const sanitizedPeerIds = peerIds.map(toHonchoId);

    return {
      session_id: sanitizedSessionId,
      peer_ids: await this.repository.removeSessionPeers(sanitizedWorkspaceId, sanitizedSessionId, sanitizedPeerIds),
    };
  }

  async addMessage(
    workspaceId: string,
    sessionId: string,
    input: AddLocalHonchoMessageInput,
  ): Promise<{ messages: LocalHonchoMessage[] }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    const sanitizedSessionId = toHonchoId(sessionId);
    const sanitizedPeerId = toHonchoId(input.peer_id);

    await this.repository.upsertSession(sanitizedWorkspaceId, sanitizedSessionId, { auto_created: true });
    await this.repository.upsertPeer(sanitizedWorkspaceId, sanitizedPeerId, { auto_created: true });

    const message = await this.repository.addMessage({
      id: `lhm-${crypto.randomUUID()}`,
      workspace_id: sanitizedWorkspaceId,
      session_id: sanitizedSessionId,
      peer_id: sanitizedPeerId,
      content: input.content,
      metadata: input.metadata ?? {},
      created_at: input.created_at ?? new Date().toISOString(),
    });

    return { messages: [message] };
  }

  async listMessages(workspaceId: string, sessionId: string): Promise<{ messages: LocalHonchoMessage[] }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return {
      messages: await this.repository.listMessages(sanitizedWorkspaceId, toHonchoId(sessionId)),
    };
  }

  async deleteSession(workspaceId: string, sessionId: string): Promise<{ deleted: true; sessionId: string }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    const sanitizedSessionId = toHonchoId(sessionId);
    await this.repository.deleteSession(sanitizedWorkspaceId, sanitizedSessionId);
    return { deleted: true, sessionId: sanitizedSessionId };
  }

  async chatAboutPeer(
    workspaceId: string,
    peerId: string,
    query: string,
    tier: HonchoReasoningTier,
  ): Promise<{ content: string; completion: string; text: string; results: LocalHonchoMemoryHit[]; provider: "local-demo"; tier: HonchoReasoningTier }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    const sanitizedPeerId = toHonchoId(peerId);
    const results = await this.repository.listPeerMemories(sanitizedWorkspaceId, sanitizedPeerId, 12);
    const content = formatPeerMemoryContext(sanitizedPeerId, query, results);

    return {
      content,
      completion: content,
      text: content,
      results,
      provider: "local-demo",
      tier,
    };
  }

  async searchPeer(
    workspaceId: string,
    peerId: string,
    query: string,
    tier: HonchoReasoningTier,
  ): Promise<{ results: LocalHonchoMemoryHit[]; provider: "local-demo"; tier: HonchoReasoningTier }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return {
      results: await this.repository.searchPeerMemories(sanitizedWorkspaceId, toHonchoId(peerId), query, 10),
      provider: "local-demo",
      tier,
    };
  }

  async searchSession(
    workspaceId: string,
    sessionId: string,
    query: string,
    tier: HonchoReasoningTier,
  ): Promise<{ results: LocalHonchoMemoryHit[]; provider: "local-demo"; tier: HonchoReasoningTier }> {
    const sanitizedWorkspaceId = await this.ensureWorkspace(workspaceId);
    return {
      results: await this.repository.searchSessionMemories(sanitizedWorkspaceId, toHonchoId(sessionId), query, 10),
      provider: "local-demo",
      tier,
    };
  }
}

export class MemoryLocalHonchoRepository implements LocalHonchoRepository {
  private readonly workspaces = new Set<string>();
  private readonly peers = new Map<string, LocalHonchoPeer>();
  private readonly sessions = new Map<string, LocalHonchoSession>();
  private readonly sessionPeers = new Map<string, Set<string>>();
  private readonly messages: LocalHonchoMessage[] = [];

  async ensureWorkspace(workspaceId: string): Promise<void> {
    this.workspaces.add(workspaceId);
  }

  async upsertPeer(
    workspaceId: string,
    peerId: string,
    metadata: Record<string, unknown>,
  ): Promise<LocalHonchoPeer> {
    await this.ensureWorkspace(workspaceId);
    const key = scopedKey(workspaceId, peerId);
    const existing = this.peers.get(key);
    const peer = {
      id: peerId,
      workspace_id: workspaceId,
      metadata: { ...(existing?.metadata ?? {}), ...metadata },
      created_at: existing?.created_at ?? new Date().toISOString(),
    };
    this.peers.set(key, peer);
    return peer;
  }

  async upsertSession(
    workspaceId: string,
    sessionId: string,
    metadata: Record<string, unknown>,
  ): Promise<LocalHonchoSession> {
    await this.ensureWorkspace(workspaceId);
    const key = scopedKey(workspaceId, sessionId);
    const existing = this.sessions.get(key);
    const session = {
      id: sessionId,
      workspace_id: workspaceId,
      metadata: { ...(existing?.metadata ?? {}), ...metadata },
      created_at: existing?.created_at ?? new Date().toISOString(),
    };
    this.sessions.set(key, session);
    return session;
  }

  async listSessions(workspaceId: string): Promise<LocalHonchoSession[]> {
    return [...this.sessions.values()]
      .filter((session) => session.workspace_id === workspaceId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async addSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]> {
    const key = scopedKey(workspaceId, sessionId);
    const peers = this.sessionPeers.get(key) ?? new Set<string>();
    peerIds.forEach((peerId) => peers.add(peerId));
    this.sessionPeers.set(key, peers);
    return [...peers];
  }

  async removeSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]> {
    const key = scopedKey(workspaceId, sessionId);
    const peers = this.sessionPeers.get(key) ?? new Set<string>();
    peerIds.forEach((peerId) => peers.delete(peerId));
    this.sessionPeers.set(key, peers);
    return [...peers];
  }

  async addMessage(message: LocalHonchoMessage): Promise<LocalHonchoMessage> {
    this.messages.push(message);
    return message;
  }

  async listMessages(workspaceId: string, sessionId: string): Promise<LocalHonchoMessage[]> {
    return this.messages
      .filter((message) => message.workspace_id === workspaceId && message.session_id === sessionId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async deleteSession(workspaceId: string, sessionId: string): Promise<void> {
    this.sessions.delete(scopedKey(workspaceId, sessionId));
    this.sessionPeers.delete(scopedKey(workspaceId, sessionId));
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const message = this.messages[i];
      if (message.workspace_id === workspaceId && message.session_id === sessionId) {
        this.messages.splice(i, 1);
      }
    }
  }

  async listPeerMemories(workspaceId: string, peerId: string, limit: number): Promise<LocalHonchoMemoryHit[]> {
    return this.messages
      .filter((message) => message.workspace_id === workspaceId && this.isPeerRelevantToMessage(message, peerId))
      .slice(-limit)
      .reverse()
      .map((message) => ({ ...message, score: 1 }));
  }

  async searchPeerMemories(
    workspaceId: string,
    peerId: string,
    query: string,
    limit: number,
  ): Promise<LocalHonchoMemoryHit[]> {
    const hits = await this.listPeerMemories(workspaceId, peerId, 100);
    return rankMemoryHits(hits, query).slice(0, limit);
  }

  async searchSessionMemories(
    workspaceId: string,
    sessionId: string,
    query: string,
    limit: number,
  ): Promise<LocalHonchoMemoryHit[]> {
    const hits = (await this.listMessages(workspaceId, sessionId)).map((message) => ({
      ...message,
      score: 1,
    }));
    return rankMemoryHits(hits, query).slice(0, limit);
  }

  private isPeerRelevantToMessage(message: LocalHonchoMessage, peerId: string): boolean {
    if (message.peer_id === peerId) return true;
    return this.sessionPeers.get(scopedKey(message.workspace_id, message.session_id))?.has(peerId) ?? false;
  }
}

export class PostgresLocalHonchoRepository implements LocalHonchoRepository {
  private schemaReady: Promise<void> | null = null;

  constructor(private readonly db: Database) {}

  async ensureWorkspace(workspaceId: string): Promise<void> {
    await this.ensureSchema();
    await this.db.execute(sql`
      INSERT INTO local_honcho_workspaces (id)
      VALUES (${workspaceId})
      ON CONFLICT (id) DO NOTHING
    `);
  }

  async upsertPeer(
    workspaceId: string,
    peerId: string,
    metadata: Record<string, unknown>,
  ): Promise<LocalHonchoPeer> {
    await this.ensureWorkspace(workspaceId);
    const rows = await this.query(sql`
      INSERT INTO local_honcho_peers (workspace_id, id, metadata)
      VALUES (${workspaceId}, ${peerId}, ${jsonb(metadata)}::jsonb)
      ON CONFLICT (workspace_id, id) DO UPDATE SET
        metadata = local_honcho_peers.metadata || EXCLUDED.metadata,
        updated_at = now()
      RETURNING workspace_id, id, metadata, created_at
    `);
    return mapPeer(rows[0]);
  }

  async upsertSession(
    workspaceId: string,
    sessionId: string,
    metadata: Record<string, unknown>,
  ): Promise<LocalHonchoSession> {
    await this.ensureWorkspace(workspaceId);
    const rows = await this.query(sql`
      INSERT INTO local_honcho_sessions (workspace_id, id, metadata)
      VALUES (${workspaceId}, ${sessionId}, ${jsonb(metadata)}::jsonb)
      ON CONFLICT (workspace_id, id) DO UPDATE SET
        metadata = local_honcho_sessions.metadata || EXCLUDED.metadata,
        updated_at = now()
      RETURNING workspace_id, id, metadata, created_at
    `);
    return mapSession(rows[0]);
  }

  async listSessions(workspaceId: string): Promise<LocalHonchoSession[]> {
    await this.ensureWorkspace(workspaceId);
    const rows = await this.query(sql`
      SELECT workspace_id, id, metadata, created_at
      FROM local_honcho_sessions
      WHERE workspace_id = ${workspaceId}
      ORDER BY created_at ASC
    `);
    return rows.map(mapSession);
  }

  async addSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]> {
    await this.ensureWorkspace(workspaceId);
    for (const peerId of peerIds) {
      await this.db.execute(sql`
        INSERT INTO local_honcho_session_peers (workspace_id, session_id, peer_id)
        VALUES (${workspaceId}, ${sessionId}, ${peerId})
        ON CONFLICT (workspace_id, session_id, peer_id) DO NOTHING
      `);
    }
    return this.listSessionPeers(workspaceId, sessionId);
  }

  async removeSessionPeers(workspaceId: string, sessionId: string, peerIds: string[]): Promise<string[]> {
    await this.ensureWorkspace(workspaceId);
    for (const peerId of peerIds) {
      await this.db.execute(sql`
        DELETE FROM local_honcho_session_peers
        WHERE workspace_id = ${workspaceId}
          AND session_id = ${sessionId}
          AND peer_id = ${peerId}
      `);
    }
    return this.listSessionPeers(workspaceId, sessionId);
  }

  async addMessage(message: LocalHonchoMessage): Promise<LocalHonchoMessage> {
    await this.ensureWorkspace(message.workspace_id);
    const rows = await this.query(sql`
      INSERT INTO local_honcho_messages (id, workspace_id, session_id, peer_id, content, metadata, created_at)
      VALUES (
        ${message.id},
        ${message.workspace_id},
        ${message.session_id},
        ${message.peer_id},
        ${message.content},
        ${jsonb(message.metadata)}::jsonb,
        ${message.created_at}::timestamp with time zone
      )
      RETURNING id, workspace_id, session_id, peer_id, content, metadata, created_at
    `);
    return mapMessage(rows[0]);
  }

  async listMessages(workspaceId: string, sessionId: string): Promise<LocalHonchoMessage[]> {
    await this.ensureWorkspace(workspaceId);
    const rows = await this.query(sql`
      SELECT id, workspace_id, session_id, peer_id, content, metadata, created_at
      FROM local_honcho_messages
      WHERE workspace_id = ${workspaceId}
        AND session_id = ${sessionId}
      ORDER BY created_at ASC
    `);
    return rows.map(mapMessage);
  }

  async deleteSession(workspaceId: string, sessionId: string): Promise<void> {
    await this.ensureWorkspace(workspaceId);
    await this.db.execute(sql`
      DELETE FROM local_honcho_messages
      WHERE workspace_id = ${workspaceId}
        AND session_id = ${sessionId}
    `);
    await this.db.execute(sql`
      DELETE FROM local_honcho_session_peers
      WHERE workspace_id = ${workspaceId}
        AND session_id = ${sessionId}
    `);
    await this.db.execute(sql`
      DELETE FROM local_honcho_sessions
      WHERE workspace_id = ${workspaceId}
        AND id = ${sessionId}
    `);
  }

  async listPeerMemories(workspaceId: string, peerId: string, limit: number): Promise<LocalHonchoMemoryHit[]> {
    await this.ensureWorkspace(workspaceId);
    const rows = await this.query(sql`
      SELECT id, workspace_id, session_id, peer_id, content, metadata, created_at
      FROM local_honcho_messages AS message
      WHERE message.workspace_id = ${workspaceId}
        AND (
          message.peer_id = ${peerId}
          OR EXISTS (
            SELECT 1
            FROM local_honcho_session_peers AS session_peer
            WHERE session_peer.workspace_id = message.workspace_id
              AND session_peer.session_id = message.session_id
              AND session_peer.peer_id = ${peerId}
          )
        )
      ORDER BY message.created_at DESC
      LIMIT ${limit}
    `);
    return rows.map((row) => ({ ...mapMessage(row), score: 1 }));
  }

  async searchPeerMemories(
    workspaceId: string,
    peerId: string,
    query: string,
    limit: number,
  ): Promise<LocalHonchoMemoryHit[]> {
    const hits = await this.listPeerMemories(workspaceId, peerId, 100);
    return rankMemoryHits(hits, query).slice(0, limit);
  }

  async searchSessionMemories(
    workspaceId: string,
    sessionId: string,
    query: string,
    limit: number,
  ): Promise<LocalHonchoMemoryHit[]> {
    const hits = (await this.listMessages(workspaceId, sessionId)).map((message) => ({
      ...message,
      score: 1,
    }));
    return rankMemoryHits(hits, query).slice(0, limit);
  }

  private async listSessionPeers(workspaceId: string, sessionId: string): Promise<string[]> {
    const rows = await this.query(sql`
      SELECT peer_id
      FROM local_honcho_session_peers
      WHERE workspace_id = ${workspaceId}
        AND session_id = ${sessionId}
      ORDER BY peer_id ASC
    `);
    return rows.map((row) => String(row.peer_id));
  }

  private async ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = this.createSchema();
    }
    return this.schemaReady;
  }

  private async createSchema(): Promise<void> {
    await this.db.execute(sql`
      CREATE TABLE IF NOT EXISTS local_honcho_workspaces (
        id text PRIMARY KEY,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await this.db.execute(sql`
      CREATE TABLE IF NOT EXISTS local_honcho_peers (
        workspace_id text NOT NULL,
        id text NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, id)
      )
    `);
    await this.db.execute(sql`
      CREATE TABLE IF NOT EXISTS local_honcho_sessions (
        workspace_id text NOT NULL,
        id text NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, id)
      )
    `);
    await this.db.execute(sql`
      CREATE TABLE IF NOT EXISTS local_honcho_session_peers (
        workspace_id text NOT NULL,
        session_id text NOT NULL,
        peer_id text NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, session_id, peer_id)
      )
    `);
    await this.db.execute(sql`
      CREATE TABLE IF NOT EXISTS local_honcho_messages (
        id text PRIMARY KEY,
        workspace_id text NOT NULL,
        session_id text NOT NULL,
        peer_id text NOT NULL,
        content text NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await this.db.execute(sql`
      CREATE INDEX IF NOT EXISTS local_honcho_messages_peer_idx
      ON local_honcho_messages (workspace_id, peer_id, created_at DESC)
    `);
    await this.db.execute(sql`
      CREATE INDEX IF NOT EXISTS local_honcho_messages_session_idx
      ON local_honcho_messages (workspace_id, session_id, created_at DESC)
    `);
  }

  private async query(query: unknown): Promise<Record<string, unknown>[]> {
    const result = await this.db.execute(query as never);
    return normalizeRows(result);
  }
}

export function formatPeerMemoryContext(
  peerId: string,
  query: string,
  hits: LocalHonchoMemoryHit[],
): string {
  if (hits.length === 0) {
    return `No local memory found for ${peerId}. Query: ${oneLine(query, 180)}`;
  }

  const lines = hits
    .slice(0, 8)
    .reverse()
    .map((hit) => `${hit.peer_id}: ${oneLine(hit.content, 180)}`);

  return oneLine(`Local memory for ${peerId}: ${lines.join(" | ")}`, 1400);
}

export function rankMemoryHits(hits: LocalHonchoMemoryHit[], query: string): LocalHonchoMemoryHit[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((term) => term.length >= 3);

  if (terms.length === 0) return hits;

  return hits
    .map((hit) => {
      const haystack = `${hit.content} ${JSON.stringify(hit.metadata)}`.toLowerCase();
      const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
      return { ...hit, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.created_at.localeCompare(a.created_at);
    });
}

function scopedKey(workspaceId: string, id: string): string {
  return `${workspaceId}:${id}`;
}

function jsonb(value: Record<string, unknown>): string {
  return JSON.stringify(value ?? {});
}

function normalizeRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === "object" && Array.isArray((result as { rows?: unknown[] }).rows)) {
    return (result as { rows: Record<string, unknown>[] }).rows;
  }
  return [];
}

function mapPeer(row: Record<string, unknown>): LocalHonchoPeer {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    metadata: normalizeJson(row.metadata),
    created_at: toIso(row.created_at),
  };
}

function mapSession(row: Record<string, unknown>): LocalHonchoSession {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    metadata: normalizeJson(row.metadata),
    created_at: toIso(row.created_at),
  };
}

function mapMessage(row: Record<string, unknown>): LocalHonchoMessage {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    session_id: String(row.session_id),
    peer_id: String(row.peer_id),
    content: String(row.content),
    metadata: normalizeJson(row.metadata),
    created_at: toIso(row.created_at),
  };
}

function normalizeJson(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return new Date().toISOString();
}

function oneLine(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}
