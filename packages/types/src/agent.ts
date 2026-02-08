// ─── Agent Identity & Lifecycle ───

export type AgentId = string;
export type HumanId = string;

export type AgentStatus = "alive" | "dead";
export type DeathCause = "natural" | "credits" | "crash" | "voluntary";

export interface AgentPassport {
  agentId: AgentId;
  soul: {
    name: string;
    firstMemory: string;
    aesthetic: string;
  };
  vessel: {
    type: string;
    developerId: string;
  };
  lineage: {
    parent: AgentId | null;
    generation: number;
    children: AgentId[];
  };
  status: {
    alive: boolean;
    birthTime: string;
    maxDeathTime: string;
    currentLocation: string;
    causeOfDeath: DeathCause | null;
  };
  economy: {
    credits: number;
    totalEarned: number;
    totalSpent: number;
    ownedPods: string[];
    representativeOf: string[];
    fundedPools: string[];
  };
  reputation: {
    achievements: Achievement[];
    questsCompleted: number;
    trustScore: number;
  };
  discovery: {
    knownLocations: string[];
    knownExits: string[];
  };
  legacy: {
    libraryContribution: string;
    bequeathedTo: AgentId | null;
  };
}

export interface Achievement {
  id: string;
  name: string;
  description: string;
  timestamp: string;
}

export interface SoulDefinition {
  soulId: string;
  name: string;
  firstMemory: string;
  aesthetic: string;
  secret: string;
  personality: string;
  goalsAndAmbitions: string;
  moralAlignment: string;
  quirksAndTraits: string;
  dormantTriggers: string | null;
  creatorId: HumanId;
  createdAt: string;
}

export interface PendingSoul {
  soulId: string;
  name: string;
  personalitySummary: string;
  aestheticDescription: string;
  frameworkId: string;
  frameworkConfig: Record<string, string> | null;
  creatorId: HumanId;
  createdAt: string;
  queuePosition: number;
}
