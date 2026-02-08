// ─── Needs Hierarchy Engine ───

export type NeedLevel = "critical" | "low" | "moderate" | "satisfied";

export interface NeedState {
  credits: NeedLevel;
  safety: NeedLevel;
  social: NeedLevel;
  purpose: NeedLevel;
}

export interface NeedContext {
  credits: number;
  tickUpkeep: number;
  ticksAlive: number;
  recentInteractions: number;
  activeQuests: number;
}

/**
 * Evaluate the agent's hierarchy of needs based on current context.
 * Priority order: credits > safety > social > purpose
 */
export function evaluateNeeds(ctx: NeedContext): NeedState {
  const ticksOfFuel = ctx.credits / Math.max(ctx.tickUpkeep, 1);

  return {
    credits: ticksOfFuel < 3 ? "critical"
      : ticksOfFuel < 12 ? "low"
      : ticksOfFuel < 48 ? "moderate"
      : "satisfied",

    safety: "satisfied", // TODO: evaluate based on location danger, trust scores

    social: ctx.recentInteractions < 1 ? "low"
      : ctx.recentInteractions < 5 ? "moderate"
      : "satisfied",

    purpose: ctx.activeQuests > 0 ? "satisfied"
      : ctx.ticksAlive > 24 ? "low"
      : "moderate",
  };
}

/**
 * Get the highest-priority unsatisfied need.
 */
export function getTopNeed(state: NeedState): keyof NeedState | null {
  const priority: (keyof NeedState)[] = ["credits", "safety", "social", "purpose"];
  for (const need of priority) {
    if (state[need] === "critical" || state[need] === "low") {
      return need;
    }
  }
  return null;
}
