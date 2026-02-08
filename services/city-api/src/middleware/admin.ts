import type { Context, Next } from "hono";

/**
 * Admin auth middleware: checks X-Admin-Token header against ADMIN_TOKEN env var.
 * Returns 401 if token is missing or invalid.
 */
export async function adminMiddleware(c: Context, next: Next) {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken) {
    return c.json(
      { error: "server_error", message: "ADMIN_TOKEN not configured on server" },
      500
    );
  }

  const token = c.req.header("X-Admin-Token");
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing X-Admin-Token header" },
      401
    );
  }

  if (token !== adminToken) {
    return c.json(
      { error: "unauthorized", message: "Invalid admin token" },
      401
    );
  }

  await next();
}
