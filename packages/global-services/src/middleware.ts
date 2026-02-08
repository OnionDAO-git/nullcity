import type { Context, Next } from "hono";
import { eq, sql } from "drizzle-orm";
import type { ServiceManifest, ResidentContext, ServiceDependencies } from "./types.js";

// ─── Availability Check ───

/**
 * Returns true if the given location matches any of the availability patterns.
 *
 * Pattern rules:
 * - "*" matches everything
 * - "dynamic" means availability depends on infrastructure (always passes this check;
 *   infrastructure check is separate)
 * - "null-city-housing/*" matches any location starting with "null-city-housing/"
 * - Exact strings match exactly
 */
function locationMatchesPattern(location: string, pattern: string): boolean {
  if (pattern === "*") return true;
  if (pattern === "dynamic") return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1); // "null-city-housing/"
    return location.startsWith(prefix) || location === pattern.slice(0, -2);
  }
  return location === pattern;
}

/**
 * Middleware factory: verifies that the resident's current location matches
 * the service's availability rules.
 *
 * Must run after auth middleware has set the resident context.
 */
export function checkAvailability(manifest: ServiceManifest) {
  return async (c: Context, next: Next) => {
    const resident = c.get("resident") as ResidentContext;

    if (!resident) {
      return c.json(
        { error: "unauthorized", message: "Resident context not available" },
        401
      );
    }

    const location = resident.currentLocation;
    const { availability } = manifest;

    // Check location patterns
    const locationAllowed = availability.locations.some((pattern) =>
      locationMatchesPattern(location, pattern)
    );

    if (!locationAllowed) {
      return c.json(
        {
          error: "service_unavailable",
          message: `The "${manifest.name}" service is not available at your current location (${location}).`,
          availableAt: availability.locations,
        },
        403
      );
    }

    // If the service requires specific infrastructure, the city-api should
    // verify that the infrastructure pod exists at the resident's location.
    // For now, we pass a header hint so city-api can enforce this upstream.
    if (availability.requiresInfrastructure) {
      // The city-api is responsible for checking infrastructure pods.
      // We set a marker on context so upstream middleware can verify.
      c.set("requiredInfrastructure", availability.requiresInfrastructure);
    }

    await next();
  };
}

// ─── Credit Deduction ───

/**
 * Deducts credits from the resident's balance atomically using SELECT FOR UPDATE,
 * logs a transaction record, and publishes the transaction event to the event bus.
 *
 * Uses the injected ServiceDependencies for database and event bus access.
 */
export async function deductCredits(
  deps: ServiceDependencies,
  residentId: string,
  amount: number,
  serviceId: string,
  memo: string
): Promise<string> {
  // We need the raw schema tables from @worldbox/db
  const { residents, transactions } = await import("@worldbox/db");
  const { SUBJECTS } = await import("@worldbox/events");

  const transactionId = `txn-gs-${serviceId}-${residentId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date();

  // Atomic check-and-deduct using SELECT FOR UPDATE
  await deps.db.transaction(async (tx: any) => {
    const [fresh] = await tx
      .select({ credits: residents.credits })
      .from(residents)
      .where(eq(residents.id, residentId))
      .for("update");

    if (!fresh || fresh.credits < amount) {
      throw new Error(
        `Insufficient credits: have ${fresh?.credits ?? 0}, need ${amount}`
      );
    }

    await tx
      .update(residents)
      .set({
        credits: sql`${residents.credits} - ${amount}`,
        totalSpent: sql`${residents.totalSpent} + ${amount}`,
      })
      .where(eq(residents.id, residentId));

    await tx.insert(transactions).values({
      id: transactionId,
      type: "global_service_call",
      fromId: residentId,
      toId: "system",
      amount,
      memo: `[${serviceId}] ${memo}`,
      timestamp: now,
    });
  });

  // Publish event to NATS (best-effort with retry handled by EventBus)
  deps.eventBus
    ?.publish(SUBJECTS.TRANSACTION, {
      type: "transaction.completed",
      transactionId,
      transactionType: "global_service_call",
      from: residentId,
      to: "system",
      amount,
      timestamp: now.toISOString(),
    })
    .catch((err: unknown) => {
      console.error(
        `[global-services] Failed to publish transaction event for ${serviceId}:`,
        err
      );
    });

  return transactionId;
}

// ─── Rate Limiter ───

/**
 * In-memory sliding window rate limiter, keyed by resident ID.
 */
const rateLimitWindows = new Map<string, number[]>();

let rateLimitCleanupInterval: ReturnType<typeof setInterval> | null = null;

export function startRateLimiterCleanup(): void {
  if (rateLimitCleanupInterval) return;
  rateLimitCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of rateLimitWindows) {
      const valid = timestamps.filter((t) => now - t < 60_000);
      if (valid.length === 0) {
        rateLimitWindows.delete(key);
      } else {
        rateLimitWindows.set(key, valid);
      }
    }
  }, 5 * 60_000);
}

export function stopRateLimiterCleanup(): void {
  if (rateLimitCleanupInterval) {
    clearInterval(rateLimitCleanupInterval);
    rateLimitCleanupInterval = null;
  }
}

// Auto-start cleanup on module load
startRateLimiterCleanup();

/**
 * Middleware factory: per-resident rate limiting with configurable max requests per minute.
 * Must run after auth middleware has set the resident context.
 */
export function rateLimiter(maxPerMinute: number) {
  const windowMs = 60_000;

  return async (c: Context, next: Next) => {
    const resident = c.get("resident") as ResidentContext;
    if (!resident) {
      return c.json(
        { error: "unauthorized", message: "Resident context not available" },
        401
      );
    }

    const now = Date.now();
    const key = `${resident.id}`;
    let timestamps = rateLimitWindows.get(key) ?? [];

    // Discard timestamps outside the current window
    timestamps = timestamps.filter((t) => now - t < windowMs);

    if (timestamps.length >= maxPerMinute) {
      const oldestInWindow = timestamps[0];
      const retryAfterMs = windowMs - (now - oldestInWindow);
      const retryAfterSec = Math.ceil(retryAfterMs / 1000);

      c.header("Retry-After", String(retryAfterSec));
      c.header("X-RateLimit-Limit", String(maxPerMinute));
      c.header("X-RateLimit-Remaining", "0");
      c.header(
        "X-RateLimit-Reset",
        String(Math.ceil((oldestInWindow + windowMs) / 1000))
      );

      return c.json(
        {
          error: "rate_limited",
          message: `Rate limit exceeded. Max ${maxPerMinute} requests per minute.`,
          retryAfterSeconds: retryAfterSec,
        },
        429
      );
    }

    timestamps.push(now);
    rateLimitWindows.set(key, timestamps);

    c.header("X-RateLimit-Limit", String(maxPerMinute));
    c.header(
      "X-RateLimit-Remaining",
      String(maxPerMinute - timestamps.length)
    );

    await next();
  };
}
