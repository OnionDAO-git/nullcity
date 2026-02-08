// ─── Geography: Pods, Connections, Locations ───

import type { ResidentId } from "./resident.js";

export type PodTier = "tiny" | "small" | "medium" | "large" | "massive";
export type PodStatus = "running" | "orphaned" | "shutdown" | "workshop";
export type ConnectionVisibility = "visible" | "subtle" | "hidden";
export type AccessType = "public" | "gated" | "private" | "members";

export const POD_TIERS: Record<
  PodTier,
  {
    cpu: string;
    memory: string;
    maxConnections: number;
    upkeepPerTick: number;
    deployCost: number;
  }
> = {
  tiny: { cpu: "250m", memory: "256Mi", maxConnections: 2, upkeepPerTick: 1, deployCost: 20 },
  small: { cpu: "500m", memory: "512Mi", maxConnections: 4, upkeepPerTick: 3, deployCost: 50 },
  medium: { cpu: "1", memory: "1Gi", maxConnections: 8, upkeepPerTick: 6, deployCost: 120 },
  large: { cpu: "2", memory: "2Gi", maxConnections: 14, upkeepPerTick: 10, deployCost: 250 },
  massive: { cpu: "4", memory: "4Gi", maxConnections: 22, upkeepPerTick: 18, deployCost: 500 },
};

/** Calculate one-time connection cost for the nth connection on a pod */
export function connectionCost(connectionNumber: number): number {
  return 5 * ((connectionNumber * (connectionNumber + 1)) / 2);
}

export interface AccessControl {
  type: AccessType;
  allowed?: ResidentId[];
}

export interface Connection {
  id: string;
  fromPod: string;
  toPod: string;
  bidirectional: boolean;
  visibility: ConnectionVisibility;
  entranceDescription: string;
  exitDescription: string;
  access: AccessControl;
  createdAt: string;
}

export interface ConnectionRequest {
  requestId: string;
  fromPod: string;
  toPod: string;
  bidirectional: boolean;
  entranceDescription: string;
  exitDescription: string;
  visibility: ConnectionVisibility;
  access: AccessControl;
  requestedBy: ResidentId;
  requiresApprovalFrom: ResidentId | null; // null if target is unowned
  status: "pending_approval" | "approved" | "rejected" | "expired";
  expires: string;
  createdAt: string;
}

export interface NestedContainer {
  name: string;
  owner: ResidentId;
  resources: { cpu: string; memory: string };
  upkeepContribution: number;
  description: string;
  deployedAt: string;
}

export interface DeployedPod {
  id: string;
  name: string;
  owner: ResidentId;
  representative: ResidentId;
  tier: PodTier;
  description: string;
  status: PodStatus;
  connections: Connection[];
  connectionCapacity: number;
  nestedContainers: NestedContainer[];
  creditPoolId: string;
  pricing: PodPricing;
  namespace: string;
  createdAt: string;
}

export interface PodPricing {
  services: { name: string; perCall: number }[];
  revenueSplit: { residentId: ResidentId; share: number }[];
}

export interface ExitInfo {
  id: string;
  type: "resident-built" | "system" | "global";
  owner: ResidentId | null;
  description: string;
  access: AccessType;
  targetPod: string;
}

export interface LocationInfo {
  id: string;
  name: string;
  description: string;
  namespace: string;
  podId: string | null;
  owner: ResidentId | null;
  representative: ResidentId | null;
  tier: PodTier | null;
  residentsPresent: ResidentId[];
  visibleExits: ExitInfo[];
  servicesHere: { id: string; name: string; perCall: number }[];
}

// ─── House System ───

export type HouseRoomType = "workshop" | "meeting" | "storage" | "study";

export const HOUSE_ROOM_UPKEEP: Record<HouseRoomType, number> = {
  workshop: 3,
  meeting: 1,
  storage: 2,
  study: 2,
};

export interface HouseRoom {
  name: string;
  type: HouseRoomType;
  purpose: string;
  description: string;
  createdAt: string;
}

export interface HouseInfo {
  residentId: ResidentId;
  rooms: HouseRoom[];
  totalUpkeepPerTick: number; // spark (1) + room costs
}
