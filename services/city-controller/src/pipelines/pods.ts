// ─── Pod Lifecycle Pipeline ───
//
// Manages deployed pod lifecycle:
// - Handles pool depletion events (shutdown cascade)
// - Detects orphaned pods (unreachable from commons)
// - Syncs K8s pod state with DB
// - Processes cascading shutdowns

import { eq, inArray } from "drizzle-orm";
import { db, deployedPods, residentLocations, messages, residents, visitors } from "@worldbox/db";
import type { EventBus } from "@worldbox/events";
import { SUBJECTS } from "@worldbox/events";
import type { PodShutdownEvent, ConnectionRemovedEvent, ResidentMovedEvent, VisitorMovedEvent } from "@worldbox/types";
import { k8sApi } from "../k8s.js";
import {
  cascadeShutdown,
  findOrphanedPods,
  getResidentsAtLocation,
  removeConnectionsForPod,
} from "../services/geography.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("pods");

let syncTimer: ReturnType<typeof setInterval> | null = null;
let poolDepletedSub: { unsubscribe: () => void } | null = null;
let isProcessing = false;

/**
 * Shut down a single deployed pod:
 * 1. Notify residents at the location
 * 2. Mark pod as shutdown in DB
 * 3. Delete K8s pod if it exists
 * 4. Remove all connections
 * 5. Publish shutdown event
 * 6. Run cascade analysis for new orphans
 */
async function shutdownPod(
  podId: string,
  reason: "credits_depleted" | "owner_action" | "system",
  eventBus: EventBus
): Promise<string[]> {
  log.info(`Shutting down pod ${podId}`, { reason });

  // Fetch pod info
  const podData = await db
    .select()
    .from(deployedPods)
    .where(eq(deployedPods.id, podId))
    .limit(1);

  if (podData.length === 0) {
    log.warn(`Pod ${podId} not found, skipping shutdown`);
    return [];
  }

  const pod = podData[0];

  if (pod.status === "shutdown") {
    log.warn(`Pod ${podId} already shut down, skipping`);
    return [];
  }

  // 1. Notify residents at the location
  const residentsPresent = await getResidentsAtLocation(podId);
  const residentNames = new Map<string, string>();
  if (residentsPresent.length > 0) {
    const residentRows = await db
      .select({ id: residents.id, name: residents.name })
      .from(residents)
      .where(inArray(residents.id, residentsPresent));
    for (const resident of residentRows) {
      residentNames.set(resident.id, resident.name);
    }
  }
  const now = new Date();

  for (const residentId of residentsPresent) {
    try {
      const homeLocation = `${CONFIG.NAMESPACE_HOUSING}/${residentId}`;

      await db.insert(messages).values({
        id: `msg-pod-shutdown-${podId}-${residentId}-${now.getTime()}`,
        type: "system",
        fromId: "system",
        toId: residentId,
        location: podId,
        content: `LOCATION SHUTTING DOWN: ${pod.name} (${podId}) is shutting down due to ${reason}. You must leave immediately.`,
      });

      await Promise.all([
        db
          .update(residents)
          .set({ currentLocation: homeLocation })
          .where(eq(residents.id, residentId)),
        db
          .update(residentLocations)
          .set({ location: homeLocation, enteredAt: now })
          .where(eq(residentLocations.residentId, residentId)),
      ]);

      const movedEvent: ResidentMovedEvent = {
        type: "resident.moved",
        residentId,
        name: residentNames.get(residentId) ?? residentId,
        from: podId,
        to: homeLocation,
        timestamp: now.toISOString(),
      };
      await eventBus.publish(SUBJECTS.RESIDENT_MOVED, movedEvent).catch((err) => {
        log.warn(`Failed to publish resident relocation event for ${residentId}`, { error: String(err) });
      });

      log.info(`Relocated resident ${residentId} from ${podId} to home`);
    } catch (err) {
      log.error(`Failed to notify/relocate resident ${residentId} from pod ${podId}`, {
        error: String(err),
      });
    }
  }

  const visitorsPresent = await db
    .select({ id: visitors.id, displayName: visitors.displayName })
    .from(visitors)
    .where(eq(visitors.currentLocation, podId));

  for (const visitor of visitorsPresent) {
    try {
      await db
        .update(visitors)
        .set({ currentLocation: CONFIG.NAMESPACE_COMMONS })
        .where(eq(visitors.id, visitor.id));

      const movedEvent: VisitorMovedEvent = {
        type: "visitor.moved",
        visitorId: visitor.id,
        name: visitor.displayName,
        from: podId,
        to: CONFIG.NAMESPACE_COMMONS,
        timestamp: now.toISOString(),
      };
      await eventBus.publish(SUBJECTS.VISITOR_MOVED, movedEvent).catch((err) => {
        log.warn(`Failed to publish visitor relocation event for ${visitor.id}`, { error: String(err) });
      });

      log.info(`Relocated visitor ${visitor.id} from ${podId} to commons`);
    } catch (err) {
      log.error(`Failed to relocate visitor ${visitor.id} from pod ${podId}`, {
        error: String(err),
      });
    }
  }

  // 2. Mark pod as shutdown in DB
  await db
    .update(deployedPods)
    .set({ status: "shutdown" })
    .where(eq(deployedPods.id, podId));

  // 3. Delete K8s pod if it exists in the cluster
  try {
    await k8sApi.deleteNamespacedPod(
      pod.name,
      pod.namespace,
      undefined,
      undefined,
      30
    );
    log.info(`Deleted K8s pod ${pod.name} in namespace ${pod.namespace}`);
  } catch (err) {
    const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
    if (status === 404) {
      log.debug(`K8s pod ${pod.name} already gone`);
    } else {
      log.error(`Failed to delete K8s pod ${pod.name}`, { error: String(err) });
    }
  }

  // 4. Remove all connections and run cascade analysis
  const removedConnections = await removeConnectionsForPod(podId);

  // Publish connection removal events
  for (const connId of removedConnections) {
    const removedEvent: ConnectionRemovedEvent = {
      type: "connection.removed",
      connectionId: connId,
      fromPod: podId,
      toPod: "unknown", // connection already deleted
      reason: `Pod ${podId} shutdown (${reason})`,
      timestamp: now.toISOString(),
    };
    await eventBus.publish(SUBJECTS.CONNECTION_REMOVED, removedEvent).catch((err) => {
      log.warn(`Failed to publish connection removal event for ${connId}`, { error: String(err) });
    });
  }

  // 5. Publish pod shutdown event
  const shutdownEvent: PodShutdownEvent = {
    type: "pod.shutdown",
    podId,
    name: pod.name,
    reason,
    timestamp: now.toISOString(),
  };
  await eventBus.publish(SUBJECTS.POD_SHUTDOWN, shutdownEvent);

  // 6. Find newly orphaned pods
  const orphanedPods = await findOrphanedPods();

  if (orphanedPods.length > 0) {
    log.warn(`Cascade: ${orphanedPods.length} pods orphaned after ${podId} shutdown`, {
      orphanedPods,
    });

    // Mark orphaned pods
    for (const orphanId of orphanedPods) {
      await db
        .update(deployedPods)
        .set({ status: "orphaned" })
        .where(eq(deployedPods.id, orphanId));

      // Notify residents at orphaned locations
      const orphanResidents = await getResidentsAtLocation(orphanId);
      for (const residentId of orphanResidents) {
        try {
          await db.insert(messages).values({
            id: `msg-orphaned-${orphanId}-${residentId}-${now.getTime()}`,
            type: "system",
            fromId: "system",
            toId: residentId,
            location: orphanId,
            content: `WARNING: This location (${orphanId}) is now orphaned -- disconnected from the city. It will shut down soon unless reconnected.`,
          });
        } catch (err) {
          log.warn(`Failed to notify ${residentId} about orphaned pod ${orphanId}`);
        }
      }
    }
  }

  return orphanedPods;
}

/**
 * Handle a pool depletion event.
 * Shuts down the associated pod and cascades.
 */
async function handlePoolDepleted(
  poolId: string,
  podRef: string,
  eventBus: EventBus
): Promise<void> {
  log.info(`Pool ${poolId} depleted, shutting down pod ${podRef}`);

  try {
    const orphanedPods = await shutdownPod(podRef, "credits_depleted", eventBus);

    // Recursively shut down orphaned pods
    for (const orphanId of orphanedPods) {
      log.info(`Cascade shutting down orphaned pod ${orphanId}`);
      await shutdownPod(orphanId, "system", eventBus);
    }
  } catch (err) {
    log.error(`Failed to handle pool depletion for ${podRef}`, { error: String(err) });
  }
}

/**
 * Sync K8s state with DB state.
 * Detects pods that exist in K8s but not in DB (or vice versa).
 */
async function syncPodState(eventBus: EventBus): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    // Check for orphaned pods (reachability analysis)
    const orphanedPods = await findOrphanedPods();

    for (const podId of orphanedPods) {
      const podData = await db
        .select({ status: deployedPods.status })
        .from(deployedPods)
        .where(eq(deployedPods.id, podId))
        .limit(1);

      // Only mark as orphaned if currently running (not already orphaned or shutdown)
      if (podData.length > 0 && podData[0].status === "running") {
        log.warn(`Marking pod ${podId} as orphaned during sync`);
        await db
          .update(deployedPods)
          .set({ status: "orphaned" })
          .where(eq(deployedPods.id, podId));
      }
    }

    // Check running pods in DB against actual K8s pods
    const dbRunningPods = await db
      .select({ id: deployedPods.id, name: deployedPods.name, namespace: deployedPods.namespace })
      .from(deployedPods)
      .where(eq(deployedPods.status, "running"));

    for (const pod of dbRunningPods) {
      try {
        await k8sApi.readNamespacedPod(pod.name, pod.namespace);
      } catch (err) {
        const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
        if (status === 404) {
          log.warn(`Pod ${pod.name} not found in K8s but marked running in DB, shutting down`);
          await shutdownPod(pod.id, "system", eventBus);
        }
      }
    }
  } catch (err) {
    log.error("Pod sync error", { error: String(err) });
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the pod lifecycle pipeline.
 * - Subscribes to pool depletion events
 * - Runs periodic orphan detection and K8s sync
 */
export async function startPodPipeline(eventBus: EventBus): Promise<void> {
  log.info("Pod lifecycle pipeline starting");

  // Subscribe to pool depletion events
  try {
    poolDepletedSub = await eventBus.subscribePlain(
      "city.economy.pool_depleted",
      (data: unknown) => {
        const event = data as { poolId: string; podRef: string };
        handlePoolDepleted(event.poolId, event.podRef, eventBus).catch((err) => {
          log.error("Pool depletion handler error", { error: String(err) });
        });
      }
    );
    log.info("Subscribed to pool depletion events");
  } catch (err) {
    log.warn("Failed to subscribe to pool depletion events", { error: String(err) });
  }

  // Run initial sync
  await syncPodState(eventBus);

  // Schedule periodic sync
  syncTimer = setInterval(() => {
    syncPodState(eventBus).catch((err) => {
      log.error("Pod sync interval error", { error: String(err) });
    });
  }, CONFIG.POD_SYNC_INTERVAL_MS);

  log.info(`Pod lifecycle pipeline running, syncing every ${CONFIG.POD_SYNC_INTERVAL_MS / 1000}s`);
}

/**
 * Expose shutdownPod for external callers (e.g., city-api owner actions).
 */
export { shutdownPod };

/**
 * Stop the pod lifecycle pipeline gracefully.
 */
export function stopPodPipeline(): void {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
  if (poolDepletedSub) {
    poolDepletedSub.unsubscribe();
    poolDepletedSub = null;
  }
  log.info("Pod lifecycle pipeline stopped");
}
