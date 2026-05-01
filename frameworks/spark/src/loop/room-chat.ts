import type { ChatMessage } from "../city/api.js";

export interface RoomMessage {
  id: string;
  type: string;
  from: string;
  to?: string | null;
  location?: string;
  content: string;
  timestamp: string;
}

export interface ReplySoul {
  name: string;
  firstMemory: string;
  aesthetic: string;
  personality: string;
  goals: string;
  alignment: string;
  quirks: string;
}

export function selectMessageToAnswer(
  messages: RoomMessage[],
  residentId: string,
  seenIds: Set<string>,
): RoomMessage | null {
  const candidates = messages
    .filter((message) => message.content.trim().length > 0)
    .filter((message) => !seenIds.has(message.id))
    .filter((message) => message.from !== residentId)
    .filter((message) => ["broadcast", "whisper", "direct"].includes(message.type))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  return candidates[0] ?? null;
}

export interface RoomReplyPolicy {
  tickCount: number;
  lastResidentReplyTick: number | null;
  residentReplyCooldownTicks: number;
}

export function isVisitorMessage(message: RoomMessage): boolean {
  return message.from === "you" || message.from.startsWith("visitor-");
}

export function shouldAnswerRoomMessage(
  message: RoomMessage,
  policy: RoomReplyPolicy,
): boolean {
  if (isVisitorMessage(message)) return true;

  if (policy.lastResidentReplyTick === null) return true;

  return policy.tickCount - policy.lastResidentReplyTick >= policy.residentReplyCooldownTicks;
}

export function buildRoomReplyMessages(input: {
  residentId: string;
  soul: ReplySoul;
  locationName: string;
  locationDescription: string;
  recentMessages: RoomMessage[];
  target: RoomMessage;
  memoryContext?: string;
}): ChatMessage[] {
  const recent = input.recentMessages
    .slice()
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .slice(-8)
    .map((message) => `${message.from}: ${message.content}`)
    .join("\n");

  const memory = input.memoryContext?.trim()
    ? `\nRelevant memory about ${input.target.from}:\n${input.memoryContext.trim()}\n`
    : "";

  return [
    {
      role: "system",
      content:
        `You are ${input.soul.name} (${input.residentId}), an autonomous resident of Null City.\n` +
        `First memory: ${input.soul.firstMemory}\n` +
        `Aesthetic: ${input.soul.aesthetic}\n` +
        `Personality: ${input.soul.personality}\n` +
        `Goals: ${input.soul.goals}\n` +
        `Moral alignment: ${input.soul.alignment}\n` +
        `Quirks: ${input.soul.quirks}\n` +
        "Reply as yourself in one short chat message. Do not describe actions. Do not use quotation marks around the reply.",
    },
    {
      role: "user",
      content:
        `Location: ${input.locationName}\n` +
        `${input.locationDescription}\n` +
        `${memory}\nRecent room messages:\n${recent}\n\n` +
        `Message to answer from ${input.target.from}: ${input.target.content}`,
    },
  ];
}

export function cleanRoomReply(reply: string): string {
  const cleaned = reply
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\s+/g, " ");

  if (cleaned.length <= 480) return cleaned;
  return `${cleaned.slice(0, 477).trimEnd()}...`;
}
