// ─── @worldbox/global-services ───
// Modular plugin system for Null City global services.

// Core types
export type {
  PricingModel,
  AvailabilityRules,
  ServiceManifest,
  ModelInfo,
  GlobalServiceModule,
  ServiceDependencies,
  ResidentContext,
} from "./types.js";

// Registry — manage and query registered service modules
export {
  getAll,
  getById,
  getSkillDoc,
  listAvailableAt,
  listManifests,
  register,
} from "./registry.js";

// Re-export registry as a namespace for convenience
import * as registry from "./registry.js";
export { registry };

// Router — create the Hono app from all registered services
export { createRouter, createRouter as createGlobalServicesRouter } from "./router.js";

// Middleware — shared utilities for service handlers
export {
  checkAvailability,
  deductCredits,
  rateLimiter,
} from "./middleware.js";

// Pricing — global credit ↔ USD conversion
export {
  USD_PER_CREDIT,
  CREDITS_PER_USD,
  usdToCredits,
  tokenCost,
  estimateTokens,
} from "./pricing.js";

// Individual module exports (for direct access if needed)
export { inferenceModule } from "./services/inference/handler.js";
export { honchoMemoryModule } from "./services/honcho-memory/handler.js";
export { libraryOfSoulsModule } from "./services/library-of-souls/handler.js";
export { caddrModule } from "./services/caddr/handler.js";
