import { eq, and, sql } from "drizzle-orm";
import {
  db,
  agents,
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
 * Atomically transfer credits between agents, logging the transaction.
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
          .select({ credits: agents.credits })
          .from(agents)
          .where(eq(agents.id, fromId))
          .for("update");

        if (!sender) {
          throw new Error(`Sender agent '${fromId}' not found`);
        }

        if (sender.credits < amount) {
          throw new Error(`Insufficient credits: have ${sender.credits}, need ${amount}`);
        }

        await tx
          .update(agents)
          .set({
            credits: sql`${agents.credits} - ${amount}`,
            totalSpent: sql`${agents.totalSpent} + ${amount}`,
          })
          .where(eq(agents.id, fromId));
      }

      // If toId is not "system", credit receiver
      if (toId !== "system") {
        // Check if it's a pool or an agent
        const isPool = toId.startsWith("pool-");
        if (isPool) {
          await tx
            .update(creditPools)
            .set({ balance: sql`${creditPools.balance} + ${amount}` })
            .where(eq(creditPools.id, toId));
        } else {
          await tx
            .update(agents)
            .set({
              credits: sql`${agents.credits} + ${amount}`,
              totalEarned: sql`${agents.totalEarned} + ${amount}`,
            })
            .where(eq(agents.id, toId));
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
 * Deduct credits directly from an agent (for upkeep, costs, etc.)
 * without crediting another agent — credits go to "system".
 */
export async function deduct(
  agentId: string,
  amount: number,
  type: TransactionType,
  memo: string | null = null
): Promise<{ success: true; transactionId: string } | { success: false; error: string }> {
  return transfer(agentId, "system", amount, type, memo);
}

// ─── Upkeep Calculations ───

/**
 * Calculate the total per-tick upkeep cost for an agent.
 * Includes: spark (1/tick) + house room costs.
 */
export async function getUpkeepRate(agentId: string): Promise<number> {
  let total = ECONOMY.SPARK_UPKEEP_PER_TICK; // Base spark cost

  // House room costs
  const rooms = await db
    .select({ type: houseRooms.type })
    .from(houseRooms)
    .where(eq(houseRooms.agentId, agentId));

  for (const room of rooms) {
    const roomType = room.type as keyof typeof HOUSE_ROOM_UPKEEP;
    total += HOUSE_ROOM_UPKEEP[roomType] ?? 0;
  }

  return total;
}

/**
 * Deduct spark + house room upkeep for one agent in one tick.
 * Returns the amount deducted or an error.
 */
export async function deductUpkeep(
  agentId: string
): Promise<{ success: true; amount: number } | { success: false; error: string }> {
  const rate = await getUpkeepRate(agentId);

  const result = await deduct(agentId, rate, "spark_upkeep", `Tick upkeep: spark + rooms`);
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
 * Fund a credit pool with credits from an agent.
 */
export async function fundPool(
  agentId: string,
  poolId: string,
  amount: number
): Promise<{ success: true; transactionId: string } | { success: false; error: string }> {
  if (amount <= 0) {
    return { success: false, error: "Funding amount must be positive" };
  }

  const transactionId = crypto.randomUUID();

  try {
    await db.transaction(async (tx) => {
      // Deduct from agent
      const [agent] = await tx
        .select({ credits: agents.credits })
        .from(agents)
        .where(eq(agents.id, agentId))
        .for("update");

      if (!agent) throw new Error(`Agent '${agentId}' not found`);
      if (agent.credits < amount) {
        throw new Error(`Insufficient credits: have ${agent.credits}, need ${amount}`);
      }

      await tx
        .update(agents)
        .set({
          credits: sql`${agents.credits} - ${amount}`,
          totalSpent: sql`${agents.totalSpent} + ${amount}`,
        })
        .where(eq(agents.id, agentId));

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
            eq(poolContributors.agentId, agentId)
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
          agentId,
          totalContributed: amount,
        });
      }

      // Log transaction
      await tx.insert(transactions).values({
        id: transactionId,
        type: "pool_fund",
        fromId: agentId,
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
      agentId: c.agentId,
      totalContributed: c.totalContributed,
    })),
  };
}
