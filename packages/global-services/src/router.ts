import { Hono } from "hono";
import type { ServiceDependencies, ResidentContext } from "./types.js";
import * as registry from "./registry.js";

/**
 * Creates the main Hono router for all global services.
 *
 * Route structure:
 *   GET  /                         -> List all services (manifest + pricing)
 *   GET  /:serviceId/skill         -> Returns the SKILL.md content as text
 *   POST /:serviceId/estimate      -> Estimate cost (if service supports it)
 *   *    /:serviceId/*             -> Delegates to the service's handler
 *
 * The router expects that auth middleware has already run upstream
 * (in city-api) and set `c.get('resident')` with the ResidentContext.
 */
export function createRouter(deps: ServiceDependencies): Hono {
  const app = new Hono();

  // ─── GET / — List all services ───

  app.get("/", (c) => {
    const manifests = registry.listManifests();

    const services = manifests.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      version: m.version,
      pricing: m.pricing,
      availability: m.availability,
      models: m.models ?? undefined,
    }));

    return c.json({ services });
  });

  // ─── GET /:serviceId/skill — Return SKILL.md as text ───

  app.get("/:serviceId/skill", (c) => {
    const serviceId = c.req.param("serviceId");
    const doc = registry.getSkillDoc(serviceId);

    if (!doc) {
      return c.json(
        {
          error: "NOT_FOUND",
          message: `Service "${serviceId}" not found or has no documentation.`,
        },
        404
      );
    }

    c.header("Content-Type", "text/markdown; charset=utf-8");
    return c.text(doc);
  });

  // ─── Mount each service's handler under /:serviceId/* ───

  const allModules = registry.getAll();
  for (const mod of allModules) {
    const handler = mod.createHandler(deps);
    app.route(`/${mod.manifest.id}`, handler);
  }

  return app;
}
