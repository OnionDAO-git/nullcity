import { app } from "./app.js";
import { EventBus } from "@worldbox/events";
import { initEventForwarding } from "./websocket/events.js";
import {
  onWebSocketOpen,
  onWebSocketMessage,
  onWebSocketClose,
} from "./websocket/handler.js";
import type { PortalSessionData } from "./services/portal.js";

const PORT = Number(process.env.PORT ?? 3002);
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";

let eventBus: EventBus | null = null;

async function shutdown(signal: string) {
  console.log(`[portal-gateway] Received ${signal}, shutting down gracefully...`);

  if (eventBus) {
    try {
      await eventBus.disconnect();
      console.log("[portal-gateway] EventBus disconnected");
    } catch (err) {
      console.error("[portal-gateway] Error disconnecting EventBus:", err);
    }
  }

  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function main() {
  // Connect to NATS event bus
  eventBus = new EventBus(NATS_URL);
  try {
    await eventBus.connect();
    console.log("[portal-gateway] Connected to NATS");
  } catch (err) {
    console.warn("[portal-gateway] NATS not available, running without event forwarding:", err);
  }

  // Wire up event forwarding from NATS -> WebSocket clients
  try {
    await initEventForwarding(eventBus);
    console.log("[portal-gateway] Event forwarding initialized");
  } catch (err) {
    console.warn("[portal-gateway] Could not initialize event forwarding:", err);
  }

  console.log(`[portal-gateway] Starting on port ${PORT}`);

  const server = Bun.serve<PortalSessionData>({
    port: PORT,
    fetch(req, server) {
      const url = new URL(req.url);

      // Handle WebSocket upgrade for /ws path
      if (url.pathname === "/ws") {
        const upgradeHeader = req.headers.get("Upgrade");
        if (upgradeHeader?.toLowerCase() === "websocket") {
          const success = server.upgrade(req, {
            data: {
              portalId: "",
              type: "portal" as const,
              authenticatedAt: new Date().toISOString(),
            },
          });
          if (success) return undefined;
          return new Response("WebSocket upgrade failed", { status: 500 });
        }
      }

      // All other requests go through Hono
      return app.fetch(req);
    },
    websocket: {
      open(ws) {
        onWebSocketOpen(ws);
      },
      message(ws, message) {
        onWebSocketMessage(ws, message as string | Buffer);
      },
      close(ws) {
        onWebSocketClose(ws);
      },
    },
  });

  console.log(`[portal-gateway] Listening on http://localhost:${server.port}`);
}

main().catch((err) => {
  console.error("[portal-gateway] Fatal error:", err);
  process.exit(1);
});
