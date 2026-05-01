import { eq, or, and, inArray } from "drizzle-orm";
import { db, connections, deployedPods, residentLocations, connectionRequests } from "@worldbox/db";
import type { ExitInfo, AccessType, ConnectionVisibility } from "@worldbox/types";

// ─── In-memory connection graph ───

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  bidirectional: boolean;
  visibility: ConnectionVisibility;
  entranceDescription: string;
  exitDescription: string;
  access: { type: string; allowed?: string[] };
}

/** Adjacency list: location -> outgoing edges */
const graph = new Map<string, GraphEdge[]>();

/**
 * Load the full connection graph from the database into memory.
 * Called once at server startup.
 */
export async function loadGraph(): Promise<number> {
  graph.clear();

  const allConnections = await db.select().from(connections);

  for (const conn of allConnections) {
    addEdgeToMemory({
      id: conn.id,
      from: conn.fromPod,
      to: conn.toPod,
      bidirectional: conn.bidirectional,
      visibility: conn.visibility as ConnectionVisibility,
      entranceDescription: conn.entranceDescription,
      exitDescription: conn.exitDescription,
      access: conn.access as { type: string; allowed?: string[] },
    });
  }

  console.log(`[geography] Loaded ${allConnections.length} connections into graph`);
  return allConnections.length;
}

function addEdgeToMemory(edge: GraphEdge): void {
  // Forward edge: from -> to
  if (!graph.has(edge.from)) graph.set(edge.from, []);
  graph.get(edge.from)!.push(edge);

  // If bidirectional, add reverse edge
  if (edge.bidirectional) {
    const reverseEdge: GraphEdge = {
      ...edge,
      from: edge.to,
      to: edge.from,
      entranceDescription: edge.exitDescription || edge.entranceDescription,
      exitDescription: edge.entranceDescription,
    };
    if (!graph.has(edge.to)) graph.set(edge.to, []);
    graph.get(edge.to)!.push(reverseEdge);
  }
}

function removeEdgeFromMemory(connectionId: string): void {
  for (const [location, edges] of graph.entries()) {
    const filtered = edges.filter((e) => e.id !== connectionId);
    if (filtered.length === 0) {
      graph.delete(location);
    } else {
      graph.set(location, filtered);
    }
  }
}

// ─── Public API ───

/**
 * Get all exits from a location, filtered by visibility level.
 * "visible" exits are always shown. "subtle" exits show a hint.
 * "hidden" exits are not shown at all unless resident knows about them.
 */
export function getExits(
  location: string,
  residentId: string,
  knownExits: string[] = []
): ExitInfo[] {
  const edges = graph.get(location) ?? [];

  return edges
    .filter((edge) => {
      // Hidden exits only visible if resident already knows about them
      if (edge.visibility === "hidden" && !knownExits.includes(edge.id)) {
        return false;
      }
      return true;
    })
    .map((edge) => ({
      id: edge.id,
      type: categorizeConnectionType(edge.from, edge.to),
      owner: null, // Resolved separately if needed
      description: edge.entranceDescription,
      access: edge.access.type as AccessType,
      targetPod: edge.to,
    }));
}

/**
 * Get subtle hints for a location (for the explore endpoint).
 */
export function getSubtleHints(location: string, knownExits: string[]): string[] {
  const edges = graph.get(location) ?? [];
  return edges
    .filter((edge) => edge.visibility === "subtle" && !knownExits.includes(edge.id))
    .map((edge) => `You notice something: ${edge.entranceDescription}`);
}

/**
 * Validate that a resident can use a specific exit from their current location.
 * Returns the target location on success, or an error message on failure.
 */
export function validateMove(
  residentId: string,
  fromLocation: string,
  exitId: string
): { ok: true; target: string } | { ok: false; error: string } {
  const edges = graph.get(fromLocation) ?? [];
  const exit = edges.find((e) => e.id === exitId);

  if (!exit) {
    return { ok: false, error: `No exit with ID '${exitId}' from your current location '${fromLocation}'` };
  }

  // Check access control
  const accessType = exit.access.type;
  if (accessType === "private") {
    return { ok: false, error: "This exit is private and cannot be used" };
  }
  if (accessType === "gated" || accessType === "members") {
    const allowed = exit.access.allowed ?? [];
    if (!allowed.includes(residentId)) {
      return { ok: false, error: `You do not have access to use this exit (access: ${accessType})` };
    }
  }
  // "public" — anyone can use

  return { ok: true, target: exit.to };
}

/**
 * Special movement: residents can always go home or to the commons.
 * Home = "null-city-housing/{residentId}"
 * Commons = "null-city-commons"
 */
export function isGloballyAccessible(location: string): boolean {
  return (
    location === "null-city-commons" ||
    location.startsWith("null-city-housing/")
  );
}

/**
 * BFS from commons to find all reachable nodes in the graph.
 */
export function getReachableFromCommons(): Set<string> {
  const visited = new Set<string>();
  const queue: string[] = ["null-city-commons"];
  visited.add("null-city-commons");

  while (queue.length > 0) {
    const current = queue.shift()!;
    const edges = graph.get(current) ?? [];
    for (const edge of edges) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }

  return visited;
}

/**
 * Find all nodes in the graph that are NOT reachable from the commons.
 * These are orphaned pods that should eventually be cleaned up.
 */
export function findOrphans(): string[] {
  const reachable = getReachableFromCommons();
  const allNodes = new Set(graph.keys());

  // Also add all "to" targets as nodes
  for (const edges of graph.values()) {
    for (const edge of edges) {
      allNodes.add(edge.to);
    }
  }

  const orphans: string[] = [];
  for (const node of allNodes) {
    // Housing pods and commons are never orphans
    if (node.startsWith("null-city-housing/") || node === "null-city-commons") {
      continue;
    }
    if (!reachable.has(node)) {
      orphans.push(node);
    }
  }

  return orphans;
}

/**
 * Add a new connection to both the in-memory graph and the database.
 */
export async function addConnection(conn: {
  id: string;
  fromPod: string;
  toPod: string;
  bidirectional: boolean;
  visibility: ConnectionVisibility;
  entranceDescription: string;
  exitDescription: string;
  access: { type: string; allowed?: string[] };
}): Promise<void> {
  // Persist to DB
  await db.insert(connections).values({
    id: conn.id,
    fromPod: conn.fromPod,
    toPod: conn.toPod,
    bidirectional: conn.bidirectional,
    visibility: conn.visibility,
    entranceDescription: conn.entranceDescription,
    exitDescription: conn.exitDescription,
    access: conn.access,
  });

  // Add to in-memory graph
  addEdgeToMemory(conn);
}

/**
 * Remove a connection from both the in-memory graph and the database.
 */
export async function removeConnection(connectionId: string): Promise<void> {
  await db.delete(connections).where(eq(connections.id, connectionId));
  removeEdgeFromMemory(connectionId);
}

/**
 * Count existing connections on a pod (both from and to, counting unique IDs).
 */
export function countConnectionsForPod(podLocation: string): number {
  const outgoing = graph.get(podLocation) ?? [];
  // Only count unique connection IDs to avoid double-counting bidirectional connections
  const seen = new Set<string>();
  for (const edge of outgoing) {
    seen.add(edge.id);
  }

  // Also check if this pod is a target of any connections
  for (const edges of graph.values()) {
    for (const edge of edges) {
      if (edge.to === podLocation) {
        seen.add(edge.id);
      }
    }
  }

  return seen.size;
}

/**
 * Get all residents currently at a given location.
 */
export async function getResidentsAtLocation(location: string): Promise<string[]> {
  const rows = await db
    .select({ residentId: residentLocations.residentId })
    .from(residentLocations)
    .where(eq(residentLocations.location, location));

  return rows.map((r) => r.residentId);
}

/**
 * Get the raw graph for debugging/introspection.
 */
export function getGraph(): Map<string, GraphEdge[]> {
  return graph;
}

// ─── Helpers ───

function categorizeConnectionType(
  from: string,
  to: string
): "resident-built" | "system" | "global" {
  // System connections are those involving the commons or housing
  if (
    from === "null-city-commons" ||
    to === "null-city-commons" ||
    from.startsWith("null-city-housing/") ||
    to.startsWith("null-city-housing/")
  ) {
    return "system";
  }
  return "resident-built";
}
