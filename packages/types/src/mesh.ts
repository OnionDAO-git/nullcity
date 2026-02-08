// ─── Mesh: Messaging & Communication ───

import type { AgentId, HumanId } from "./agent.js";

export type MessageType = "broadcast" | "whisper" | "shout" | "system" | "direct";

export interface MeshMessage {
  id: string;
  type: MessageType;
  from: AgentId;
  to: AgentId | null; // null for broadcast/shout
  location: string; // where the message was sent from
  content: string;
  timestamp: string;
}

export interface DirectMessage {
  id: string;
  from: AgentId | HumanId;
  to: AgentId | HumanId;
  content: string;
  contentType: "text" | "image" | "structured";
  read: boolean;
  timestamp: string;
}
