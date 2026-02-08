// ─── City Controller Configuration ───
//
// All tuneable constants for the city controller operator.
// Override via environment variables where noted.

export const CONFIG = {
  // ─── Economy Tick ───
  TICK_INTERVAL_MS: parseInt(process.env.TICK_INTERVAL_MS ?? "", 10) || 5 * 60 * 1000, // 5 minutes
  SPARK_UPKEEP_PER_TICK: 1,
  DEATH_WARNING_TICKS: 1, // warn 1 tick before credit death

  // ─── Resident Lifecycle ───
  DEFAULT_LIFESPAN_SECONDS: 8 * 3600, // 8 hours
  MAX_LIFESPAN_SECONDS: 16 * 3600, // 16 hours
  NEWBORN_SEED_CREDITS: 50,
  DEATH_GRACE_PERIOD_MS: 10_000, // 10 seconds for final actions before pod deletion

  // ─── Namespaces ───
  NAMESPACE_HOUSING: process.env.NAMESPACE_HOUSING ?? "null-city-housing",
  NAMESPACE_COMMONS: process.env.NAMESPACE_COMMONS ?? "null-city-commons",
  NAMESPACE_CORE: process.env.NAMESPACE_CORE ?? "null-city-core",

  // ─── Container Images ───
  SPARK_IMAGE: process.env.SPARK_IMAGE ?? "registry.nullcity.local/spark-runtime:latest",
  DEFAULT_FRAMEWORK_ID: process.env.DEFAULT_FRAMEWORK_ID ?? "spark",

  // ─── Infrastructure ───
  CITY_API_ENDPOINT: process.env.CITY_API_ENDPOINT ?? "http://city-api.null-city-core.svc.cluster.local:3000",
  DATABASE_URL: process.env.DATABASE_URL ?? (() => { throw new Error("DATABASE_URL environment variable is required"); })(),
  NATS_URL: process.env.NATS_URL ?? (() => { throw new Error("NATS_URL environment variable is required"); })(),

  // ─── Monitors ───
  LIFESPAN_CHECK_INTERVAL_MS: parseInt(process.env.LIFESPAN_CHECK_INTERVAL_MS ?? "", 10) || 30_000, // 30s
  POD_SYNC_INTERVAL_MS: parseInt(process.env.POD_SYNC_INTERVAL_MS ?? "", 10) || 60_000, // 60s
  BIRTH_POLL_INTERVAL_MS: parseInt(process.env.BIRTH_POLL_INTERVAL_MS ?? "", 10) || 5_000, // 5s
} as const;
