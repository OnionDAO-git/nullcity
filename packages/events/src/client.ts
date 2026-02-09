import {
  connect,
  type NatsConnection,
  type JetStreamClient,
  type JetStreamManager,
  StringCodec,
  DeliverPolicy,
  AckPolicy,
} from "nats";
import type { NullCityEvent } from "@worldbox/types";
import { SUBJECTS, type Subject } from "./subjects.js";

const sc = StringCodec();

const MAX_PUBLISH_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 100;

export class EventBus {
  private nc: NatsConnection | null = null;
  private js: JetStreamClient | null = null;
  private jsm: JetStreamManager | null = null;
  private activeSubscriptions: Array<{ stop: () => void }> = [];

  constructor(private url: string = "nats://localhost:4222") {}

  async connect(): Promise<void> {
    this.nc = await connect({ servers: this.url });
    this.js = this.nc.jetstream();
    this.jsm = await this.nc.jetstreamManager();
    console.log(`[events] Connected to NATS at ${this.url}`);
  }

  async disconnect(): Promise<void> {
    // Stop all active subscriptions first
    for (const sub of this.activeSubscriptions) {
      sub.stop();
    }
    this.activeSubscriptions = [];

    if (this.nc) {
      await this.nc.drain();
      await this.nc.close();
      this.nc = null;
      this.js = null;
      this.jsm = null;
    }
  }

  /**
   * Publish with retry and exponential backoff.
   */
  async publish(subject: Subject | string, event: NullCityEvent): Promise<void> {
    if (!this.js) throw new Error("Not connected to NATS");

    let lastError: Error | undefined;
    for (let attempt = 0; attempt < MAX_PUBLISH_RETRIES; attempt++) {
      try {
        await this.js.publish(subject, sc.encode(JSON.stringify(event)));
        return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < MAX_PUBLISH_RETRIES - 1) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
    throw lastError;
  }

  async subscribe<T extends NullCityEvent>(
    subject: Subject | string,
    handler: (event: T) => Promise<void> | void,
    options?: { durable?: string; deliver?: "all" | "last" | "new" }
  ): Promise<{ unsubscribe: () => void }> {
    if (!this.js || !this.jsm) throw new Error("Not connected to NATS");

    // Ensure the durable consumer exists (create or update)
    if (options?.durable) {
      const deliverPolicy = options.deliver === "all"
        ? DeliverPolicy.All
        : options.deliver === "last"
        ? DeliverPolicy.Last
        : DeliverPolicy.New;

      await this.jsm.consumers.add("CITY_EVENTS", {
        durable_name: options.durable,
        filter_subject: subject,
        deliver_policy: deliverPolicy,
        ack_policy: AckPolicy.Explicit,
      });
    }

    const consumer = await this.js.consumers.get("CITY_EVENTS", options?.durable);
    const messages = await consumer.consume();
    let stopped = false;

    const processMessages = async () => {
      for await (const msg of messages) {
        if (stopped) break;
        if (msg.subject === subject || matchesWildcard(msg.subject, subject)) {
          try {
            const event = JSON.parse(sc.decode(msg.data)) as T;
            await handler(event);
            msg.ack();
          } catch (err) {
            console.error(`[events] Error processing message on ${subject}:`, err);
            msg.nak();
          }
        }
      }
    };

    processMessages().catch((err) => {
      if (!stopped) {
        console.error(`[events] Subscription loop error on ${subject}:`, err);
      }
    });

    const subscription = {
      stop: () => {
        stopped = true;
        messages.stop();
      },
    };
    this.activeSubscriptions.push(subscription);

    return {
      unsubscribe: () => {
        stopped = true;
        messages.stop();
        this.activeSubscriptions = this.activeSubscriptions.filter((s) => s !== subscription);
      },
    };
  }

  // Simple pub/sub (non-JetStream) for ephemeral messages
  async subscribePlain(
    subject: string,
    handler: (data: unknown) => void
  ): Promise<{ unsubscribe: () => void }> {
    if (!this.nc) throw new Error("Not connected to NATS");
    const sub = this.nc.subscribe(subject);
    let stopped = false;

    const processMessages = async () => {
      for await (const msg of sub) {
        if (stopped) break;
        try {
          const data = JSON.parse(sc.decode(msg.data));
          handler(data);
        } catch (err) {
          console.error(`[events] Error processing plain message on ${subject}:`, err);
        }
      }
    };

    processMessages().catch((err) => {
      if (!stopped) {
        console.error(`[events] Plain subscription loop error on ${subject}:`, err);
      }
    });

    const subscription = {
      stop: () => {
        stopped = true;
        sub.unsubscribe();
      },
    };
    this.activeSubscriptions.push(subscription);

    return {
      unsubscribe: () => {
        stopped = true;
        sub.unsubscribe();
        this.activeSubscriptions = this.activeSubscriptions.filter((s) => s !== subscription);
      },
    };
  }

  async publishPlain(subject: string, data: unknown): Promise<void> {
    if (!this.nc) throw new Error("Not connected to NATS");
    this.nc.publish(subject, sc.encode(JSON.stringify(data)));
  }

  isConnected(): boolean {
    return this.nc !== null;
  }
}

function matchesWildcard(subject: string, pattern: string): boolean {
  if (pattern === subject) return true;
  if (pattern.endsWith(".>")) {
    const prefix = pattern.slice(0, -2);
    return subject.startsWith(prefix);
  }
  if (pattern.includes("*")) {
    const parts = pattern.split(".");
    const subParts = subject.split(".");
    if (parts.length !== subParts.length) return false;
    return parts.every((p, i) => p === "*" || p === subParts[i]);
  }
  return false;
}
