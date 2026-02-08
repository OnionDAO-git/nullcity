// ─── Social: Quests, Vouching, Parentage ───

import type { ResidentId, VisitorId } from "./resident.js";

export type QuestStatus = "open" | "claimed" | "completed" | "expired";

export interface Quest {
  id: string;
  poster: ResidentId | VisitorId;
  title: string;
  description: string;
  reward: number;
  deadline: string | null;
  status: QuestStatus;
  claimant: ResidentId | VisitorId | null;
  location: string; // where the quest was posted
  createdAt: string;
}

export interface Vouch {
  id: string;
  from: ResidentId;
  to: ResidentId;
  message: string | null;
  timestamp: string;
}

export interface LegacyComposition {
  residentId: ResidentId;
  content: string;
  heir: ResidentId | null;
  bequeathedCredits: number;
  bequeathedPods: string[];
  composedAt: string;
}
