import type { Context, Next } from "hono";
import type { AgentRecord } from "./auth.js";

/**
 * Factory function that returns middleware enforcing location constraints.
 *
 * @param requiredLocations - A location string or array of location patterns.
 *   Special patterns:
 *   - "home" — matches `null-city-housing/{agentId}` (the agent's own home)
 *   - "null-city-commons" — the public commons
 *   - Any other string — exact match against agent's currentLocation
 *   - Strings ending with "/*" — prefix match
 */
export function requireLocation(requiredLocations: string | string[]) {
  const patterns = Array.isArray(requiredLocations) ? requiredLocations : [requiredLocations];

  return async (c: Context, next: Next) => {
    const agent = c.get("agent") as AgentRecord;
    const current = agent.currentLocation;

    const allowed = patterns.some((pattern) => matchLocation(pattern, current, agent.id));

    if (!allowed) {
      return c.json(
        {
          error: "location_required",
          message: `This action requires you to be at: ${patterns.join(" or ")}. You are currently at: ${current}`,
          required: patterns.join(" | "),
          current,
        },
        403
      );
    }

    await next();
  };
}

/**
 * Check if an agent's current location matches a required pattern.
 */
function matchLocation(pattern: string, current: string, agentId: string): boolean {
  // Special "home" keyword matches the agent's own housing pod
  if (pattern === "home") {
    return current === `null-city-housing/${agentId}`;
  }

  // Wildcard prefix match: "null-city-housing/*" matches any housing pod
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -2);
    return current.startsWith(prefix + "/") || current === prefix;
  }

  // Exact match
  return current === pattern;
}
