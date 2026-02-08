// ─── Building: Workshops & Deployment ───

import type { AgentId } from "./agent.js";
import type { PodTier, ConnectionVisibility, AccessControl } from "./geography.js";

export type WorkshopStatus = "active" | "deploying" | "deployed" | "shutdown";

export interface Workshop {
  id: string;
  name: string;
  owner: AgentId;
  tier: PodTier;
  status: WorkshopStatus;
  location: string; // "home" or a pod ID
  access: AgentId[]; // who can collaborate
  representative: AgentId;
  fundingPool: string;
  createdAt: string;
}

export interface DeployRequest {
  source: string; // workshop ID
  name: string;
  tier: PodTier;
  description: string;
  connections: DeployConnection[];
  pricing?: {
    perQuery?: number;
    revenueSplit?: { [agentId: string]: number };
  };
  funding: {
    initialCredits: number;
    contributors: AgentId[];
  };
}

export interface DeployConnection {
  from: string; // existing pod/namespace to connect from
  bidirectional: boolean;
  visibility: ConnectionVisibility;
  entranceDescription: string;
  exitDescription?: string;
  access: AccessControl;
}
