// ─── Building: Workshops & Deployment ───

import type { ResidentId } from "./resident.js";
import type { PodTier, ConnectionVisibility, AccessControl } from "./geography.js";

export type WorkshopStatus = "active" | "deploying" | "deployed" | "shutdown";

export interface Workshop {
  id: string;
  name: string;
  owner: ResidentId;
  tier: PodTier;
  status: WorkshopStatus;
  location: string; // "home" or a pod ID
  access: ResidentId[]; // who can collaborate
  representative: ResidentId;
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
    revenueSplit?: { [residentId: string]: number };
  };
  funding: {
    initialCredits: number;
    contributors: ResidentId[];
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
