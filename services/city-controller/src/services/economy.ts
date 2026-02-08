// ─── Economy Service ───
//
// Handles upkeep deduction for residents and credit pools,
// credit death detection, and transaction recording.

import { eq, sql, inArray } from "drizzle-orm";
import { db, residents, houseRooms, deployedPods, creditPools, nestedContainers, transactions, tickLog } from "@worldbox/db";
import { HOUSE_ROOM_UPKEEP, type HouseRoomType, POD_TIERS, type PodTier } from "@worldbox/types";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("economy");

export interface ResidentUpkeepResult {
  residentId: string;
  upkeep: number;
  creditsBefore: number;
  creditsAfter: number;
  /** Resident was already at zero before this tick -- trigger death */
  shouldDie: boolean;
  /** Resident will be at zero after this tick -- emit warning */
  shouldWarn: boolean;
}

export interface PoolUpkeepResult {
  poolId: string;
  podRef: string;
  upkeep: number;
  balanceBefore: number;
  balanceAfter: number;
  /** Pool is depleted -- trigger pod shutdown */
  shouldShutdown: boolean;
}

/**
 * Deduct upkeep from all alive residents.
 * Uses batch-loaded house rooms to avoid N+1 queries.
 */
export async function deductResidentUpkeep(tickNumber: number): Promise<ResidentUpkeepResult[]> {
  const aliveResidents = await db
    .select({ id: residents.id, credits: residents.credits })
    .from(residents)
    .where(eq(residents.status, "alive"));

  if (aliveResidents.length === 0) return [];

  // Batch load ALL house rooms for alive residents in one query
  const residentIds = aliveResidents.map((a) => a.id);
  const allRooms = await db
    .select({ residentId: houseRooms.residentId, type: houseRooms.type })
    .from(houseRooms)
    .where(inArray(houseRooms.residentId, residentIds));

  // Build lookup: residentId -> room upkeep total
  const roomUpkeepByResident = new Map<string, number>();
  for (const room of allRooms) {
    const roomType = room.type as HouseRoomType;
    const current = roomUpkeepByResident.get(room.residentId) ?? 0;
    roomUpkeepByResident.set(room.residentId, current + (HOUSE_ROOM_UPKEEP[roomType] ?? 0));
  }

  const results: ResidentUpkeepResult[] = [];

  for (const resident of aliveResidents) {
    const roomUpkeep = roomUpkeepByResident.get(resident.id) ?? 0;
    const upkeep = CONFIG.SPARK_UPKEEP_PER_TICK + roomUpkeep;
    const creditsBefore = resident.credits;
    const shouldDie = creditsBefore <= 0;
    const creditsAfter = Math.max(0, creditsBefore - upkeep);
    const shouldWarn = !shouldDie && creditsAfter <= 0;

    // Deduct credits
    await db
      .update(residents)
      .set({
        credits: creditsAfter,
        totalSpent: sql`${residents.totalSpent} + ${Math.min(upkeep, creditsBefore)}`,
      })
      .where(eq(residents.id, resident.id));

    // Record spark upkeep transaction
    const txId = `tx-spark-${resident.id}-tick-${tickNumber}`;
    await db.insert(transactions).values({
      id: txId,
      type: "spark_upkeep",
      fromId: resident.id,
      toId: "system",
      amount: Math.min(CONFIG.SPARK_UPKEEP_PER_TICK, creditsBefore),
      memo: `Tick ${tickNumber} spark upkeep`,
    }).onConflictDoNothing();

    // Record house room upkeep if applicable
    if (roomUpkeep > 0) {
      const roomTxId = `tx-room-${resident.id}-tick-${tickNumber}`;
      await db.insert(transactions).values({
        id: roomTxId,
        type: "house_room_upkeep",
        fromId: resident.id,
        toId: "system",
        amount: Math.min(roomUpkeep, Math.max(0, creditsBefore - CONFIG.SPARK_UPKEEP_PER_TICK)),
        memo: `Tick ${tickNumber} house room upkeep`,
      }).onConflictDoNothing();
    }

    results.push({
      residentId: resident.id,
      upkeep,
      creditsBefore,
      creditsAfter,
      shouldDie,
      shouldWarn,
    });
  }

  return results;
}

/**
 * Deduct upkeep from all running pod credit pools.
 * Uses batch-loaded nested containers to avoid N+1 queries.
 */
export async function deductPoolUpkeep(tickNumber: number): Promise<PoolUpkeepResult[]> {
  const runningPods = await db
    .select({
      podId: deployedPods.id,
      poolId: creditPools.id,
      balance: creditPools.balance,
      podRef: creditPools.podRef,
      tier: deployedPods.tier,
    })
    .from(deployedPods)
    .innerJoin(creditPools, eq(deployedPods.creditPoolId, creditPools.id))
    .where(eq(deployedPods.status, "running"));

  if (runningPods.length === 0) return [];

  // Batch load ALL nested containers for running pods in one query
  const podIds = runningPods.map((p) => p.podId);
  const allContainers = await db
    .select({ parentPodId: nestedContainers.parentPodId, upkeepContribution: nestedContainers.upkeepContribution })
    .from(nestedContainers)
    .where(inArray(nestedContainers.parentPodId, podIds));

  // Build lookup: podId -> extra container upkeep
  const containerUpkeepByPod = new Map<string, number>();
  for (const container of allContainers) {
    const current = containerUpkeepByPod.get(container.parentPodId) ?? 0;
    containerUpkeepByPod.set(container.parentPodId, current + container.upkeepContribution);
  }

  const results: PoolUpkeepResult[] = [];

  for (const pod of runningPods) {
    const tier = pod.tier as PodTier;
    const baseUpkeep = POD_TIERS[tier].upkeepPerTick;
    const containerUpkeep = containerUpkeepByPod.get(pod.podId) ?? 0;
    const upkeep = baseUpkeep + containerUpkeep;
    const balanceBefore = pod.balance;
    const balanceAfter = Math.max(0, balanceBefore - upkeep);
    const shouldShutdown = balanceAfter <= 0;

    // Deduct from pool
    await db
      .update(creditPools)
      .set({
        balance: balanceAfter,
        upkeepPerTick: upkeep,
      })
      .where(eq(creditPools.id, pod.poolId));

    // Record pod upkeep transaction
    const txId = `tx-pod-${pod.podId}-tick-${tickNumber}`;
    await db.insert(transactions).values({
      id: txId,
      type: "pod_upkeep",
      fromId: pod.poolId,
      toId: "system",
      amount: Math.min(upkeep, balanceBefore),
      memo: `Tick ${tickNumber} pod upkeep for ${pod.podId}`,
    }).onConflictDoNothing();

    results.push({
      poolId: pod.poolId,
      podRef: pod.podRef,
      upkeep,
      balanceBefore,
      balanceAfter,
      shouldShutdown,
    });
  }

  return results;
}

/**
 * Log a completed tick to the tick_log table.
 */
export async function recordTick(
  tickNumber: number,
  residentsCharged: number,
  poolsCharged: number,
  residentsKilled: number,
  podsShutdown: number
): Promise<void> {
  await db.insert(tickLog).values({
    tickNumber,
    residentsCharged,
    poolsCharged,
    residentsKilled,
    podsShutdown,
  }).onConflictDoNothing();
}

/**
 * Get the last tick number from the tick log.
 * Returns 0 if no ticks have been recorded.
 */
export async function getLastTickNumber(): Promise<number> {
  const result = await db
    .select({ tickNumber: tickLog.tickNumber })
    .from(tickLog)
    .orderBy(sql`${tickLog.tickNumber} DESC`)
    .limit(1);

  return result.length > 0 ? result[0].tickNumber : 0;
}
