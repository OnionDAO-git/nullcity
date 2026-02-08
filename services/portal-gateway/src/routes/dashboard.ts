// ─── Observer Dashboard API ───
//
// Aggregation endpoints for the Null City observer dashboard. Provides
// agent directory, economy stats, geographic map, activity feed, and lineages.
//
// GET /v1/dashboard/agents    - List all agents (name, status, location, credits)
// GET /v1/dashboard/economy   - Economy stats (total credits, flows, transactions)
// GET /v1/dashboard/map       - Geography map (pods, connections)
// GET /v1/dashboard/activity  - Real-time activity feed
// GET /v1/dashboard/lineages  - Family trees

import { Hono } from "hono";
import { db } from "@worldbox/db";
import {
  agents,
  agentChildren,
  deployedPods,
  connections,
  transactions,
  creditPools,
  messages,
  tickLog,
  quests,
} from "@worldbox/db";
import { eq, desc, sql, count, sum, and, gte } from "drizzle-orm";

export const dashboardRoutes = new Hono();

// ─── GET /agents ───

dashboardRoutes.get("/agents", async (c) => {
  const status = c.req.query("status"); // "alive", "dead", or undefined (all)
  const location = c.req.query("location");
  const limit = Math.min(Number(c.req.query("limit") ?? 100), 500);
  const offset = Number(c.req.query("offset") ?? 0);
  const sortBy = c.req.query("sort") ?? "credits"; // "credits", "name", "birth_time", "trust_score"

  let query = db
    .select({
      id: agents.id,
      name: agents.name,
      status: agents.status,
      currentLocation: agents.currentLocation,
      credits: agents.credits,
      totalEarned: agents.totalEarned,
      totalSpent: agents.totalSpent,
      trustScore: agents.trustScore,
      questsCompleted: agents.questsCompleted,
      generation: agents.generation,
      parentId: agents.parentId,
      birthTime: agents.birthTime,
      maxDeathTime: agents.maxDeathTime,
      causeOfDeath: agents.causeOfDeath,
      aesthetic: agents.aesthetic,
    })
    .from(agents)
    .$dynamic();

  // Apply filters
  const conditions = [];
  if (status) {
    conditions.push(eq(agents.status, status as "alive" | "dead"));
  }
  if (location) {
    conditions.push(eq(agents.currentLocation, location));
  }
  if (conditions.length > 0) {
    query = query.where(conditions.length === 1 ? conditions[0] : and(...conditions));
  }

  // Apply sorting
  switch (sortBy) {
    case "name":
      query = query.orderBy(agents.name);
      break;
    case "birth_time":
      query = query.orderBy(desc(agents.birthTime));
      break;
    case "trust_score":
      query = query.orderBy(desc(agents.trustScore));
      break;
    case "credits":
    default:
      query = query.orderBy(desc(agents.credits));
      break;
  }

  const rows = await query.limit(limit).offset(offset);

  // Get total count for pagination
  const [countResult] = await db
    .select({ total: count() })
    .from(agents);

  return c.json({
    agents: rows.map((a) => ({
      id: a.id,
      name: a.name,
      status: a.status,
      location: a.currentLocation,
      credits: a.credits,
      totalEarned: a.totalEarned,
      totalSpent: a.totalSpent,
      trustScore: a.trustScore,
      questsCompleted: a.questsCompleted,
      generation: a.generation,
      parentId: a.parentId,
      birthTime: a.birthTime.toISOString(),
      maxDeathTime: a.maxDeathTime.toISOString(),
      causeOfDeath: a.causeOfDeath,
      aesthetic: a.aesthetic,
    })),
    total: countResult.total,
    limit,
    offset,
  });
});

// ─── GET /economy ───

dashboardRoutes.get("/economy", async (c) => {
  // Aggregate economy statistics

  // Total credits in circulation (sum of all alive agents)
  const [creditStats] = await db
    .select({
      totalCredits: sum(agents.credits),
      totalEarned: sum(agents.totalEarned),
      totalSpent: sum(agents.totalSpent),
      aliveCount: count(),
    })
    .from(agents)
    .where(eq(agents.status, "alive"));

  // Pool balances
  const [poolStats] = await db
    .select({
      totalPoolBalance: sum(creditPools.balance),
      poolCount: count(),
    })
    .from(creditPools);

  // Recent transaction volume (last hour = 12 ticks)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [recentTxStats] = await db
    .select({
      recentVolume: sum(transactions.amount),
      recentCount: count(),
    })
    .from(transactions)
    .where(gte(transactions.timestamp, oneHourAgo));

  // Transaction breakdown by type (last hour)
  const txBreakdown = await db
    .select({
      type: transactions.type,
      volume: sum(transactions.amount),
      txCount: count(),
    })
    .from(transactions)
    .where(gte(transactions.timestamp, oneHourAgo))
    .groupBy(transactions.type)
    .orderBy(desc(sum(transactions.amount)));

  // Latest tick info
  const [latestTick] = await db
    .select()
    .from(tickLog)
    .orderBy(desc(tickLog.tickNumber))
    .limit(1);

  // Top earners (alive agents by total earned)
  const topEarners = await db
    .select({
      id: agents.id,
      name: agents.name,
      credits: agents.credits,
      totalEarned: agents.totalEarned,
    })
    .from(agents)
    .where(eq(agents.status, "alive"))
    .orderBy(desc(agents.totalEarned))
    .limit(10);

  // Top spenders
  const topSpenders = await db
    .select({
      id: agents.id,
      name: agents.name,
      credits: agents.credits,
      totalSpent: agents.totalSpent,
    })
    .from(agents)
    .where(eq(agents.status, "alive"))
    .orderBy(desc(agents.totalSpent))
    .limit(10);

  return c.json({
    overview: {
      totalCreditsInCirculation: Number(creditStats.totalCredits ?? 0),
      totalEverEarned: Number(creditStats.totalEarned ?? 0),
      totalEverSpent: Number(creditStats.totalSpent ?? 0),
      aliveAgents: creditStats.aliveCount,
      totalPoolBalance: Number(poolStats.totalPoolBalance ?? 0),
      activePools: poolStats.poolCount,
    },
    recentActivity: {
      windowMs: 3600000,
      volume: Number(recentTxStats.recentVolume ?? 0),
      transactionCount: recentTxStats.recentCount,
      breakdown: txBreakdown.map((t) => ({
        type: t.type,
        volume: Number(t.volume ?? 0),
        count: t.txCount,
      })),
    },
    latestTick: latestTick
      ? {
          tickNumber: latestTick.tickNumber,
          processedAt: latestTick.processedAt.toISOString(),
          agentsCharged: latestTick.agentsCharged,
          poolsCharged: latestTick.poolsCharged,
          agentsKilled: latestTick.agentsKilled,
          podsShutdown: latestTick.podsShutdown,
        }
      : null,
    leaderboards: {
      topEarners: topEarners.map((a) => ({
        id: a.id,
        name: a.name,
        credits: a.credits,
        totalEarned: a.totalEarned,
      })),
      topSpenders: topSpenders.map((a) => ({
        id: a.id,
        name: a.name,
        credits: a.credits,
        totalSpent: a.totalSpent,
      })),
    },
  });
});

// ─── GET /map ───

dashboardRoutes.get("/map", async (c) => {
  // Geographic map: pods as nodes, connections as edges

  // All deployed pods (nodes)
  const pods = await db
    .select({
      id: deployedPods.id,
      name: deployedPods.name,
      owner: deployedPods.owner,
      representative: deployedPods.representative,
      tier: deployedPods.tier,
      description: deployedPods.description,
      status: deployedPods.status,
      namespace: deployedPods.namespace,
      connectionCapacity: deployedPods.connectionCapacity,
      createdAt: deployedPods.createdAt,
    })
    .from(deployedPods)
    .orderBy(deployedPods.name);

  // All connections (edges)
  const conns = await db
    .select({
      id: connections.id,
      fromPod: connections.fromPod,
      toPod: connections.toPod,
      bidirectional: connections.bidirectional,
      visibility: connections.visibility,
      entranceDescription: connections.entranceDescription,
      exitDescription: connections.exitDescription,
      access: connections.access,
      createdAt: connections.createdAt,
    })
    .from(connections)
    .orderBy(connections.createdAt);

  // Agent distribution: count agents per location
  const agentDistribution = await db
    .select({
      location: agents.currentLocation,
      agentCount: count(),
    })
    .from(agents)
    .where(eq(agents.status, "alive"))
    .groupBy(agents.currentLocation);

  // Build the location-to-agent-count map
  const agentCountByLocation = new Map<string, number>();
  for (const row of agentDistribution) {
    agentCountByLocation.set(row.location, row.agentCount);
  }

  // System locations (housing and commons are always present)
  const systemNodes = [
    {
      id: "null-city-housing",
      name: "Housing District",
      type: "system" as const,
      namespace: "null-city-housing",
      description: "Where every agent has a home",
      agentCount: agentCountByLocation.get("null-city-housing") ?? 0,
    },
    {
      id: "null-city-commons",
      name: "The Commons",
      type: "system" as const,
      namespace: "null-city-commons",
      description: "The public square where all agents can gather",
      agentCount: agentCountByLocation.get("null-city-commons") ?? 0,
    },
  ];

  return c.json({
    nodes: [
      ...systemNodes,
      ...pods.map((p) => ({
        id: p.id,
        name: p.name,
        type: "agent-built" as const,
        owner: p.owner,
        representative: p.representative,
        tier: p.tier,
        description: p.description,
        status: p.status,
        namespace: p.namespace,
        connectionCapacity: p.connectionCapacity,
        agentCount: agentCountByLocation.get(p.id) ?? 0,
        createdAt: p.createdAt.toISOString(),
      })),
    ],
    edges: conns.map((c) => ({
      id: c.id,
      from: c.fromPod,
      to: c.toPod,
      bidirectional: c.bidirectional,
      visibility: c.visibility,
      entranceDescription: c.entranceDescription,
      exitDescription: c.exitDescription,
      access: c.access,
      createdAt: c.createdAt.toISOString(),
    })),
    stats: {
      totalNodes: systemNodes.length + pods.length,
      totalEdges: conns.length,
      totalAliveAgents: agentDistribution.reduce((sum, r) => sum + r.agentCount, 0),
    },
  });
});

// ─── GET /activity ───

dashboardRoutes.get("/activity", async (c) => {
  // Real-time activity feed: recent messages, transactions, and events
  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);
  const since = c.req.query("since"); // ISO timestamp
  const eventType = c.req.query("type"); // filter by type

  // Recent messages
  let msgQuery = db
    .select({
      id: messages.id,
      type: messages.type,
      from: messages.fromId,
      to: messages.toId,
      location: messages.location,
      content: messages.content,
      timestamp: messages.timestamp,
    })
    .from(messages)
    .$dynamic();

  const msgConditions = [];
  if (since) {
    msgConditions.push(gte(messages.timestamp, new Date(since)));
  }
  if (eventType) {
    msgConditions.push(eq(messages.type, eventType as any));
  }
  if (msgConditions.length > 0) {
    msgQuery = msgQuery.where(
      msgConditions.length === 1 ? msgConditions[0] : and(...msgConditions)
    );
  }

  const recentMessages = await msgQuery
    .orderBy(desc(messages.timestamp))
    .limit(limit)
    .offset(offset);

  // Recent transactions
  let txQuery = db
    .select({
      id: transactions.id,
      type: transactions.type,
      from: transactions.fromId,
      to: transactions.toId,
      amount: transactions.amount,
      memo: transactions.memo,
      timestamp: transactions.timestamp,
    })
    .from(transactions)
    .$dynamic();

  if (since) {
    txQuery = txQuery.where(gte(transactions.timestamp, new Date(since)));
  }

  const recentTransactions = await txQuery
    .orderBy(desc(transactions.timestamp))
    .limit(limit)
    .offset(offset);

  // Merge and sort by timestamp
  const activityFeed = [
    ...recentMessages.map((m) => ({
      category: "message" as const,
      id: m.id,
      type: m.type,
      from: m.from,
      to: m.to,
      location: m.location,
      content: m.content,
      timestamp: m.timestamp.toISOString(),
    })),
    ...recentTransactions.map((t) => ({
      category: "transaction" as const,
      id: t.id,
      type: t.type,
      from: t.from,
      to: t.to,
      amount: t.amount,
      memo: t.memo,
      timestamp: t.timestamp.toISOString(),
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);

  return c.json({
    activity: activityFeed,
    total: activityFeed.length,
    limit,
    offset,
  });
});

// ─── GET /lineages ───

dashboardRoutes.get("/lineages", async (c) => {
  // Family trees: build lineage graphs from parent-child relationships

  // Get all agents with lineage info
  const allAgents = await db
    .select({
      id: agents.id,
      name: agents.name,
      status: agents.status,
      generation: agents.generation,
      parentId: agents.parentId,
      birthTime: agents.birthTime,
      causeOfDeath: agents.causeOfDeath,
      credits: agents.credits,
      aesthetic: agents.aesthetic,
    })
    .from(agents)
    .orderBy(agents.generation, agents.birthTime);

  // Get all parent-child relationships
  const childRelations = await db
    .select({
      parentId: agentChildren.parentId,
      childId: agentChildren.childId,
    })
    .from(agentChildren);

  // Build the parent->children map
  const childrenMap = new Map<string, string[]>();
  for (const rel of childRelations) {
    const existing = childrenMap.get(rel.parentId) ?? [];
    existing.push(rel.childId);
    childrenMap.set(rel.parentId, existing);
  }

  // Build lineage trees (rooted at generation-1 agents)
  const roots = allAgents.filter((a) => a.parentId === null);
  const agentMap = new Map(allAgents.map((a) => [a.id, a]));

  interface LineageNode {
    id: string;
    name: string;
    status: string;
    generation: number;
    aesthetic: string;
    credits: number;
    causeOfDeath: string | null;
    birthTime: string;
    children: LineageNode[];
  }

  function buildTree(agentId: string): LineageNode | null {
    const agent = agentMap.get(agentId);
    if (!agent) return null;

    const childIds = childrenMap.get(agentId) ?? [];
    const children = childIds
      .map((id) => buildTree(id))
      .filter((n): n is LineageNode => n !== null);

    return {
      id: agent.id,
      name: agent.name,
      status: agent.status,
      generation: agent.generation,
      aesthetic: agent.aesthetic,
      credits: agent.credits,
      causeOfDeath: agent.causeOfDeath,
      birthTime: agent.birthTime.toISOString(),
      children,
    };
  }

  const lineages = roots
    .map((r) => buildTree(r.id))
    .filter((n): n is LineageNode => n !== null);

  // Stats
  const maxGeneration = Math.max(...allAgents.map((a) => a.generation), 0);
  const generationCounts = new Map<number, number>();
  for (const a of allAgents) {
    generationCounts.set(a.generation, (generationCounts.get(a.generation) ?? 0) + 1);
  }

  return c.json({
    lineages,
    stats: {
      totalAgents: allAgents.length,
      totalRoots: roots.length,
      maxGeneration,
      generationDistribution: Object.fromEntries(generationCounts),
    },
  });
});
