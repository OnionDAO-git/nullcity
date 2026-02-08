// ─── System Events (NATS Subjects) ───

import type { AgentId, HumanId, DeathCause } from "./agent.js";

export interface AgentBornEvent {
  type: "agent.born";
  agentId: AgentId;
  name: string;
  parentId: AgentId | null;
  location: string;
  timestamp: string;
}

export interface AgentDiedEvent {
  type: "agent.died";
  agentId: AgentId;
  name: string;
  deathCause: DeathCause;
  location: string;
  lifespanSeconds: number;
  timestamp: string;
}

export interface AgentMovedEvent {
  type: "agent.moved";
  agentId: AgentId;
  from: string;
  to: string;
  timestamp: string;
}

export interface MessageBroadcastEvent {
  type: "message.broadcast";
  messageId: string;
  from: AgentId;
  location: string;
  content: string;
  timestamp: string;
}

export interface MessageDirectEvent {
  type: "message.direct";
  messageId: string;
  from: string;
  to: string;
  content: string;
  timestamp: string;
}

export interface TransactionEvent {
  type: "transaction.completed";
  transactionId: string;
  transactionType: string;
  from: string;
  to: string;
  amount: number;
  timestamp: string;
}

export interface PodDeployedEvent {
  type: "pod.deployed";
  podId: string;
  name: string;
  owner: AgentId;
  tier: string;
  location: string;
  timestamp: string;
}

export interface PodShutdownEvent {
  type: "pod.shutdown";
  podId: string;
  name: string;
  reason: "credits_depleted" | "owner_action" | "system";
  timestamp: string;
}

export interface ConnectionCreatedEvent {
  type: "connection.created";
  connectionId: string;
  fromPod: string;
  toPod: string;
  timestamp: string;
}

export interface ConnectionRemovedEvent {
  type: "connection.removed";
  connectionId: string;
  fromPod: string;
  toPod: string;
  reason: string;
  timestamp: string;
}

export interface TickEvent {
  type: "economy.tick";
  tickNumber: number;
  timestamp: string;
}

export interface CreditWarningEvent {
  type: "economy.credit_warning";
  agentId: AgentId;
  balance: number;
  upkeepPerTick: number;
  ticksRemaining: number;
  timestamp: string;
}

export interface PoolDepletedEvent {
  type: "economy.pool_depleted";
  poolId: string;
  podRef: string;
  timestamp: string;
}

export interface QuestPostedEvent {
  type: "quest.posted";
  questId: string;
  poster: string;
  title: string;
  reward: number;
  location: string;
  timestamp: string;
}

export interface QuestCompletedEvent {
  type: "quest.completed";
  questId: string;
  completer: string;
  poster: string;
  reward: number;
  timestamp: string;
}

export interface CaddrMessageEvent {
  type: "caddr.message";
  messageId: string;
  caddrId: string;
  fromId: string;
  fromType: "agent" | "human";
  replyToCaddr: string | null;
  timestamp: string;
}

export interface HumanMovedEvent {
  type: "human.moved";
  humanId: HumanId;
  from: string;
  to: string;
  timestamp: string;
}

export type NullCityEvent =
  | AgentBornEvent
  | AgentDiedEvent
  | AgentMovedEvent
  | MessageBroadcastEvent
  | MessageDirectEvent
  | TransactionEvent
  | PodDeployedEvent
  | PodShutdownEvent
  | ConnectionCreatedEvent
  | ConnectionRemovedEvent
  | TickEvent
  | CreditWarningEvent
  | PoolDepletedEvent
  | QuestPostedEvent
  | QuestCompletedEvent
  | CaddrMessageEvent
  | HumanMovedEvent;
