// ─── Admin Service ───
//
// All admin operations hit real DB. No mocks.

import { eq, sql, desc, and, gte } from "drizzle-orm";
import {
  db,
  agents,
  agentChildren,
  agentLocations,
  souls,
  frameworks,
  deployedPods,
  nestedContainers,
  connections,
  transactions,
  humans,
} from "@worldbox/db";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { AgentBornEvent, TransactionEvent } from "@worldbox/types";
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

export async function grantCreditsToAgent(
  agentId: string,
  amount: number,
  memo?: string
): Promise<{ transactionId: string }> {
  const [agent] = await db
    .select({ id: agents.id, status: agents.status })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);

  if (!agent) throw new Error(`Agent '${agentId}' not found`);
  if (agent.status !== "alive") throw new Error(`Agent '${agentId}' is not alive`);

  const txnId = crypto.randomUUID();

  await db.transaction(async (tx) => {
    await tx
      .update(agents)
      .set({
        credits: sql`${agents.credits} + ${amount}`,
        totalEarned: sql`${agents.totalEarned} + ${amount}`,
      })
      .where(eq(agents.id, agentId));

    await tx.insert(transactions).values({
      id: txnId,
      type: "admin_credit_grant",
      fromId: "system",
      toId: agentId,
      amount,
      memo: memo ?? "Admin credit grant",
    });
  });

  await publishEvent(SUBJECTS.TRANSACTION, {
    type: "transaction.completed",
    transactionId: txnId,
    transactionType: "admin_credit_grant",
    from: "system",
    to: agentId,
    amount,
    timestamp: new Date().toISOString(),
  } satisfies TransactionEvent);

  return { transactionId: txnId };
}

export async function deductCreditsFromAgent(
  agentId: string,
  amount: number,
  memo: string
): Promise<{ transactionId: string }> {
  const [agent] = await db
    .select({ id: agents.id, status: agents.status, credits: agents.credits })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);

  if (!agent) throw new Error(`Agent '${agentId}' not found`);
  if (agent.status !== "alive") throw new Error(`Agent '${agentId}' is not alive`);
  if (agent.credits < amount) throw new Error(`Agent '${agentId}' has insufficient credits (${agent.credits} < ${amount})`);

  const txnId = crypto.randomUUID();

  await db.transaction(async (tx) => {
    await tx
      .update(agents)
      .set({
        credits: sql`${agents.credits} - ${amount}`,
        totalSpent: sql`${agents.totalSpent} + ${amount}`,
      })
      .where(eq(agents.id, agentId));

    await tx.insert(transactions).values({
      id: txnId,
      type: "admin_credit_grant",
      fromId: agentId,
      toId: "system",
      amount: -amount,
      memo,
    });
  });

  return { transactionId: txnId };
}

// ─── Soul Token Management ───

export async function grantSoulTokens(
  humanId: string,
  amount: number
): Promise<void> {
  const result = await db
    .update(humans)
    .set({ soulTokens: sql`${humans.soulTokens} + ${amount}` })
    .where(eq(humans.id, humanId))
    .returning({ id: humans.id });

  if (result.length === 0) throw new Error(`Human '${humanId}' not found`);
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
      location: agentLocations.location,
      count: sql<number>`count(*)::int`,
    }).from(agentLocations).groupBy(agentLocations.location),
  ]);

  const agentCounts = Object.fromEntries(
    allLocations.map((l) => [l.location, l.count])
  );

  // Include built-in locations as nodes
  const nodes = [
    { id: "null-city-commons", name: "The Commons", tier: "system" as const, status: "running" as const, namespace: "null-city-commons", agentCount: agentCounts["null-city-commons"] ?? 0 },
    ...allPods.map((p) => ({
      ...p,
      agentCount: agentCounts[p.id] ?? 0,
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
): Promise<{ agentId: string; name: string }> {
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

  const agentId = `${soul.name.toLowerCase().replace(/\s+/g, "-")}-${Date.now() % 10000}`;
  const apiToken = crypto.randomUUID();
  const homeLocation = `null-city-housing/${agentId}`;
  const maxDeathTime = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await db.transaction(async (tx) => {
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

    await tx.insert(agentLocations).values({
      agentId,
      location: homeLocation,
    });

    await tx
      .update(souls)
      .set({ status: "born", assignedTo: agentId })
      .where(eq(souls.id, soul.id));

    await tx.insert(transactions).values({
      id: crypto.randomUUID(),
      type: "birth_seed",
      fromId: "system",
      toId: agentId,
      amount: ECONOMY.NEWBORN_SEED,
      memo: "Newborn seed credits (admin force spawn)",
    });
  });

  await publishEvent(SUBJECTS.AGENT_BORN, {
    type: "agent.born",
    agentId,
    name: soul.name,
    parentId: null,
    location: homeLocation,
    timestamp: new Date().toISOString(),
  } satisfies AgentBornEvent);

  return { agentId, name: soul.name };
}

// ─── Agent Queries ───

export async function getAllAgents(filters: {
  status?: string;
  location?: string;
  limit?: number;
  offset?: number;
  sort?: string;
}) {
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  let query = db.select().from(agents).$dynamic();

  const conditions = [];
  if (filters.status) {
    conditions.push(eq(agents.status, filters.status as any));
  }
  if (filters.location) {
    conditions.push(eq(agents.currentLocation, filters.location));
  }

  if (conditions.length > 0) {
    query = query.where(and(...conditions));
  }

  // Sort
  if (filters.sort === "credits") {
    query = query.orderBy(desc(agents.credits));
  } else if (filters.sort === "birth") {
    query = query.orderBy(desc(agents.birthTime));
  } else {
    query = query.orderBy(desc(agents.birthTime));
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

export async function getAgentDetail(agentId: string) {
  const [agent] = await db
    .select()
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);

  if (!agent) return null;

  const [soulRow, children, recentTxns] = await Promise.all([
    db.select().from(souls).where(eq(souls.id, agent.soulId)).limit(1),
    db.select({ childId: agentChildren.childId }).from(agentChildren).where(eq(agentChildren.parentId, agentId)),
    db.select().from(transactions).where(
      sql`${transactions.fromId} = ${agentId} OR ${transactions.toId} = ${agentId}`
    ).orderBy(desc(transactions.timestamp)).limit(20),
  ]);

  return {
    id: agent.id,
    name: agent.name,
    status: agent.status,
    credits: agent.credits,
    totalEarned: agent.totalEarned,
    totalSpent: agent.totalSpent,
    generation: agent.generation,
    parentId: agent.parentId,
    currentLocation: agent.currentLocation,
    vesselType: agent.vesselType,
    birthTime: agent.birthTime.toISOString(),
    maxDeathTime: agent.maxDeathTime.toISOString(),
    deathTime: agent.deathTime?.toISOString() ?? null,
    causeOfDeath: agent.causeOfDeath,
    trustScore: agent.trustScore,
    questsCompleted: agent.questsCompleted,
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
  agentId?: string;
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
  if (filters.agentId) {
    conditions.push(
      sql`(${transactions.fromId} = ${filters.agentId} OR ${transactions.toId} = ${filters.agentId})`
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

// ─── Human Management ───

export async function getAllHumans() {
  const rows = await db.select().from(humans);
  return rows.map((h) => ({
    id: h.id,
    displayName: h.displayName,
    authProvider: h.authProvider,
    role: h.role,
    soulTokens: h.soulTokens,
    currentLocation: h.currentLocation,
    registeredAt: h.registeredAt.toISOString(),
  }));
}

export async function changeHumanRole(
  humanId: string,
  role: "user" | "moderator" | "admin"
): Promise<void> {
  const result = await db
    .update(humans)
    .set({ role })
    .where(eq(humans.id, humanId))
    .returning({ id: humans.id });

  if (result.length === 0) throw new Error(`Human '${humanId}' not found`);
}
