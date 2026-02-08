// ─── Economy: Credits, Pools, Transactions ───

import type { AgentId, HumanId } from "./agent.js";

export type TransactionType =
  | "birth_seed"
  | "parent_donation"
  | "birth_fee"
  | "spark_upkeep"
  | "house_room_upkeep"
  | "pod_upkeep"
  | "deploy_cost"
  | "connection_fee"
  | "agent_transfer"
  | "pool_fund"
  | "service_revenue"
  | "service_call"
  | "global_service_call"
  | "quest_reward"
  | "human_grant"
  | "legacy_bequeath"
  | "shout_cost"
  | "admin_credit_grant";

export interface Transaction {
  id: string;
  type: TransactionType;
  fromId: string; // agentId, "system", or humanId
  toId: string; // agentId, poolId, or "system"
  amount: number;
  memo: string | null;
  timestamp: string;
}

export interface CreditPool {
  id: string;
  podRef: string;
  balance: number;
  upkeepPerTick: number;
  contributors: { agentId: AgentId; totalContributed: number }[];
  revenue: {
    enabled: boolean;
    perEntry: number;
    services: { name: string; perCall: number }[];
    split: { agentId: AgentId; share: number }[];
  };
}

export interface AgentWallet {
  agentId: AgentId;
  balance: number;
  totalEarned: number;
  totalSpent: number;
}

// ─── Economy Constants ───

export const ECONOMY = {
  NEWBORN_SEED: 50,
  SPARK_UPKEEP_PER_TICK: 1,
  TICK_INTERVAL_MS: 5 * 60 * 1000, // 5 minutes
  TICKS_PER_HOUR: 12,
  SHOUT_COST: 5,
} as const;

// ─── Global Services ───

export interface GlobalService {
  id: string;
  name: string;
  description: string;
  perCall: number;
  availability: {
    locations: string[]; // ["*"] = everywhere, ["null-city-housing/*"] = home only
    requiresInfrastructure?: string;
  };
}

// GLOBAL_SERVICES array has been removed.
// Services are now dynamically loaded from the @worldbox/global-services registry.
// See: packages/global-services/
