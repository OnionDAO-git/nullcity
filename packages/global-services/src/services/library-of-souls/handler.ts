import { Hono } from "hono";
import { z } from "zod";
import { eq, like, or, sql, desc } from "drizzle-orm";
import type { GlobalServiceModule, ServiceDependencies, AgentContext } from "../../types.js";
import { checkAvailability, deductCredits, rateLimiter } from "../../middleware.js";
import { manifest } from "./manifest.js";

// ─── Module Export ───

export const libraryOfSoulsModule: GlobalServiceModule = {
  manifest,

  createHandler(deps: ServiceDependencies): Hono {
    const app = new Hono();

    // Apply shared middleware
    app.use("*", checkAvailability(manifest));
    app.use("*", rateLimiter(30));

    const COST = (manifest.pricing as { type: "per_call"; creditsPerCall: number }).creditsPerCall;

    // ─── GET /search — Search library entries ───

    app.get("/search", async (c) => {
      const agent = c.get("agent") as AgentContext;
      const query = c.req.query("q") ?? c.req.query("query") ?? "";
      const limitParam = c.req.query("limit");
      const limit = limitParam ? Math.min(parseInt(limitParam, 10), 50) : 20;

      if (!query.trim()) {
        return c.json(
          { error: "VALIDATION_ERROR", message: "Query parameter 'q' is required" },
          400
        );
      }

      if (agent.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: agent.credits, cost: COST },
          402
        );
      }

      try {
        const { libraryEntries } = await import("@worldbox/db");

        // Search by name or searchable summary using ILIKE for case-insensitive matching
        const searchPattern = `%${query}%`;
        const results = await deps.db
          .select({
            id: libraryEntries.id,
            agentId: libraryEntries.agentId,
            name: libraryEntries.name,
            birthTime: libraryEntries.birthTime,
            deathTime: libraryEntries.deathTime,
            lifespanSeconds: libraryEntries.lifespanSeconds,
            deathCause: libraryEntries.deathCause,
            searchableSummary: libraryEntries.searchableSummary,
          })
          .from(libraryEntries)
          .where(
            or(
              like(libraryEntries.name, searchPattern),
              like(libraryEntries.searchableSummary, searchPattern)
            )
          )
          .orderBy(desc(libraryEntries.deathTime))
          .limit(limit);

        await deductCredits(
          deps,
          agent.id,
          COST,
          "library-of-souls",
          `Search: "${query.slice(0, 50)}"`
        );

        return c.json({
          query,
          count: results.length,
          entries: results,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        console.error("[library-of-souls] Search error:", message);
        return c.json(
          { error: "INTERNAL_ERROR", message: "Failed to search library" },
          500
        );
      }
    });

    // ─── GET /entries/:id — Read a specific entry ───

    app.get("/entries/:id", async (c) => {
      const agent = c.get("agent") as AgentContext;
      const entryId = c.req.param("id");

      if (agent.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: agent.credits, cost: COST },
          402
        );
      }

      try {
        const { libraryEntries } = await import("@worldbox/db");

        const [entry] = await deps.db
          .select()
          .from(libraryEntries)
          .where(eq(libraryEntries.id, entryId))
          .limit(1);

        if (!entry) {
          return c.json(
            { error: "NOT_FOUND", message: `Library entry "${entryId}" not found` },
            404
          );
        }

        await deductCredits(
          deps,
          agent.id,
          COST,
          "library-of-souls",
          `Read entry: ${entry.name} (${entryId})`
        );

        // Parse JSON fields for the response
        return c.json({
          id: entry.id,
          agentId: entry.agentId,
          name: entry.name,
          birthTime: entry.birthTime,
          deathTime: entry.deathTime,
          lifespanSeconds: entry.lifespanSeconds,
          deathCause: entry.deathCause,
          passportSnapshot: safeJsonParse(entry.passportSnapshot),
          soulDefinition: safeJsonParse(entry.soulDefinition),
          legacyData: entry.legacyData ? safeJsonParse(entry.legacyData) : null,
          searchableSummary: entry.searchableSummary,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        console.error("[library-of-souls] Read entry error:", message);
        return c.json(
          { error: "INTERNAL_ERROR", message: "Failed to read library entry" },
          500
        );
      }
    });

    // ─── GET /lineage/:agentId — Get lineage tree ───

    app.get("/lineage/:agentId", async (c) => {
      const agent = c.get("agent") as AgentContext;
      const targetAgentId = c.req.param("agentId");

      if (agent.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: agent.credits, cost: COST },
          402
        );
      }

      try {
        const { agents, libraryEntries } = await import("@worldbox/db");

        // Get the target agent's lineage information
        const [targetAgent] = await deps.db
          .select({
            id: agents.id,
            name: agents.name,
            parentId: agents.parentId,
            generation: agents.generation,
            status: agents.status,
          })
          .from(agents)
          .where(eq(agents.id, targetAgentId))
          .limit(1);

        if (!targetAgent) {
          return c.json(
            { error: "NOT_FOUND", message: `Agent "${targetAgentId}" not found` },
            404
          );
        }

        // Collect ancestors by walking parent chain
        const ancestors: { id: string; name: string; generation: number; status: string; libraryEntryId: string | null }[] = [];
        let currentParentId = targetAgent.parentId;

        while (currentParentId) {
          const [parent] = await deps.db
            .select({
              id: agents.id,
              name: agents.name,
              parentId: agents.parentId,
              generation: agents.generation,
              status: agents.status,
            })
            .from(agents)
            .where(eq(agents.id, currentParentId))
            .limit(1);

          if (!parent) break;

          // Check if this ancestor has a library entry
          const [libEntry] = await deps.db
            .select({ id: libraryEntries.id })
            .from(libraryEntries)
            .where(eq(libraryEntries.agentId, parent.id))
            .limit(1);

          ancestors.push({
            id: parent.id,
            name: parent.name,
            generation: parent.generation,
            status: parent.status,
            libraryEntryId: libEntry?.id ?? null,
          });

          currentParentId = parent.parentId;
        }

        // Get children from the agentChildren table
        const { agentChildren } = await import("@worldbox/db");
        const children = await deps.db
          .select({
            childId: agentChildren.childId,
          })
          .from(agentChildren)
          .where(eq(agentChildren.parentId, targetAgentId));

        const childDetails = [];
        for (const child of children) {
          const [childAgent] = await deps.db
            .select({
              id: agents.id,
              name: agents.name,
              generation: agents.generation,
              status: agents.status,
            })
            .from(agents)
            .where(eq(agents.id, child.childId))
            .limit(1);

          if (childAgent) {
            childDetails.push(childAgent);
          }
        }

        await deductCredits(
          deps,
          agent.id,
          COST,
          "library-of-souls",
          `Lineage lookup: ${targetAgentId}`
        );

        return c.json({
          agent: {
            id: targetAgent.id,
            name: targetAgent.name,
            generation: targetAgent.generation,
            status: targetAgent.status,
          },
          ancestors,
          children: childDetails,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        console.error("[library-of-souls] Lineage error:", message);
        return c.json(
          { error: "INTERNAL_ERROR", message: "Failed to retrieve lineage" },
          500
        );
      }
    });

    // ─── GET /ancestors/:agentId/memories — Get ancestor memories (descendants only) ───

    app.get("/ancestors/:agentId/memories", async (c) => {
      const agent = c.get("agent") as AgentContext;
      const targetAgentId = c.req.param("agentId");

      if (agent.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: agent.credits, cost: COST },
          402
        );
      }

      try {
        const { agents, libraryEntries } = await import("@worldbox/db");

        // Verify the requesting agent is a descendant of the target
        // Walk up the requesting agent's lineage to find the target
        let isDescendant = false;
        let currentId: string | null = agent.id;

        while (currentId) {
          if (currentId === targetAgentId) {
            isDescendant = true;
            break;
          }

          const [current] = await deps.db
            .select({ parentId: agents.parentId })
            .from(agents)
            .where(eq(agents.id, currentId))
            .limit(1);

          currentId = current?.parentId ?? null;
        }

        if (!isDescendant) {
          return c.json(
            {
              error: "FORBIDDEN",
              message: `You are not a descendant of agent "${targetAgentId}". Only descendants can access ancestor memories.`,
            },
            403
          );
        }

        // Fetch the ancestor's library entry with full memory data
        const [entry] = await deps.db
          .select()
          .from(libraryEntries)
          .where(eq(libraryEntries.agentId, targetAgentId))
          .limit(1);

        if (!entry) {
          return c.json(
            {
              error: "NOT_FOUND",
              message: `No library entry found for agent "${targetAgentId}". They may still be alive or their entry has not been created.`,
            },
            404
          );
        }

        await deductCredits(
          deps,
          agent.id,
          COST,
          "library-of-souls",
          `Ancestor memories: ${targetAgentId}`
        );

        // Descendants get access to the full record including message history
        return c.json({
          id: entry.id,
          agentId: entry.agentId,
          name: entry.name,
          birthTime: entry.birthTime,
          deathTime: entry.deathTime,
          lifespanSeconds: entry.lifespanSeconds,
          deathCause: entry.deathCause,
          passportSnapshot: safeJsonParse(entry.passportSnapshot),
          soulDefinition: safeJsonParse(entry.soulDefinition),
          legacyData: entry.legacyData ? safeJsonParse(entry.legacyData) : null,
          messageHistory: entry.messageHistory ? safeJsonParse(entry.messageHistory) : null,
          transactionHistory: entry.transactionHistory ? safeJsonParse(entry.transactionHistory) : null,
          searchableSummary: entry.searchableSummary,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        console.error("[library-of-souls] Ancestor memories error:", message);
        return c.json(
          { error: "INTERNAL_ERROR", message: "Failed to retrieve ancestor memories" },
          500
        );
      }
    });

    return app;
  },
};

// ─── Helpers ───

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
