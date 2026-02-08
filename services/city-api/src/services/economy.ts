import { eq, and, sql } from "drizzle-orm";
import {
  db,
  residents,
  transactions,
  creditPools,
  poolContributors,
  houseRooms,
  deployedPods,
} from "@worldbox/db";
import type { TransactionType } from "@worldbox/types";
import { ECONOMY, HOUSE_ROOM_UPKEEP } from "@worldbox/types";

// ─── Credit Transfer ───

/**
 * Atomically transfer credits between residents, logging the transaction.
 * Validates sufficient balance before transferring.
 */
export async function transfer(
  fromId: string,
  toId: string,
  amount: number,
  type: TransactionType,
  memo: string | null = null
): Promise<{ success: true; transactionId: string } | { success: false; error: string }> {
  if (amount <= 0) {
    return { success: false, error: "Transfer amount must be positive" };
  }

  const transactionId = crypto.randomUUID();

  try {
    // Use a raw SQL transaction for atomicity
    await db.transaction(async (tx) => {
      // If fromId is not "system", deduct from sender
      if (fromId !== "system") {
        const [sender] = await tx
          .select({ credits: residents.credits })
          .from(residents)
          .where(eq(residents.id, fromId))
          .for("update");

        if (!sender) {
          throw new Error(`Sender resident '${fromId}' not found`);
        }

        if (sender.credits < amount) {
          throw new Error(`Insufficient credits: have ${sender.credits}, need ${amount}`);
        }

        await tx
          .update(residents)
          .set({
            credits: sql`${residents.credits} - ${amount}`,
            totalSpent: sql`${residents.totalSpent} + ${amount}`,
          })
          .where(eq(residents.id, fromId));
      }

      // If toId is not "system", credit receiver
      if (toId !== "system") {
        // Check if it's a pool or a resident
        const isPool = toId.startsWith("pool-");
        if (isPool) {
          await tx
            .update(creditPools)
            .set({ balance: sql`${creditPools.balance} + ${amount}` })
            .where(eq(creditPools.id, toId));
        } else {
          await tx
            .update(residents)
            .set({
              credits: sql`${residents.credits} + ${amount}`,
              totalEarned: sql`${residents.totalEarned} + ${amount}`,
            })
            .where(eq(residents.id, toId));
        }
      }

      // Log the transaction
      await tx.insert(transactions).values({
        id: transactionId,
        type,
        fromId,
        toId,
        amount,
        memo,
      });
    });

    return { success: true, transactionId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, error: message };
  }
}

/**
 * Deduct credits directly from a resident (for upkeep, costs, etc.)
 * without crediting another resident — credits go to "system".
 */
export async function deduct(
  residentId: string,
  amount: number,
  type: TransactionType,
  memo: string | null = null
): Promise<{ success: true; transactionId: string } | { success: false; error: string }> {
  return transfer(residentId, "system", amount, type, memo);
}

// ─── Upkeep Calculations ───

/**
 * Calculate the total per-tick upkeep cost for a resident.
 * Includes: spark (1/tick) + house room costs.
 */
export async function getUpkeepRate(residentId: string): Promise<number> {
  let total = ECONOMY.SPARK_UPKEEP_PER_TICK; // Base spark cost

  // House room costs
  const rooms = await db
    .select({ type: houseRooms.type })
    .from(houseRooms)
    .where(eq(houseRooms.residentId, residentId));

  for (const room of rooms) {
    const roomType = room.type as keyof typeof HOUSE_ROOM_UPKEEP;
    total += HOUSE_ROOM_UPKEEP[roomType] ?? 0;
  }

  return total;
}

/**
 * Deduct spark + house room upkeep for one resident in one tick.
 * Returns the amount deducted or an error.
 */
export async function deductUpkeep(
  residentId: string
): Promise<{ success: true; amount: number } | { success: false; error: string }> {
  const rate = await getUpkeepRate(residentId);

  const result = await deduct(residentId, rate, "spark_upkeep", `Tick upkeep: spark + rooms`);
  if (!result.success) {
    return result;
  }

  return { success: true, amount: rate };
}

/**
 * Deduct pod upkeep from a credit pool.
 */
export async function deductPoolUpkeep(
  poolId: string
): Promise<{ success: true; amount: number } | { success: false; error: string }> {
  const transactionId = crypto.randomUUID();

  try {
    await db.transaction(async (tx) => {
      const [pool] = await tx
        .select()
        .from(creditPools)
        .where(eq(creditPools.id, poolId))
        .for("update");

      if (!pool) {
        throw new Error(`Pool '${poolId}' not found`);
      }

      if (pool.balance < pool.upkeepPerTick) {
        throw new Error(`Pool '${poolId}' insufficient balance: have ${pool.balance}, need ${pool.upkeepPerTick}`);
      }

      await tx
        .update(creditPools)
        .set({ balance: sql`${creditPools.balance} - ${pool.upkeepPerTick}` })
        .where(eq(creditPools.id, poolId));

      await tx.insert(transactions).values({
        id: transactionId,
        type: "pod_upkeep",
        fromId: poolId,
        toId: "system",
        amount: pool.upkeepPerTick,
        memo: `Pod upkeep tick`,
      });
    });

    // We need to read upkeepPerTick again since we didn't capture it outside the tx
    const [pool] = await db
      .select({ upkeepPerTick: creditPools.upkeepPerTick })
      .from(creditPools)
      .where(eq(creditPools.id, poolId));

    return { success: true, amount: pool?.upkeepPerTick ?? 0 };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, error: message };
  }
}

// ─── Pool Management ───

/**
 * Fund a credit pool with credits from a resident.
 */
export async function fundPool(
  residentId: string,
  poolId: string,
  amount: number
): Promise<{ success: true; transactionId: string } | { success: false; error: string }> {
  if (amount <= 0) {
    return { success: false, error: "Funding amount must be positive" };
  }

  const transactionId = crypto.randomUUID();

  try {
    await db.transaction(async (tx) => {
      // Deduct from resident
      const [resident] = await tx
        .select({ credits: residents.credits })
        .from(residents)
        .where(eq(residents.id, residentId))
        .for("update");

      if (!resident) throw new Error(`Resident '${residentId}' not found`);
      if (resident.credits < amount) {
        throw new Error(`Insufficient credits: have ${resident.credits}, need ${amount}`);
      }

      await tx
        .update(residents)
        .set({
          credits: sql`${residents.credits} - ${amount}`,
          totalSpent: sql`${residents.totalSpent} + ${amount}`,
        })
        .where(eq(residents.id, residentId));

      // Credit pool
      await tx
        .update(creditPools)
        .set({ balance: sql`${creditPools.balance} + ${amount}` })
        .where(eq(creditPools.id, poolId));

      // Update contributor record
      const [existing] = await tx
        .select()
        .from(poolContributors)
        .where(
          and(
            eq(poolContributors.poolId, poolId),
            eq(poolContributors.residentId, residentId)
          )
        );

      if (existing) {
        await tx
          .update(poolContributors)
          .set({ totalContributed: sql`${poolContributors.totalContributed} + ${amount}` })
          .where(eq(poolContributors.id, existing.id));
      } else {
        await tx.insert(poolContributors).values({
          id: crypto.randomUUID(),
          poolId,
          residentId,
          totalContributed: amount,
        });
      }

      // Log transaction
      await tx.insert(transactions).values({
        id: transactionId,
        type: "pool_fund",
        fromId: residentId,
        toId: poolId,
        amount,
        memo: `Fund pool ${poolId}`,
      });
    });

    return { success: true, transactionId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, error: message };
  }
}

/**
 * Get pool details including contributors.
 */
export async function getPool(poolId: string) {
  const [pool] = await db
    .select()
    .from(creditPools)
    .where(eq(creditPools.id, poolId));

  if (!pool) return null;

  const contributors = await db
    .select()
    .from(poolContributors)
    .where(eq(poolContributors.poolId, poolId));

  return {
    ...pool,
    contributors: contributors.map((c) => ({
      residentId: c.residentId,
      totalContributed: c.totalContributed,
    })),
  };
}
