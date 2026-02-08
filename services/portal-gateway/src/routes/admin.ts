// ─── Admin Routes ───
//
// All routes require admin role.
//
// POST /credits/grant       — Grant credits to agent
// POST /soul-tokens/grant   — Grant soul tokens to human
// GET  /pods                — List all pods
// GET  /pods/:id            — Pod detail with nested containers
// GET  /topology            — Full city topology (nodes + edges)
// GET  /threshold           — View threshold queue
// POST /threshold/force-spawn — Force-spawn a queued soul
// GET  /agents              — List all agents
// GET  /agents/:id          — Agent detail
// GET  /ledger              — Paginated transaction ledger
// POST /ledger/modify       — Grant or deduct credits (by sign)
// GET  /humans              — List all humans
// POST /humans/:id/role     — Change human role

import { Hono } from "hono";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth.js";
import {
  grantCreditsToAgent,
  deductCreditsFromAgent,
  grantSoulTokens,
  getAllPods,
  getPodDetail,
  getFullTopology,
  getThresholdQueue,
  forceSpawnSoul,
  getAllAgents,
  getAgentDetail,
  getLedger,
  getAllHumans,
  changeHumanRole,
} from "../services/admin.js";

export const adminRoutes = new Hono();

adminRoutes.use("*", requireAdmin);

// ─── POST /credits/grant ───

const creditGrantSchema = z.object({
  agentId: z.string().min(1),
  amount: z.number().positive(),
  memo: z.string().optional(),
});

adminRoutes.post("/credits/grant", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = creditGrantSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    const result = await grantCreditsToAgent(parsed.data.agentId, parsed.data.amount, parsed.data.memo);
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: "grant_failed", message: err.message }, 400);
  }
});

// ─── POST /soul-tokens/grant ───

const soulTokenGrantSchema = z.object({
  humanId: z.string().min(1),
  amount: z.number().int().positive(),
});

adminRoutes.post("/soul-tokens/grant", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = soulTokenGrantSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    await grantSoulTokens(parsed.data.humanId, parsed.data.amount);
    return c.json({ success: true, humanId: parsed.data.humanId, tokensGranted: parsed.data.amount });
  } catch (err: any) {
    return c.json({ error: "grant_failed", message: err.message }, 400);
  }
});

// ─── GET /pods ───

adminRoutes.get("/pods", async (c) => {
  const pods = await getAllPods({
    status: c.req.query("status"),
    namespace: c.req.query("namespace"),
    limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
    offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
  });
  return c.json({ pods });
});

// ─── GET /pods/:id ───

adminRoutes.get("/pods/:id", async (c) => {
  const pod = await getPodDetail(c.req.param("id"));
  if (!pod) return c.json({ error: "not_found", message: "Pod not found" }, 404);
  return c.json({ pod });
});

// ─── GET /topology ───

adminRoutes.get("/topology", async (c) => {
  const topology = await getFullTopology();
  return c.json(topology);
});

// ─── GET /threshold ───

adminRoutes.get("/threshold", async (c) => {
  const queue = await getThresholdQueue();
  return c.json({ queue });
});

// ─── POST /threshold/force-spawn ───

const forceSpawnSchema = z.object({
  soulId: z.string().min(1),
});

adminRoutes.post("/threshold/force-spawn", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = forceSpawnSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    const result = await forceSpawnSoul(parsed.data.soulId);
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: "spawn_failed", message: err.message }, 400);
  }
});

// ─── GET /agents ───

adminRoutes.get("/agents", async (c) => {
  const agentsList = await getAllAgents({
    status: c.req.query("status"),
    location: c.req.query("location"),
    limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
    offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
    sort: c.req.query("sort"),
  });
  return c.json({ agents: agentsList });
});

// ─── GET /agents/:id ───

adminRoutes.get("/agents/:id", async (c) => {
  const agent = await getAgentDetail(c.req.param("id"));
  if (!agent) return c.json({ error: "not_found", message: "Agent not found" }, 404);
  return c.json({ agent });
});

// ─── GET /ledger ───

adminRoutes.get("/ledger", async (c) => {
  const txns = await getLedger({
    type: c.req.query("type"),
    agentId: c.req.query("agentId"),
    limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
    offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
    since: c.req.query("since"),
  });
  return c.json({ transactions: txns });
});

// ─── POST /ledger/modify ───

const ledgerModifySchema = z.object({
  agentId: z.string().min(1),
  amount: z.number().refine((v) => v !== 0, { message: "Amount must not be zero" }),
  memo: z.string().min(1),
});

adminRoutes.post("/ledger/modify", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = ledgerModifySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    let result;
    if (parsed.data.amount > 0) {
      result = await grantCreditsToAgent(parsed.data.agentId, parsed.data.amount, parsed.data.memo);
    } else {
      result = await deductCreditsFromAgent(parsed.data.agentId, Math.abs(parsed.data.amount), parsed.data.memo);
    }
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: "modify_failed", message: err.message }, 400);
  }
});

// ─── GET /humans ───

adminRoutes.get("/humans", async (c) => {
  const humansList = await getAllHumans();
  return c.json({ humans: humansList });
});

// ─── POST /humans/:id/role ───

const roleChangeSchema = z.object({
  role: z.enum(["user", "moderator", "admin"]),
});

adminRoutes.post("/humans/:id/role", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = roleChangeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    await changeHumanRole(c.req.param("id"), parsed.data.role);
    return c.json({ success: true, humanId: c.req.param("id"), role: parsed.data.role });
  } catch (err: any) {
    return c.json({ error: "role_change_failed", message: err.message }, 400);
  }
});
