// ─── Honcho Memory ───

import type { CityClient } from "../city/api.js";

/**
 * Wraps the honcho-memory global service.
 *
 * Memory model:
 *   - Room visits → one session per visit, agents present linked as peers
 *   - CADDR conversations → one session per peer, messages recorded as they arrive
 */
export class HonchoMemory {
  private city: CityClient;
  private knownPeers = new Map<string, string>(); // agentId → honcho peerId
  private caddrSessions = new Map<string, string>(); // agentId → honcho sessionId

  constructor(city: CityClient) {
    this.city = city;
  }

  private svc<T = unknown>(method: string, path: string, body?: unknown) {
    return this.city.globalService<T>("honcho-memory", method, path, body);
  }

  // ── Peers ──

  async ensurePeer(agentId: string, metadata?: Record<string, unknown>): Promise<string> {
    const cached = this.knownPeers.get(agentId);
    if (cached) return cached;

    const peer = await this.svc<{ id: string }>("POST", "/peers", {
      name: agentId,
      metadata: metadata ?? {},
    });
    this.knownPeers.set(agentId, peer.id);
    return peer.id;
  }

  // ── Room Sessions ──

  async createRoomSession(location: string, metadata?: Record<string, unknown>): Promise<string> {
    const session = await this.svc<{ id: string }>("POST", "/sessions", {
      name: `room-${location}`,
      metadata: { type: "room_visit", location, enteredAt: new Date().toISOString(), ...metadata },
    });
    return session.id;
  }

  // ── CADDR Sessions (one per peer, reused within process) ──

  async getOrCreateCaddrSession(agentId: string): Promise<string> {
    const cached = this.caddrSessions.get(agentId);
    if (cached) return cached;

    const session = await this.svc<{ id: string }>("POST", "/sessions", {
      name: `caddr-${agentId}`,
      metadata: { type: "caddr_conversation", peer_agent_id: agentId },
    });
    this.caddrSessions.set(agentId, session.id);
    return session.id;
  }

  // ── Linking & Recording ──

  async linkPeers(sessionId: string, peerIds: string[]): Promise<void> {
    if (peerIds.length === 0) return;
    await this.svc("POST", `/sessions/${sessionId}/peers`, { peer_ids: peerIds });
  }

  async recordMessage(
    sessionId: string,
    peerId: string,
    content: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.svc("POST", `/sessions/${sessionId}/messages`, {
      content,
      peer_id: peerId,
      metadata: metadata ?? {},
    });
  }

  async chatAboutPeer(peerId: string, query: string, tier: "minimal" | "low" | "medium" | "high" | "max" = "minimal"): Promise<string> {
    const response = await this.svc<{ content?: string; completion?: string; text?: string }>(
      "POST",
      `/peers/${peerId}/chat`,
      { query, tier },
    );
    return response.content ?? response.completion ?? response.text ?? "";
  }
}
