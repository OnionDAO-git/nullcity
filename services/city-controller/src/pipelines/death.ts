// ─── Death Pipeline ───
//
// Monitors for two death triggers:
// 1. Lifespan expiry — residents whose maxDeathTime has passed
// 2. Credit depletion — handled by the tick pipeline via killResident()
//
// This module runs a periodic check for lifespan expiry.

import type { EventBus } from "@worldbox/events";
import { findExpiredResidents, killResident } from "../services/lifecycle.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("death");

let checkTimer: ReturnType<typeof setInterval> | null = null;
let isProcessing = false;

/**
 * Check for residents whose lifespan has expired and execute death pipeline.
 */
async function checkLifespanExpiry(eventBus: EventBus): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const expiredResidents = await findExpiredResidents();

    if (expiredResidents.length > 0) {
      log.info(`Found ${expiredResidents.length} residents with expired lifespans`);
    }

    for (const residentId of expiredResidents) {
      try {
        log.info(`Resident ${residentId} lifespan expired, initiating natural death`);
        await killResident(residentId, "natural", eventBus);
      } catch (err) {
        log.error(`Failed to process natural death for ${residentId}`, {
          error: String(err),
        });
      }
    }
  } catch (err) {
    log.error("Lifespan check error", { error: String(err) });
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the death monitoring pipeline.
 * Checks for lifespan expiry every LIFESPAN_CHECK_INTERVAL_MS.
 */
export async function startDeathPipeline(eventBus: EventBus): Promise<void> {
  log.info("Death pipeline starting");

  // Run initial check
  await checkLifespanExpiry(eventBus);

  // Schedule periodic checks
  checkTimer = setInterval(() => {
    checkLifespanExpiry(eventBus).catch((err) => {
      log.error("Death pipeline interval error", { error: String(err) });
    });
  }, CONFIG.LIFESPAN_CHECK_INTERVAL_MS);

  log.info(`Death pipeline running, checking every ${CONFIG.LIFESPAN_CHECK_INTERVAL_MS / 1000}s`);
}

/**
 * Stop the death monitoring pipeline gracefully.
 */
export function stopDeathPipeline(): void {
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  log.info("Death pipeline stopped");
}
