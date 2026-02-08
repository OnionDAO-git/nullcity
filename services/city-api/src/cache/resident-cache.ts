import { eq } from "drizzle-orm";
import { db, residents } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";

const TTL_MS = 30_000; // 30 seconds

interface CacheEntry {
  resident: ResidentRecord;
  cachedAt: number;
}

// Token -> CacheEntry
const tokenCache = new Map<string, CacheEntry>();
// ResidentId -> token (reverse index for targeted invalidation)
const idToToken = new Map<string, string>();

/**
 * Look up a resident by API token. Returns cached result if fresh,
 * otherwise queries DB and caches the result.
 */
export async function getByToken(token: string): Promise<ResidentRecord | null> {
  const entry = tokenCache.get(token);
  if (entry && Date.now() - entry.cachedAt < TTL_MS) {
    return entry.resident;
  }

  const [resident] = await db
    .select()
    .from(residents)
    .where(eq(residents.apiToken, token))
    .limit(1);

  if (!resident) {
    // Remove stale entry if it existed
    tokenCache.delete(token);
    return null;
  }

  tokenCache.set(token, { resident, cachedAt: Date.now() });
  idToToken.set(resident.id, token);
  return resident;
}

/**
 * Update the cached location for a resident after a successful move.
 * Avoids stale location data without a full cache miss.
 */
export function updateLocation(residentId: string, newLocation: string, knownLocations?: string[], knownExits?: string[]): void {
  const token = idToToken.get(residentId);
  if (!token) return;
  const entry = tokenCache.get(token);
  if (!entry) return;

  entry.resident = {
    ...entry.resident,
    currentLocation: newLocation,
    ...(knownLocations !== undefined && { knownLocations }),
    ...(knownExits !== undefined && { knownExits }),
  };
}

/**
 * Remove a specific resident from the cache (e.g. on death).
 */
export function invalidate(residentId: string): void {
  const token = idToToken.get(residentId);
  if (token) {
    tokenCache.delete(token);
  }
  idToToken.delete(residentId);
}

/**
 * Clear the entire cache.
 */
export function invalidateAll(): void {
  tokenCache.clear();
  idToToken.clear();
}
