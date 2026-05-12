// ─── Spark Configuration ───

export const CONFIG = {
  RESIDENT_ID: process.env.RESIDENT_ID ?? "",
  CITY_API_ENDPOINT: process.env.CITY_API_ENDPOINT ?? "http://city-api.null-city-core.svc.cluster.local:3000",
  CITY_API_TOKEN: process.env.CITY_API_TOKEN ?? "",

  // Soul
  SOUL_NAME: process.env.SOUL_NAME ?? "",
  SOUL_FIRST_MEMORY: process.env.SOUL_FIRST_MEMORY ?? "",
  SOUL_AESTHETIC: process.env.SOUL_AESTHETIC ?? "",
  SOUL_PERSONALITY: process.env.SOUL_PERSONALITY ?? "",
  SOUL_GOALS: process.env.SOUL_GOALS ?? "",
  SOUL_ALIGNMENT: process.env.SOUL_ALIGNMENT ?? "",
  SOUL_QUIRKS: process.env.SOUL_QUIRKS ?? "",

  // Tuning
  TICK_INTERVAL_MS: parseInt(process.env.TICK_INTERVAL_MS ?? "10000", 10),
  INFERENCE_MODEL: process.env.INFERENCE_MODEL ?? "gpt-4o-mini",
} as const;

export function validateConfig(): void {
  const required = ["RESIDENT_ID", "CITY_API_ENDPOINT", "CITY_API_TOKEN", "SOUL_NAME"] as const;
  for (const key of required) {
    if (!CONFIG[key]) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
  }
}
