// ─── Auth Middleware ───
//
// Reusable human auth + role-based access control for portal-gateway routes.

import type { Context, Next } from "hono";
import { getHumanByToken, type HumanProfile } from "../services/human-agent.js";

export async function requireHumanAuth(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  c.set("human", human);
  await next();
}

export async function requireAdmin(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  if (human.role !== "admin") {
    return c.json({ error: "forbidden", message: "Admin access required" }, 403);
  }

  c.set("human", human);
  await next();
}
