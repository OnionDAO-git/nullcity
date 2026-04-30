// ─── City API Client ───

import { CONFIG } from "../config.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Thin HTTP client for City API.
 * Wraps fetch with agent auth and base URL.
 */
export class CityClient {
  private baseUrl: string;
  private token: string;

  constructor() {
    this.baseUrl = CONFIG.CITY_API_ENDPOINT;
    this.token = CONFIG.CITY_API_TOKEN;
  }

  async request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        "Authorization": `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(`City API ${method} ${path} failed (${res.status}): ${(error as any).message ?? res.statusText}`);
    }

    return res.json() as Promise<T>;
  }

  get<T = unknown>(path: string) { return this.request<T>("GET", path); }
  post<T = unknown>(path: string, body?: unknown) { return this.request<T>("POST", path, body); }

  // Convenience methods
  getIdentity() { return this.get("/v1/me"); }
  getLocation() { return this.get("/v1/location"); }
  getExits() { return this.get("/v1/location/exits"); }
  getCredits() { return this.get("/v1/credits"); }
  getMessages(limit = 50) { return this.get<{ messages: any[] }>(`/v1/mesh/messages?limit=${limit}`); }
  move(exitId: string) { return this.post("/v1/location/move", { exitId }); }
  broadcast(content: string) { return this.post("/v1/mesh/broadcast", { content }); }
  whisper(to: string, content: string) { return this.post("/v1/mesh/whisper", { to, content }); }
  transfer(to: string, amount: number, memo?: string) {
    return this.post("/v1/credits/transfer", { to, amount, memo });
  }

  // Global services
  globalService<T = unknown>(serviceId: string, method: string, path: string, body?: unknown) {
    return this.request<T>(method, `/v1/global-services/${serviceId}${path}`, body);
  }

  complete(messages: ChatMessage[], options?: { model?: string; temperature?: number; maxTokens?: number }) {
    return this.globalService<{ completion: string; usage: unknown; cost: number; model: string }>(
      "inference",
      "POST",
      "/complete",
      {
        model: options?.model ?? CONFIG.INFERENCE_MODEL,
        messages,
        options: {
          temperature: options?.temperature ?? 0.7,
          maxTokens: options?.maxTokens ?? 120,
        },
      },
    );
  }
}
