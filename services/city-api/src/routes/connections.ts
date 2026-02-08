import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, and, or } from "drizzle-orm";
import { db, connectionRequests, deployedPods, residents } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { requireCredits } from "../middleware/credits.js";
import { connectionCost } from "@worldbox/types";
import type { ConnectionVisibility } from "@worldbox/types";
import * as geographyService from "../services/geography.js";
import * as economyService from "../services/economy.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { ConnectionCreatedEvent } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setConnectionsEventBus(bus: EventBus): void {
  eventBus = bus;
}

const connectionsRouter = new Hono();

/**
 * POST /v1/connections/request
 * Request a new connection between two pods.
 * The resident must be at the fromPod location (or be its representative).
 * If the target pod has a representative, it requires their approval.
 */
connectionsRouter.post(
  "/request",
  zValidator(
    "json",
    z.object({
      fromPod: z.string().min(1),
      toPod: z.string().min(1),
      bidirectional: z.boolean(),
      entranceDescription: z.string().min(1).max(512),
      exitDescription: z.string().max(512).optional(),
      visibility: z.enum(["visible", "subtle", "hidden"]),
      access: z.object({
        type: z.enum(["public", "gated", "private", "members"]),
        allowed: z.array(z.string()).optional(),
      }),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const body = c.req.valid("json");

    // Validate resident is at the fromPod location or is its representative
    const isAtFrom = resident.currentLocation === body.fromPod;
    let isRepresentativeOfFrom = false;

    const [fromPod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, body.fromPod))
      .limit(1);

    if (fromPod) {
      isRepresentativeOfFrom = fromPod.representative === resident.id;

      // Check connection capacity
      const currentConnections = geographyService.countConnectionsForPod(body.fromPod);
      if (currentConnections >= fromPod.connectionCapacity) {
        return c.json(
          {
            error: "capacity_exceeded",
            message: `Pod '${body.fromPod}' has reached its maximum connection capacity (${fromPod.connectionCapacity})`,
          },
          400
        );
      }
    }

    // For system locations (commons, housing), the resident just needs to be there
    const isSystemLocation =
      body.fromPod === "null-city-commons" ||
      body.fromPod.startsWith("null-city-housing/");

    if (!isAtFrom && !isRepresentativeOfFrom && !isSystemLocation) {
      return c.json(
        {
          error: "location_required",
          message: `You must be at '${body.fromPod}' or be its representative to create connections from it`,
          required: body.fromPod,
          current: resident.currentLocation,
        },
        403
      );
    }

    // Calculate connection cost
    const currentCount = geographyService.countConnectionsForPod(body.fromPod);
    const connNumber = currentCount + 1;
    const cost = connectionCost(connNumber);

    // Check credits
    if (resident.credits < cost) {
      return c.json(
        {
          error: "insufficient_credits",
          message: `Connection #${connNumber} costs ${cost} credits, but you only have ${resident.credits}`,
          required: cost,
          available: resident.credits,
        },
        402
      );
    }

    // Find if target pod has a representative who needs to approve
    let requiresApprovalFrom: string | null = null;
    const [toPod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, body.toPod))
      .limit(1);

    if (toPod && toPod.representative !== resident.id) {
      requiresApprovalFrom = toPod.representative;
    }

    // If target is a system location (commons), no approval needed
    if (body.toPod === "null-city-commons" || body.toPod.startsWith("null-city-housing/")) {
      requiresApprovalFrom = null;
    }

    const requestId = crypto.randomUUID();
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await db.insert(connectionRequests).values({
      id: requestId,
      fromPod: body.fromPod,
      toPod: body.toPod,
      bidirectional: body.bidirectional,
      entranceDescription: body.entranceDescription,
      exitDescription: body.exitDescription ?? "",
      visibility: body.visibility,
      access: body.access,
      requestedBy: resident.id,
      requiresApprovalFrom,
      status: requiresApprovalFrom ? "pending_approval" : "approved",
      expires,
    });

    // If no approval needed, create the connection immediately
    if (!requiresApprovalFrom) {
      // Deduct connection cost
      const deductResult = await economyService.deduct(
        resident.id,
        cost,
        "connection_fee",
        `Connection #${connNumber} from ${body.fromPod} to ${body.toPod}`
      );

      if (!deductResult.success) {
        return c.json({ error: "payment_failed", message: deductResult.error }, 400);
      }

      const connectionId = crypto.randomUUID();
      await geographyService.addConnection({
        id: connectionId,
        fromPod: body.fromPod,
        toPod: body.toPod,
        bidirectional: body.bidirectional,
        visibility: body.visibility as ConnectionVisibility,
        entranceDescription: body.entranceDescription,
        exitDescription: body.exitDescription ?? "",
        access: body.access,
      });

      // Update request status
      await db
        .update(connectionRequests)
        .set({ status: "approved" })
        .where(eq(connectionRequests.id, requestId));

      // Publish event
      if (eventBus) {
        await eventBus.publish(SUBJECTS.CONNECTION_CREATED, {
          type: "connection.created",
          connectionId,
          fromPod: body.fromPod,
          toPod: body.toPod,
          timestamp: new Date().toISOString(),
        } satisfies ConnectionCreatedEvent);
      }

      return c.json({
        success: true,
        requestId,
        connectionId,
        status: "approved",
        cost,
        message: "Connection created immediately (no approval required)",
      }, 201);
    }

    return c.json({
      success: true,
      requestId,
      status: "pending_approval",
      requiresApprovalFrom,
      cost,
      expires: expires.toISOString(),
      message: `Connection request sent. Awaiting approval from ${requiresApprovalFrom}.`,
    }, 201);
  }
);

/**
 * GET /v1/connections/pending
 * Get all pending connection requests that require this resident's approval,
 * or that this resident has submitted.
 */
connectionsRouter.get("/pending", async (c) => {
  const resident = c.get("resident") as ResidentRecord;

  const pending = await db
    .select()
    .from(connectionRequests)
    .where(
      and(
        eq(connectionRequests.status, "pending_approval"),
        or(
          eq(connectionRequests.requiresApprovalFrom, resident.id),
          eq(connectionRequests.requestedBy, resident.id)
        )
      )
    );

  return c.json({
    requests: pending.map((r) => ({
      requestId: r.id,
      fromPod: r.fromPod,
      toPod: r.toPod,
      bidirectional: r.bidirectional,
      entranceDescription: r.entranceDescription,
      exitDescription: r.exitDescription,
      visibility: r.visibility,
      access: r.access,
      requestedBy: r.requestedBy,
      requiresApprovalFrom: r.requiresApprovalFrom,
      status: r.status,
      expires: r.expires.toISOString(),
      createdAt: r.createdAt.toISOString(),
    })),
  });
});

/**
 * POST /v1/connections/approve
 * Approve a pending connection request.
 * Only the representative listed in requiresApprovalFrom can approve.
 */
connectionsRouter.post(
  "/approve",
  zValidator(
    "json",
    z.object({
      requestId: z.string().min(1),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const { requestId } = c.req.valid("json");

    const [request] = await db
      .select()
      .from(connectionRequests)
      .where(eq(connectionRequests.id, requestId))
      .limit(1);

    if (!request) {
      return c.json({ error: "not_found", message: `Connection request '${requestId}' not found` }, 404);
    }

    if (request.status !== "pending_approval") {
      return c.json({ error: "invalid_status", message: `Request is '${request.status}', not pending` }, 400);
    }

    if (request.requiresApprovalFrom !== resident.id) {
      return c.json(
        { error: "forbidden", message: "Only the designated approver can approve this request" },
        403
      );
    }

    // Check if expired
    if (new Date() > request.expires) {
      await db
        .update(connectionRequests)
        .set({ status: "expired" })
        .where(eq(connectionRequests.id, requestId));
      return c.json({ error: "expired", message: "This connection request has expired" }, 400);
    }

    // Deduct connection cost from the requester
    const currentCount = geographyService.countConnectionsForPod(request.fromPod);
    const connNumber = currentCount + 1;
    const cost = connectionCost(connNumber);

    const deductResult = await economyService.deduct(
      request.requestedBy,
      cost,
      "connection_fee",
      `Connection #${connNumber} from ${request.fromPod} to ${request.toPod} (approved)`
    );

    if (!deductResult.success) {
      return c.json(
        { error: "payment_failed", message: `Requester cannot afford connection cost: ${deductResult.error}` },
        400
      );
    }

    // Create the connection
    const connectionId = crypto.randomUUID();
    await geographyService.addConnection({
      id: connectionId,
      fromPod: request.fromPod,
      toPod: request.toPod,
      bidirectional: request.bidirectional,
      visibility: request.visibility as ConnectionVisibility,
      entranceDescription: request.entranceDescription,
      exitDescription: request.exitDescription,
      access: request.access as { type: string; allowed?: string[] },
    });

    // Update request status
    await db
      .update(connectionRequests)
      .set({ status: "approved" })
      .where(eq(connectionRequests.id, requestId));

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.CONNECTION_CREATED, {
        type: "connection.created",
        connectionId,
        fromPod: request.fromPod,
        toPod: request.toPod,
        timestamp: new Date().toISOString(),
      } satisfies ConnectionCreatedEvent);
    }

    return c.json({
      success: true,
      connectionId,
      cost,
      message: "Connection approved and created",
    });
  }
);

/**
 * POST /v1/connections/reject
 * Reject a pending connection request.
 */
connectionsRouter.post(
  "/reject",
  zValidator(
    "json",
    z.object({
      requestId: z.string().min(1),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const { requestId } = c.req.valid("json");

    const [request] = await db
      .select()
      .from(connectionRequests)
      .where(eq(connectionRequests.id, requestId))
      .limit(1);

    if (!request) {
      return c.json({ error: "not_found", message: `Connection request '${requestId}' not found` }, 404);
    }

    if (request.status !== "pending_approval") {
      return c.json({ error: "invalid_status", message: `Request is '${request.status}', not pending` }, 400);
    }

    if (request.requiresApprovalFrom !== resident.id) {
      return c.json(
        { error: "forbidden", message: "Only the designated approver can reject this request" },
        403
      );
    }

    await db
      .update(connectionRequests)
      .set({ status: "rejected" })
      .where(eq(connectionRequests.id, requestId));

    return c.json({ success: true, message: "Connection request rejected" });
  }
);

export default connectionsRouter;
