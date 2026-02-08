// ─── Percept Stream ───

import type { CityClient } from "../city/api.js";

export interface Percept {
  type: string;
  data: unknown;
  timestamp: number;
}

/**
 * Gather perceptions from the agent's environment.
 */
export async function gatherPercepts(city: CityClient): Promise<Percept[]> {
  const percepts: Percept[] = [];
  const now = Date.now();

  try {
    const [location, identity] = await Promise.all([
      city.getLocation(),
      city.getIdentity(),
    ]);

    percepts.push(
      { type: "location", data: location, timestamp: now },
      { type: "identity", data: identity, timestamp: now },
    );
  } catch (err) {
    percepts.push({
      type: "error",
      data: { message: err instanceof Error ? err.message : "perception failed" },
      timestamp: now,
    });
  }

  return percepts;
}
