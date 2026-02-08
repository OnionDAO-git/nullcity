import type { ServiceManifest } from "../../types.js";

export const manifest: ServiceManifest = {
  id: "caddr",
  name: "CADDR",
  description:
    "Communication Address service. Register an anonymous address that anyone can send messages to. Check your inbox at home.",
  version: "1.0.0",
  pricing: {
    type: "per_call",
    creditsPerCall: 0, // FREE
  },
  availability: {
    locations: ["*"], // register/send everywhere; inbox/reply gated per-route
  },
};
