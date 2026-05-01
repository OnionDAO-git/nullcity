import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { portalRoutes } from "./routes/portals.js";
import { visitorRoutes } from "./routes/visitors.js";
import { visitorPortalRoutes } from "./routes/visitor-portal.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { soulRoutes } from "./routes/souls.js";
import { adminRoutes } from "./routes/admin.js";
import { getActiveConnectionCount } from "./websocket/handler.js";

export const app = new Hono();

// ─── Middleware ───
app.use("*", logger());
app.use("*", cors());

// ─── Health Check ───
app.get("/health", (c) =>
  c.json({
    status: "ok",
    service: "portal-gateway",
    websocketConnections: getActiveConnectionCount(),
  })
);

// ─── REST Routes ───
app.route("/v1/portals", portalRoutes);
app.route("/v1/visitors", visitorRoutes);
app.route("/v1/visitors", visitorPortalRoutes);
app.route("/v1/dashboard", dashboardRoutes);
app.route("/v1", soulRoutes);
app.route("/v1/admin", adminRoutes);

// ─── WebSocket Info ───
// WebSocket upgrades on /ws are handled directly in index.ts via Bun.serve().
// If a non-upgrade GET /ws arrives, return protocol info.
app.get("/ws", (c) =>
  c.json({
    error: "upgrade_required",
    message: "This endpoint requires a WebSocket upgrade. Connect via ws://",
    protocol: {
      clientMessages: [
        "portal_connect",
        "dashboard_connect",
        "visitor_auth",
        "visitor_message",
        "portal_broadcast",
        "camera_feed",
        "heartbeat",
      ],
      serverMessages: [
        "authenticated",
        "room_message",
        "resident_entered",
        "resident_left",
        "visitor_entered",
        "visitor_left",
        "print_request",
        "activity_update",
        "error",
        "heartbeat_ack",
      ],
    },
  }, 426)
);

// ─── 404 ───
app.notFound((c) => {
  return c.json({ error: "not_found", message: "Route not found" }, 404);
});

// ─── Error Handler ───
app.onError((err, c) => {
  console.error("[portal-gateway] Unhandled error:", err);
  return c.json({ error: "internal_error", message: "Internal server error" }, 500);
});
