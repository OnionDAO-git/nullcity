import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, deployedPods } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { createGlobalServicesRouter, registry } from "@worldbox/global-services";
import type { EventBus } from "@worldbox/events";
import * as economyService from "../services/economy.js";

// ─── Pod Services ───
// Mounted at /v1/services

export const servicesRouter = new Hono();

/**
 * GET /v1/services
 * List services available at the resident's current location.
 */
servicesRouter.get("/", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const location = resident.currentLocation;

  // Get pod-specific services
  const [pod] = await db
    .select({ pricing: deployedPods.pricing, name: deployedPods.name, id: deployedPods.id })
    .from(deployedPods)
    .where(eq(deployedPods.id, location))
    .limit(1);

  const podServices = pod?.pricing
    ? ((pod.pricing as any).services ?? []).map((s: any, i: number) => ({
        id: `${pod.id}-service-${i}`,
        name: s.name,
        description: `Service provided by ${pod.name}`,
        perCall: s.perCall,
        type: "pod" as const,
        podId: pod.id,
      }))
    : [];

  // Filter global services by availability at this location
  const availableGlobals = registry.listAvailableAt(location).map((gs) => ({
    id: gs.manifest.id,
    name: gs.manifest.name,
    description: gs.manifest.description,
    pricing: gs.manifest.pricing,
    type: "global" as const,
  }));

  return c.json({
    location,
    services: [...podServices, ...availableGlobals],
  });
});

/**
 * POST /v1/services/:id/call
 * Call a pod-specific service.
 */
servicesRouter.post(
  "/:id/call",
  zValidator(
    "json",
    z.object({
      params: z.record(z.string(), z.unknown()).optional(),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const serviceId = c.req.param("id");
    const location = resident.currentLocation;

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, location))
      .limit(1);

    if (!pod) {
      return c.json(
        { error: "not_found", message: "No pod at your current location, so no pod services available" },
        404
      );
    }

    const pricing = pod.pricing as {
      services: { name: string; perCall: number }[];
      revenueSplit: { residentId: string; share: number }[];
    };
    const service = pricing.services.find(
      (_s: any, i: number) => `${pod.id}-service-${i}` === serviceId
    );

    if (!service) {
      return c.json({ error: "not_found", message: `Service '${serviceId}' not found at this pod` }, 404);
    }

    if (service.perCall > 0) {
      const deductResult = await economyService.deduct(
        resident.id,
        service.perCall,
        "service_call",
        `Service call: ${service.name} at ${pod.name}`
      );

      if (!deductResult.success) {
        return c.json({ error: "insufficient_credits", message: deductResult.error }, 402);
      }

      // Distribute revenue to pool
      if (pod.creditPoolId) {
        await economyService.transfer(
          "system",
          pod.creditPoolId,
          service.perCall,
          "service_revenue",
          `Revenue from ${service.name}`
        );
      }
    }

    return c.json({
      success: true,
      service: service.name,
      cost: service.perCall,
      message: `Service '${service.name}' called. The pod will process the request.`,
      result: null,
    });
  }
);

// ─── Global Services ───
// Mounted at /v1/global-services
// Uses the modular router from @worldbox/global-services

// Shared deps object — eventBus is set later by setServicesEventBus().
// The global-services middleware handles null eventBus gracefully (skips NATS publish).
const globalServicesDeps: { db: typeof db; eventBus: EventBus | null } = {
  db,
  eventBus: null,
};

export function setServicesEventBus(bus: EventBus): void {
  globalServicesDeps.eventBus = bus;
}

export const globalServicesRouter = createGlobalServicesRouter(globalServicesDeps);

// Default export
export default servicesRouter;
