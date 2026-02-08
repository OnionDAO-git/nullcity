import { eq, sql } from "drizzle-orm";
import {
  db,
  agents,
  agentChildren,
  agentLocations,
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
import type { AgentBornEvent, AgentDiedEvent, DeathCause } from "@worldbox/types";
import { ECONOMY } from "@worldbox/types";

let eventBus: EventBus | null = null;

export function setEventBus(bus: EventBus): void {
  eventBus = bus;
}

// ─── Birth Pipeline ───

/**
 * Adopt a soul from the threshold and birth a new agent.
 * Steps:
 * 1. Pick next queued soul
 * 2. Create agent record with newborn seed credits
 * 3. Set initial location to housing
 * 4. Register parent-child relationship if applicable
 * 5. Publish agent.born event
 */
export async function birthAgent(params: {
  parentId?: string;
  donation?: number;
}): Promise<
  | { success: true; agentId: string; name: string }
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

    const agentId = `${soul.name.toLowerCase().replace(/\s+/g, "-")}-${Date.now() % 10000}`;
    const apiToken = crypto.randomUUID();
    const homeLocation = `null-city-housing/${agentId}`;

    // Calculate max death time (default: 24 hours)
    const maxDeathTime = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const generation = params.parentId ? 2 : 1; // Simplified; real impl would look up parent's generation

    await db.transaction(async (tx) => {
      // Create agent
      await tx.insert(agents).values({
        id: agentId,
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
      await tx.insert(agentLocations).values({
        agentId,
        location: homeLocation,
      });

      // Mark soul as born
      await tx
        .update(souls)
        .set({ status: "born", assignedTo: agentId })
        .where(eq(souls.id, soul.id));

      // Register parent-child relationship
      if (params.parentId) {
        await tx.insert(agentChildren).values({
          parentId: params.parentId,
          childId: agentId,
        });

        // If parent donated credits
        if (params.donation && params.donation > 0) {
          await tx
            .update(agents)
            .set({
              credits: sql`${agents.credits} - ${params.donation}`,
              totalSpent: sql`${agents.totalSpent} + ${params.donation}`,
            })
            .where(eq(agents.id, params.parentId));

          await tx
            .update(agents)
            .set({
              credits: sql`${agents.credits} + ${params.donation}`,
              totalEarned: sql`${agents.totalEarned} + ${params.donation}`,
            })
            .where(eq(agents.id, agentId));

          await tx.insert(transactions).values({
            id: crypto.randomUUID(),
            type: "parent_donation",
            fromId: params.parentId,
            toId: agentId,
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
        toId: agentId,
        amount: ECONOMY.NEWBORN_SEED,
        memo: "Newborn seed credits",
      });
    });

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.AGENT_BORN, {
        type: "agent.born",
        agentId,
        name: soul.name,
        parentId: params.parentId ?? null,
        location: homeLocation,
        timestamp: new Date().toISOString(),
      } satisfies AgentBornEvent);
    }

    return { success: true, agentId, name: soul.name };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ─── Death Pipeline ───

/**
 * Kill an agent.
 * Steps:
 * 1. Mark agent as dead
 * 2. Process legacy (bequeath credits/pods to heir)
 * 3. Archive to Library of Souls
 * 4. Remove from location tracking
 * 5. Publish agent.died event
 */
export async function killAgent(
  agentId: string,
  cause: DeathCause
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const [agent] = await db
      .select()
      .from(agents)
      .where(eq(agents.id, agentId));

    if (!agent) {
      return { success: false, error: `Agent '${agentId}' not found` };
    }
    if (agent.status === "dead") {
      return { success: false, error: `Agent '${agentId}' is already dead` };
    }

    const deathTime = new Date();
    const birthTime = new Date(agent.birthTime);
    const lifespanSeconds = (deathTime.getTime() - birthTime.getTime()) / 1000;

    await db.transaction(async (tx) => {
      // Mark as dead
      await tx
        .update(agents)
        .set({
          status: "dead",
          causeOfDeath: cause,
          deathTime,
        })
        .where(eq(agents.id, agentId));

      // Process legacy if heir exists
      if (agent.bequeathedTo) {
        const [legacy] = await tx
          .select()
          .from(legacies)
          .where(eq(legacies.agentId, agentId))
          .limit(1);

        if (legacy) {
          // Transfer bequeathed credits
          if (legacy.bequeathedCredits > 0 && agent.credits >= legacy.bequeathedCredits) {
            await tx
              .update(agents)
              .set({
                credits: sql`${agents.credits} + ${legacy.bequeathedCredits}`,
                totalEarned: sql`${agents.totalEarned} + ${legacy.bequeathedCredits}`,
              })
              .where(eq(agents.id, agent.bequeathedTo!));

            await tx.insert(transactions).values({
              id: crypto.randomUUID(),
              type: "legacy_bequeath",
              fromId: agentId,
              toId: agent.bequeathedTo!,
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
                  owner: agent.bequeathedTo!,
                  representative: agent.bequeathedTo!,
                })
                .where(eq(deployedPods.id, podId));
            }
          }
        }
      }

      // Create Library of Souls entry
      await tx.insert(libraryEntries).values({
        id: crypto.randomUUID(),
        agentId,
        name: agent.name,
        passportSnapshot: JSON.stringify({
          agentId: agent.id,
          name: agent.name,
          credits: agent.credits,
          generation: agent.generation,
        }),
        soulDefinition: JSON.stringify({ soulId: agent.soulId }),
        birthTime: agent.birthTime,
        deathTime,
        lifespanSeconds,
        deathCause: cause,
      });

      // Remove from location tracking
      await tx.delete(agentLocations).where(eq(agentLocations.agentId, agentId));

      // Orphan any pods this agent was sole representative of
      await tx
        .update(deployedPods)
        .set({ status: "orphaned" })
        .where(eq(deployedPods.representative, agentId));
    });

    // Publish event
    if (eventBus) {
      await eventBus.publish(SUBJECTS.AGENT_DIED, {
        type: "agent.died",
        agentId,
        name: agent.name,
        deathCause: cause,
        location: agent.currentLocation,
        lifespanSeconds,
        timestamp: deathTime.toISOString(),
      } satisfies AgentDiedEvent);
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
