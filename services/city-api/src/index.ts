import app from "./app.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { ResidentDiedEvent } from "@worldbox/types";
import { loadGraph } from "./services/geography.js";
import { setEventBus as setMeshEventBus } from "./services/mesh.js";
import { setEventBus as setBuildingEventBus } from "./services/building.js";
import { setEventBus as setLifecycleEventBus } from "./services/lifecycle.js";
import { setNavigationEventBus } from "./routes/navigation.js";
import { setEconomyEventBus } from "./routes/economy.js";
import { setConnectionsEventBus } from "./routes/connections.js";
import { setSocialEventBus } from "./routes/social.js";
import { setServicesEventBus } from "./routes/services.js";
import { startWorkshopCleanup, stopWorkshopCleanup } from "./services/building.js";
import * as residentCache from "./cache/resident-cache.js";
import {
  setResidentWsEventBus,
  onOpen as wsOnOpen,
  onMessage as wsOnMessage,
  onClose as wsOnClose,
  type ResidentWsData,
} from "./websocket/resident-ws.js";

const PORT = parseInt(process.env.PORT ?? "3000", 10);
const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";

let eventBus: EventBus | null = null;

async function shutdown(signal: string) {
  console.log(`[city-api] Received ${signal}, shutting down gracefully...`);

  stopWorkshopCleanup();

  if (eventBus) {
    try {
      await eventBus.disconnect();
      console.log("[city-api] EventBus disconnected");
    } catch (err) {
      console.error("[city-api] Error disconnecting EventBus:", err);
    }
  }

  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function main() {
  console.log("[city-api] Starting Null City API...");

  // ─── Initialize Event Bus ───
  eventBus = new EventBus(NATS_URL);
  try {
    await eventBus.connect();
    console.log("[city-api] Connected to NATS event bus");
  } catch (err) {
    console.warn("[city-api] Failed to connect to NATS — running without event bus:", err);
  }

  // Wire event bus into services and routes
  setMeshEventBus(eventBus);
  setBuildingEventBus(eventBus);
  setLifecycleEventBus(eventBus);
  setNavigationEventBus(eventBus);
  setEconomyEventBus(eventBus);
  setConnectionsEventBus(eventBus);
  setSocialEventBus(eventBus);
  setServicesEventBus(eventBus);
  setResidentWsEventBus(eventBus);

  // ─── Subscribe to resident death for cache invalidation ───
  if (eventBus.isConnected()) {
    await eventBus.subscribe<ResidentDiedEvent>(
      SUBJECTS.RESIDENT_DIED,
      (event) => {
        residentCache.invalidate(event.residentId);
      },
      { durable: "city-api-cache-invalidation", deliver: "new" }
    );
    console.log("[city-api] Subscribed to resident.died for cache invalidation");
  }

  // ─── Load Connection Graph ───
  try {
    await loadGraph();
    console.log("[city-api] Connection graph loaded");
  } catch (err) {
    console.warn("[city-api] Failed to load connection graph:", err);
  }

  // ─── Start Workshop Cleanup ───
  startWorkshopCleanup();

  // ─── Start Server ───
  console.log(`[city-api] Listening on port ${PORT}`);

  Bun.serve<ResidentWsData>({
    port: PORT,
    fetch(req, server) {
      const url = new URL(req.url);

      // Handle WebSocket upgrade for /ws path
      if (url.pathname === "/ws") {
        const upgradeHeader = req.headers.get("Upgrade");
        if (upgradeHeader?.toLowerCase() === "websocket") {
          const success = server.upgrade(req, {
            data: {
              residentId: "",
              location: "",
              authenticated: false,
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
        wsOnOpen(ws);
      },
      message(ws, message) {
        wsOnMessage(ws, message as string | Buffer);
      },
      close(ws) {
        wsOnClose(ws);
      },
    },
  });

  console.log(`[city-api] Null City API is ready at http://localhost:${PORT}`);
  console.log(`[city-api] Health check: http://localhost:${PORT}/health`);
  console.log(`[city-api] API docs: http://localhost:${PORT}/`);
}

main().catch((err) => {
  console.error("[city-api] Fatal error during startup:", err);
  process.exit(1);
});
