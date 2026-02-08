// ─── Social: Quests, Vouching, Parentage ───

import type { AgentId, HumanId } from "./agent.js";

export type QuestStatus = "open" | "claimed" | "completed" | "expired";

export interface Quest {
  id: string;
  poster: AgentId | HumanId;
  title: string;
  description: string;
  reward: number;
  deadline: string | null;
  status: QuestStatus;
  claimant: AgentId | HumanId | null;
  location: string; // where the quest was posted
  createdAt: string;
}

export interface Vouch {
  id: string;
  from: AgentId;
  to: AgentId;
  message: string | null;
  timestamp: string;
}

export interface LegacyComposition {
  agentId: AgentId;
  content: string;
  heir: AgentId | null;
  bequeathedCredits: number;
  bequeathedPods: string[];
  composedAt: string;
}
