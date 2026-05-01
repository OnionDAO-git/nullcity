import { Hono } from "hono";
import { z } from "zod";
import type { GlobalServiceModule, ServiceDependencies, ResidentContext } from "../../types.js";
import { checkAvailability, deductCredits, rateLimiter } from "../../middleware.js";
import { tokenCost, estimateTokens, usdToCredits } from "../../pricing.js";
import { manifest } from "./manifest.js";
import {
  buildHonchoChatBody,
  buildHonchoMessageBatchBody,
  buildHonchoPeerBody,
  buildHonchoSessionBody,
  buildHonchoSessionPeersBody,
  buildHonchoWorkspaceBody,
  toHonchoId,
} from "./honcho-api.js";
import {
  LocalHonchoShim,
  PostgresLocalHonchoRepository,
  resolveHonchoProvider,
  shouldChargeHonchoCredits,
  type HonchoMemoryProvider,
} from "./local-shim.js";

// ─── Pricing Constants ───

/** $2.00 per 1M tokens for ingestion (store + neuromancer reasoning). */
const INGESTION_USD_PER_M = 2.0;

/** Reasoning tiers — per-query pricing. */
const REASONING_TIERS = {
  minimal: { credits: usdToCredits(0.001), description: "Basic conclusions — instant" },
  low: { credits: usdToCredits(0.01), description: "Efficient synthesis — instant" },
  medium: { credits: usdToCredits(0.05), description: "Steerable reasoning — fast" },
  high: { credits: usdToCredits(0.1), description: "Deep synthesis — async" },
  max: { credits: usdToCredits(0.5), description: "Research-grade — async" },
} as const;

type ReasoningTier = keyof typeof REASONING_TIERS;

const TIER_NAMES = Object.keys(REASONING_TIERS) as ReasoningTier[];

// ─── Zod Schemas ───

const createPeerSchema = z.object({
  name: z.string().min(1).max(256),
  metadata: z.record(z.unknown()).optional(),
});

const createSessionSchema = z.object({
  name: z.string().min(1).max(256),
  metadata: z.record(z.unknown()).optional(),
});

const listSessionsSchema = z.object({
  filter: z.record(z.unknown()).optional(),
  reverse: z.boolean().optional(),
}).optional();

const addPeersToSessionSchema = z.object({
  peer_ids: z.array(z.string().min(1)).min(1),
});

const removePeersFromSessionSchema = z.object({
  peer_ids: z.array(z.string().min(1)).min(1),
});

const addMessageSchema = z.object({
  content: z.string().min(1),
  peer_id: z.string().min(1),
  metadata: z.record(z.unknown()).optional(),
});

const listMessagesSchema = z.object({
  filter: z.record(z.unknown()).optional(),
  reverse: z.boolean().optional(),
}).optional();

const chatSchema = z.object({
  query: z.string().min(1),
  tier: z.enum(["minimal", "low", "medium", "high", "max"]).optional().default("low"),
});

const searchSchema = z.object({
  query: z.string().min(1),
  tier: z.enum(["minimal", "low", "medium", "high", "max"]).optional().default("low"),
});

// ─── Helpers ───

function getHonchoBaseUrl(): string {
  return process.env.HONCHO_API_URL ?? "http://localhost:8000";
}

function getHonchoApiKey(): string {
  return process.env.HONCHO_API_KEY ?? "";
}

/**
 * Calculate ingestion cost in credits for a given text.
 * $2.00/1M tokens = 20,000 credits/1M tokens. Minimum 1 credit.
 */
function ingestionCost(text: string): number {
  const tokens = estimateTokens(text);
  return Math.max(tokenCost(tokens, INGESTION_USD_PER_M), 1);
}

/**
 * Proxy a request to the Honcho v3 API with Bearer auth.
 */
async function honchoFetch(
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const baseUrl = getHonchoBaseUrl();
  const url = `${baseUrl}${path}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${getHonchoApiKey()}`,
  };

  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }

  return fetch(url, init);
}

// ─── Workspace Management ───

/** Cache of resident IDs whose workspaces have been verified/created. */
const verifiedWorkspaces = new Set<string>();

/**
 * Ensure a Honcho workspace exists for this resident. Creates one lazily if needed.
 * Returns the workspace ID (which equals the resident ID).
 */
async function ensureRemoteWorkspace(residentId: string): Promise<string> {
  const workspaceId = toHonchoId(residentId);

  if (verifiedWorkspaces.has(workspaceId)) {
    return workspaceId;
  }

  const createResp = await honchoFetch("POST", `/v3/workspaces`, {
    ...buildHonchoWorkspaceBody(workspaceId),
  });

  if (!createResp.ok) {
    const errorText = await createResp.text();
    throw new Error(`Failed to create workspace for ${residentId}: ${errorText}`);
  }

  verifiedWorkspaces.add(workspaceId);
  return workspaceId;
}

async function ensureWorkspace(
  residentId: string,
  provider: HonchoMemoryProvider,
  localHoncho: LocalHonchoShim
): Promise<string> {
  if (provider === "local") {
    return localHoncho.ensureWorkspace(residentId);
  }
  return ensureRemoteWorkspace(residentId);
}

// ─── Response Helpers ───

function zodValidationError(c: any, err: z.ZodError) {
  return c.json(
    {
      error: "VALIDATION_ERROR",
      message: "Invalid request body",
      details: err.errors.map((e: z.ZodIssue) => ({
        path: e.path.join("."),
        message: e.message,
      })),
    },
    400
  );
}

function insufficientCreditsError(c: any, balance: number, cost: number) {
  return c.json(
    { error: "INSUFFICIENT_CREDITS", balance, cost },
    402
  );
}

function honchoError(c: any, errorText: string) {
  return c.json(
    { error: "HONCHO_ERROR", message: `Honcho API error: ${errorText}` },
    502
  );
}

function honchoUnavailableError(c: any, err: unknown) {
  const message = err instanceof Error ? err.message : "Unknown error";
  return c.json(
    { error: "HONCHO_UNAVAILABLE", message: `Memory service unavailable: ${message}` },
    503
  );
}

// ─── Module Export ───

export const honchoMemoryModule: GlobalServiceModule = {
  manifest,

  createHandler(deps: ServiceDependencies): Hono {
    const app = new Hono();
    const localHoncho = new LocalHonchoShim(new PostgresLocalHonchoRepository(deps.db));

    // Apply shared middleware
    app.use("*", checkAvailability(manifest));
    app.use("*", rateLimiter(120));

    // ─── Workspace init middleware ───
    app.use("*", async (c, next) => {
      const resident = c.get("resident") as ResidentContext;
      const provider = resolveHonchoProvider();
      try {
        await ensureWorkspace(resident.id, provider, localHoncho);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
      await next();
    });

    // ═══════════════════════════════════════════
    // INGESTION ENDPOINTS — $2.00/1M tokens
    // ═══════════════════════════════════════════

    // ─── POST /peers — Create a peer ───

    app.post("/peers", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      let body: z.infer<typeof createPeerSchema>;
      try {
        body = createPeerSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const metaStr = body.metadata ? JSON.stringify(body.metadata) : "";
      const cost = ingestionCost(body.name + metaStr);
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.createPeer(workspaceId, body.name, body.metadata ?? {});
          if (shouldCharge) {
            await deductCredits(deps, resident.id, cost, "honcho-memory", `Create peer: ${body.name}`);
          }
          return c.json(data, 201);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/peers`,
          buildHonchoPeerBody(body.name, body.metadata ?? {})
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(deps, resident.id, cost, "honcho-memory", `Create peer: ${body.name}`);
        }
        return c.json(data, 201);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /sessions — Create a session ───

    app.post("/sessions", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      let body: z.infer<typeof createSessionSchema>;
      try {
        body = createSessionSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const metaStr = body.metadata ? JSON.stringify(body.metadata) : "";
      const cost = ingestionCost(body.name + metaStr);
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.createSession(workspaceId, body.name, body.metadata ?? {});
          if (shouldCharge) {
            await deductCredits(deps, resident.id, cost, "honcho-memory", `Create session: ${body.name}`);
          }
          return c.json(data, 201);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions`,
          buildHonchoSessionBody(body.name, body.metadata ?? {})
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(deps, resident.id, cost, "honcho-memory", `Create session: ${body.name}`);
        }
        return c.json(data, 201);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /sessions/:sessionId/messages — Add a message to a session ───

    app.post("/sessions/:sessionId/messages", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      let body: z.infer<typeof addMessageSchema>;
      try {
        body = addMessageSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const metaStr = body.metadata ? JSON.stringify(body.metadata) : "";
      const cost = ingestionCost(body.content + metaStr);
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.addMessage(workspaceId, sessionId, {
            content: body.content,
            peer_id: body.peer_id,
            metadata: body.metadata ?? {},
          });
          if (shouldCharge) {
            await deductCredits(
              deps,
              resident.id,
              cost,
              "honcho-memory",
              `Add message to session ${sessionId}`
            );
          }
          return c.json(data, 201);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}/messages`,
          buildHonchoMessageBatchBody({
            content: body.content,
            peerId: body.peer_id,
            metadata: body.metadata ?? {},
          })
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(
            deps,
            resident.id,
            cost,
            "honcho-memory",
            `Add message to session ${sessionId}`
          );
        }
        return c.json(data, 201);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ═══════════════════════════════════════════
    // READ ENDPOINTS — FREE (get_context)
    // ═══════════════════════════════════════════

    // ─── POST /sessions/list — List sessions ───

    app.post("/sessions/list", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      let body: z.infer<typeof listSessionsSchema> = {};
      try {
        const raw = await c.req.json().catch(() => ({}));
        body = listSessionsSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
      }

      try {
        const provider = resolveHonchoProvider();
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          return c.json(await localHoncho.listSessions(workspaceId));
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions/list`,
          body ?? {}
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /sessions/:sessionId/peers — Add peers to session ───

    app.post("/sessions/:sessionId/peers", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      let body: z.infer<typeof addPeersToSessionSchema>;
      try {
        body = addPeersToSessionSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      try {
        const provider = resolveHonchoProvider();
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          return c.json(await localHoncho.addPeers(workspaceId, sessionId, body.peer_ids));
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}/peers`,
          buildHonchoSessionPeersBody(body.peer_ids)
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── PUT /sessions/:sessionId/peers — Remove peers from session ───

    app.delete("/sessions/:sessionId/peers", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      let body: z.infer<typeof removePeersFromSessionSchema>;
      try {
        body = removePeersFromSessionSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      try {
        const provider = resolveHonchoProvider();
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          return c.json(await localHoncho.removePeers(workspaceId, sessionId, body.peer_ids));
        }

        const response = await honchoFetch(
          "DELETE",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}/peers`,
          body.peer_ids.map(toHonchoId)
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /sessions/:sessionId/messages/list — List messages in a session ───

    app.post("/sessions/:sessionId/messages/list", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      let body: z.infer<typeof listMessagesSchema> = {};
      try {
        const raw = await c.req.json().catch(() => ({}));
        body = listMessagesSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
      }

      try {
        const provider = resolveHonchoProvider();
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          return c.json(await localHoncho.listMessages(workspaceId, sessionId));
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}/messages/list`,
          body ?? {}
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── DELETE /sessions/:sessionId — Delete a session ───

    app.delete("/sessions/:sessionId", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      try {
        const provider = resolveHonchoProvider();
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          return c.json(await localHoncho.deleteSession(workspaceId, sessionId));
        }

        const response = await honchoFetch(
          "DELETE",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}`
        );

        if (!response.ok) return honchoError(c, await response.text());
        return c.json({ deleted: true, sessionId });
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ═══════════════════════════════════════════
    // REASONING ENDPOINTS — tiered per-query
    // ═══════════════════════════════════════════

    // ─── POST /peers/:peerId/chat — Chat with a peer's memory ───

    app.post("/peers/:peerId/chat", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const peerId = c.req.param("peerId");

      let body: z.infer<typeof chatSchema>;
      try {
        body = chatSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const tier = REASONING_TIERS[body.tier];
      const cost = tier.credits;
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.chatAboutPeer(workspaceId, peerId, body.query, body.tier);
          if (shouldCharge) {
            await deductCredits(deps, resident.id, cost, "honcho-memory", `Chat about peer ${peerId} [${body.tier}]`);
          }
          return c.json(data);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/peers/${toHonchoId(peerId)}/chat`,
          buildHonchoChatBody(body.query, body.tier)
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(deps, resident.id, cost, "honcho-memory", `Chat about peer ${peerId} [${body.tier}]`);
        }
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /peers/:peerId/search — Search a peer's memories ───

    app.post("/peers/:peerId/search", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const peerId = c.req.param("peerId");

      let body: z.infer<typeof searchSchema>;
      try {
        body = searchSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const tier = REASONING_TIERS[body.tier];
      const cost = tier.credits;
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.searchPeer(workspaceId, peerId, body.query, body.tier);
          if (shouldCharge) {
            await deductCredits(deps, resident.id, cost, "honcho-memory", `Search peer ${peerId} [${body.tier}]`);
          }
          return c.json(data);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/peers/${toHonchoId(peerId)}/search`,
          { query: body.query, limit: 10 }
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(deps, resident.id, cost, "honcho-memory", `Search peer ${peerId} [${body.tier}]`);
        }
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    // ─── POST /sessions/:sessionId/search — Search a session's memories ───

    app.post("/sessions/:sessionId/search", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const sessionId = c.req.param("sessionId");

      let body: z.infer<typeof searchSchema>;
      try {
        body = searchSchema.parse(await c.req.json());
      } catch (err) {
        if (err instanceof z.ZodError) return zodValidationError(c, err);
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      const tier = REASONING_TIERS[body.tier];
      const cost = tier.credits;
      const provider = resolveHonchoProvider();
      const shouldCharge = shouldChargeHonchoCredits(provider);

      if (shouldCharge && resident.credits < cost) return insufficientCreditsError(c, resident.credits, cost);

      try {
        const workspaceId = await ensureWorkspace(resident.id, provider, localHoncho);

        if (provider === "local") {
          const data = await localHoncho.searchSession(workspaceId, sessionId, body.query, body.tier);
          if (shouldCharge) {
            await deductCredits(deps, resident.id, cost, "honcho-memory", `Search session ${sessionId} [${body.tier}]`);
          }
          return c.json(data);
        }

        const response = await honchoFetch(
          "POST",
          `/v3/workspaces/${workspaceId}/sessions/${toHonchoId(sessionId)}/search`,
          { query: body.query, limit: 10 }
        );

        if (!response.ok) return honchoError(c, await response.text());
        const data = await response.json();

        if (shouldCharge) {
          await deductCredits(deps, resident.id, cost, "honcho-memory", `Search session ${sessionId} [${body.tier}]`);
        }
        return c.json(data);
      } catch (err) {
        return honchoUnavailableError(c, err);
      }
    });

    return app;
  },
};
