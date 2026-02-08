// ─── Resident Lifecycle Service ───
//
// Manages resident birth (soul assignment, pod creation, DB records)
// and death (archival, bequeathal, pod deletion, cleanup).

import { eq, and, asc, sql, lte, inArray } from "drizzle-orm";
import {
  db,
  residents,
  souls,
  residentChildren,
  residentLocations,
  legacies,
  libraryEntries,
  transactions,
  deployedPods,
  messages,
  frameworks,
} from "@worldbox/db";
import type { DeathCause, ResidentBornEvent, ResidentDiedEvent } from "@worldbox/types";
import { EventBus, SUBJECTS } from "@worldbox/events";
import { k8sApi } from "../k8s.js";
import { CONFIG } from "../config.js";
import { scopedLog } from "../logger.js";

const log = scopedLog("lifecycle");

/**
 * Generate a cryptographically random API token for a resident.
 */
function generateApiToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generate a unique resident ID from the soul name and generation number.
 * Format: `name-generation` (e.g. "vera-7").
 */
function makeResidentId(name: string, generation: number): string {
  const sanitized = name.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return `${sanitized}-${generation}`;
}

// ─── Birth ───

export interface BirthRequest {
  parentId: string | null;
  donation: number;
}

export interface BirthResult {
  residentId: string;
  name: string;
  soulId: string;
}

/**
 * Execute the full birth pipeline:
 * 1. Pop next soul from queue
 * 2. Create K8s pod
 * 3. Create resident record in DB
 * 4. Set initial location
 * 5. Publish born event
 */
export async function birthResident(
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
    throw new Error(`Framework '${soul.frameworkId}' is ${framework.status}, cannot birth resident`);
  }

  // Determine generation: count how many residents share this soul name
  const existingResidents = await db
    .select({ id: residents.id })
    .from(residents)
    .where(eq(residents.name, soul.name));

  const generation = existingResidents.length + 1;
  const residentId = makeResidentId(soul.name, generation);
  const apiToken = generateApiToken();
  const now = new Date();
  const maxDeathTime = new Date(now.getTime() + CONFIG.DEFAULT_LIFESPAN_SECONDS * 1000);
  const initialCredits = CONFIG.NEWBORN_SEED_CREDITS + (request.donation > 0 ? request.donation : 0);
  const homeLocation = `${CONFIG.NAMESPACE_HOUSING}/${residentId}`;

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

  log.info(`Birthing resident ${residentId} from soul ${soul.id}`, {
    parent: request.parentId,
    donation: request.donation,
    credits: initialCredits,
    framework: framework.id,
    image: containerImage,
  });

  // Build container env vars: standard soul vars + soul's frameworkConfig overrides
  const containerEnv: { name: string; value: string }[] = [
    { name: "RESIDENT_ID", value: residentId },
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
          name: residentId,
          namespace: CONFIG.NAMESPACE_HOUSING,
          labels: {
            "app.kubernetes.io/managed-by": "city-controller",
            "nullcity.io/resident-id": residentId,
            "nullcity.io/soul-id": soul.id,
            "nullcity.io/framework": framework.id,
            "nullcity.io/type": "resident-home",
          },
        },
        spec: {
          activeDeadlineSeconds: CONFIG.MAX_LIFESPAN_SECONDS,
          restartPolicy: "Never",
          containers: [
            {
              name: "resident-runtime",
              image: containerImage,
              env: containerEnv,
              resources: podResources,
              volumeMounts: [
                {
                  name: "private-memory",
                  mountPath: "/resident/memory",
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
    log.info(`K8s pod created for resident ${residentId} using framework ${framework.id}`);
  } catch (err) {
    log.error(`Failed to create K8s pod for resident ${residentId}`, {
      error: String(err),
    });
    throw err;
  }

  // 3. Create resident record in DB
  await db.insert(residents).values({
    id: residentId,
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
    .set({ status: "born", assignedTo: residentId })
    .where(eq(souls.id, soul.id));

  // Record parent-child relationship
  if (request.parentId) {
    await db.insert(residentChildren).values({
      parentId: request.parentId,
      childId: residentId,
    });
  }

  // Record seed credit transaction
  await db.insert(transactions).values({
    id: `tx-birth-seed-${residentId}`,
    type: "birth_seed",
    fromId: "system",
    toId: residentId,
    amount: CONFIG.NEWBORN_SEED_CREDITS,
    memo: `Birth seed credits for ${residentId}`,
  });

  // Record parent donation transaction
  if (request.parentId && request.donation > 0) {
    await db.insert(transactions).values({
      id: `tx-birth-donation-${residentId}`,
      type: "parent_donation",
      fromId: request.parentId,
      toId: residentId,
      amount: request.donation,
      memo: `Parent donation from ${request.parentId}`,
    });

    // Deduct donation from parent
    await db
      .update(residents)
      .set({
        credits: sql`${residents.credits} - ${request.donation}`,
        totalSpent: sql`${residents.totalSpent} + ${request.donation}`,
      })
      .where(eq(residents.id, request.parentId));
  }

  // 4. Set initial location
  await db.insert(residentLocations).values({
    residentId,
    location: homeLocation,
  }).onConflictDoNothing();

  // 5. Publish born event
  const bornEvent: ResidentBornEvent = {
    type: "resident.born",
    residentId,
    name: soul.name,
    parentId: request.parentId,
    location: homeLocation,
    timestamp: now.toISOString(),
  };
  await eventBus.publish(SUBJECTS.RESIDENT_BORN, bornEvent);

  log.info(`Resident ${residentId} (${soul.name}) born successfully`, {
    generation,
    credits: initialCredits,
    maxDeathTime: maxDeathTime.toISOString(),
  });

  return { residentId, name: soul.name, soulId: soul.id };
}

// ─── Death ───

/**
 * Execute the full death pipeline for a resident:
 * 1. Send final warning event
 * 2. Wait grace period
 * 3. Archive to Library of Souls
 * 4. Execute bequeathal
 * 5. Update resident status
 * 6. Delete K8s pod
 * 7. Remove from location
 * 8. Publish died event
 * 9. Notify children
 */
export async function killResident(
  residentId: string,
  cause: DeathCause,
  eventBus: EventBus
): Promise<void> {
  log.info(`Beginning death pipeline for resident ${residentId}`, { cause });

  // Fetch resident data
  const residentData = await db
    .select()
    .from(residents)
    .where(eq(residents.id, residentId))
    .limit(1);

  if (residentData.length === 0) {
    log.warn(`Resident ${residentId} not found, skipping death pipeline`);
    return;
  }

  const resident = residentData[0];
  if (resident.status === "dead") {
    log.warn(`Resident ${residentId} is already dead, skipping`);
    return;
  }

  const now = new Date();
  const lifespanSeconds = (now.getTime() - new Date(resident.birthTime).getTime()) / 1000;

  // 1. Send final warning via system message
  try {
    await db.insert(messages).values({
      id: `msg-death-warning-${residentId}-${now.getTime()}`,
      type: "system",
      fromId: "system",
      toId: residentId,
      location: resident.currentLocation,
      content: `DEATH IMMINENT: You have ${CONFIG.DEATH_GRACE_PERIOD_MS / 1000} seconds for final actions. Cause: ${cause}.`,
    });
  } catch (err) {
    log.warn(`Failed to send death warning to ${residentId}`, { error: String(err) });
  }

  // 2. Wait grace period for final actions
  await new Promise((resolve) => setTimeout(resolve, CONFIG.DEATH_GRACE_PERIOD_MS));

  // 3. Archive to Library of Souls
  try {
    // Fetch related data for archival
    const residentTransactions = await db
      .select()
      .from(transactions)
      .where(sql`${transactions.fromId} = ${residentId} OR ${transactions.toId} = ${residentId}`)
      .limit(1000);

    const residentMessages = await db
      .select()
      .from(messages)
      .where(sql`${messages.fromId} = ${residentId} OR ${messages.toId} = ${residentId}`)
      .limit(500);

    const legacy = await db
      .select()
      .from(legacies)
      .where(eq(legacies.residentId, residentId))
      .limit(1);

    // Build passport snapshot
    const passportSnapshot = {
      residentId: resident.id,
      name: resident.name,
      generation: resident.generation,
      parentId: resident.parentId,
      credits: resident.credits,
      totalEarned: resident.totalEarned,
      totalSpent: resident.totalSpent,
      questsCompleted: resident.questsCompleted,
      trustScore: resident.trustScore,
      knownLocations: resident.knownLocations,
    };

    const soulDef = await db
      .select()
      .from(souls)
      .where(eq(souls.id, resident.soulId))
      .limit(1);

    await db.insert(libraryEntries).values({
      id: `library-${residentId}`,
      residentId,
      name: resident.name,
      passportSnapshot: JSON.stringify(passportSnapshot),
      soulDefinition: soulDef.length > 0 ? JSON.stringify(soulDef[0]) : "{}",
      birthTime: resident.birthTime,
      deathTime: now,
      lifespanSeconds,
      deathCause: cause,
      legacyData: legacy.length > 0 ? JSON.stringify(legacy[0]) : null,
      messageHistory: JSON.stringify(residentMessages.slice(0, 200)),
      transactionHistory: JSON.stringify(residentTransactions.slice(0, 200)),
      searchableSummary: `${resident.name} (gen ${resident.generation}), lived ${Math.round(lifespanSeconds / 3600)}h, died of ${cause}. Earned ${resident.totalEarned} credits.`,
    }).onConflictDoNothing();

    log.info(`Archived resident ${residentId} to Library of Souls`);
  } catch (err) {
    log.error(`Failed to archive resident ${residentId}`, { error: String(err) });
    // Continue with death pipeline even if archival fails
  }

  // 4. Execute bequeathal
  try {
    const legacy = await db
      .select()
      .from(legacies)
      .where(eq(legacies.residentId, residentId))
      .limit(1);

    if (legacy.length > 0 && legacy[0].heir) {
      const bequeath = legacy[0];
      const heir = bequeath.heir!;

      // Transfer remaining credits to heir
      const creditsToTransfer = bequeath.bequeathedCredits > 0
        ? Math.min(bequeath.bequeathedCredits, resident.credits)
        : resident.credits;

      if (creditsToTransfer > 0) {
        await db
          .update(residents)
          .set({
            credits: sql`${residents.credits} + ${creditsToTransfer}`,
            totalEarned: sql`${residents.totalEarned} + ${creditsToTransfer}`,
          })
          .where(and(eq(residents.id, heir), eq(residents.status, "alive")));

        await db.insert(transactions).values({
          id: `tx-bequeath-${residentId}-${now.getTime()}`,
          type: "legacy_bequeath",
          fromId: residentId,
          toId: heir,
          amount: creditsToTransfer,
          memo: `Legacy bequeathal from ${resident.name}`,
        });

        log.info(`Bequeathed ${creditsToTransfer} credits from ${residentId} to ${heir}`);
      }

      // Transfer owned pods to heir (batch update)
      if (bequeath.bequeathedPods && bequeath.bequeathedPods.length > 0) {
        await db
          .update(deployedPods)
          .set({ owner: heir, representative: heir })
          .where(inArray(deployedPods.id, bequeath.bequeathedPods));
        log.info(`Transferred ${bequeath.bequeathedPods.length} pods from ${residentId} to ${heir}`);
      }
    }
  } catch (err) {
    log.error(`Failed to execute bequeathal for ${residentId}`, { error: String(err) });
  }

  // 5. Update resident status to dead
  await db
    .update(residents)
    .set({
      status: "dead",
      causeOfDeath: cause,
      deathTime: now,
    })
    .where(eq(residents.id, residentId));

  // 6. Delete K8s pod
  try {
    await k8sApi.deleteNamespacedPod({
      name: residentId,
      namespace: CONFIG.NAMESPACE_HOUSING,
      body: {
        gracePeriodSeconds: 0,
      },
    });
    log.info(`Deleted K8s pod for resident ${residentId}`);
  } catch (err) {
    const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
    if (status === 404) {
      log.warn(`K8s pod for ${residentId} already deleted`);
    } else {
      log.error(`Failed to delete K8s pod for ${residentId}`, { error: String(err) });
    }
  }

  // 7. Remove from location tracking
  await db.delete(residentLocations).where(eq(residentLocations.residentId, residentId));

  // 8. Publish died event
  const diedEvent: ResidentDiedEvent = {
    type: "resident.died",
    residentId,
    name: resident.name,
    deathCause: cause,
    location: resident.currentLocation,
    lifespanSeconds,
    timestamp: now.toISOString(),
  };
  await eventBus.publish(SUBJECTS.RESIDENT_DIED, diedEvent);

  // 9. Notify children (batch-loaded)
  try {
    const children = await db
      .select({ childId: residentChildren.childId })
      .from(residentChildren)
      .where(eq(residentChildren.parentId, residentId));

    if (children.length > 0) {
      const childIds = children.map((c) => c.childId);

      // Batch fetch all child resident data in one query
      const childResidents = await db
        .select({ id: residents.id, status: residents.status, currentLocation: residents.currentLocation })
        .from(residents)
        .where(and(inArray(residents.id, childIds), eq(residents.status, "alive")));

      // Batch insert all notification messages
      if (childResidents.length > 0) {
        await db.insert(messages).values(
          childResidents.map((child) => ({
            id: `msg-parent-death-${child.id}-${now.getTime()}`,
            type: "system" as const,
            fromId: "system",
            toId: child.id,
            location: child.currentLocation,
            content: `Your parent ${resident.name} (${residentId}) has died. Cause: ${cause}.`,
          }))
        );
      }
    }
  } catch (err) {
    log.warn(`Failed to notify children of ${residentId}`, { error: String(err) });
  }

  log.info(`Resident ${residentId} (${resident.name}) death completed`, {
    cause,
    lifespanHours: Math.round(lifespanSeconds / 3600 * 10) / 10,
    creditsAtDeath: resident.credits,
  });
}

// ─── Lifespan Monitoring ───

/**
 * Find all alive residents whose maxDeathTime has passed.
 */
export async function findExpiredResidents(): Promise<string[]> {
  const now = new Date();
  const expired = await db
    .select({ id: residents.id })
    .from(residents)
    .where(and(eq(residents.status, "alive"), lte(residents.maxDeathTime, now)));

  return expired.map((a) => a.id);
}
