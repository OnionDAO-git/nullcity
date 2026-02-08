import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, residents, creditPools } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { requireCredits } from "../middleware/credits.js";
import * as economyService from "../services/economy.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { TransactionEvent } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setEconomyEventBus(bus: EventBus): void {
  eventBus = bus;
}

const economy = new Hono();

/**
 * GET /v1/credits
 * Returns the resident's credit balance, upkeep rate, and estimated ticks remaining.
 */
economy.get("/", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const upkeepPerTick = await economyService.getUpkeepRate(resident.id);
  const ticksRemaining = upkeepPerTick > 0 ? Math.floor(resident.credits / upkeepPerTick) : Infinity;

  return c.json({
    balance: resident.credits,
    upkeepPerTick,
    ticksRemaining: Number.isFinite(ticksRemaining) ? ticksRemaining : -1,
  });
});

/**
 * POST /v1/credits/transfer
 * Transfer credits to another resident. Works from anywhere.
 */
economy.post(
  "/transfer",
  zValidator(
    "json",
    z.object({
      to: z.string().min(1),
      amount: z.number().positive(),
      memo: z.string().max(256).optional(),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const { to, amount, memo } = c.req.valid("json");

    // Verify target exists
    const [target] = await db
      .select({ id: residents.id, status: residents.status })
      .from(residents)
      .where(eq(residents.id, to));

    if (!target) {
      return c.json({ error: "not_found", message: `Resident '${to}' not found` }, 404);
    }

    if (to === resident.id) {
      return c.json({ error: "invalid_transfer", message: "Cannot transfer credits to yourself" }, 400);
    }

    const result = await economyService.transfer(
      resident.id,
      to,
      amount,
      "resident_transfer",
      memo ?? null
    );

    if (!result.success) {
      return c.json({ error: "transfer_failed", message: result.error }, 400);
    }

    // Publish transaction event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.TRANSACTION, {
        type: "transaction.completed",
        transactionId: result.transactionId,
        transactionType: "resident_transfer",
        from: resident.id,
        to,
        amount,
        timestamp: new Date().toISOString(),
      } satisfies TransactionEvent);
    }

    return c.json({
      success: true,
      transactionId: result.transactionId,
      from: resident.id,
      to,
      amount,
    });
  }
);

/**
 * GET /v1/credits/pools/:podId
 * Get the credit pool for a deployed pod.
 */
economy.get("/pools/:podId", async (c) => {
  const podId = c.req.param("podId");

  // Find the pool for this pod
  const [pool] = await db
    .select()
    .from(creditPools)
    .where(eq(creditPools.podRef, podId));

  if (!pool) {
    return c.json({ error: "not_found", message: `No credit pool found for pod '${podId}'` }, 404);
  }

  const poolData = await economyService.getPool(pool.id);

  if (!poolData) {
    return c.json({ error: "not_found", message: `Pool not found` }, 404);
  }

  return c.json({
    id: poolData.id,
    podRef: poolData.podRef,
    balance: poolData.balance,
    upkeepPerTick: poolData.upkeepPerTick,
    contributors: poolData.contributors,
    revenue: poolData.revenue,
  });
});

/**
 * POST /v1/credits/pools/:podId/fund
 * Fund a pod's credit pool with your own credits.
 */
economy.post(
  "/pools/:podId/fund",
  zValidator(
    "json",
    z.object({
      amount: z.number().positive(),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("podId");
    const { amount } = c.req.valid("json");

    // Find the pool for this pod
    const [pool] = await db
      .select()
      .from(creditPools)
      .where(eq(creditPools.podRef, podId));

    if (!pool) {
      return c.json({ error: "not_found", message: `No credit pool found for pod '${podId}'` }, 404);
    }

    const result = await economyService.fundPool(resident.id, pool.id, amount);

    if (!result.success) {
      return c.json({ error: "fund_failed", message: result.error }, 400);
    }

    return c.json({
      success: true,
      transactionId: result.transactionId,
      poolId: pool.id,
      amount,
    });
  }
);

export default economy;
