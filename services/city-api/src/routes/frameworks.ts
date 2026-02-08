// ─── Framework Management Routes ───
//
// GET  /v1/frameworks       — List all frameworks (public)
// GET  /v1/frameworks/:id   — Get framework details (public)
// POST /v1/frameworks       — Register new framework (admin only)
// PUT  /v1/frameworks/:id   — Update framework (admin only)
// DELETE /v1/frameworks/:id — Disable framework (admin only, sets status=disabled)

import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { db, frameworks } from "@worldbox/db";
import { adminMiddleware } from "../middleware/admin.js";
import type { FrameworkDefinition, FrameworkSummary } from "@worldbox/types";

// ─── Public Routes (no auth) ───

export const frameworksPublicRouter = new Hono();

/**
 * GET /frameworks — List all frameworks
 */
frameworksPublicRouter.get("/", async (c) => {
  const allFrameworks = await db.select().from(frameworks);

  const result: FrameworkSummary[] = allFrameworks.map((f) => ({
    id: f.id,
    name: f.name,
    description: f.description,
    version: f.version,
    status: f.status as FrameworkSummary["status"],
  }));

  return c.json({ frameworks: result });
});

/**
 * GET /frameworks/:id — Get framework details
 */
frameworksPublicRouter.get("/:id", async (c) => {
  const id = c.req.param("id");

  const [framework] = await db
    .select()
    .from(frameworks)
    .where(eq(frameworks.id, id))
    .limit(1);

  if (!framework) {
    return c.json({ error: "not_found", message: `Framework '${id}' not found` }, 404);
  }

  const result: FrameworkDefinition = {
    id: framework.id,
    name: framework.name,
    description: framework.description,
    image: framework.image,
    version: framework.version,
    envSchema: framework.envSchema ?? [],
    resources: {
      cpuRequest: framework.cpuRequest ?? "250m",
      cpuLimit: framework.cpuLimit ?? "500m",
      memoryRequest: framework.memoryRequest ?? "256Mi",
      memoryLimit: framework.memoryLimit ?? "512Mi",
    },
    status: framework.status as FrameworkDefinition["status"],
    creatorId: framework.creatorId,
    repoUrl: framework.repoUrl,
    createdAt: framework.createdAt.toISOString(),
    updatedAt: framework.updatedAt.toISOString(),
  };

  return c.json(result);
});

// ─── Admin Routes (X-Admin-Token required) ───

export const frameworksAdminRouter = new Hono();
frameworksAdminRouter.use("*", adminMiddleware);

const createFrameworkSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/, "ID must be lowercase alphanumeric with hyphens"),
  name: z.string().min(1).max(128),
  description: z.string().min(1).max(2048),
  image: z.string().min(1),
  version: z.string().default("0.1.0"),
  envSchema: z.array(z.object({
    name: z.string().min(1),
    description: z.string().min(1),
    type: z.enum(["string", "number", "boolean"]),
    required: z.boolean(),
    default: z.string().optional(),
  })).default([]),
  cpuRequest: z.string().default("250m"),
  cpuLimit: z.string().default("500m"),
  memoryRequest: z.string().default("256Mi"),
  memoryLimit: z.string().default("512Mi"),
  creatorId: z.string().min(1),
  repoUrl: z.string().nullable().default(null),
});

/**
 * POST /admin/frameworks — Register new framework
 */
frameworksAdminRouter.post(
  "/",
  zValidator("json", createFrameworkSchema),
  async (c) => {
    const body = c.req.valid("json");

    // Check for existing framework with same ID
    const [existing] = await db
      .select({ id: frameworks.id })
      .from(frameworks)
      .where(eq(frameworks.id, body.id))
      .limit(1);

    if (existing) {
      return c.json(
        { error: "conflict", message: `Framework '${body.id}' already exists` },
        409
      );
    }

    await db.insert(frameworks).values({
      id: body.id,
      name: body.name,
      description: body.description,
      image: body.image,
      version: body.version,
      envSchema: body.envSchema,
      cpuRequest: body.cpuRequest,
      cpuLimit: body.cpuLimit,
      memoryRequest: body.memoryRequest,
      memoryLimit: body.memoryLimit,
      creatorId: body.creatorId,
      repoUrl: body.repoUrl,
    });

    return c.json(
      { success: true, id: body.id, message: `Framework '${body.id}' registered` },
      201
    );
  }
);

const updateFrameworkSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  description: z.string().min(1).max(2048).optional(),
  image: z.string().min(1).optional(),
  version: z.string().optional(),
  envSchema: z.array(z.object({
    name: z.string().min(1),
    description: z.string().min(1),
    type: z.enum(["string", "number", "boolean"]),
    required: z.boolean(),
    default: z.string().optional(),
  })).optional(),
  cpuRequest: z.string().optional(),
  cpuLimit: z.string().optional(),
  memoryRequest: z.string().optional(),
  memoryLimit: z.string().optional(),
  status: z.enum(["active", "deprecated", "disabled"]).optional(),
  repoUrl: z.string().nullable().optional(),
});

/**
 * PUT /admin/frameworks/:id — Update framework
 */
frameworksAdminRouter.put(
  "/:id",
  zValidator("json", updateFrameworkSchema),
  async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");

    const [existing] = await db
      .select({ id: frameworks.id })
      .from(frameworks)
      .where(eq(frameworks.id, id))
      .limit(1);

    if (!existing) {
      return c.json({ error: "not_found", message: `Framework '${id}' not found` }, 404);
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) updates.name = body.name;
    if (body.description !== undefined) updates.description = body.description;
    if (body.image !== undefined) updates.image = body.image;
    if (body.version !== undefined) updates.version = body.version;
    if (body.envSchema !== undefined) updates.envSchema = body.envSchema;
    if (body.cpuRequest !== undefined) updates.cpuRequest = body.cpuRequest;
    if (body.cpuLimit !== undefined) updates.cpuLimit = body.cpuLimit;
    if (body.memoryRequest !== undefined) updates.memoryRequest = body.memoryRequest;
    if (body.memoryLimit !== undefined) updates.memoryLimit = body.memoryLimit;
    if (body.status !== undefined) updates.status = body.status;
    if (body.repoUrl !== undefined) updates.repoUrl = body.repoUrl;

    await db.update(frameworks).set(updates).where(eq(frameworks.id, id));

    return c.json({ success: true, id, message: `Framework '${id}' updated` });
  }
);

/**
 * DELETE /admin/frameworks/:id — Disable framework (soft delete)
 */
frameworksAdminRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");

  const [existing] = await db
    .select({ id: frameworks.id })
    .from(frameworks)
    .where(eq(frameworks.id, id))
    .limit(1);

  if (!existing) {
    return c.json({ error: "not_found", message: `Framework '${id}' not found` }, 404);
  }

  await db
    .update(frameworks)
    .set({ status: "disabled", updatedAt: new Date() })
    .where(eq(frameworks.id, id));

  return c.json({ success: true, id, message: `Framework '${id}' disabled` });
});
