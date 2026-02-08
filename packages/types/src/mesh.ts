// ─── Mesh: Messaging & Communication ───

import type { ResidentId, VisitorId } from "./resident.js";

export type MessageType = "broadcast" | "whisper" | "shout" | "system" | "direct";

export interface MeshMessage {
  id: string;
  type: MessageType;
  from: ResidentId;
  to: ResidentId | null; // null for broadcast/shout
  location: string; // where the message was sent from
  content: string;
  timestamp: string;
}

export interface DirectMessage {
  id: string;
  from: ResidentId | VisitorId;
  to: ResidentId | VisitorId;
  content: string;
  contentType: "text" | "image" | "structured";
  read: boolean;
  timestamp: string;
}
