// ─── Emotional State ───

export type Emotion = "neutral" | "curious" | "anxious" | "content" | "frustrated" | "excited" | "melancholy";

export interface EmotionalState {
  current: Emotion;
  intensity: number; // 0-1
  since: number; // timestamp
}

export function createEmotionalState(): EmotionalState {
  return { current: "curious", intensity: 0.5, since: Date.now() };
}

export function updateEmotion(state: EmotionalState, trigger: string): EmotionalState {
  // Simple emotion transitions based on triggers
  const transitions: Record<string, Emotion> = {
    "low_credits": "anxious",
    "social_interaction": "content",
    "new_location": "curious",
    "quest_complete": "excited",
    "rejected": "melancholy",
    "idle": "neutral",
    "failed_action": "frustrated",
  };

  const newEmotion = transitions[trigger] ?? state.current;
  return {
    current: newEmotion,
    intensity: newEmotion === state.current
      ? Math.min(state.intensity + 0.1, 1.0)
      : 0.5,
    since: newEmotion === state.current ? state.since : Date.now(),
  };
}
