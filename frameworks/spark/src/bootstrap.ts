// ─── Bootstrap ───

import { CONFIG, validateConfig } from "./config.js";
import { CityClient } from "./city/api.js";
import { createSelfModel } from "./identity/self-model.js";
import { CaddrClient } from "./comms/caddr.js";
import { HonchoMemory } from "./memory/honcho.js";

export interface BootstrapResult {
  city: CityClient;
  selfModel: ReturnType<typeof createSelfModel>;
  caddr: CaddrClient;
  honcho: HonchoMemory;
}

/**
 * Bootstrap the Spark agent: validate config, connect to city, build self-model,
 * register CADDR, and initialize Honcho memory.
 */
export async function bootstrap(): Promise<BootstrapResult> {
  console.log(`[spark] Bootstrapping resident ${CONFIG.RESIDENT_ID}...`);

  // Validate required env vars
  validateConfig();

  // Build city client
  const city = new CityClient();

  // Verify connection
  try {
    const identity = await city.getIdentity();
    console.log(`[spark] Connected to city as ${(identity as any).name ?? CONFIG.RESIDENT_ID}`);
  } catch (err) {
    console.error(`[spark] Failed to connect to City API:`, err);
    throw err;
  }

  // Build self-model from soul data
  const selfModel = createSelfModel({
    name: CONFIG.SOUL_NAME,
    firstMemory: CONFIG.SOUL_FIRST_MEMORY,
    aesthetic: CONFIG.SOUL_AESTHETIC,
    personality: CONFIG.SOUL_PERSONALITY,
    goals: CONFIG.SOUL_GOALS,
    alignment: CONFIG.SOUL_ALIGNMENT,
    quirks: CONFIG.SOUL_QUIRKS,
  });

  console.log(`[spark] Self-model initialized for ${selfModel.name}`);

  // Register CADDR (free, available everywhere, idempotent)
  const caddr = new CaddrClient(city);
  try {
    const caddrId = await caddr.register();
    console.log(`[spark] CADDR registered: ${caddrId}`);
  } catch (err) {
    console.error(`[spark] Failed to register CADDR:`, err);
    throw err;
  }

  // Initialize Honcho memory (workspace auto-created on first call)
  const honcho = new HonchoMemory(city);
  console.log(`[spark] Honcho memory initialized`);

  return { city, selfModel, caddr, honcho };
}
