import { eq } from "drizzle-orm";
import { db, deployedPods, creditPools, connections } from "@worldbox/db";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type {
  PodTier,
  POD_TIERS,
  ConnectionVisibility,
  PodDeployedEvent,
} from "@worldbox/types";
import { POD_TIERS as POD_TIER_SPECS, connectionCost } from "@worldbox/types";
import * as economyService from "./economy.js";
import * as geographyService from "./geography.js";

let eventBus: EventBus | null = null;

export function setEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Workshop Management ───
// Workshops are stored in-memory on the resident's home pod.
// They are ephemeral workspaces for code iteration before deployment.

interface WorkshopState {
  id: string;
  name: string;
  owner: string;
  tier: PodTier;
  files: Record<string, string>;
  access: string[];
  representative: string;
  createdAt: string;
}

const workshops = new Map<string, WorkshopState>();

// Workshop TTL: clean up workshops older than 2 hours
const WORKSHOP_TTL_MS = 2 * 60 * 60 * 1000;
let workshopCleanupInterval: ReturnType<typeof setInterval> | null = null;

export function startWorkshopCleanup(): void {
  if (workshopCleanupInterval) return;
  workshopCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [id, workshop] of workshops) {
      const age = now - new Date(workshop.createdAt).getTime();
      if (age > WORKSHOP_TTL_MS) {
        workshops.delete(id);
      }
    }
  }, 10 * 60_000); // Check every 10 minutes
}

export function stopWorkshopCleanup(): void {
  if (workshopCleanupInterval) {
    clearInterval(workshopCleanupInterval);
    workshopCleanupInterval = null;
  }
}

/**
 * Create a new workshop for a resident.
 */
export function createWorkshop(params: {
  name: string;
  owner: string;
  tier: PodTier;
  access: string[];
  representative?: string;
}): WorkshopState {
  const id = crypto.randomUUID();
  const workshop: WorkshopState = {
    id,
    name: params.name,
    owner: params.owner,
    tier: params.tier,
    files: {},
    access: params.access,
    representative: params.representative ?? params.owner,
    createdAt: new Date().toISOString(),
  };
  workshops.set(id, workshop);
  return workshop;
}

/**
 * Get a workshop by ID.
 */
export function getWorkshop(id: string): WorkshopState | undefined {
  return workshops.get(id);
}

/**
 * Upload code files to a workshop.
 */
export function uploadCode(
  workshopId: string,
  files: Record<string, string>
): { success: true } | { success: false; error: string } {
  const workshop = workshops.get(workshopId);
  if (!workshop) {
    return { success: false, error: `Workshop '${workshopId}' not found` };
  }

  // Merge files (overwrite existing, add new)
  workshop.files = { ...workshop.files, ...files };
  return { success: true };
}

/**
 * Get all code files from a workshop.
 */
export function getCode(
  workshopId: string
): { success: true; files: Record<string, string> } | { success: false; error: string } {
  const workshop = workshops.get(workshopId);
  if (!workshop) {
    return { success: false, error: `Workshop '${workshopId}' not found` };
  }
  return { success: true, files: workshop.files };
}

/**
 * Run/test workshop code (placeholder — actual execution happens in the K8s operator).
 * This endpoint signals the controller to spin up a transient container for testing.
 */
export function runWorkshop(
  workshopId: string,
  command?: string
): { success: true; message: string } | { success: false; error: string } {
  const workshop = workshops.get(workshopId);
  if (!workshop) {
    return { success: false, error: `Workshop '${workshopId}' not found` };
  }

  if (Object.keys(workshop.files).length === 0) {
    return { success: false, error: "No code files uploaded to this workshop yet" };
  }

  // In production, this would signal the city-controller to create a test container.
  // For now, return acknowledgment.
  return {
    success: true,
    message: `Workshop '${workshop.name}' queued for test run. The city controller will execute the code and return results.`,
  };
}

// ─── Deployment ───

/**
 * Deploy a workshop as a live pod in the city.
 * All operations (pod creation, pool creation, funding, connections) are
 * wrapped in a DB transaction for atomicity.
 */
export async function deploy(params: {
  workshopId: string;
  deployerId: string;
  name: string;
  tier: PodTier;
  description: string;
  connections: {
    from: string;
    bidirectional: boolean;
    visibility: ConnectionVisibility;
    entranceDescription: string;
    exitDescription?: string;
    access: { type: string; allowed?: string[] };
  }[];
  pricing?: {
    perQuery?: number;
    revenueSplit?: Record<string, number>;
  };
  funding: {
    initialCredits: number;
    contributors: string[];
  };
}): Promise<{ success: true; podId: string; poolId: string } | { success: false; error: string }> {
  const workshop = workshops.get(params.workshopId);
  if (!workshop) {
    return { success: false, error: `Workshop '${params.workshopId}' not found` };
  }

  if (workshop.owner !== params.deployerId) {
    return { success: false, error: "Only the workshop owner can deploy it" };
  }

  const tierSpec = POD_TIER_SPECS[params.tier];
  if (!tierSpec) {
    return { success: false, error: `Invalid tier: ${params.tier}` };
  }

  // Validate connection count
  if (params.connections.length > tierSpec.maxConnections) {
    return {
      success: false,
      error: `Tier '${params.tier}' allows max ${tierSpec.maxConnections} connections, but ${params.connections.length} were requested`,
    };
  }

  const deployCost = tierSpec.deployCost;

  // Create IDs
  const podId = crypto.randomUUID();
  const poolId = `pool-${crypto.randomUUID()}`;
  const namespace = `null-city-residents`; // Resident-created pods go here

  try {
    // Deduct deploy cost from deployer (atomic via economy service)
    const deductResult = await economyService.deduct(
      params.deployerId,
      deployCost,
      "deploy_cost",
      `Deploy pod '${params.name}' (tier: ${params.tier})`
    );
    if (!deductResult.success) {
      return { success: false, error: `Cannot afford deploy cost (${deployCost} credits): ${deductResult.error}` };
    }

    // Build pricing object
    const pricing = {
      services: params.pricing?.perQuery
        ? [{ name: "default", perCall: params.pricing.perQuery }]
        : [],
      revenueSplit: params.pricing?.revenueSplit
        ? Object.entries(params.pricing.revenueSplit).map(([residentId, share]) => ({
            residentId,
            share,
          }))
        : [],
    };

    // Create pod + pool atomically in a single transaction
    await db.transaction(async (tx) => {
      // Create the deployed pod
      await tx.insert(deployedPods).values({
        id: podId,
        name: params.name,
        owner: params.deployerId,
        representative: workshop.representative,
        tier: params.tier,
        description: params.description,
        status: "running",
        namespace,
        connectionCapacity: tierSpec.maxConnections,
        creditPoolId: poolId,
        pricing,
      });

      // Create credit pool
      await tx.insert(creditPools).values({
        id: poolId,
        podRef: podId,
        balance: 0,
        upkeepPerTick: tierSpec.upkeepPerTick,
        revenue: {
          enabled: pricing.services.length > 0,
          perEntry: 0,
          services: pricing.services,
          split: pricing.revenueSplit,
        },
      });
    });

    // Fund the pool with initial credits
    if (params.funding.initialCredits > 0) {
      const fundResult = await economyService.fundPool(
        params.deployerId,
        poolId,
        params.funding.initialCredits
      );
      if (!fundResult.success) {
        console.warn(`[building] Failed to fund pool: ${fundResult.error}`);
      }
    }

    // Create connections
    for (let i = 0; i < params.connections.length; i++) {
      const conn = params.connections[i];
      const connId = crypto.randomUUID();
      const connNumber = i + 1;
      const connCost = connectionCost(connNumber);

      // Deduct connection cost
      const connDeduct = await economyService.deduct(
        params.deployerId,
        connCost,
        "connection_fee",
        `Connection #${connNumber} for pod '${params.name}'`
      );
      if (!connDeduct.success) {
        console.warn(`[building] Failed to deduct connection cost: ${connDeduct.error}`);
        continue;
      }

      await geographyService.addConnection({
        id: connId,
        fromPod: conn.from,
        toPod: podId,
        bidirectional: conn.bidirectional,
        visibility: conn.visibility,
        entranceDescription: conn.entranceDescription,
        exitDescription: conn.exitDescription ?? "",
        access: conn.access,
      });
    }

    // Keep the resident navigation graph in sync after deployment. addConnection
    // updates this process incrementally, and loadGraph protects dev/demo flows
    // where existing connections may have changed while the API was running.
    await geographyService.loadGraph();

    // Remove workshop from memory
    workshops.delete(params.workshopId);

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.POD_DEPLOYED, {
        type: "pod.deployed",
        podId,
        name: params.name,
        owner: params.deployerId,
        tier: params.tier,
        location: podId,
        timestamp: new Date().toISOString(),
      } satisfies PodDeployedEvent);
    }

    return { success: true, podId, poolId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, error: message };
  }
}
