import { eq, sql } from "drizzle-orm";
import { db, agents, transactions } from "@worldbox/db";
import { EventBus, SUBJECTS } from "@worldbox/events";
import type { TransactionEvent } from "@worldbox/types";
import { getModelInfo } from "./providers/index.js";

// ─── Lazy-initialized event bus ───

let eventBus: EventBus | null = null;

async function getEventBus(): Promise<EventBus> {
  if (!eventBus) {
    const natsUrl = process.env.NATS_URL ?? "nats://localhost:4222";
    eventBus = new EventBus(natsUrl);
    await eventBus.connect();
  }
  return eventBus;
}

// ─── Cost Calculation ───

export interface CostEstimate {
  inputCost: number;
  outputCost: number;
  totalCost: number;
  model: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

/**
 * Calculate the credit cost for a given model and token usage.
 * Costs are defined as credits per 1M tokens.
 */
export function calculateCost(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): CostEstimate {
  const info = getModelInfo(modelId);
  if (!info) {
    throw new Error(`Unknown model: ${modelId}`);
  }

  const inputCost = (inputTokens / 1_000_000) * info.inputCostPer1M;
  const outputCost = (outputTokens / 1_000_000) * info.outputCostPer1M;

  return {
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost,
    model: modelId,
    inputCostPer1M: info.inputCostPer1M,
    outputCostPer1M: info.outputCostPer1M,
  };
}

/**
 * Estimate cost before making an inference call.
 * Uses a rough heuristic: ~4 chars per token for input,
 * and maxTokens (or 1024 default) for estimated output.
 */
export function estimateCost(
  modelId: string,
  inputText: string,
  maxOutputTokens: number = 1024
): CostEstimate {
  // Rough token estimate: ~4 characters per token
  const estimatedInputTokens = Math.ceil(inputText.length / 4);
  return calculateCost(modelId, estimatedInputTokens, maxOutputTokens);
}

// ─── Credit Check ───

export interface CreditCheckResult {
  sufficient: boolean;
  balance: number;
  estimatedCost: number;
}

/**
 * Check if an agent has enough credits for an estimated inference cost.
 */
export function checkCredits(
  agentBalance: number,
  estimatedCost: number
): CreditCheckResult {
  return {
    sufficient: agentBalance >= estimatedCost,
    balance: agentBalance,
    estimatedCost,
  };
}

// ─── Deduct Credits & Log Transaction ───

/**
 * Atomically deduct credits from an agent's balance, insert a transaction
 * record, and publish the transaction event to NATS.
 *
 * Returns the transaction ID.
 */
export async function deductCredits(
  agentId: string,
  amount: number,
  model: string,
  inputTokens: number,
  outputTokens: number
): Promise<string> {
  const transactionId = `txn-inf-${agentId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date();
  const memo = `Inference: ${model} (${inputTokens} in / ${outputTokens} out)`;

  // Deduct credits from agent
  await db
    .update(agents)
    .set({
      credits: sql`${agents.credits} - ${amount}`,
      totalSpent: sql`${agents.totalSpent} + ${amount}`,
    })
    .where(eq(agents.id, agentId));

  // Log transaction
  await db.insert(transactions).values({
    id: transactionId,
    type: "global_service_call",
    fromId: agentId,
    toId: "system",
    amount,
    memo,
    timestamp: now,
  });

  // Publish event to NATS (fire-and-forget, don't block response)
  publishTransactionEvent(transactionId, agentId, amount, now).catch((err) => {
    console.error("[billing] Failed to publish transaction event:", err);
  });

  return transactionId;
}

/**
 * Publish a transaction event to the NATS event bus.
 */
async function publishTransactionEvent(
  transactionId: string,
  agentId: string,
  amount: number,
  timestamp: Date
): Promise<void> {
  const bus = await getEventBus();
  const event: TransactionEvent = {
    type: "transaction.completed",
    transactionId,
    transactionType: "global_service_call",
    from: agentId,
    to: "system",
    amount,
    timestamp: timestamp.toISOString(),
  };
  await bus.publish(SUBJECTS.TRANSACTION, event);
}

/**
 * Gracefully disconnect the event bus (call on shutdown).
 */
export async function shutdownBilling(): Promise<void> {
  if (eventBus) {
    await eventBus.disconnect();
    eventBus = null;
  }
}
