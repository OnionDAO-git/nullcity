import { app } from "./app.js";

const PORT = parseInt(process.env.PORT ?? "3001", 10);

console.log(`[inference-gateway] Starting on port ${PORT}`);

export default {
  port: PORT,
  fetch: app.fetch,
};
