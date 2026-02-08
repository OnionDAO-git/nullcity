// ─── Admin Service ───
//
// All admin operations hit real DB. No mocks.

import { eq, sql, desc, and, gte } from "drizzle-orm";
import {
  db,
  residents,
  residentChildren,
  residentLocations,
  souls,
  frameworks,
  deployedPods,
  nestedContainers,
  connections,
  transactions,
  visitors,
} from "@worldbox/db";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { ResidentBornEvent, TransactionEvent } from "@worldbox/types";
import { ECONOMY } from "@worldbox/types";

function getEventBus(): EventBus {
  return new EventBus(process.env.NATS_URL ?? "nats://localhost:4222");
}

async function publishEvent(subject: string, event: unknown): Promise<void> {
  try {
    const eventBus = getEventBus();
    await eventBus.connect();
    await eventBus.publish(subject, event);
    await eventBus.disconnect();
  } catch (err) {
    console.warn("[admin] Failed to publish event to NATS:", err);
  }
}

// ─── Credit Management ───

export async function grantCreditsToResident(
  residentId: string,
  amount: number,
  memo?: string
): Promise<{ transactionId: string }> {
  const [resident] = await db
    .select({ id: residents.id, status: residents.status })
    .from(residents)
    .where(eq(residents.id, residentId))
    .limit(1);

  if (!resident) throw new Error(`Resident '${residentId}' not found`);
  if (resident.status !== "alive") throw new Error(`Resident '${residentId}' is not alive`);

  const txnId = crypto.randomUUID();

  await db.transaction(async (tx) => {
    await tx
      .update(residents)
      .set({
        credits: sql`${residents.credits} + ${amount}`,
        totalEarned: sql`${residents.totalEarned} + ${amount}`,
      })
      .where(eq(residents.id, residentId));

    await tx.insert(transactions).values({
      id: txnId,
      type: "admin_credit_grant",
      fromId: "system",
      toId: residentId,
      amount,
      memo: memo ?? "Admin credit grant",
    });
  });

  await publishEvent(SUBJECTS.TRANSACTION, {
    type: "transaction.completed",
    transactionId: txnId,
    transactionType: "admin_credit_grant",
    from: "system",
    to: residentId,
    amount,
    timestamp: new Date().toISOString(),
  } satisfies TransactionEvent);

  return { transactionId: txnId };
}

export async function deductCreditsFromResident(
  residentId: string,
  amount: number,
  memo: string
): Promise<{ transactionId: string }> {
  const [resident] = await db
    .select({ id: residents.id, status: residents.status, credits: residents.credits })
    .from(residents)
    .where(eq(residents.id, residentId))
    .limit(1);

  if (!resident) throw new Error(`Resident '${residentId}' not found`);
  if (resident.status !== "alive") throw new Error(`Resident '${residentId}' is not alive`);
  if (resident.credits < amount) throw new Error(`Resident '${residentId}' has insufficient credits (${resident.credits} < ${amount})`);

  const txnId = crypto.randomUUID();

  await db.transaction(async (tx) => {
    await tx
      .update(residents)
      .set({
        credits: sql`${residents.credits} - ${amount}`,
        totalSpent: sql`${residents.totalSpent} + ${amount}`,
      })
      .where(eq(residents.id, residentId));

    await tx.insert(transactions).values({
      id: txnId,
      type: "admin_credit_grant",
      fromId: residentId,
      toId: "system",
      amount: -amount,
      memo,
    });
  });

  return { transactionId: txnId };
}

// ─── Soul Token Management ───

export async function grantSoulTokens(
  visitorId: string,
  amount: number
): Promise<void> {
  const result = await db
    .update(visitors)
    .set({ soulTokens: sql`${visitors.soulTokens} + ${amount}` })
    .where(eq(visitors.id, visitorId))
    .returning({ id: visitors.id });

  if (result.length === 0) throw new Error(`Visitor '${visitorId}' not found`);
}

// ─── Pod Queries ───

export async function getAllPods(filters: {
  status?: string;
  namespace?: string;
  limit?: number;
  offset?: number;
}) {
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  let query = db.select().from(deployedPods).$dynamic();

  const conditions = [];
  if (filters.status) {
    conditions.push(eq(deployedPods.status, filters.status as any));
  }
  if (filters.namespace) {
    conditions.push(eq(deployedPods.namespace, filters.namespace));
  }

  if (conditions.length > 0) {
    query = query.where(and(...conditions));
  }

  const pods = await query.orderBy(desc(deployedPods.createdAt)).limit(limit).offset(offset);

  return pods.map((p) => ({
    id: p.id,
    name: p.name,
    owner: p.owner,
    representative: p.representative,
    tier: p.tier,
    description: p.description,
    status: p.status,
    namespace: p.namespace,
    connectionCapacity: p.connectionCapacity,
    pricing: p.pricing,
    createdAt: p.createdAt.toISOString(),
  }));
}

export async function getPodDetail(podId: string) {
  const [pod] = await db
    .select()
    .from(deployedPods)
    .where(eq(deployedPods.id, podId))
    .limit(1);

  if (!pod) return null;

  const containers = await db
    .select()
    .from(nestedContainers)
    .where(eq(nestedContainers.parentPodId, podId));

  return {
    ...pod,
    createdAt: pod.createdAt.toISOString(),
    nestedContainers: containers.map((nc) => ({
      id: nc.id,
      name: nc.name,
      owner: nc.owner,
      cpu: nc.cpu,
      memory: nc.memory,
      description: nc.description,
      deployedAt: nc.deployedAt.toISOString(),
    })),
  };
}

// ─── Topology ───

export async function getFullTopology() {
  const [allPods, allConnections, allLocations] = await Promise.all([
    db.select({
      id: deployedPods.id,
      name: deployedPods.name,
      tier: deployedPods.tier,
      status: deployedPods.status,
      namespace: deployedPods.namespace,
    }).from(deployedPods),
    db.select({
      id: connections.id,
      fromPod: connections.fromPod,
      toPod: connections.toPod,
      bidirectional: connections.bidirectional,
      visibility: connections.visibility,
    }).from(connections),
    db.select({
      location: residentLocations.location,
      count: sql<number>`count(*)::int`,
    }).from(residentLocations).groupBy(residentLocations.location),
  ]);

  const residentCounts = Object.fromEntries(
    allLocations.map((l) => [l.location, l.count])
  );

  // Include built-in locations as nodes
  const nodes = [
    { id: "null-city-commons", name: "The Commons", tier: "system" as const, status: "running" as const, namespace: "null-city-commons", residentCount: residentCounts["null-city-commons"] ?? 0 },
    ...allPods.map((p) => ({
      ...p,
      residentCount: residentCounts[p.id] ?? 0,
    })),
  ];

  return { nodes, edges: allConnections };
}

// ─── Threshold Queue ───

export async function getThresholdQueue() {
  const queued = await db
    .select({
      id: souls.id,
      name: souls.name,
      frameworkId: souls.frameworkId,
      creatorId: souls.creatorId,
      queuePosition: souls.queuePosition,
      createdAt: souls.createdAt,
    })
    .from(souls)
    .where(eq(souls.status, "queued"))
    .orderBy(souls.queuePosition);

  // Get framework names for display
  const frameworkIds = [...new Set(queued.map((s) => s.frameworkId))];
  const frameworkRows = frameworkIds.length > 0
    ? await db.select({ id: frameworks.id, name: frameworks.name }).from(frameworks)
    : [];
  const frameworkMap = Object.fromEntries(frameworkRows.map((f) => [f.id, f.name]));

  return queued.map((s) => ({
    soulId: s.id,
    name: s.name,
    frameworkId: s.frameworkId,
    frameworkName: frameworkMap[s.frameworkId] ?? "unknown",
    creatorId: s.creatorId,
    queuePosition: s.queuePosition,
    createdAt: s.createdAt.toISOString(),
  }));
}

// ─── Force Spawn ───

export async function forceSpawnSoul(
  soulId: string
): Promise<{ residentId: string; name: string }> {
  const [soul] = await db
    .select()
    .from(souls)
    .where(eq(souls.id, soulId))
    .limit(1);

  if (!soul) throw new Error(`Soul '${soulId}' not found`);
  if (soul.status !== "queued") throw new Error(`Soul '${soulId}' is not queued (status: ${soul.status})`);

  const [framework] = await db
    .select()
    .from(frameworks)
    .where(eq(frameworks.id, soul.frameworkId))
    .limit(1);

  if (!framework) throw new Error(`Framework '${soul.frameworkId}' not found`);
  if (framework.status !== "active") throw new Error(`Framework '${soul.frameworkId}' is ${framework.status}`);

  const residentId = `${soul.name.toLowerCase().replace(/\s+/g, "-")}-${Date.now() % 10000}`;
  const apiToken = crypto.randomUUID();
  const homeLocation = `null-city-housing/${residentId}`;
  const maxDeathTime = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await db.transaction(async (tx) => {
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
      parentId: null,
      generation: 1,
      maxDeathTime,
      currentLocation: homeLocation,
      credits: ECONOMY.NEWBORN_SEED,
      totalEarned: ECONOMY.NEWBORN_SEED,
      apiToken,
      knownLocations: [homeLocation, "null-city-commons"],
      knownExits: [],
    });

    await tx.insert(residentLocations).values({
      residentId,
      location: homeLocation,
    });

    await tx
      .update(souls)
      .set({ status: "born", assignedTo: residentId })
      .where(eq(souls.id, soul.id));

    await tx.insert(transactions).values({
      id: crypto.randomUUID(),
      type: "birth_seed",
      fromId: "system",
      toId: residentId,
      amount: ECONOMY.NEWBORN_SEED,
      memo: "Newborn seed credits (admin force spawn)",
    });
  });

  await publishEvent(SUBJECTS.RESIDENT_BORN, {
    type: "resident.born",
    residentId,
    name: soul.name,
    parentId: null,
    location: homeLocation,
    timestamp: new Date().toISOString(),
  } satisfies ResidentBornEvent);

  return { residentId, name: soul.name };
}

// ─── Resident Queries ───

export async function getAllResidents(filters: {
  status?: string;
  location?: string;
  limit?: number;
  offset?: number;
  sort?: string;
}) {
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  let query = db.select().from(residents).$dynamic();

  const conditions = [];
  if (filters.status) {
    conditions.push(eq(residents.status, filters.status as any));
  }
  if (filters.location) {
    conditions.push(eq(residents.currentLocation, filters.location));
  }

  if (conditions.length > 0) {
    query = query.where(and(...conditions));
  }

  // Sort
  if (filters.sort === "credits") {
    query = query.orderBy(desc(residents.credits));
  } else if (filters.sort === "birth") {
    query = query.orderBy(desc(residents.birthTime));
  } else {
    query = query.orderBy(desc(residents.birthTime));
  }

  const rows = await query.limit(limit).offset(offset);

  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    status: a.status,
    credits: a.credits,
    totalEarned: a.totalEarned,
    totalSpent: a.totalSpent,
    generation: a.generation,
    parentId: a.parentId,
    currentLocation: a.currentLocation,
    vesselType: a.vesselType,
    birthTime: a.birthTime.toISOString(),
    maxDeathTime: a.maxDeathTime.toISOString(),
    deathTime: a.deathTime?.toISOString() ?? null,
    causeOfDeath: a.causeOfDeath,
  }));
}

export async function getResidentDetail(residentId: string) {
  const [resident] = await db
    .select()
    .from(residents)
    .where(eq(residents.id, residentId))
    .limit(1);

  if (!resident) return null;

  const [soulRow, children, recentTxns] = await Promise.all([
    db.select().from(souls).where(eq(souls.id, resident.soulId)).limit(1),
    db.select({ childId: residentChildren.childId }).from(residentChildren).where(eq(residentChildren.parentId, residentId)),
    db.select().from(transactions).where(
      sql`${transactions.fromId} = ${residentId} OR ${transactions.toId} = ${residentId}`
    ).orderBy(desc(transactions.timestamp)).limit(20),
  ]);

  return {
    id: resident.id,
    name: resident.name,
    status: resident.status,
    credits: resident.credits,
    totalEarned: resident.totalEarned,
    totalSpent: resident.totalSpent,
    generation: resident.generation,
    parentId: resident.parentId,
    currentLocation: resident.currentLocation,
    vesselType: resident.vesselType,
    birthTime: resident.birthTime.toISOString(),
    maxDeathTime: resident.maxDeathTime.toISOString(),
    deathTime: resident.deathTime?.toISOString() ?? null,
    causeOfDeath: resident.causeOfDeath,
    trustScore: resident.trustScore,
    questsCompleted: resident.questsCompleted,
    soul: soulRow[0] ? {
      id: soulRow[0].id,
      name: soulRow[0].name,
      personality: soulRow[0].personality,
      frameworkId: soulRow[0].frameworkId,
      creatorId: soulRow[0].creatorId,
    } : null,
    children: children.map((c) => c.childId),
    recentTransactions: recentTxns.map((t) => ({
      id: t.id,
      type: t.type,
      fromId: t.fromId,
      toId: t.toId,
      amount: t.amount,
      memo: t.memo,
      timestamp: t.timestamp.toISOString(),
    })),
  };
}

// ─── Ledger ───

export async function getLedger(filters: {
  type?: string;
  residentId?: string;
  limit?: number;
  offset?: number;
  since?: string;
}) {
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  let query = db.select().from(transactions).$dynamic();

  const conditions = [];
  if (filters.type) {
    conditions.push(eq(transactions.type, filters.type as any));
  }
  if (filters.residentId) {
    conditions.push(
      sql`(${transactions.fromId} = ${filters.residentId} OR ${transactions.toId} = ${filters.residentId})`
    );
  }
  if (filters.since) {
    conditions.push(gte(transactions.timestamp, new Date(filters.since)));
  }

  if (conditions.length > 0) {
    query = query.where(and(...conditions));
  }

  const rows = await query.orderBy(desc(transactions.timestamp)).limit(limit).offset(offset);

  return rows.map((t) => ({
    id: t.id,
    type: t.type,
    fromId: t.fromId,
    toId: t.toId,
    amount: t.amount,
    memo: t.memo,
    timestamp: t.timestamp.toISOString(),
  }));
}

// ─── Visitor Management ───

export async function getAllVisitors() {
  const rows = await db.select().from(visitors);
  return rows.map((h) => ({
    id: h.id,
    displayName: h.displayName,
    username: h.username,
    role: h.role,
    soulTokens: h.soulTokens,
    currentLocation: h.currentLocation,
    registeredAt: h.registeredAt.toISOString(),
  }));
}

export async function changeVisitorRole(
  visitorId: string,
  role: "user" | "moderator" | "admin"
): Promise<void> {
  const result = await db
    .update(visitors)
    .set({ role })
    .where(eq(visitors.id, visitorId))
    .returning({ id: visitors.id });

  if (result.length === 0) throw new Error(`Visitor '${visitorId}' not found`);
}
