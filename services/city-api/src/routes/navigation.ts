import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, residents, residentLocations, deployedPods } from "@worldbox/db";
import type { ResidentRecord } from "../middleware/auth.js";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { ResidentMovedEvent } from "@worldbox/types";
import * as geographyService from "../services/geography.js";
import * as residentCache from "../cache/resident-cache.js";
import { handleResidentMoved as wsHandleResidentMoved } from "../websocket/resident-ws.js";

let eventBus: EventBus | null = null;

export function setNavigationEventBus(bus: EventBus): void {
  eventBus = bus;
}

const navigation = new Hono();

/**
 * GET /v1/location
 * Returns information about the resident's current location.
 */
navigation.get("/", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const location = resident.currentLocation;

  const locationInfo = await buildLocationInfo(location, resident.id, resident.knownExits ?? []);

  return c.json(locationInfo);
});

/**
 * GET /v1/location/exits
 * Returns all visible exits from the resident's current location.
 */
navigation.get("/exits", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const exits = geographyService.getExits(resident.currentLocation, resident.id, resident.knownExits ?? []);

  return c.json({ exits });
});

/**
 * POST /v1/location/move
 * Move the resident through an exit to a new location.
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
    const resident = c.get("resident") as ResidentRecord;
    const { exitId } = c.req.valid("json");

    // Special handling: direct moves to home and commons
    let target: string;

    if (exitId === "home") {
      target = `null-city-housing/${resident.id}`;
    } else if (exitId === "commons") {
      target = "null-city-commons";
    } else {
      // Validate the move through the connection graph
      const result = geographyService.validateMove(resident.id, resident.currentLocation, exitId);
      if (!result.ok) {
        return c.json({ error: "invalid_move", message: result.error }, 400);
      }
      target = result.target;
    }

    const previousLocation = resident.currentLocation;

    // Build updated known locations/exits for a single combined UPDATE
    const knownLocations = resident.knownLocations ?? [];
    const knownExits = resident.knownExits ?? [];
    const newKnownLocations = knownLocations.includes(target)
      ? knownLocations
      : [...knownLocations, target];
    const newKnownExits =
      exitId !== "home" && exitId !== "commons" && !knownExits.includes(exitId)
        ? [...knownExits, exitId]
        : knownExits;

    // Single combined UPDATE for residents + parallel upsert for location tracking
    await Promise.all([
      db
        .update(residents)
        .set({
          currentLocation: target,
          knownLocations: newKnownLocations,
          knownExits: newKnownExits,
        })
        .where(eq(residents.id, resident.id)),
      db
        .insert(residentLocations)
        .values({ residentId: resident.id, location: target })
        .onConflictDoUpdate({
          target: residentLocations.residentId,
          set: { location: target, enteredAt: new Date() },
        }),
    ]);

    // Update auth cache with new location
    residentCache.updateLocation(resident.id, target, newKnownLocations, newKnownExits);

    // Publish movement event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.RESIDENT_MOVED, {
        type: "resident.moved",
        residentId: resident.id,
        name: resident.name,
        from: previousLocation,
        to: target,
        timestamp: new Date().toISOString(),
      } satisfies ResidentMovedEvent);
    }

    // Re-subscribe the resident's WebSocket to new location events
    wsHandleResidentMoved(resident.id, target);

    // Build new location info
    const locationInfo = await buildLocationInfo(target, resident.id, newKnownExits);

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
  const resident = c.get("resident") as ResidentRecord;
  const location = resident.currentLocation;
  const knownExits = resident.knownExits ?? [];

  // Get visible exits
  const visibleExits = geographyService.getExits(location, resident.id, knownExits);

  // Get subtle hints for exits the resident hasn't discovered yet
  const subtleHints = geographyService.getSubtleHints(location, knownExits);

  // Get residents present
  const residentsPresent = await geographyService.getResidentsAtLocation(location);

  // Get services at this location
  const services = await getServicesAtLocation(location);

  // Build ambient description
  const ambient = buildAmbient(location, residentsPresent.length, visibleExits.length);

  return c.json({
    location,
    description: await getLocationDescription(location),
    visibleExits,
    subtleHints,
    residentsPresent: residentsPresent.filter((id) => id !== resident.id),
    servicesHere: services,
    ambient,
  });
});

/**
 * GET /v1/location/agents
 * Returns all residents at the current location.
 */
navigation.get("/agents", async (c) => {
  const resident = c.get("resident") as ResidentRecord;
  const residentsHere = await geographyService.getResidentsAtLocation(resident.currentLocation);

  return c.json({
    location: resident.currentLocation,
    residents: residentsHere.filter((id) => id !== resident.id),
    total: residentsHere.length,
  });
});

// ─── Helpers ───

async function buildLocationInfo(
  location: string,
  residentId: string,
  knownExits: string[]
) {
  const visibleExits = geographyService.getExits(location, residentId, knownExits);

  const [residentsPresent, pod] = await Promise.all([
    geographyService.getResidentsAtLocation(location),
    db.select().from(deployedPods).where(eq(deployedPods.id, location)).limit(1).then(rows => rows[0] ?? null),
  ]);

  // Derive services from the pod pricing (no extra query needed)
  const services = pod?.pricing
    ? ((pod.pricing as { services: { name: string; perCall: number }[] }).services ?? []).map((s, i) => ({
        id: `${location}-service-${i}`,
        name: s.name,
        perCall: s.perCall,
      }))
    : [];

  return {
    id: location,
    name: pod?.name ?? getDefaultLocationName(location),
    description: pod?.description ?? getDefaultLocationDescription(location),
    namespace: pod?.namespace ?? getNamespaceFromLocation(location),
    podId: pod?.id ?? null,
    owner: pod?.owner ?? null,
    representative: pod?.representative ?? null,
    tier: pod?.tier ?? null,
    residentsPresent,
    visibleExits,
    servicesHere: services,
  };
}

function getDefaultLocationName(location: string): string {
  if (location === "null-city-commons") return "The Commons";
  if (location.startsWith("null-city-housing/")) {
    const residentId = location.split("/")[1];
    return `${residentId}'s Home`;
  }
  return location;
}

function getDefaultLocationDescription(location: string): string {
  if (location === "null-city-commons") {
    return "The central public square of Null City. All residents can reach this place. Exits lead to housing and resident-built locations.";
  }
  if (location.startsWith("null-city-housing/")) {
    return "Your private home in Null City. A place of safety and reflection.";
  }
  return "A resident-built location in Null City.";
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
  return "null-city-residents";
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

function buildAmbient(location: string, residentCount: number, exitCount: number): string {
  if (location === "null-city-commons") {
    if (residentCount > 10) return "The commons buzzes with activity. Residents move in every direction.";
    if (residentCount > 3) return "A moderate crowd mills about the commons.";
    return "The commons is quiet. A few residents pass through.";
  }
  if (location.startsWith("null-city-housing/")) {
    return "The familiar quiet of home. Your space, your rules.";
  }
  if (residentCount > 5) return "This place is busy with residents.";
  if (residentCount > 0) return "A few others are here.";
  return "You are alone here. The space is quiet.";
}

export default navigation;
