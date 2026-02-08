import type { Context, Next } from "hono";
import { eq } from "drizzle-orm";
import { db, agents } from "@worldbox/db";

// ─── Types ───

export type AgentRecord = typeof agents.$inferSelect;

// ─── Rate Limit State ───
// In-memory sliding window: agentId -> list of request timestamps

const rateLimitWindows = new Map<string, number[]>();
const MAX_REQUESTS_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

// Periodic cleanup of stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [agentId, timestamps] of rateLimitWindows) {
    const valid = timestamps.filter((t) => now - t < WINDOW_MS);
    if (valid.length === 0) {
      rateLimitWindows.delete(agentId);
    } else {
      rateLimitWindows.set(agentId, valid);
    }
  }
}, 5 * 60_000);

// ─── Auth Middleware ───

/**
 * Validates the Bearer token from the Authorization header,
 * looks up the agent in the database, checks that the agent is alive,
 * and attaches the agent record to the Hono context.
 */
export async function authMiddleware(c: Context, next: Next) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json(
      {
        error: "UNAUTHORIZED",
        message: "Missing or invalid Authorization header. Expected: Bearer <token>",
      },
      401
    );
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return c.json(
      { error: "UNAUTHORIZED", message: "Empty bearer token" },
      401
    );
  }

  const [agent] = await db
    .select()
    .from(agents)
    .where(eq(agents.apiToken, token))
    .limit(1);

  if (!agent) {
    return c.json(
      { error: "UNAUTHORIZED", message: "Invalid API token — agent not found" },
      401
    );
  }

  if (agent.status === "dead") {
    return c.json(
      {
        error: "FORBIDDEN",
        message: `Agent ${agent.id} is dead (cause: ${agent.causeOfDeath ?? "unknown"}). Dead agents cannot use inference.`,
      },
      403
    );
  }

  c.set("agent", agent);
  await next();
}

// ─── Rate Limit Middleware ───

/**
 * Sliding-window rate limiter: max 60 requests per minute per agent.
 * Must run after authMiddleware (needs agent on context).
 */
export async function rateLimitMiddleware(c: Context, next: Next) {
  const agent = c.get("agent") as AgentRecord;
  const now = Date.now();

  let timestamps = rateLimitWindows.get(agent.id) ?? [];

  // Discard timestamps outside the current window
  timestamps = timestamps.filter((t) => now - t < WINDOW_MS);

  if (timestamps.length >= MAX_REQUESTS_PER_MINUTE) {
    const oldestInWindow = timestamps[0];
    const retryAfterMs = WINDOW_MS - (now - oldestInWindow);
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);

    c.header("Retry-After", String(retryAfterSec));
    c.header("X-RateLimit-Limit", String(MAX_REQUESTS_PER_MINUTE));
    c.header("X-RateLimit-Remaining", "0");
    c.header("X-RateLimit-Reset", String(Math.ceil((oldestInWindow + WINDOW_MS) / 1000)));

    return c.json(
      {
        error: "RATE_LIMITED",
        message: `Rate limit exceeded. Max ${MAX_REQUESTS_PER_MINUTE} requests per minute.`,
        retryAfterSeconds: retryAfterSec,
      },
      429
    );
  }

  timestamps.push(now);
  rateLimitWindows.set(agent.id, timestamps);

  // Set informational headers
  c.header("X-RateLimit-Limit", String(MAX_REQUESTS_PER_MINUTE));
  c.header("X-RateLimit-Remaining", String(MAX_REQUESTS_PER_MINUTE - timestamps.length));

  await next();
}
