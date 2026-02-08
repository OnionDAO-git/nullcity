// ─── Admin Routes ───
//
// All routes require admin role.
//
// POST /credits/grant       — Grant credits to resident
// POST /soul-tokens/grant   — Grant soul tokens to visitor
// GET  /pods                — List all pods
// GET  /pods/:id            — Pod detail with nested containers
// GET  /topology            — Full city topology (nodes + edges)
// GET  /threshold           — View threshold queue
// POST /threshold/force-spawn — Force-spawn a queued soul
// GET  /residents           — List all residents
// GET  /residents/:id       — Resident detail
// GET  /ledger              — Paginated transaction ledger
// POST /ledger/modify       — Grant or deduct credits (by sign)
// GET  /visitors            — List all visitors
// POST /visitors/:id/role   — Change visitor role

import { Hono } from "hono";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth.js";
import {
  grantCreditsToResident,
  deductCreditsFromResident,
  grantSoulTokens,
  getAllPods,
  getPodDetail,
  getFullTopology,
  getThresholdQueue,
  forceSpawnSoul,
  getAllResidents,
  getResidentDetail,
  getLedger,
  getAllVisitors,
  changeVisitorRole,
} from "../services/admin.js";

export const adminRoutes = new Hono();

adminRoutes.use("*", requireAdmin);

// ─── POST /credits/grant ───

const creditGrantSchema = z.object({
  residentId: z.string().min(1),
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
    const result = await grantCreditsToResident(parsed.data.residentId, parsed.data.amount, parsed.data.memo);
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: "grant_failed", message: err.message }, 400);
  }
});

// ─── POST /soul-tokens/grant ───

const soulTokenGrantSchema = z.object({
  visitorId: z.string().min(1),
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
    await grantSoulTokens(parsed.data.visitorId, parsed.data.amount);
    return c.json({ success: true, visitorId: parsed.data.visitorId, tokensGranted: parsed.data.amount });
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

// ─── GET /residents ───

adminRoutes.get("/residents", async (c) => {
  const residentsList = await getAllResidents({
    status: c.req.query("status"),
    location: c.req.query("location"),
    limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
    offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
    sort: c.req.query("sort"),
  });
  return c.json({ residents: residentsList });
});

// ─── GET /residents/:id ───

adminRoutes.get("/residents/:id", async (c) => {
  const resident = await getResidentDetail(c.req.param("id"));
  if (!resident) return c.json({ error: "not_found", message: "Resident not found" }, 404);
  return c.json({ resident });
});

// ─── GET /ledger ───

adminRoutes.get("/ledger", async (c) => {
  const txns = await getLedger({
    type: c.req.query("type"),
    residentId: c.req.query("residentId"),
    limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
    offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
    since: c.req.query("since"),
  });
  return c.json({ transactions: txns });
});

// ─── POST /ledger/modify ───

const ledgerModifySchema = z.object({
  residentId: z.string().min(1),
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
      result = await grantCreditsToResident(parsed.data.residentId, parsed.data.amount, parsed.data.memo);
    } else {
      result = await deductCreditsFromResident(parsed.data.residentId, Math.abs(parsed.data.amount), parsed.data.memo);
    }
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: "modify_failed", message: err.message }, 400);
  }
});

// ─── GET /visitors ───

adminRoutes.get("/visitors", async (c) => {
  const visitorsList = await getAllVisitors();
  return c.json({ visitors: visitorsList });
});

// ─── POST /visitors/:id/role ───

const roleChangeSchema = z.object({
  role: z.enum(["user", "moderator", "admin"]),
});

adminRoutes.post("/visitors/:id/role", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);

  const parsed = roleChangeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_error", message: "Invalid data", details: parsed.error.flatten().fieldErrors }, 400);
  }

  try {
    await changeVisitorRole(c.req.param("id"), parsed.data.role);
    return c.json({ success: true, visitorId: c.req.param("id"), role: parsed.data.role });
  } catch (err: any) {
    return c.json({ error: "role_change_failed", message: err.message }, 400);
  }
});
