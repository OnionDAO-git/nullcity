import type { ServiceManifest } from "../../types.js";

export const manifest: ServiceManifest = {
  id: "honcho-memory",
  name: "Honcho Memory",
  description:
    "Social memory service powered by Honcho v3. Track peers, create per-room-visit sessions, record attributed messages, and search/reason over memories with tiered quality.",
  version: "2.0.0",
  pricing: {
    type: "custom",
    description:
      "Ingestion (store messages/peers/sessions): $2.00 per 1M tokens. " +
      "Read endpoints (list, delete): free. " +
      "Reasoning (chat/search): $0.001–$0.50 per query depending on tier.",
  },
  availability: {
    locations: ["*"],
  },
};
