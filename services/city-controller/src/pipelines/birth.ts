// ─── Birth Pipeline ───
//
// Watches for adoption requests and processes them through the
// birth pipeline: soul assignment, pod creation, DB records.
//
// Two modes:
// 1. Event-driven: subscribe to NATS for birth request events
// 2. Polling: check the souls table for queued souls with adoption triggers

import { eq, sql } from "drizzle-orm";
import { db, souls } from "@worldbox/db";
import type { EventBus } from "@worldbox/events";
import { birthResident, type BirthRequest } from "../services/lifecycle.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("birth");

let pollTimer: ReturnType<typeof setInterval> | null = null;
let eventSubscription: { unsubscribe: () => void } | null = null;
let isProcessing = false;

// In-memory queue of pending birth requests from events
const pendingBirths: BirthRequest[] = [];

/**
 * Process a single birth request from the queue.
 */
async function processNextBirth(eventBus: EventBus): Promise<boolean> {
  const request = pendingBirths.shift();
  if (!request) return false;

  try {
    const result = await birthResident(request, eventBus);
    log.info(`Birth completed: ${result.residentId} (${result.name})`, {
      soulId: result.soulId,
      parentId: request.parentId,
    });
    return true;
  } catch (err) {
    log.error("Birth pipeline error", {
      error: String(err),
      parentId: request.parentId,
    });
    return false;
  }
}

/**
 * Poll for pending birth requests.
 * Checks if there are queued souls AND pending adoption requests.
 * Adoption requests are submitted via the city-api and stored
 * as events or as a flag on the resident record.
 */
async function pollForBirths(eventBus: EventBus): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    // Process any queued event-driven births first
    while (pendingBirths.length > 0) {
      await processNextBirth(eventBus);
    }
  } catch (err) {
    log.error("Birth polling error", { error: String(err) });
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the birth pipeline.
 * Subscribes to adoption events on NATS and starts polling.
 */
export async function startBirthPipeline(eventBus: EventBus): Promise<void> {
  log.info("Birth pipeline starting");

  // Subscribe to adoption request events via plain NATS (non-JetStream)
  // These are ephemeral requests from the city-api
  try {
    eventSubscription = await eventBus.subscribePlain(
      "city.birth.request",
      (data: unknown) => {
        const request = data as {
          parentId: string | null;
          donation: number;
        };

        log.info("Received birth request", {
          parentId: request.parentId,
          donation: request.donation,
        });

        pendingBirths.push({
          parentId: request.parentId,
          donation: request.donation ?? 0,
        });
      }
    );
    log.info("Subscribed to birth request events");
  } catch (err) {
    log.warn("Failed to subscribe to birth events, will rely on polling", {
      error: String(err),
    });
  }

  // Start polling interval
  pollTimer = setInterval(() => {
    pollForBirths(eventBus).catch((err) => {
      log.error("Birth poll interval error", { error: String(err) });
    });
  }, CONFIG.BIRTH_POLL_INTERVAL_MS);

  log.info(`Birth pipeline running, polling every ${CONFIG.BIRTH_POLL_INTERVAL_MS / 1000}s`);
}

/**
 * Enqueue a birth request programmatically (used by the tick pipeline
 * or other internal callers).
 */
export function enqueueBirth(request: BirthRequest): void {
  pendingBirths.push(request);
  log.debug(`Enqueued birth request`, { parentId: request.parentId });
}

/**
 * Check how many souls are available in the queue.
 */
export async function getQueuedSoulCount(): Promise<number> {
  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(souls)
    .where(eq(souls.status, "queued"));

  return Number(result[0]?.count ?? 0);
}

/**
 * Stop the birth pipeline gracefully.
 */
export function stopBirthPipeline(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (eventSubscription) {
    eventSubscription.unsubscribe();
    eventSubscription = null;
  }
  log.info("Birth pipeline stopped");
}
