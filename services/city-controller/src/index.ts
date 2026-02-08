// ─── Null City Controller ───
//
// The background operator for Null City. Manages:
// - Economy ticks (upkeep deduction every 5 minutes)
// - Resident births (soul assignment + pod creation)
// - Resident deaths (lifespan expiry + credit depletion)
// - Pod lifecycle (orphan detection, cascade shutdowns)
//
// Connects to: PostgreSQL (Drizzle), NATS JetStream, Kubernetes API.

import { db } from "@worldbox/db";
import { EventBus } from "@worldbox/events";
import { ensureNamespaces } from "./k8s.js";
import { CONFIG } from "./config.js";
import { log } from "./logger.js";

// Pipelines
import { startTickPipeline, stopTickPipeline } from "./pipelines/tick.js";
import { startBirthPipeline, stopBirthPipeline } from "./pipelines/birth.js";
import { startDeathPipeline, stopDeathPipeline } from "./pipelines/death.js";
import { startPodPipeline, stopPodPipeline } from "./pipelines/pods.js";

const eventBus = new EventBus(CONFIG.NATS_URL);
let isShuttingDown = false;

/**
 * Graceful shutdown handler.
 * Stops all pipelines, disconnects from NATS, and exits.
 */
async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  log.info(`Received ${signal}, shutting down gracefully...`);

  // Stop all pipelines (order: tick first to prevent new deaths, then others)
  stopTickPipeline();
  stopBirthPipeline();
  stopDeathPipeline();
  stopPodPipeline();

  // Disconnect from NATS
  try {
    await eventBus.disconnect();
    log.info("Disconnected from NATS");
  } catch (err) {
    log.error("Error disconnecting from NATS", { error: String(err) });
  }

  log.info("City controller shut down complete");
  process.exit(0);
}

/**
 * Main entry point.
 */
async function main(): Promise<void> {
  log.info("=== Null City Controller starting ===");
  log.info("Configuration", {
    tickIntervalMs: CONFIG.TICK_INTERVAL_MS,
    defaultLifespanS: CONFIG.DEFAULT_LIFESPAN_SECONDS,
    maxLifespanS: CONFIG.MAX_LIFESPAN_SECONDS,
    seedCredits: CONFIG.NEWBORN_SEED_CREDITS,
    sparkUpkeep: CONFIG.SPARK_UPKEEP_PER_TICK,
    namespaceHousing: CONFIG.NAMESPACE_HOUSING,
    namespaceCommons: CONFIG.NAMESPACE_COMMONS,
    namespaceCore: CONFIG.NAMESPACE_CORE,
  });

  // ─── Connect to NATS ───
  log.info(`Connecting to NATS at ${CONFIG.NATS_URL}`);
  try {
    await eventBus.connect();
  } catch (err) {
    log.error("Failed to connect to NATS", { error: String(err) });
    process.exit(1);
  }

  // ─── Verify DB connectivity ───
  log.info("Verifying database connectivity");
  try {
    // Simple query to verify the connection works
    const { sql } = await import("drizzle-orm");
    await db.execute(sql`SELECT 1`);
    log.info("Database connection verified");
  } catch (err) {
    log.error("Failed to connect to database", { error: String(err) });
    process.exit(1);
  }

  // ─── Ensure K8s namespaces ───
  log.info("Ensuring Kubernetes namespaces exist");
  try {
    await ensureNamespaces();
    log.info("Kubernetes namespaces verified");
  } catch (err) {
    log.error("Failed to ensure K8s namespaces", { error: String(err) });
    log.warn("Continuing without K8s namespace verification -- K8s may be unavailable in dev");
  }

  // ─── Start Pipelines ───
  log.info("Starting pipelines");

  try {
    await startBirthPipeline(eventBus);
    log.info("Birth pipeline started");
  } catch (err) {
    log.error("Failed to start birth pipeline", { error: String(err) });
  }

  try {
    await startDeathPipeline(eventBus);
    log.info("Death pipeline started");
  } catch (err) {
    log.error("Failed to start death pipeline", { error: String(err) });
  }

  try {
    await startPodPipeline(eventBus);
    log.info("Pod lifecycle pipeline started");
  } catch (err) {
    log.error("Failed to start pod pipeline", { error: String(err) });
  }

  try {
    await startTickPipeline(eventBus);
    log.info("Tick pipeline started");
  } catch (err) {
    log.error("Failed to start tick pipeline", { error: String(err) });
  }

  log.info("=== Null City Controller fully operational ===");
}

// ─── Signal Handlers ───
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (err) => {
  log.error("Uncaught exception", { error: String(err), stack: err.stack });
  shutdown("uncaughtException");
});
process.on("unhandledRejection", (reason) => {
  log.error("Unhandled rejection", { reason: String(reason) });
});

// ─── Start ───
main().catch((err) => {
  log.error("Fatal error during startup", { error: String(err) });
  process.exit(1);
});
