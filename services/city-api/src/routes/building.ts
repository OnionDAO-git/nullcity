import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { ResidentRecord } from "../middleware/auth.js";
import { POD_TIERS } from "@worldbox/types";
import type { PodTier, ConnectionVisibility } from "@worldbox/types";
import * as buildingService from "../services/building.js";

// ─── Workshops ───
// Mounted at /v1/workshops

export const workshopsRouter = new Hono();

/**
 * POST /v1/workshops
 */
workshopsRouter.post(
  "/",
  zValidator(
    "json",
    z.object({
      name: z.string().min(1).max(64),
      tier: z.enum(["tiny", "small", "medium", "large", "massive"]),
      location: z.enum(["current", "home"]),
      access: z.array(z.string()).default([]),
      connections: z
        .array(
          z.object({
            from: z.string().min(1),
            bidirectional: z.boolean(),
            entranceDescription: z.string().min(1),
            access: z.object({
              type: z.enum(["public", "gated", "private", "members"]),
              allowed: z.array(z.string()).optional(),
            }),
          })
        )
        .optional(),
      representative: z.string().optional(),
      funding: z.object({
        initialCredits: z.number().nonnegative(),
        contributors: z.array(z.string()),
      }),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    const workshop = buildingService.createWorkshop({
      name: body.name,
      owner: resident.id,
      tier: body.tier as PodTier,
      access: body.access,
      representative: body.representative,
    });

    return c.json(
      {
        success: true,
        workshop: {
          id: workshop.id,
          name: workshop.name,
          tier: workshop.tier,
          owner: workshop.owner,
          representative: workshop.representative,
          createdAt: workshop.createdAt,
        },
      },
      201
    );
  }
);

/**
 * POST /v1/workshops/:id/code
 */
workshopsRouter.post(
  "/:id/code",
  zValidator(
    "json",
    z.object({
      files: z.record(z.string(), z.string()),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const workshopId = c.req.param("id");
    const { files } = c.req.valid("json");

    const workshop = buildingService.getWorkshop(workshopId);
    if (!workshop) {
      return c.json({ error: "not_found", message: `Workshop '${workshopId}' not found` }, 404);
    }

    if (workshop.owner !== resident.id && !workshop.access.includes(resident.id)) {
      return c.json({ error: "forbidden", message: "You do not have access to this workshop" }, 403);
    }

    const result = buildingService.uploadCode(workshopId, files);
    if (!result.success) {
      return c.json({ error: "upload_failed", message: result.error }, 400);
    }

    return c.json({
      success: true,
      filesUploaded: Object.keys(files),
      totalFiles: Object.keys(workshop.files).length,
    });
  }
);

/**
 * GET /v1/workshops/:id/code
 */
workshopsRouter.get("/:id/code", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const workshopId = c.req.param("id");

  const workshop = buildingService.getWorkshop(workshopId);
  if (!workshop) {
    return c.json({ error: "not_found", message: `Workshop '${workshopId}' not found` }, 404);
  }

  if (workshop.owner !== resident.id && !workshop.access.includes(resident.id)) {
    return c.json({ error: "forbidden", message: "You do not have access to this workshop" }, 403);
  }

  const result = buildingService.getCode(workshopId);
  if (!result.success) {
    return c.json({ error: "not_found", message: result.error }, 404);
  }

  return c.json({ files: result.files });
});

/**
 * POST /v1/workshops/:id/run
 */
workshopsRouter.post(
  "/:id/run",
  zValidator(
    "json",
    z
      .object({
        command: z.string().optional(),
      })
      .optional()
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const workshopId = c.req.param("id");
    const body = c.req.valid("json");

    const workshop = buildingService.getWorkshop(workshopId);
    if (!workshop) {
      return c.json({ error: "not_found", message: `Workshop '${workshopId}' not found` }, 404);
    }

    if (workshop.owner !== resident.id) {
      return c.json({ error: "forbidden", message: "Only the workshop owner can run code" }, 403);
    }

    const result = buildingService.runWorkshop(workshopId, body?.command);
    if (!result.success) {
      return c.json({ error: "run_failed", message: result.error }, 400);
    }

    return c.json({ success: true, message: result.message });
  }
);

// ─── Deploy ───
// Mounted at /v1/deploy

export const deployRouter = new Hono();

/**
 * POST /v1/deploy
 */
deployRouter.post(
  "/",
  zValidator(
    "json",
    z.object({
      source: z.string().min(1),
      name: z.string().min(1).max(64),
      tier: z.enum(["tiny", "small", "medium", "large", "massive"]),
      description: z.string().min(1).max(1024),
      connections: z.array(
        z.object({
          from: z.string().min(1),
          bidirectional: z.boolean(),
          visibility: z.enum(["visible", "subtle", "hidden"]),
          entranceDescription: z.string().min(1),
          exitDescription: z.string().optional(),
          access: z.object({
            type: z.enum(["public", "gated", "private", "members"]),
            allowed: z.array(z.string()).optional(),
          }),
        })
      ),
      pricing: z
        .object({
          perQuery: z.number().nonnegative().optional(),
          revenueSplit: z.record(z.string(), z.number()).optional(),
        })
        .optional(),
      funding: z.object({
        initialCredits: z.number().nonnegative(),
        contributors: z.array(z.string()),
      }),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    const tierSpec = POD_TIERS[body.tier as PodTier];

    const totalNeeded = tierSpec.deployCost + body.funding.initialCredits;
    if (resident.credits < totalNeeded) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `Deploying requires at least ${totalNeeded} credits (deploy: ${tierSpec.deployCost}, funding: ${body.funding.initialCredits}). You have ${resident.credits}.`,
        },
        402
      );
    }

    const result = await buildingService.deploy({
      workshopId: body.source,
      deployerId: resident.id,
      name: body.name,
      tier: body.tier as PodTier,
      description: body.description,
      connections: body.connections.map((conn) => ({
        from: conn.from,
        bidirectional: conn.bidirectional,
        visibility: conn.visibility as ConnectionVisibility,
        entranceDescription: conn.entranceDescription,
        exitDescription: conn.exitDescription,
        access: conn.access,
      })),
      pricing: body.pricing,
      funding: body.funding,
    });

    if (!result.success) {
      return c.json({ error: "deploy_failed", message: result.error }, 400);
    }

    return c.json(
      {
        success: true,
        podId: result.podId,
        poolId: result.poolId,
        message: `Pod '${body.name}' deployed successfully`,
      },
      201
    );
  }
);

// Default export
export default workshopsRouter;
