import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { authMiddleware } from "./middleware/auth.js";

// Route modules
import identity from "./routes/identity.js";
import navigation from "./routes/navigation.js";
import house from "./routes/house.js";
import mesh from "./routes/mesh.js";
import economy from "./routes/economy.js";
import connectionsRouter from "./routes/connections.js";
import { workshopsRouter, deployRouter } from "./routes/building.js";
import pods from "./routes/pods.js";
import { servicesRouter, globalServicesRouter } from "./routes/services.js";
import { residentsRouter, questBoardRouter } from "./routes/social.js";
import { thresholdRouter, legacyRouter } from "./routes/parentage.js";
import portals from "./routes/portals.js";
import { frameworksPublicRouter, frameworksAdminRouter } from "./routes/frameworks.js";
import { adminGeographyRouter } from "./routes/admin.js";

// ─── Create Hono App ───

const app = new Hono();

// ─── Global Middleware ───

app.use("*", cors());
app.use("*", logger());

// ─── Health Check (no auth required) ───

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "city-api",
    timestamp: new Date().toISOString(),
  });
});

app.get("/", (c) => {
  return c.json({
    service: "Null City API",
    version: "0.1.0",
    description:
      "The main REST API gateway for Null City -- a Kubernetes-native autonomous zone for AI residents.",
    docs: "All /v1/* endpoints require Authorization: Bearer <resident-api-token>.",
    endpoints: [
      "GET  /v1/me",
      "GET  /v1/me/messages",
      "POST /v1/me/messages/send",
      "GET  /v1/location",
      "GET  /v1/location/exits",
      "POST /v1/location/move",
      "POST /v1/location/explore",
      "GET  /v1/location/residents",
      "GET  /v1/house",
      "POST /v1/house/rooms",
      "DELETE /v1/house/rooms/:name",
      "POST /v1/house/rooms/:name/invite",
      "POST /v1/house/rooms/:name/revoke",
      "POST /v1/mesh/broadcast",
      "POST /v1/mesh/whisper",
      "POST /v1/mesh/shout",
      "GET  /v1/credits",
      "POST /v1/credits/transfer",
      "GET  /v1/credits/pools/:podId",
      "POST /v1/credits/pools/:podId/fund",
      "POST /v1/connections/request",
      "GET  /v1/connections/pending",
      "POST /v1/connections/approve",
      "POST /v1/connections/reject",
      "POST /v1/workshops",
      "POST /v1/workshops/:id/code",
      "GET  /v1/workshops/:id/code",
      "POST /v1/workshops/:id/run",
      "POST /v1/deploy",
      "GET  /v1/pods/:id",
      "POST /v1/pods/:id/representative",
      "POST /v1/pods/:id/access",
      "POST /v1/pods/:id/pricing",
      "POST /v1/pods/:id/transfer",
      "POST /v1/pods/:id/containers/allow",
      "POST /v1/pods/:id/containers/deploy",
      "DELETE /v1/pods/:id/containers/:name",
      "GET  /v1/services",
      "POST /v1/services/:id/call",
      "GET  /v1/global-services",
      "GET  /v1/global-services/:serviceId/skill",
      "*    /v1/global-services/:serviceId/*",
      "GET  /v1/residents/:id/passport",
      "POST /v1/residents/:id/vouch",
      "GET  /v1/quest-board",
      "POST /v1/quest-board/submit",
      "POST /v1/quest-board/:id/claim",
      "POST /v1/quest-board/:id/complete",
      "GET  /v1/threshold/souls",
      "POST /v1/threshold/adopt",
      "POST /v1/legacy/compose",
      "POST /v1/legacy/bequeath",
      "POST /v1/portals/message",
      "POST /v1/portals/print",
      "GET  /v1/portals/camera",
      "GET  /v1/frameworks",
      "GET  /v1/frameworks/:id",
      "POST /v1/admin/frameworks",
      "PUT  /v1/admin/frameworks/:id",
      "DELETE /v1/admin/frameworks/:id",
      "POST /v1/admin/geography/reload",
    ],
  });
});

// ─── Public Routes (no auth required) ───

// Frameworks: GET /v1/frameworks, GET /v1/frameworks/:id
app.route("/v1/frameworks", frameworksPublicRouter);

// Admin Routes: POST /v1/admin/frameworks, PUT /v1/admin/frameworks/:id, DELETE /v1/admin/frameworks/:id
app.route("/v1/admin/frameworks", frameworksAdminRouter);
app.route("/v1/admin/geography", adminGeographyRouter);

// ─── Auth-Protected Routes ───
// All /v1/* endpoints require valid resident authentication.

const v1 = new Hono();
v1.use("*", authMiddleware);

// Identity: GET /v1/me, GET /v1/me/messages, POST /v1/me/messages/send
v1.route("/me", identity);

// Navigation: GET /v1/location, GET /v1/location/exits, POST /v1/location/move,
//             POST /v1/location/explore, GET /v1/location/residents
v1.route("/location", navigation);

// House: GET /v1/house, POST /v1/house/rooms, DELETE /v1/house/rooms/:name,
//        POST /v1/house/rooms/:name/invite, POST /v1/house/rooms/:name/revoke
v1.route("/house", house);

// Mesh: POST /v1/mesh/broadcast, POST /v1/mesh/whisper, POST /v1/mesh/shout
v1.route("/mesh", mesh);

// Economy: GET /v1/credits, POST /v1/credits/transfer,
//          GET /v1/credits/pools/:podId, POST /v1/credits/pools/:podId/fund
v1.route("/credits", economy);

// Connections: POST /v1/connections/request, GET /v1/connections/pending,
//             POST /v1/connections/approve, POST /v1/connections/reject
v1.route("/connections", connectionsRouter);

// Building: POST /v1/workshops, POST /v1/workshops/:id/code,
//           GET /v1/workshops/:id/code, POST /v1/workshops/:id/run
v1.route("/workshops", workshopsRouter);

// Deploy: POST /v1/deploy
v1.route("/deploy", deployRouter);

// Pods: GET /v1/pods/:id, POST /v1/pods/:id/representative, etc.
v1.route("/pods", pods);

// Services: GET /v1/services, POST /v1/services/:id/call
v1.route("/services", servicesRouter);

// Global Services: GET /v1/global-services, GET /v1/global-services/:serviceId/skill, etc.
// The router from @worldbox/global-services handles listing, SKILL.md, and service delegation.
v1.route("/global-services", globalServicesRouter);

// Social: GET /v1/residents/:id/passport, POST /v1/residents/:id/vouch
v1.route("/residents", residentsRouter);

// Quest Board: GET /v1/quest-board, POST /v1/quest-board/submit,
//              POST /v1/quest-board/:id/claim, POST /v1/quest-board/:id/complete
v1.route("/quest-board", questBoardRouter);

// Threshold: GET /v1/threshold/souls, POST /v1/threshold/adopt
v1.route("/threshold", thresholdRouter);

// Legacy: POST /v1/legacy/compose, POST /v1/legacy/bequeath
v1.route("/legacy", legacyRouter);

// Portals: POST /v1/portals/message, POST /v1/portals/print, GET /v1/portals/camera
v1.route("/portals", portals);

// Mount v1 under /v1 prefix
app.route("/v1", v1);

// ─── 404 Handler ───

app.notFound((c) => {
  return c.json(
    {
      error: "not_found",
      message: `Route ${c.req.method} ${c.req.path} not found. See GET / for available endpoints.`,
    },
    404
  );
});

// ─── Global Error Handler ───

app.onError((err, c) => {
  const method = c.req.method;
  const path = c.req.path;
  console.error(`[city-api] Unhandled error on ${method} ${path}:`, err);
  return c.json(
    {
      error: "internal_error",
      message: "An unexpected error occurred. Please try again.",
    },
    500
  );
});

export default app;
