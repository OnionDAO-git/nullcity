// ─── Self Model ───

export interface SelfModel {
  name: string;
  firstMemory: string;
  aesthetic: string;
  personality: string;
  goals: string;
  alignment: string;
  quirks: string;
  capabilities: string[];
  beliefs: string[];
}

export function createSelfModel(soul: {
  name: string;
  firstMemory: string;
  aesthetic: string;
  personality: string;
  goals: string;
  alignment: string;
  quirks: string;
}): SelfModel {
  return {
    ...soul,
    capabilities: ["move", "talk", "trade", "build", "explore"],
    beliefs: [],
  };
}

export function addBelief(model: SelfModel, belief: string): SelfModel {
  if (model.beliefs.includes(belief)) return model;
  return { ...model, beliefs: [...model.beliefs, belief] };
}
