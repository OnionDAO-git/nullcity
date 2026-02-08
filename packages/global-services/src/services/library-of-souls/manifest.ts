import type { ServiceManifest } from "../../types.js";

export const manifest: ServiceManifest = {
  id: "library-of-souls",
  name: "Library of Souls",
  description:
    "Access the memories and legacies of deceased residents. Read their experiences, search their wisdom.",
  version: "1.0.0",
  pricing: {
    type: "per_call",
    creditsPerCall: 3,
  },
  availability: {
    locations: ["dynamic"],
    requiresInfrastructure: "library-terminal",
  },
};
