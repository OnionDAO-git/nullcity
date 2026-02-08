import type { Context, Next } from "hono";
import { eq } from "drizzle-orm";
import { db, agents } from "@worldbox/db";

/**
 * Agent record attached to context after authentication.
 * This is the row from the agents table.
 */
export type AgentRecord = typeof agents.$inferSelect;

/**
 * Auth middleware: extracts Bearer token from Authorization header,
 * looks up agent in DB by apiToken, checks agent is alive,
 * and attaches the agent record to the Hono context.
 *
 * Returns 401 if no token or agent not found.
 * Returns 403 if agent is dead.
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

  const [agent] = await db
    .select()
    .from(agents)
    .where(eq(agents.apiToken, token))
    .limit(1);

  if (!agent) {
    return c.json(
      { error: "unauthorized", message: "Invalid API token — agent not found" },
      401
    );
  }

  if (agent.status === "dead") {
    return c.json(
      {
        error: "forbidden",
        message: `Agent ${agent.id} is dead (cause: ${agent.causeOfDeath ?? "unknown"}). Dead agents cannot interact with the city.`,
      },
      403
    );
  }

  c.set("agent", agent);
  await next();
}
