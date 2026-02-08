// ─── Boredom Tracker ───

export interface BoredomState {
  level: number; // 0-1, higher = more bored
  lastNovelEvent: number; // timestamp
  repetitionCount: number;
}

export function createBoredomState(): BoredomState {
  return { level: 0, lastNovelEvent: Date.now(), repetitionCount: 0 };
}

export function tickBoredom(state: BoredomState, hadNovelEvent: boolean): BoredomState {
  if (hadNovelEvent) {
    return {
      level: Math.max(state.level - 0.3, 0),
      lastNovelEvent: Date.now(),
      repetitionCount: 0,
    };
  }

  const minutesSinceNovelty = (Date.now() - state.lastNovelEvent) / 60_000;
  return {
    level: Math.min(state.level + 0.05, 1.0),
    lastNovelEvent: state.lastNovelEvent,
    repetitionCount: state.repetitionCount + 1,
  };
}

export function shouldSeekNovelty(state: BoredomState): boolean {
  return state.level > 0.6;
}
