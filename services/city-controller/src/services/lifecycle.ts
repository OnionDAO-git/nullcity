// ─── Agent Lifecycle Service ───
//
// Manages agent birth (soul assignment, pod creation, DB records)
// and death (archival, bequeathal, pod deletion, cleanup).

import { eq, and, asc, sql, lte, inArray } from "drizzle-orm";
import {
  db,
  agents,
  souls,
  agentChildren,
  agentLocations,
  legacies,
  libraryEntries,
  transactions,
  deployedPods,
  messages,
  frameworks,
} from "@worldbox/db";
import type { DeathCause, AgentBornEvent, AgentDiedEvent } from "@worldbox/types";
import { EventBus, SUBJECTS } from "@worldbox/events";
import { k8sApi } from "../k8s.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("lifecycle");

/**
 * Generate a cryptographically random API token for an agent.
 */
function generateApiToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generate a unique agent ID from the soul name and generation number.
 * Format: `name-generation` (e.g. "vera-7").
 */
function makeAgentId(name: string, generation: number): string {
  const sanitized = name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return `${sanitized}-${generation}`;
}

// ─── Birth ───

export interface BirthRequest {
  parentId: string | null;
  donation: number;
}

export interface BirthResult {
  agentId: string;
  name: string;
  soulId: string;
}

/**
 * Execute the full birth pipeline:
 * 1. Pop next soul from queue
 * 2. Create K8s pod
 * 3. Create agent record in DB
 * 4. Set initial location
 * 5. Publish born event
 */
export async function birthAgent(
  request: BirthRequest,
  eventBus: EventBus
): Promise<BirthResult> {
  // 1. Pop next queued soul (FIFO by queuePosition)
  const queuedSouls = await db
    .select()
    .from(souls)
    .where(eq(souls.status, "queued"))
    .orderBy(asc(souls.queuePosition))
    .limit(1);

  if (queuedSouls.length === 0) {
    throw new Error("No souls available in the queue");
  }

  const soul = queuedSouls[0];

  // Look up framework for this soul
  const [framework] = await db
    .select()
    .from(frameworks)
    .where(eq(frameworks.id, soul.frameworkId))
    .limit(1);

  if (!framework) {
    throw new Error(`Framework '${soul.frameworkId}' not found for soul ${soul.id}`);
  }

  if (framework.status !== "active") {
    throw new Error(`Framework '${soul.frameworkId}' is ${framework.status}, cannot birth agent`);
  }

  // Determine generation: count how many agents share this soul name
  const existingAgents = await db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.name, soul.name));

  const generation = existingAgents.length + 1;
  const agentId = makeAgentId(soul.name, generation);
  const apiToken = generateApiToken();
  const now = new Date();
  const maxDeathTime = new Date(now.getTime() + CONFIG.DEFAULT_LIFESPAN_SECONDS * 1000);
  const initialCredits = CONFIG.NEWBORN_SEED_CREDITS + (request.donation > 0 ? request.donation : 0);
  const homeLocation = `${CONFIG.NAMESPACE_HOUSING}/${agentId}`;

  // Use framework image and resources (fall back to CONFIG defaults)
  const containerImage = framework.image || CONFIG.SPARK_IMAGE;
  const podResources = {
    requests: {
      cpu: framework.cpuRequest ?? "250m",
      memory: framework.memoryRequest ?? "256Mi",
    },
    limits: {
      cpu: framework.cpuLimit ?? "500m",
      memory: framework.memoryLimit ?? "512Mi",
    },
  };

  log.info(`Birthing agent ${agentId} from soul ${soul.id}`, {
    parent: request.parentId,
    donation: request.donation,
    credits: initialCredits,
    framework: framework.id,
    image: containerImage,
  });

  // Build container env vars: standard soul vars + soul's frameworkConfig overrides
  const containerEnv: { name: string; value: string }[] = [
    { name: "AGENT_ID", value: agentId },
    { name: "CITY_API_ENDPOINT", value: CONFIG.CITY_API_ENDPOINT },
    { name: "CITY_API_TOKEN", value: apiToken },
    { name: "SOUL_NAME", value: soul.name },
    { name: "SOUL_FIRST_MEMORY", value: soul.firstMemory },
    { name: "SOUL_AESTHETIC", value: soul.aesthetic },
    { name: "SOUL_PERSONALITY", value: soul.personality },
    { name: "SOUL_GOALS", value: soul.goalsAndAmbitions },
    { name: "SOUL_ALIGNMENT", value: soul.moralAlignment },
    { name: "SOUL_QUIRKS", value: soul.quirksAndTraits },
  ];

  // Merge soul's frameworkConfig (custom env vars for this specific soul)
  const frameworkConfig = (soul.frameworkConfig ?? {}) as Record<string, string>;
  for (const [key, value] of Object.entries(frameworkConfig)) {
    containerEnv.push({ name: key, value });
  }

  // Apply framework envSchema defaults for any missing keys
  const envSchema = (framework.envSchema ?? []) as Array<{ name: string; default?: string }>;
  const configuredKeys = new Set(containerEnv.map((e) => e.name));
  for (const envVar of envSchema) {
    if (!configuredKeys.has(envVar.name) && envVar.default) {
      containerEnv.push({ name: envVar.name, value: envVar.default });
    }
  }

  // 2. Create K8s pod in housing namespace
  try {
    await k8sApi.createNamespacedPod({
      namespace: CONFIG.NAMESPACE_HOUSING,
      body: {
        metadata: {
          name: agentId,
          namespace: CONFIG.NAMESPACE_HOUSING,
          labels: {
            "app.kubernetes.io/managed-by": "city-controller",
            "nullcity.io/agent-id": agentId,
            "nullcity.io/soul-id": soul.id,
            "nullcity.io/framework": framework.id,
            "nullcity.io/type": "agent-home",
          },
        },
        spec: {
          activeDeadlineSeconds: CONFIG.MAX_LIFESPAN_SECONDS,
          restartPolicy: "Never",
          containers: [
            {
              name: "agent-runtime",
              image: containerImage,
              env: containerEnv,
              resources: podResources,
              volumeMounts: [
                {
                  name: "private-memory",
                  mountPath: "/agent/memory",
                },
              ],
            },
          ],
          volumes: [
            {
              name: "private-memory",
              emptyDir: { sizeLimit: "100Mi" },
            },
          ],
        },
      },
    });
    log.info(`K8s pod created for agent ${agentId} using framework ${framework.id}`);
  } catch (err) {
    log.error(`Failed to create K8s pod for agent ${agentId}`, {
      error: String(err),
    });
    throw err;
  }

  // 3. Create agent record in DB
  await db.insert(agents).values({
    id: agentId,
    name: soul.name,
    status: "alive",
    soulId: soul.id,
    firstMemory: soul.firstMemory,
    aesthetic: soul.aesthetic,
    secret: soul.secret,
    vesselType: soul.frameworkId,
    developerId: soul.creatorId,
    parentId: request.parentId,
    generation,
    birthTime: now,
    maxDeathTime,
    currentLocation: homeLocation,
    credits: initialCredits,
    totalEarned: initialCredits,
    totalSpent: 0,
    questsCompleted: 0,
    trustScore: 0.5,
    knownLocations: [homeLocation, CONFIG.NAMESPACE_COMMONS],
    knownExits: [],
    apiToken,
  });

  // Mark soul as assigned
  await db
    .update(souls)
    .set({ status: "born", assignedTo: agentId })
    .where(eq(souls.id, soul.id));

  // Record parent-child relationship
  if (request.parentId) {
    await db.insert(agentChildren).values({
      parentId: request.parentId,
      childId: agentId,
    });
  }

  // Record seed credit transaction
  await db.insert(transactions).values({
    id: `tx-birth-seed-${agentId}`,
    type: "birth_seed",
    fromId: "system",
    toId: agentId,
    amount: CONFIG.NEWBORN_SEED_CREDITS,
    memo: `Birth seed credits for ${agentId}`,
  });

  // Record parent donation transaction
  if (request.parentId && request.donation > 0) {
    await db.insert(transactions).values({
      id: `tx-birth-donation-${agentId}`,
      type: "parent_donation",
      fromId: request.parentId,
      toId: agentId,
      amount: request.donation,
      memo: `Parent donation from ${request.parentId}`,
    });

    // Deduct donation from parent
    await db
      .update(agents)
      .set({
        credits: sql`${agents.credits} - ${request.donation}`,
        totalSpent: sql`${agents.totalSpent} + ${request.donation}`,
      })
      .where(eq(agents.id, request.parentId));
  }

  // 4. Set initial location
  await db.insert(agentLocations).values({
    agentId,
    location: homeLocation,
  }).onConflictDoNothing();

  // 5. Publish born event
  const bornEvent: AgentBornEvent = {
    type: "agent.born",
    agentId,
    name: soul.name,
    parentId: request.parentId,
    location: homeLocation,
    timestamp: now.toISOString(),
  };
  await eventBus.publish(SUBJECTS.AGENT_BORN, bornEvent);

  log.info(`Agent ${agentId} (${soul.name}) born successfully`, {
    generation,
    credits: initialCredits,
    maxDeathTime: maxDeathTime.toISOString(),
  });

  return { agentId, name: soul.name, soulId: soul.id };
}

// ─── Death ───

/**
 * Execute the full death pipeline for an agent:
 * 1. Send final warning event
 * 2. Wait grace period
 * 3. Archive to Library of Souls
 * 4. Execute bequeathal
 * 5. Update agent status
 * 6. Delete K8s pod
 * 7. Remove from location
 * 8. Publish died event
 * 9. Notify children
 */
export async function killAgent(
  agentId: string,
  cause: DeathCause,
  eventBus: EventBus
): Promise<void> {
  log.info(`Beginning death pipeline for agent ${agentId}`, { cause });

  // Fetch agent data
  const agentData = await db
    .select()
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);

  if (agentData.length === 0) {
    log.warn(`Agent ${agentId} not found, skipping death pipeline`);
    return;
  }

  const agent = agentData[0];
  if (agent.status === "dead") {
    log.warn(`Agent ${agentId} is already dead, skipping`);
    return;
  }

  const now = new Date();
  const lifespanSeconds = (now.getTime() - new Date(agent.birthTime).getTime()) / 1000;

  // 1. Send final warning via system message
  try {
    await db.insert(messages).values({
      id: `msg-death-warning-${agentId}-${now.getTime()}`,
      type: "system",
      fromId: "system",
      toId: agentId,
      location: agent.currentLocation,
      content: `DEATH IMMINENT: You have ${CONFIG.DEATH_GRACE_PERIOD_MS / 1000} seconds for final actions. Cause: ${cause}.`,
    });
  } catch (err) {
    log.warn(`Failed to send death warning to ${agentId}`, { error: String(err) });
  }

  // 2. Wait grace period for final actions
  await new Promise((resolve) => setTimeout(resolve, CONFIG.DEATH_GRACE_PERIOD_MS));

  // 3. Archive to Library of Souls
  try {
    // Fetch related data for archival
    const agentTransactions = await db
      .select()
      .from(transactions)
      .where(sql`${transactions.fromId} = ${agentId} OR ${transactions.toId} = ${agentId}`)
      .limit(1000);

    const agentMessages = await db
      .select()
      .from(messages)
      .where(sql`${messages.fromId} = ${agentId} OR ${messages.toId} = ${agentId}`)
      .limit(500);

    const legacy = await db
      .select()
      .from(legacies)
      .where(eq(legacies.agentId, agentId))
      .limit(1);

    // Build passport snapshot
    const passportSnapshot = {
      agentId: agent.id,
      name: agent.name,
      generation: agent.generation,
      parentId: agent.parentId,
      credits: agent.credits,
      totalEarned: agent.totalEarned,
      totalSpent: agent.totalSpent,
      questsCompleted: agent.questsCompleted,
      trustScore: agent.trustScore,
      knownLocations: agent.knownLocations,
    };

    const soulDef = await db
      .select()
      .from(souls)
      .where(eq(souls.id, agent.soulId))
      .limit(1);

    await db.insert(libraryEntries).values({
      id: `library-${agentId}`,
      agentId,
      name: agent.name,
      passportSnapshot: JSON.stringify(passportSnapshot),
      soulDefinition: soulDef.length > 0 ? JSON.stringify(soulDef[0]) : "{}",
      birthTime: agent.birthTime,
      deathTime: now,
      lifespanSeconds,
      deathCause: cause,
      legacyData: legacy.length > 0 ? JSON.stringify(legacy[0]) : null,
      messageHistory: JSON.stringify(agentMessages.slice(0, 200)),
      transactionHistory: JSON.stringify(agentTransactions.slice(0, 200)),
      searchableSummary: `${agent.name} (gen ${agent.generation}), lived ${Math.round(lifespanSeconds / 3600)}h, died of ${cause}. Earned ${agent.totalEarned} credits.`,
    }).onConflictDoNothing();

    log.info(`Archived agent ${agentId} to Library of Souls`);
  } catch (err) {
    log.error(`Failed to archive agent ${agentId}`, { error: String(err) });
    // Continue with death pipeline even if archival fails
  }

  // 4. Execute bequeathal
  try {
    const legacy = await db
      .select()
      .from(legacies)
      .where(eq(legacies.agentId, agentId))
      .limit(1);

    if (legacy.length > 0 && legacy[0].heir) {
      const bequeath = legacy[0];
      const heir = bequeath.heir!;

      // Transfer remaining credits to heir
      const creditsToTransfer = bequeath.bequeathedCredits > 0
        ? Math.min(bequeath.bequeathedCredits, agent.credits)
        : agent.credits;

      if (creditsToTransfer > 0) {
        await db
          .update(agents)
          .set({
            credits: sql`${agents.credits} + ${creditsToTransfer}`,
            totalEarned: sql`${agents.totalEarned} + ${creditsToTransfer}`,
          })
          .where(and(eq(agents.id, heir), eq(agents.status, "alive")));

        await db.insert(transactions).values({
          id: `tx-bequeath-${agentId}-${now.getTime()}`,
          type: "legacy_bequeath",
          fromId: agentId,
          toId: heir,
          amount: creditsToTransfer,
          memo: `Legacy bequeathal from ${agent.name}`,
        });

        log.info(`Bequeathed ${creditsToTransfer} credits from ${agentId} to ${heir}`);
      }

      // Transfer owned pods to heir (batch update)
      if (bequeath.bequeathedPods && bequeath.bequeathedPods.length > 0) {
        await db
          .update(deployedPods)
          .set({ owner: heir, representative: heir })
          .where(inArray(deployedPods.id, bequeath.bequeathedPods));
        log.info(`Transferred ${bequeath.bequeathedPods.length} pods from ${agentId} to ${heir}`);
      }
    }
  } catch (err) {
    log.error(`Failed to execute bequeathal for ${agentId}`, { error: String(err) });
  }

  // 5. Update agent status to dead
  await db
    .update(agents)
    .set({
      status: "dead",
      causeOfDeath: cause,
      deathTime: now,
    })
    .where(eq(agents.id, agentId));

  // 6. Delete K8s pod
  try {
    await k8sApi.deleteNamespacedPod({
      name: agentId,
      namespace: CONFIG.NAMESPACE_HOUSING,
      body: {
        gracePeriodSeconds: 0,
      },
    });
    log.info(`Deleted K8s pod for agent ${agentId}`);
  } catch (err) {
    const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
    if (status === 404) {
      log.warn(`K8s pod for ${agentId} already deleted`);
    } else {
      log.error(`Failed to delete K8s pod for ${agentId}`, { error: String(err) });
    }
  }

  // 7. Remove from location tracking
  await db.delete(agentLocations).where(eq(agentLocations.agentId, agentId));

  // 8. Publish died event
  const diedEvent: AgentDiedEvent = {
    type: "agent.died",
    agentId,
    name: agent.name,
    deathCause: cause,
    location: agent.currentLocation,
    lifespanSeconds,
    timestamp: now.toISOString(),
  };
  await eventBus.publish(SUBJECTS.AGENT_DIED, diedEvent);

  // 9. Notify children (batch-loaded)
  try {
    const children = await db
      .select({ childId: agentChildren.childId })
      .from(agentChildren)
      .where(eq(agentChildren.parentId, agentId));

    if (children.length > 0) {
      const childIds = children.map((c) => c.childId);

      // Batch fetch all child agent data in one query
      const childAgents = await db
        .select({ id: agents.id, status: agents.status, currentLocation: agents.currentLocation })
        .from(agents)
        .where(and(inArray(agents.id, childIds), eq(agents.status, "alive")));

      // Batch insert all notification messages
      if (childAgents.length > 0) {
        await db.insert(messages).values(
          childAgents.map((child) => ({
            id: `msg-parent-death-${child.id}-${now.getTime()}`,
            type: "system" as const,
            fromId: "system",
            toId: child.id,
            location: child.currentLocation,
            content: `Your parent ${agent.name} (${agentId}) has died. Cause: ${cause}.`,
          }))
        );
      }
    }
  } catch (err) {
    log.warn(`Failed to notify children of ${agentId}`, { error: String(err) });
  }

  log.info(`Agent ${agentId} (${agent.name}) death completed`, {
    cause,
    lifespanHours: Math.round(lifespanSeconds / 3600 * 10) / 10,
    creditsAtDeath: agent.credits,
  });
}

// ─── Lifespan Monitoring ───

/**
 * Find all alive agents whose maxDeathTime has passed.
 */
export async function findExpiredAgents(): Promise<string[]> {
  const now = new Date();
  const expired = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.status, "alive"), lte(agents.maxDeathTime, now)));

  return expired.map((a) => a.id);
}
