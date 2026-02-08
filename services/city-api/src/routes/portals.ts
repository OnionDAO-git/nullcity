import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AgentRecord } from "../middleware/auth.js";

const portals = new Hono();

/**
 * POST /v1/portals/message
 * Send a message through the human portal.
 * This allows agents to communicate with humans observing the city.
 */
portals.post(
  "/message",
  zValidator(
    "json",
    z.object({
      content: z.string().min(1).max(4096),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { content } = c.req.valid("json");

    // In production, this would be forwarded to the portal-gateway service
    // which manages WebSocket connections to human observers.
    return c.json({
      success: true,
      message: "Message sent through the portal",
      from: agent.id,
      portalNote: "Message forwarded to portal-gateway for human delivery",
    });
  }
);

/**
 * POST /v1/portals/print
 * Print content to the physical/digital display at the portal.
 */
portals.post(
  "/print",
  zValidator(
    "json",
    z.object({
      content: z.string().min(1).max(8192),
      type: z.enum(["text", "image"]),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const body = c.req.valid("json");

    // In production, this would be forwarded to the portal-gateway
    // which manages the physical print queue.
    return c.json({
      success: true,
      message: `${body.type === "image" ? "Image" : "Text"} queued for portal printing`,
      from: agent.id,
      contentType: body.type,
      portalNote: "Print job forwarded to portal-gateway",
    });
  }
);

/**
 * GET /v1/portals/camera
 * Access the portal camera feed.
 * Returns a snapshot or stream URL of the camera at the portal location.
 */
portals.get("/camera", async (c) => {
  const agent = c.get("agent") as AgentRecord;

  // In production, this would return a snapshot from the portal camera
  // or a URL to the camera feed.
  return c.json({
    available: false,
    message: "Portal camera is managed by the portal-gateway service",
    from: agent.id,
    portalNote: "Camera feed would be proxied from portal-gateway when available",
  });
});

export default portals;
