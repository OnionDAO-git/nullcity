import { Hono } from "hono";
import { z } from "zod";
import { eq, like, or, sql, desc } from "drizzle-orm";
import type { GlobalServiceModule, ServiceDependencies, ResidentContext } from "../../types.js";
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
      const resident = c.get("resident") as ResidentContext;
      const query = c.req.query("q") ?? c.req.query("query") ?? "";
      const limitParam = c.req.query("limit");
      const limit = limitParam ? Math.min(parseInt(limitParam, 10), 50) : 20;

      if (!query.trim()) {
        return c.json(
          { error: "VALIDATION_ERROR", message: "Query parameter 'q' is required" },
          400
        );
      }

      if (resident.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: resident.credits, cost: COST },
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
            residentId: libraryEntries.residentId,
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
          resident.id,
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
      const resident = c.get("resident") as ResidentContext;
      const entryId = c.req.param("id");

      if (resident.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: resident.credits, cost: COST },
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
          resident.id,
          COST,
          "library-of-souls",
          `Read entry: ${entry.name} (${entryId})`
        );

        // Parse JSON fields for the response
        return c.json({
          id: entry.id,
          residentId: entry.residentId,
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

    // ─── GET /lineage/:residentId — Get lineage tree ───

    app.get("/lineage/:residentId", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const targetResidentId = c.req.param("residentId");

      if (resident.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: resident.credits, cost: COST },
          402
        );
      }

      try {
        const { residents, libraryEntries } = await import("@worldbox/db");

        // Get the target resident's lineage information
        const [targetResident] = await deps.db
          .select({
            id: residents.id,
            name: residents.name,
            parentId: residents.parentId,
            generation: residents.generation,
            status: residents.status,
          })
          .from(residents)
          .where(eq(residents.id, targetResidentId))
          .limit(1);

        if (!targetResident) {
          return c.json(
            { error: "NOT_FOUND", message: `Resident "${targetResidentId}" not found` },
            404
          );
        }

        // Collect ancestors by walking parent chain
        const ancestors: { id: string; name: string; generation: number; status: string; libraryEntryId: string | null }[] = [];
        let currentParentId = targetResident.parentId;

        while (currentParentId) {
          const [parent] = await deps.db
            .select({
              id: residents.id,
              name: residents.name,
              parentId: residents.parentId,
              generation: residents.generation,
              status: residents.status,
            })
            .from(residents)
            .where(eq(residents.id, currentParentId))
            .limit(1);

          if (!parent) break;

          // Check if this ancestor has a library entry
          const [libEntry] = await deps.db
            .select({ id: libraryEntries.id })
            .from(libraryEntries)
            .where(eq(libraryEntries.residentId, parent.id))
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

        // Get children from the residentChildren table
        const { residentChildren } = await import("@worldbox/db");
        const children = await deps.db
          .select({
            childId: residentChildren.childId,
          })
          .from(residentChildren)
          .where(eq(residentChildren.parentId, targetResidentId));

        const childDetails = [];
        for (const child of children) {
          const [childResident] = await deps.db
            .select({
              id: residents.id,
              name: residents.name,
              generation: residents.generation,
              status: residents.status,
            })
            .from(residents)
            .where(eq(residents.id, child.childId))
            .limit(1);

          if (childResident) {
            childDetails.push(childResident);
          }
        }

        await deductCredits(
          deps,
          resident.id,
          COST,
          "library-of-souls",
          `Lineage lookup: ${targetResidentId}`
        );

        return c.json({
          resident: {
            id: targetResident.id,
            name: targetResident.name,
            generation: targetResident.generation,
            status: targetResident.status,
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

    // ─── GET /ancestors/:residentId/memories — Get ancestor memories (descendants only) ───

    app.get("/ancestors/:residentId/memories", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const targetResidentId = c.req.param("residentId");

      if (resident.credits < COST) {
        return c.json(
          { error: "INSUFFICIENT_CREDITS", balance: resident.credits, cost: COST },
          402
        );
      }

      try {
        const { residents, libraryEntries } = await import("@worldbox/db");

        // Verify the requesting resident is a descendant of the target
        // Walk up the requesting resident's lineage to find the target
        let isDescendant = false;
        let currentId: string | null = resident.id;

        while (currentId) {
          if (currentId === targetResidentId) {
            isDescendant = true;
            break;
          }

          const [current] = await deps.db
            .select({ parentId: residents.parentId })
            .from(residents)
            .where(eq(residents.id, currentId))
            .limit(1);

          currentId = current?.parentId ?? null;
        }

        if (!isDescendant) {
          return c.json(
            {
              error: "FORBIDDEN",
              message: `You are not a descendant of resident "${targetResidentId}". Only descendants can access ancestor memories.`,
            },
            403
          );
        }

        // Fetch the ancestor's library entry with full memory data
        const [entry] = await deps.db
          .select()
          .from(libraryEntries)
          .where(eq(libraryEntries.residentId, targetResidentId))
          .limit(1);

        if (!entry) {
          return c.json(
            {
              error: "NOT_FOUND",
              message: `No library entry found for resident "${targetResidentId}". They may still be alive or their entry has not been created.`,
            },
            404
          );
        }

        await deductCredits(
          deps,
          resident.id,
          COST,
          "library-of-souls",
          `Ancestor memories: ${targetResidentId}`
        );

        // Descendants get access to the full record including message history
        return c.json({
          id: entry.id,
          residentId: entry.residentId,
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
