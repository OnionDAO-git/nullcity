import type { Context, Next } from "hono";
import { eq, sql } from "drizzle-orm";
import { db, residents } from "@worldbox/db";
import type { ResidentRecord } from "./auth.js";

/**
 * Factory function that returns middleware performing an atomic
 * credit check-and-deduct using SELECT FOR UPDATE.
 *
 * This eliminates the race condition where a stale balance from
 * auth middleware could allow double-spending between concurrent requests.
 *
 * @param costOrFn - Either a fixed cost number, or a function that
 *   receives the context and returns the cost (for dynamic pricing).
 */
export function requireCredits(costOrFn: number | ((c: Context) => number | Promise<number>)) {
  return async (c: Context, next: Next) => {
    const resident = c.get("resident") as ResidentRecord;

    const cost = typeof costOrFn === "function" ? await costOrFn(c) : costOrFn;

    // Atomic check-and-deduct: SELECT FOR UPDATE prevents concurrent double-spend
    const result = await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select({ credits: residents.credits })
        .from(residents)
        .where(eq(residents.id, resident.id))
        .for("update");

      if (!fresh || fresh.credits < cost) {
        return { success: false as const, available: fresh?.credits ?? 0 };
      }

      await tx
        .update(residents)
        .set({
          credits: sql`${residents.credits} - ${cost}`,
          totalSpent: sql`${residents.totalSpent} + ${cost}`,
        })
        .where(eq(residents.id, resident.id));

      return { success: true as const, available: fresh.credits };
    });

    if (!result.success) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `This operation costs ${cost} credits but you only have ${result.available}`,
          required: cost,
          available: result.available,
        },
        402
      );
    }

    // Attach the computed cost to context for route handlers to use
    c.set("operationCost", cost);
    c.set("creditsDeducted", true);
    await next();
  };
}
