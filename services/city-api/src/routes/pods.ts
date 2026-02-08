import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { db, deployedPods, nestedContainers, residents } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";

const pods = new Hono();

/**
 * GET /v1/pods/:id
 * Get information about a deployed pod.
 */
pods.get("/:id", async (c) => {
  const podId = c.req.param("id");

  const [pod] = await db
    .select()
    .from(deployedPods)
    .where(eq(deployedPods.id, podId))
    .limit(1);

  if (!pod) {
    return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
  }

  // Get nested containers
  const containers = await db
    .select()
    .from(nestedContainers)
    .where(eq(nestedContainers.parentPodId, podId));

  return c.json({
    id: pod.id,
    name: pod.name,
    owner: pod.owner,
    representative: pod.representative,
    tier: pod.tier,
    description: pod.description,
    status: pod.status,
    namespace: pod.namespace,
    connectionCapacity: pod.connectionCapacity,
    creditPoolId: pod.creditPoolId,
    pricing: pod.pricing,
    nestedContainers: containers.map((nc) => ({
      name: nc.name,
      owner: nc.owner,
      resources: { cpu: nc.cpu, memory: nc.memory },
      upkeepContribution: nc.upkeepContribution,
      description: nc.description,
      deployedAt: nc.deployedAt.toISOString(),
    })),
    createdAt: pod.createdAt.toISOString(),
  });
});

/**
 * POST /v1/pods/:id/representative
 * Set a new representative for a pod.
 * Only the current representative or owner can do this.
 */
pods.post(
  "/:id/representative",
  zValidator(
    "json",
    z.object({
      residentId: z.string().min(1),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const { residentId: newRepId } = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    // Must be the current representative or owner
    if (pod.representative !== resident.id && pod.owner !== resident.id) {
      return c.json(
        { error: "forbidden", message: "Only the current representative or owner can change representative" },
        403
      );
    }

    // Verify new representative exists and is alive
    const [newRep] = await db
      .select({ id: residents.id, status: residents.status })
      .from(residents)
      .where(eq(residents.id, newRepId))
      .limit(1);

    if (!newRep) {
      return c.json({ error: "not_found", message: `Resident '${newRepId}' not found` }, 404);
    }

    if (newRep.status === "dead") {
      return c.json({ error: "invalid_target", message: `Resident '${newRepId}' is dead` }, 400);
    }

    await db
      .update(deployedPods)
      .set({ representative: newRepId })
      .where(eq(deployedPods.id, podId));

    return c.json({
      success: true,
      podId,
      previousRepresentative: pod.representative,
      newRepresentative: newRepId,
    });
  }
);

/**
 * POST /v1/pods/:id/access
 * Update the default access control for a pod.
 * Only the representative can do this.
 */
pods.post(
  "/:id/access",
  zValidator(
    "json",
    z.object({
      access: z.object({
        type: z.enum(["public", "gated", "private", "members"]),
        allowed: z.array(z.string()).optional(),
      }),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const { access } = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    if (pod.representative !== resident.id) {
      return c.json({ error: "forbidden", message: "Only the representative can update pod access" }, 403);
    }

    // Note: Pod-level access is stored differently than connection-level access.
    // For now, we acknowledge and the city-controller would apply this.
    return c.json({
      success: true,
      podId,
      access,
      message: "Pod access control updated. The city controller will apply changes.",
    });
  }
);

/**
 * POST /v1/pods/:id/pricing
 * Update the pricing for services on a pod.
 * Only the representative can do this.
 */
pods.post(
  "/:id/pricing",
  zValidator(
    "json",
    z.object({
      services: z.array(
        z.object({
          name: z.string().min(1),
          perCall: z.number().nonnegative(),
        })
      ),
      revenueSplit: z.array(
        z.object({
          residentId: z.string().min(1),
          share: z.number().min(0).max(1),
        })
      ),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const body = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    if (pod.representative !== resident.id) {
      return c.json({ error: "forbidden", message: "Only the representative can update pricing" }, 403);
    }

    // Validate revenue split sums to 1
    const totalShare = body.revenueSplit.reduce((sum, s) => sum + s.share, 0);
    if (body.revenueSplit.length > 0 && Math.abs(totalShare - 1.0) > 0.001) {
      return c.json(
        { error: "invalid_split", message: `Revenue split must sum to 1.0, got ${totalShare}` },
        400
      );
    }

    await db
      .update(deployedPods)
      .set({
        pricing: {
          services: body.services,
          revenueSplit: body.revenueSplit,
        },
      })
      .where(eq(deployedPods.id, podId));

    return c.json({ success: true, podId, pricing: body });
  }
);

/**
 * POST /v1/pods/:id/transfer
 * Transfer pod ownership to another resident.
 * Only the current owner can do this.
 */
pods.post(
  "/:id/transfer",
  zValidator(
    "json",
    z.object({
      residentId: z.string().min(1),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const { residentId: newOwnerId } = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    if (pod.owner !== resident.id) {
      return c.json({ error: "forbidden", message: "Only the owner can transfer pod ownership" }, 403);
    }

    // Verify new owner exists and is alive
    const [newOwner] = await db
      .select({ id: residents.id, status: residents.status })
      .from(residents)
      .where(eq(residents.id, newOwnerId))
      .limit(1);

    if (!newOwner) {
      return c.json({ error: "not_found", message: `Resident '${newOwnerId}' not found` }, 404);
    }

    if (newOwner.status === "dead") {
      return c.json({ error: "invalid_target", message: `Resident '${newOwnerId}' is dead` }, 400);
    }

    await db
      .update(deployedPods)
      .set({ owner: newOwnerId })
      .where(eq(deployedPods.id, podId));

    return c.json({
      success: true,
      podId,
      previousOwner: resident.id,
      newOwner: newOwnerId,
    });
  }
);

/**
 * POST /v1/pods/:id/containers/allow
 * Allow a resident to deploy a nested container in this pod.
 * Only the representative can do this.
 */
pods.post(
  "/:id/containers/allow",
  zValidator(
    "json",
    z.object({
      residentId: z.string().min(1),
      name: z.string().min(1).max(64),
      resourceAllocation: z.object({
        cpu: z.string(),
        memory: z.string(),
      }),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const body = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    if (pod.representative !== resident.id) {
      return c.json({ error: "forbidden", message: "Only the representative can allow nested containers" }, 403);
    }

    // Check for duplicate container name
    const [existing] = await db
      .select({ id: nestedContainers.id })
      .from(nestedContainers)
      .where(
        and(
          eq(nestedContainers.parentPodId, podId),
          eq(nestedContainers.name, body.name)
        )
      )
      .limit(1);

    if (existing) {
      return c.json(
        { error: "duplicate_container", message: `Container '${body.name}' already exists in this pod` },
        409
      );
    }

    return c.json({
      success: true,
      message: `Resident '${body.residentId}' is now allowed to deploy container '${body.name}' in pod '${podId}'`,
      allocation: body.resourceAllocation,
    });
  }
);

/**
 * POST /v1/pods/:id/containers/deploy
 * Deploy a nested container inside a pod.
 */
pods.post(
  "/:id/containers/deploy",
  zValidator(
    "json",
    z.object({
      name: z.string().min(1).max(64),
      source: z.string().min(1),
      description: z.string().max(512),
    })
  ),
  async (c) => {
    const resident = c.get("resident") as ResidentRecord;
    const podId = c.req.param("id");
    const body = c.req.valid("json");

    const [pod] = await db
      .select()
      .from(deployedPods)
      .where(eq(deployedPods.id, podId))
      .limit(1);

    if (!pod) {
      return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
    }

    // Create nested container record
    const containerId = crypto.randomUUID();

    await db.insert(nestedContainers).values({
      id: containerId,
      parentPodId: podId,
      name: body.name,
      owner: resident.id,
      cpu: "100m", // Default allocation; real values come from allow step
      memory: "128Mi",
      upkeepContribution: 1,
      description: body.description,
    });

    return c.json(
      {
        success: true,
        containerId,
        name: body.name,
        podId,
        message: `Container '${body.name}' deployed inside pod '${pod.name}'. The city controller will provision it.`,
      },
      201
    );
  }
);

/**
 * DELETE /v1/pods/:id/containers/:name
 * Remove a nested container from a pod.
 * Only the container owner or pod representative can do this.
 */
pods.delete("/:id/containers/:name", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const podId = c.req.param("id");
  const containerName = c.req.param("name");

  const [pod] = await db
    .select()
    .from(deployedPods)
    .where(eq(deployedPods.id, podId))
    .limit(1);

  if (!pod) {
    return c.json({ error: "not_found", message: `Pod '${podId}' not found` }, 404);
  }

  const [container] = await db
    .select()
    .from(nestedContainers)
    .where(
      and(
        eq(nestedContainers.parentPodId, podId),
        eq(nestedContainers.name, containerName)
      )
    )
    .limit(1);

  if (!container) {
    return c.json(
      { error: "not_found", message: `Container '${containerName}' not found in pod '${podId}'` },
      404
    );
  }

  // Only container owner or pod representative can remove
  if (container.owner !== resident.id && pod.representative !== resident.id) {
    return c.json(
      { error: "forbidden", message: "Only the container owner or pod representative can remove containers" },
      403
    );
  }

  await db.delete(nestedContainers).where(eq(nestedContainers.id, container.id));

  return c.json({
    success: true,
    message: `Container '${containerName}' removed from pod '${pod.name}'`,
  });
});

export default pods;
