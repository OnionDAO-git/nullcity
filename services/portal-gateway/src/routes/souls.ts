// ─── Soul Submission Routes ───
//
// POST /v1/souls         — Submit a soul to the threshold (visitor auth)
// GET  /v1/souls         — List visitor's submitted souls (visitor auth)
// GET  /v1/souls/:id     — Get soul status (visitor auth)
// GET  /v1/frameworks    — List available frameworks (no auth)

import { Hono } from "hono";
import { z } from "zod";
import { eq, and, desc, sql } from "drizzle-orm";
import { db, souls, frameworks, visitors } from "@worldbox/db";
import { getVisitorByToken } from "../services/visitor.js";
import type { FrameworkEnvVar } from "@worldbox/types";

export const soulRoutes = new Hono();

// ─── Helper: Extract visitor token ───

function extractVisitorToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  if (authHeader.startsWith("Bearer ")) return authHeader.slice(7);
  return authHeader;
}

// ─── GET /frameworks — List available frameworks (no auth) ───

soulRoutes.get("/frameworks", async (c) => {
  const allFrameworks = await db
    .select()
    .from(frameworks)
    .where(eq(frameworks.status, "active"));

  return c.json({
    frameworks: allFrameworks.map((f) => ({
      id: f.id,
      name: f.name,
      description: f.description,
      version: f.version,
      envSchema: f.envSchema ?? [],
    })),
  });
});

// ─── POST /souls — Submit a soul to the threshold ───

const createSoulSchema = z.object({
  name: z.string().min(1).max(100),
  firstMemory: z.string().min(1).max(4096),
  aesthetic: z.string().min(1).max(2048),
  secret: z.string().min(1).max(2048),
  personality: z.string().min(1).max(4096),
  goalsAndAmbitions: z.string().min(1).max(4096),
  moralAlignment: z.string().min(1).max(2048),
  quirksAndTraits: z.string().min(1).max(4096),
  dormantTriggers: z.string().max(4096).nullable().default(null),
  frameworkId: z.string().min(1),
  frameworkConfig: z.record(z.string(), z.string()).nullable().default(null),
});

soulRoutes.post("/souls", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  if (visitor.soulTokens < 1) {
    return c.json({ error: "insufficient_soul_tokens", message: "You need at least 1 soul token to submit a soul" }, 402);
  }

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = createSoulSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: "validation_error", message: "Invalid soul data", details: parsed.error.flatten().fieldErrors },
      400
    );
  }

  const data = parsed.data;

  // Validate framework exists and is active
  const [framework] = await db
    .select()
    .from(frameworks)
    .where(and(eq(frameworks.id, data.frameworkId), eq(frameworks.status, "active")))
    .limit(1);

  if (!framework) {
    return c.json(
      { error: "invalid_framework", message: `Framework '${data.frameworkId}' not found or not active` },
      400
    );
  }

  // Validate frameworkConfig against framework's envSchema
  const envSchema = (framework.envSchema ?? []) as FrameworkEnvVar[];
  if (data.frameworkConfig) {
    for (const envVar of envSchema) {
      if (envVar.required && !(envVar.name in data.frameworkConfig) && !envVar.default) {
        return c.json(
          { error: "validation_error", message: `Missing required framework config: ${envVar.name}` },
          400
        );
      }
    }

    // Check for unknown config keys
    const validKeys = new Set(envSchema.map((e) => e.name));
    for (const key of Object.keys(data.frameworkConfig)) {
      if (!validKeys.has(key)) {
        return c.json(
          { error: "validation_error", message: `Unknown framework config key: ${key}` },
          400
        );
      }
    }
  } else {
    // Check required env vars with no defaults
    for (const envVar of envSchema) {
      if (envVar.required && !envVar.default) {
        return c.json(
          { error: "validation_error", message: `Missing required framework config: ${envVar.name}` },
          400
        );
      }
    }
  }

  // Get next queue position
  const [maxPos] = await db
    .select({ max: sql<number>`COALESCE(MAX(${souls.queuePosition}), 0)` })
    .from(souls)
    .where(eq(souls.status, "queued"));

  const queuePosition = (maxPos?.max ?? 0) + 1;
  const soulId = crypto.randomUUID();

  await db.insert(souls).values({
    id: soulId,
    name: data.name,
    firstMemory: data.firstMemory,
    aesthetic: data.aesthetic,
    secret: data.secret,
    personality: data.personality,
    goalsAndAmbitions: data.goalsAndAmbitions,
    moralAlignment: data.moralAlignment,
    quirksAndTraits: data.quirksAndTraits,
    dormantTriggers: data.dormantTriggers,
    creatorId: visitor.id,
    frameworkId: data.frameworkId,
    frameworkConfig: data.frameworkConfig,
    status: "queued",
    queuePosition,
  });

  // Deduct 1 soul token
  await db
    .update(visitors)
    .set({ soulTokens: sql`${visitors.soulTokens} - 1` })
    .where(eq(visitors.id, visitor.id));

  return c.json(
    {
      success: true,
      soulId,
      queuePosition,
      frameworkId: data.frameworkId,
      message: `Soul '${data.name}' submitted to the threshold at position ${queuePosition}`,
    },
    201
  );
});

// ─── GET /souls — List visitor's submitted souls ───

soulRoutes.get("/souls", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const visitorSouls = await db
    .select()
    .from(souls)
    .where(eq(souls.creatorId, visitor.id))
    .orderBy(desc(souls.createdAt));

  return c.json({
    souls: visitorSouls.map((s) => ({
      soulId: s.id,
      name: s.name,
      frameworkId: s.frameworkId,
      frameworkConfig: s.frameworkConfig,
      status: s.status,
      queuePosition: s.queuePosition,
      assignedTo: s.assignedTo,
      createdAt: s.createdAt.toISOString(),
    })),
  });
});

// ─── GET /souls/:id — Get soul status ───

soulRoutes.get("/souls/:id", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const soulId = c.req.param("id");
  const [soul] = await db
    .select()
    .from(souls)
    .where(and(eq(souls.id, soulId), eq(souls.creatorId, visitor.id)))
    .limit(1);

  if (!soul) {
    return c.json({ error: "not_found", message: `Soul '${soulId}' not found` }, 404);
  }

  return c.json({
    soulId: soul.id,
    name: soul.name,
    frameworkId: soul.frameworkId,
    frameworkConfig: soul.frameworkConfig,
    status: soul.status,
    queuePosition: soul.queuePosition,
    assignedTo: soul.assignedTo,
    createdAt: soul.createdAt.toISOString(),
  });
});

// ─── GET /frameworks/:id/soul-template — Get framework's soul template (no auth) ───

soulRoutes.get("/frameworks/:id/soul-template", async (c) => {
  const frameworkId = c.req.param("id");
  const [framework] = await db
    .select({ id: frameworks.id, soulTemplate: frameworks.soulTemplate })
    .from(frameworks)
    .where(eq(frameworks.id, frameworkId))
    .limit(1);

  if (!framework) {
    return c.json({ error: "not_found", message: `Framework '${frameworkId}' not found` }, 404);
  }

  return c.json({
    frameworkId: framework.id,
    soulTemplate: framework.soulTemplate,
  });
});
