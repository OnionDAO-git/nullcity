export type HonchoReasoningTier = "minimal" | "low" | "medium" | "high" | "max";

export interface HonchoMessageInput {
  content: string;
  peerId: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export function toHonchoId(value: string): string {
  const sanitized = value
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 100);

  return sanitized.length > 0 ? sanitized : "id";
}

export function buildHonchoWorkspaceBody(workspaceId: string) {
  return { id: toHonchoId(workspaceId) };
}

export function buildHonchoPeerBody(name: string, metadata: Record<string, unknown> = {}) {
  return {
    id: toHonchoId(name),
    metadata,
  };
}

export function buildHonchoSessionBody(name: string, metadata: Record<string, unknown> = {}) {
  return {
    id: toHonchoId(name),
    metadata,
  };
}

export function buildHonchoSessionPeersBody(peerIds: string[]) {
  return Object.fromEntries(peerIds.map((peerId) => [toHonchoId(peerId), {}]));
}

export function buildHonchoMessageBatchBody(message: HonchoMessageInput) {
  return {
    messages: [
      {
        content: message.content,
        peer_id: toHonchoId(message.peerId),
        metadata: message.metadata ?? {},
        ...(message.createdAt ? { created_at: message.createdAt } : {}),
      },
    ],
  };
}

export function buildHonchoChatBody(query: string, tier: HonchoReasoningTier) {
  return {
    query,
    reasoning_level: tier,
    stream: false,
  };
}
