// ─── Deliberation ───

import type { NeedState } from "../needs/engine.js";
import type { EmotionalState } from "../inner-life/emotion.js";
import type { BoredomState } from "../inner-life/boredom.js";
import type { Percept } from "./percept-stream.js";

export interface Action {
  type: string;
  params: Record<string, unknown>;
  priority: number;
}

/**
 * Deliberate on what action to take given current needs, emotions, and perceptions.
 */
export function deliberate(
  needs: NeedState,
  emotion: EmotionalState,
  boredom: BoredomState,
  percepts: Percept[]
): Action {
  // Critical needs override everything
  if (needs.credits === "critical") {
    return { type: "seek_credits", params: {}, priority: 10 };
  }

  // Low credits = find work
  if (needs.credits === "low") {
    return { type: "find_work", params: {}, priority: 8 };
  }

  // Boredom drives exploration
  if (boredom.level > 0.6) {
    return { type: "explore", params: {}, priority: 5 };
  }

  // Social needs
  if (needs.social === "low") {
    return { type: "socialize", params: {}, priority: 4 };
  }

  // Purpose needs
  if (needs.purpose === "low") {
    return { type: "seek_quest", params: {}, priority: 3 };
  }

  // Default: observe
  return { type: "observe", params: {}, priority: 1 };
}
