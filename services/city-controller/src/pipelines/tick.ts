// ─── Economy Tick Pipeline ───
//
// Runs every 5 minutes. Deducts upkeep from all residents and pools,
// detects credit deaths and pool depletions, and publishes events.

import type { EventBus } from "@worldbox/events";
import { SUBJECTS } from "@worldbox/events";
import type { TickEvent, CreditWarningEvent, PoolDepletedEvent } from "@worldbox/types";
import {
  deductResidentUpkeep,
  deductPoolUpkeep,
  recordTick,
  getLastTickNumber,
} from "../services/economy.js";
import { killResident } from "../services/lifecycle.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("tick");

let tickTimer: ReturnType<typeof setInterval> | null = null;
let currentTickNumber = 0;
let isProcessing = false;

/**
 * Execute a single economy tick.
 */
async function processTick(eventBus: EventBus): Promise<void> {
  if (isProcessing) {
    log.warn("Previous tick still processing, skipping");
    return;
  }

  isProcessing = true;
  currentTickNumber++;

  const tickStart = Date.now();
  log.info(`=== Tick ${currentTickNumber} starting ===`);

  let residentsCharged = 0;
  let residentsKilled = 0;
  let poolsCharged = 0;
  let podsShutdown = 0;

  try {
    // ─── Resident Upkeep ───
    const residentResults = await deductResidentUpkeep(currentTickNumber);
    residentsCharged = residentResults.length;

    // Process credit death warnings
    for (const result of residentResults) {
      if (result.shouldWarn) {
        const warningEvent: CreditWarningEvent = {
          type: "economy.credit_warning",
          residentId: result.residentId,
          balance: result.creditsAfter,
          upkeepPerTick: result.upkeep,
          ticksRemaining: 0,
          timestamp: new Date().toISOString(),
        };
        await eventBus.publish(SUBJECTS.CREDIT_WARNING, warningEvent);
        log.warn(`Credit warning for resident ${result.residentId}`, {
          balance: result.creditsAfter,
          upkeep: result.upkeep,
        });
      }
    }

    // Process credit deaths (residents that were already at 0 last tick)
    for (const result of residentResults) {
      if (result.shouldDie) {
        try {
          await killResident(result.residentId, "credits", eventBus);
          residentsKilled++;
        } catch (err) {
          log.error(`Failed to kill resident ${result.residentId}`, { error: String(err) });
        }
      }
    }

    // ─── Pool Upkeep ───
    const poolResults = await deductPoolUpkeep(currentTickNumber);
    poolsCharged = poolResults.length;

    // Process pool depletions -- publish events so the pod pipeline can handle shutdown
    for (const result of poolResults) {
      if (result.shouldShutdown) {
        const depletedEvent: PoolDepletedEvent = {
          type: "economy.pool_depleted",
          poolId: result.poolId,
          podRef: result.podRef,
          timestamp: new Date().toISOString(),
        };
        await eventBus.publish(SUBJECTS.POOL_DEPLETED, depletedEvent);
        podsShutdown++;
        log.warn(`Pool ${result.poolId} depleted, pod ${result.podRef} will shut down`, {
          balance: result.balanceAfter,
          upkeep: result.upkeep,
        });
      }
    }

    // ─── Record Tick ───
    await recordTick(currentTickNumber, residentsCharged, poolsCharged, residentsKilled, podsShutdown);

    // ─── Publish Tick Event ───
    const tickEvent: TickEvent = {
      type: "economy.tick",
      tickNumber: currentTickNumber,
      timestamp: new Date().toISOString(),
    };
    await eventBus.publish(SUBJECTS.TICK, tickEvent);

    const tickDuration = Date.now() - tickStart;
    log.info(`=== Tick ${currentTickNumber} complete ===`, {
      durationMs: tickDuration,
      residentsCharged,
      residentsKilled,
      poolsCharged,
      podsShutdown,
    });
  } catch (err) {
    log.error(`Tick ${currentTickNumber} failed`, { error: String(err) });
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the tick pipeline.
 * Resumes from the last recorded tick number.
 */
export async function startTickPipeline(eventBus: EventBus): Promise<void> {
  currentTickNumber = await getLastTickNumber();
  log.info(`Tick pipeline starting from tick ${currentTickNumber}`);

  // Run first tick immediately
  await processTick(eventBus);

  // Schedule recurring ticks
  tickTimer = setInterval(() => {
    processTick(eventBus).catch((err) => {
      log.error("Tick pipeline error", { error: String(err) });
    });
  }, CONFIG.TICK_INTERVAL_MS);

  log.info(`Tick pipeline running every ${CONFIG.TICK_INTERVAL_MS / 1000}s`);
}

/**
 * Stop the tick pipeline gracefully.
 */
export function stopTickPipeline(): void {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
    log.info("Tick pipeline stopped");
  }
}
