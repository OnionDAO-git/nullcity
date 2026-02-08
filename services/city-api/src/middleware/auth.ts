import type { Context, Next } from "hono";
import { residents } from "@worldbox/db";
import * as residentCache from "../cache/resident-cache.js";

/**
 * Resident record attached to context after authentication.
 * This is the row from the residents table.
 */
export type ResidentRecord = typeof residents.$inferSelect;

/**
 * Auth middleware: extracts Bearer token from Authorization header,
 * looks up resident via in-memory cache (30s TTL, falls through to DB on miss),
 * checks resident is alive, and attaches the resident record to the Hono context.
 *
 * Returns 401 if no token or resident not found.
 * Returns 403 if resident is dead.
 */
export async function authMiddleware(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json(
      { error: "unauthorized", message: "Missing or invalid Authorization header. Expected: Bearer <token>" },
      401
    );
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Empty bearer token" },
      401
    );
  }

  const resident = await residentCache.getByToken(token);

  if (!resident) {
    return c.json(
      { error: "unauthorized", message: "Invalid API token — resident not found" },
      401
    );
  }

  if (resident.status === "dead") {
    return c.json(
      {
        error: "forbidden",
        message: `Resident ${resident.id} is dead (cause: ${resident.causeOfDeath ?? "unknown"}). Dead residents cannot interact with the city.`,
      },
      403
    );
  }

  c.set("resident", resident);
  await next();
}
