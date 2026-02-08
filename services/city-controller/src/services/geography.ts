// ─── Geography Service ───
//
// Reachability analysis from Commons through the connection graph.
// Used for orphan detection after pod shutdowns.

import { eq, or, inArray } from "drizzle-orm";
import { db, connections, deployedPods, residentLocations } from "@worldbox/db";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("geography");

/**
 * Build an adjacency list of all active connections in the city.
 * Includes bidirectional edges. The commons namespace is treated
 * as a node in the graph so pods connected directly to it are reachable.
 */
async function buildConnectionGraph(): Promise<Map<string, Set<string>>> {
  const graph = new Map<string, Set<string>>();

  const allConnections = await db
    .select({
      fromPod: connections.fromPod,
      toPod: connections.toPod,
      bidirectional: connections.bidirectional,
    })
    .from(connections);

  for (const conn of allConnections) {
    // Forward edge
    if (!graph.has(conn.fromPod)) graph.set(conn.fromPod, new Set());
    graph.get(conn.fromPod)!.add(conn.toPod);

    // Reverse edge if bidirectional
    if (conn.bidirectional) {
      if (!graph.has(conn.toPod)) graph.set(conn.toPod, new Set());
      graph.get(conn.toPod)!.add(conn.fromPod);
    }
  }

  return graph;
}

/**
 * BFS from the commons namespace through all active connections.
 * Returns the set of all reachable pod IDs and namespaces.
 */
export async function getReachableFromCommons(): Promise<Set<string>> {
  const graph = await buildConnectionGraph();
  const visited = new Set<string>();
  const queue: string[] = [CONFIG.NAMESPACE_COMMONS];

  visited.add(CONFIG.NAMESPACE_COMMONS);

  // Housing is always globally joinable -- all resident homes are reachable.
  visited.add(CONFIG.NAMESPACE_HOUSING);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = graph.get(current);
    if (!neighbors) continue;

    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return visited;
}

/**
 * Find all running pods that are NOT reachable from commons.
 * These are "orphaned" and should be marked as such.
 */
export async function findOrphanedPods(): Promise<string[]> {
  const reachable = await getReachableFromCommons();

  const runningPods = await db
    .select({ id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.status, "running"));

  const orphaned: string[] = [];
  for (const pod of runningPods) {
    if (!reachable.has(pod.id)) {
      orphaned.push(pod.id);
    }
  }

  if (orphaned.length > 0) {
    log.warn(`Found ${orphaned.length} orphaned pods`, { podIds: orphaned });
  }

  return orphaned;
}

/**
 * Remove all connections involving a given pod.
 * Returns the IDs of the removed connections.
 */
export async function removeConnectionsForPod(podId: string): Promise<string[]> {
  const affectedConnections = await db
    .select({ id: connections.id })
    .from(connections)
    .where(or(eq(connections.fromPod, podId), eq(connections.toPod, podId)));

  const removedIds = affectedConnections.map((c) => c.id);

  if (removedIds.length > 0) {
    await db
      .delete(connections)
      .where(inArray(connections.id, removedIds));

    log.info(`Removed ${removedIds.length} connections for pod ${podId}`, { connectionIds: removedIds });
  }

  return removedIds;
}

/**
 * Execute a cascade shutdown starting from a single pod.
 * 1. Remove all connections for the pod
 * 2. Run reachability analysis
 * 3. Return any newly orphaned pods
 */
export async function cascadeShutdown(podId: string): Promise<string[]> {
  log.info(`Running cascade shutdown analysis for pod ${podId}`);

  // Remove connections for the pod being shut down
  await removeConnectionsForPod(podId);

  // Find any pods that are now orphaned
  const orphanedPods = await findOrphanedPods();

  return orphanedPods;
}

/**
 * Get all resident IDs present at a given location (pod ID or namespace).
 */
export async function getResidentsAtLocation(location: string): Promise<string[]> {
  const located = await db
    .select({ residentId: residentLocations.residentId })
    .from(residentLocations)
    .where(eq(residentLocations.location, location));

  return located.map((l) => l.residentId);
}
