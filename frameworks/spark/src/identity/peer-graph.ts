// ─── Peer Relationship Graph ───

export interface PeerRelation {
  agentId: string;
  name: string;
  trust: number; // -1 to 1
  interactions: number;
  lastSeen: number;
  tags: string[]; // e.g. "friend", "trader", "neighbor"
}

export interface PeerGraph {
  peers: Map<string, PeerRelation>;
}

export function createPeerGraph(): PeerGraph {
  return { peers: new Map() };
}

export function recordInteraction(
  graph: PeerGraph,
  agentId: string,
  name: string,
  positive: boolean
): PeerGraph {
  const existing = graph.peers.get(agentId);
  const trustDelta = positive ? 0.1 : -0.1;

  const updated: PeerRelation = existing
    ? {
        ...existing,
        trust: Math.max(-1, Math.min(1, existing.trust + trustDelta)),
        interactions: existing.interactions + 1,
        lastSeen: Date.now(),
      }
    : {
        agentId,
        name,
        trust: positive ? 0.3 : -0.1,
        interactions: 1,
        lastSeen: Date.now(),
        tags: [],
      };

  const newPeers = new Map(graph.peers);
  newPeers.set(agentId, updated);
  return { peers: newPeers };
}

export function getFriends(graph: PeerGraph): PeerRelation[] {
  return Array.from(graph.peers.values()).filter((p) => p.trust > 0.3);
}
