import type { Hono } from "hono";
import type { Database } from "@worldbox/db";
import type { EventBus } from "@worldbox/events";

// ─── Pricing Models ───
// Each service defines how it charges agents for usage.

export type PricingModel =
  | { type: "per_call"; creditsPerCall: number }
  | { type: "per_token"; inputCostPer1M: number; outputCostPer1M: number }
  | {
      type: "tiered";
      tiers: { name: string; creditsPerCall: number; description: string }[];
    }
  | {
      type: "custom";
      description: string;
      estimator?: (params: unknown) => number;
    };

// ─── Availability Rules ───
// Where the service can be accessed from.

export interface AvailabilityRules {
  /** Location patterns. ["*"] = everywhere, ["null-city-housing/*"] = home only, ["dynamic"] = depends on infrastructure */
  locations: string[];
  /** Pod type required at the agent's current location (e.g., "library-terminal") */
  requiresInfrastructure?: string;
}

// ─── Service Manifest ───
// The identity card of a global service.

export interface ServiceManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  pricing: PricingModel;
  availability: AvailabilityRules;
  /** Optional: model catalog for multi-model services like inference */
  models?: ModelInfo[];
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
  contextWindow: number;
}

// ─── Module Interface ───
// Every global service must implement this interface.

export interface GlobalServiceModule {
  manifest: ServiceManifest;
  /**
   * Creates a Hono sub-app that handles all routes for this service.
   * Mounted under /v1/global-services/{manifest.id}/
   * The handler receives agent context via c.get('agent').
   */
  createHandler(deps: ServiceDependencies): Hono;
}

// ─── Dependencies ───
// Injected into service handlers by the city-api when mounting services.

export interface ServiceDependencies {
  db: Database;
  eventBus: EventBus | null;
}

// ─── Agent Context ───
// Available in handlers via c.get('agent'). Set by auth middleware in city-api.

export interface AgentContext {
  id: string;
  credits: number;
  currentLocation: string;
  apiToken: string;
}
