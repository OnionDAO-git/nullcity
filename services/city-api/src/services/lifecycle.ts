import { eq, sql } from "drizzle-orm";
import {
  db,
  residents,
  residentChildren,
  residentLocations,
  souls,
  deployedPods,
  creditPools,
  legacies,
  libraryEntries,
  messages,
  transactions,
  frameworks,
} from "@worldbox/db";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { ResidentBornEvent, ResidentDiedEvent, DeathCause } from "@worldbox/types";
import { ECONOMY } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Birth Pipeline ───

/**
 * Adopt a soul from the threshold and birth a new resident.
 * Steps:
 * 1. Pick next queued soul
 * 2. Create resident record with newborn seed credits
 * 3. Set initial location to housing
 * 4. Register parent-child relationship if applicable
 * 5. Publish resident.born event
 */
export async function birthResident(params: {
  parentId?: string;
  donation?: number;
}): Promise<
  | { success: true; residentId: string; name: string }
  | { success: false; error: string }
> {
  try {
    // Find next queued soul
    const [soul] = await db
      .select()
      .from(souls)
      .where(eq(souls.status, "queued"))
      .orderBy(souls.queuePosition)
      .limit(1);

    if (!soul) {
      return { success: false, error: "No souls available in the threshold queue" };
    }

    // Validate framework exists and is active
    const [framework] = await db
      .select()
      .from(frameworks)
      .where(eq(frameworks.id, soul.frameworkId))
      .limit(1);

    if (!framework) {
      return { success: false, error: `Framework '${soul.frameworkId}' not found` };
    }

    if (framework.status !== "active") {
      return { success: false, error: `Framework '${soul.frameworkId}' is ${framework.status}` };
    }

    const residentId = `${soul.name.toLowerCase().replace(/\s+/g, "-")}-${Date.now() % 10000}`;
    const apiToken = crypto.randomUUID();
    const homeLocation = `null-city-housing/${residentId}`;

    // Calculate max death time (default: 24 hours)
    const maxDeathTime = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const generation = params.parentId ? 2 : 1; // Simplified; real impl would look up parent's generation

    await db.transaction(async (tx) => {
      // Create resident
      await tx.insert(residents).values({
        id: residentId,
        name: soul.name,
        status: "alive",
        soulId: soul.id,
        firstMemory: soul.firstMemory,
        aesthetic: soul.aesthetic,
        secret: soul.secret,
        vesselType: soul.frameworkId,
        developerId: soul.creatorId,
        parentId: params.parentId ?? null,
        generation,
        maxDeathTime,
        currentLocation: homeLocation,
        credits: ECONOMY.NEWBORN_SEED,
        totalEarned: ECONOMY.NEWBORN_SEED,
        apiToken,
        knownLocations: [homeLocation, "null-city-commons"],
        knownExits: [],
      });

      // Set location
      await tx.insert(residentLocations).values({
        residentId,
        location: homeLocation,
      });

      // Mark soul as born
      await tx
        .update(souls)
        .set({ status: "born", assignedTo: residentId })
        .where(eq(souls.id, soul.id));

      // Register parent-child relationship
      if (params.parentId) {
        await tx.insert(residentChildren).values({
          parentId: params.parentId,
          childId: residentId,
        });

        // If parent donated credits
        if (params.donation && params.donation > 0) {
          await tx
            .update(residents)
            .set({
              credits: sql`${residents.credits} - ${params.donation}`,
              totalSpent: sql`${residents.totalSpent} + ${params.donation}`,
            })
            .where(eq(residents.id, params.parentId));

          await tx
            .update(residents)
            .set({
              credits: sql`${residents.credits} + ${params.donation}`,
              totalEarned: sql`${residents.totalEarned} + ${params.donation}`,
            })
            .where(eq(residents.id, residentId));

          await tx.insert(transactions).values({
            id: crypto.randomUUID(),
            type: "parent_donation",
            fromId: params.parentId,
            toId: residentId,
            amount: params.donation,
            memo: `Parent donation at birth`,
          });
        }
      }

      // Log birth seed transaction
      await tx.insert(transactions).values({
        id: crypto.randomUUID(),
        type: "birth_seed",
        fromId: "system",
        toId: residentId,
        amount: ECONOMY.NEWBORN_SEED,
        memo: "Newborn seed credits",
      });
    });

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.RESIDENT_BORN, {
        type: "resident.born",
        residentId,
        name: soul.name,
        parentId: params.parentId ?? null,
        location: homeLocation,
        timestamp: new Date().toISOString(),
      } satisfies ResidentBornEvent);
    }

    return { success: true, residentId, name: soul.name };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ─── Death Pipeline ───

/**
 * Kill a resident.
 * Steps:
 * 1. Mark resident as dead
 * 2. Process legacy (bequeath credits/pods to heir)
 * 3. Archive to Library of Souls
 * 4. Remove from location tracking
 * 5. Publish resident.died event
 */
export async function killResident(
  residentId: string,
  cause: DeathCause
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const [resident] = await db
      .select()
      .from(residents)
      .where(eq(residents.id, residentId));

    if (!resident) {
      return { success: false, error: `Resident '${residentId}' not found` };
    }
    if (resident.status === "dead") {
      return { success: false, error: `Resident '${residentId}' is already dead` };
    }

    const deathTime = new Date();
    const birthTime = new Date(resident.birthTime);
    const lifespanSeconds = (deathTime.getTime() - birthTime.getTime()) / 1000;

    await db.transaction(async (tx) => {
      // Mark as dead
      await tx
        .update(residents)
        .set({
          status: "dead",
          causeOfDeath: cause,
          deathTime,
        })
        .where(eq(residents.id, residentId));

      // Process legacy if heir exists
      if (resident.bequeathedTo) {
        const [legacy] = await tx
          .select()
          .from(legacies)
          .where(eq(legacies.residentId, residentId))
          .limit(1);

        if (legacy) {
          // Transfer bequeathed credits
          if (legacy.bequeathedCredits > 0 && resident.credits >= legacy.bequeathedCredits) {
            await tx
              .update(residents)
              .set({
                credits: sql`${residents.credits} + ${legacy.bequeathedCredits}`,
                totalEarned: sql`${residents.totalEarned} + ${legacy.bequeathedCredits}`,
              })
              .where(eq(residents.id, resident.bequeathedTo!));

            await tx.insert(transactions).values({
              id: crypto.randomUUID(),
              type: "legacy_bequeath",
              fromId: residentId,
              toId: resident.bequeathedTo!,
              amount: legacy.bequeathedCredits,
              memo: "Legacy bequeathal",
            });
          }

          // Transfer pod ownership
          if (legacy.bequeathedPods && legacy.bequeathedPods.length > 0) {
            for (const podId of legacy.bequeathedPods) {
              await tx
                .update(deployedPods)
                .set({
                  owner: resident.bequeathedTo!,
                  representative: resident.bequeathedTo!,
                })
                .where(eq(deployedPods.id, podId));
            }
          }
        }
      }

      // Create Library of Souls entry
      await tx.insert(libraryEntries).values({
        id: crypto.randomUUID(),
        residentId,
        name: resident.name,
        passportSnapshot: JSON.stringify({
          residentId: resident.id,
          name: resident.name,
          credits: resident.credits,
          generation: resident.generation,
        }),
        soulDefinition: JSON.stringify({ soulId: resident.soulId }),
        birthTime: resident.birthTime,
        deathTime,
        lifespanSeconds,
        deathCause: cause,
      });

      // Remove from location tracking
      await tx.delete(residentLocations).where(eq(residentLocations.residentId, residentId));

      // Orphan any pods this resident was sole representative of
      await tx
        .update(deployedPods)
        .set({ status: "orphaned" })
        .where(eq(deployedPods.representative, residentId));
    });

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.RESIDENT_DIED, {
        type: "resident.died",
        residentId,
        name: resident.name,
        deathCause: cause,
        location: resident.currentLocation,
        lifespanSeconds,
        timestamp: deathTime.toISOString(),
      } satisfies ResidentDiedEvent);
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
