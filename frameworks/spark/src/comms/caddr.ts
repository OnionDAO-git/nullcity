// ─── CADDR Client ───

import type { CityClient } from "../city/api.js";

export interface CaddrMessage {
  id: string;
  fromId: string;
  fromType: "resident" | "visitor";
  replyToCaddr: string | null;
  content: string;
  read: boolean;
  timestamp: string;
}

export class CaddrClient {
  private city: CityClient;
  caddrId: string | null = null;

  constructor(city: CityClient) {
    this.city = city;
  }

  private svc<T = unknown>(method: string, path: string, body?: unknown) {
    return this.city.globalService<T>("caddr", method, path, body);
  }

  async register(): Promise<string> {
    const res = await this.svc<{ caddrId: string }>("POST", "/register");
    this.caddrId = res.caddrId;
    return res.caddrId;
  }

  async getInbox(unreadOnly = true, limit = 50): Promise<CaddrMessage[]> {
    const params = new URLSearchParams();
    if (unreadOnly) params.set("unreadOnly", "true");
    params.set("limit", String(limit));
    const res = await this.svc<{ messages: CaddrMessage[] }>("GET", `/inbox?${params}`);
    return res.messages;
  }

  async markRead(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) return;
    await this.svc("POST", "/inbox/mark-read", { messageIds });
  }

  async send(caddrId: string, content: string): Promise<void> {
    await this.svc("POST", "/send", {
      caddrId,
      content,
      replyToCaddr: this.caddrId,
    });
  }

  async reply(messageId: string, content: string): Promise<void> {
    await this.svc("POST", "/reply", { messageId, content });
  }
}
