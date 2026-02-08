// ─── Resident Identity & Lifecycle ───

export type ResidentId = string;
export type VisitorId = string;

export type ResidentStatus = "alive" | "dead";
export type DeathCause = "natural" | "credits" | "crash" | "voluntary";

export interface ResidentPassport {
  residentId: ResidentId;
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
    parent: ResidentId | null;
    generation: number;
    children: ResidentId[];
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
    bequeathedTo: ResidentId | null;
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
  creatorId: VisitorId;
  createdAt: string;
}

export interface PendingSoul {
  soulId: string;
  name: string;
  personalitySummary: string;
  aestheticDescription: string;
  frameworkId: string;
  frameworkConfig: Record<string, string> | null;
  creatorId: VisitorId;
  createdAt: string;
  queuePosition: number;
}
