// ─── Background Thought Processes ───

export interface BackgroundThought {
  topic: string;
  started: number;
  progress: number; // 0-1
}

export interface BackgroundState {
  thoughts: BackgroundThought[];
  maxConcurrent: number;
}

export function createBackgroundState(): BackgroundState {
  return { thoughts: [], maxConcurrent: 3 };
}

export function addThought(state: BackgroundState, topic: string): BackgroundState {
  if (state.thoughts.length >= state.maxConcurrent) {
    // Drop oldest thought
    state.thoughts.shift();
  }
  return {
    ...state,
    thoughts: [...state.thoughts, { topic, started: Date.now(), progress: 0 }],
  };
}

export function tickThoughts(state: BackgroundState): BackgroundState {
  return {
    ...state,
    thoughts: state.thoughts
      .map((t) => ({ ...t, progress: Math.min(t.progress + 0.1, 1.0) }))
      .filter((t) => t.progress < 1.0),
  };
}

export function getCompletedInsights(state: BackgroundState): string[] {
  return state.thoughts
    .filter((t) => t.progress >= 1.0)
    .map((t) => t.topic);
}
