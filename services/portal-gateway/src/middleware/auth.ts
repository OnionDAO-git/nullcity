// ─── Auth Middleware ───
//
// Reusable visitor auth + role-based access control for portal-gateway routes.

import type { Context, Next } from "hono";
import { getVisitorByToken, type VisitorProfile } from "../services/visitor.js";

export async function requireVisitorAuth(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  c.set("visitor", visitor);
  await next();
}

export async function requireAdmin(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader) {
    return c.json({ error: "unauthorized", message: "Missing Authorization header" }, 401);
  }

  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  if (visitor.role !== "admin") {
    return c.json({ error: "forbidden", message: "Admin access required" }, 403);
  }

  c.set("visitor", visitor);
  await next();
}
