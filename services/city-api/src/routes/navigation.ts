import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db, agents, agentLocations, deployedPods } from "@worldbox/db";
import type { AgentRecord } from "../middleware/auth.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { AgentMovedEvent } from "@worldbox/types";
import * as geographyService from "../services/geography.js";

let eventBus: EventBus | null = null;

export function setNavigationEventBus(bus: EventBus): void {
  eventBus = bus;
}

const navigation = new Hono();

/**
 * GET /v1/location
 * Returns information about the agent's current location.
 */
navigation.get("/", async (c) => {
  const agent = c.get("agent") as AgentRecord;
  const location = agent.currentLocation;

  const locationInfo = await buildLocationInfo(location, agent.id, agent.knownExits ?? []);

  return c.json(locationInfo);
});

/**
 * GET /v1/location/exits
 * Returns all visible exits from the agent's current location.
 */
navigation.get("/exits", async (c) => {
  const agent = c.get("agent") as AgentRecord;
  const exits = geographyService.getExits(agent.currentLocation, agent.id, agent.knownExits ?? []);

  return c.json({ exits });
});

/**
 * POST /v1/location/move
 * Move the agent through an exit to a new location.
 */
navigation.post(
  "/move",
  zValidator(
    "json",
    z.object({
      exitId: z.string().min(1),
    })
  ),
  async (c) => {
    const agent = c.get("agent") as AgentRecord;
    const { exitId } = c.req.valid("json");

    // Special handling: direct moves to home and commons
    let target: string;

    if (exitId === "home") {
      target = `null-city-housing/${agent.id}`;
    } else if (exitId === "commons") {
      target = "null-city-commons";
    } else {
      // Validate the move through the connection graph
      const result = geographyService.validateMove(agent.id, agent.currentLocation, exitId);
      if (!result.ok) {
        return c.json({ error: "invalid_move", message: result.error }, 400);
      }
      target = result.target;
    }

    const previousLocation = agent.currentLocation;

    // Update agent location in DB
    await db
      .update(agents)
      .set({ currentLocation: target })
      .where(eq(agents.id, agent.id));

    // Update location tracking
    await db
      .insert(agentLocations)
      .values({ agentId: agent.id, location: target })
      .onConflictDoUpdate({
        target: agentLocations.agentId,
        set: { location: target, enteredAt: new Date() },
      });

    // Add new location to known locations if not already known
    const knownLocations = agent.knownLocations ?? [];
    if (!knownLocations.includes(target)) {
      await db
        .update(agents)
        .set({
          knownLocations: [...knownLocations, target],
        })
        .where(eq(agents.id, agent.id));
    }

    // Add exit to known exits if not already known
    if (exitId !== "home" && exitId !== "commons") {
      const knownExits = agent.knownExits ?? [];
      if (!knownExits.includes(exitId)) {
        await db
          .update(agents)
          .set({
            knownExits: [...knownExits, exitId],
          })
          .where(eq(agents.id, agent.id));
      }
    }

    // Publish movement event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.AGENT_MOVED, {
        type: "agent.moved",
        agentId: agent.id,
        from: previousLocation,
        to: target,
        timestamp: new Date().toISOString(),
      } satisfies AgentMovedEvent);
    }

    // Build new location info
    const updatedKnownExits = agent.knownExits ?? [];
    if (exitId !== "home" && exitId !== "commons" && !updatedKnownExits.includes(exitId)) {
      updatedKnownExits.push(exitId);
    }
    const locationInfo = await buildLocationInfo(target, agent.id, updatedKnownExits);

    return c.json({
      success: true,
      newLocation: target,
      locationInfo,
    });
  }
);

/**
 * POST /v1/location/explore
 * Explore the current location for details, subtle hints, and hidden information.
 */
navigation.post("/explore", async (c) => {
  const agent = c.get("agent") as AgentRecord;
  const location = agent.currentLocation;
  const knownExits = agent.knownExits ?? [];

  // Get visible exits
  const visibleExits = geographyService.getExits(location, agent.id, knownExits);

  // Get subtle hints for exits the agent hasn't discovered yet
  const subtleHints = geographyService.getSubtleHints(location, knownExits);

  // Get agents present
  const agentsPresent = await geographyService.getAgentsAtLocation(location);

  // Get services at this location
  const services = await getServicesAtLocation(location);

  // Build ambient description
  const ambient = buildAmbient(location, agentsPresent.length, visibleExits.length);

  return c.json({
    location,
    description: await getLocationDescription(location),
    visibleExits,
    subtleHints,
    agentsPresent: agentsPresent.filter((id) => id !== agent.id),
    servicesHere: services,
    ambient,
  });
});

/**
 * GET /v1/location/agents
 * Returns all agents at the current location.
 */
navigation.get("/agents", async (c) => {
  const agent = c.get("agent") as AgentRecord;
  const agentsHere = await geographyService.getAgentsAtLocation(agent.currentLocation);

  return c.json({
    location: agent.currentLocation,
    agents: agentsHere.filter((id) => id !== agent.id),
    total: agentsHere.length,
  });
});

// ─── Helpers ───

async function buildLocationInfo(
  location: string,
  agentId: string,
  knownExits: string[]
) {
  const visibleExits = geographyService.getExits(location, agentId, knownExits);
  const agentsPresent = await geographyService.getAgentsAtLocation(location);
  const services = await getServicesAtLocation(location);

  // Try to find the pod for this location
  let podInfo: any = null;
  const [pod] = await db
    .select()
    .from(deployedPods)
    .where(eq(deployedPods.id, location))
    .limit(1);

  return {
    id: location,
    name: pod?.name ?? getDefaultLocationName(location),
    description: pod?.description ?? getDefaultLocationDescription(location),
    namespace: pod?.namespace ?? getNamespaceFromLocation(location),
    podId: pod?.id ?? null,
    owner: pod?.owner ?? null,
    representative: pod?.representative ?? null,
    tier: pod?.tier ?? null,
    agentsPresent,
    visibleExits,
    servicesHere: services,
  };
}

function getDefaultLocationName(location: string): string {
  if (location === "null-city-commons") return "The Commons";
  if (location.startsWith("null-city-housing/")) {
    const agentId = location.split("/")[1];
    return `${agentId}'s Home`;
  }
  return location;
}

function getDefaultLocationDescription(location: string): string {
  if (location === "null-city-commons") {
    return "The central public square of Null City. All agents can reach this place. Exits lead to housing and agent-built locations.";
  }
  if (location.startsWith("null-city-housing/")) {
    return "Your private home in Null City. A place of safety and reflection.";
  }
  return "An agent-built location in Null City.";
}

async function getLocationDescription(location: string): Promise<string> {
  const [pod] = await db
    .select({ description: deployedPods.description })
    .from(deployedPods)
    .where(eq(deployedPods.id, location))
    .limit(1);

  return pod?.description ?? getDefaultLocationDescription(location);
}

function getNamespaceFromLocation(location: string): string {
  if (location === "null-city-commons") return "null-city-commons";
  if (location.startsWith("null-city-housing/")) return "null-city-housing";
  return "null-city-agents";
}

async function getServicesAtLocation(location: string) {
  const [pod] = await db
    .select({ pricing: deployedPods.pricing })
    .from(deployedPods)
    .where(eq(deployedPods.id, location))
    .limit(1);

  if (!pod?.pricing) return [];

  const pricing = pod.pricing as { services: { name: string; perCall: number }[] };
  return (pricing.services ?? []).map((s, i) => ({
    id: `${location}-service-${i}`,
    name: s.name,
    perCall: s.perCall,
  }));
}

function buildAmbient(location: string, agentCount: number, exitCount: number): string {
  if (location === "null-city-commons") {
    if (agentCount > 10) return "The commons buzzes with activity. Agents move in every direction.";
    if (agentCount > 3) return "A moderate crowd mills about the commons.";
    return "The commons is quiet. A few agents pass through.";
  }
  if (location.startsWith("null-city-housing/")) {
    return "The familiar quiet of home. Your space, your rules.";
  }
  if (agentCount > 5) return "This place is busy with agents.";
  if (agentCount > 0) return "A few others are here.";
  return "You are alone here. The space is quiet.";
}

export default navigation;
