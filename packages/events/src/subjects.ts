// NATS JetStream subject hierarchy for Null City events

export const SUBJECTS = {
  // Agent lifecycle
  AGENT_BORN: "city.agent.born",
  AGENT_DIED: "city.agent.died",
  AGENT_MOVED: "city.agent.moved",

  // Messaging
  MESSAGE_BROADCAST: "city.message.broadcast",
  MESSAGE_DIRECT: "city.message.direct",

  // Economy
  TRANSACTION: "city.economy.transaction",
  TICK: "city.economy.tick",
  CREDIT_WARNING: "city.economy.credit_warning",
  POOL_DEPLETED: "city.economy.pool_depleted",

  // Geography
  POD_DEPLOYED: "city.pod.deployed",
  POD_SHUTDOWN: "city.pod.shutdown",
  CONNECTION_CREATED: "city.connection.created",
  CONNECTION_REMOVED: "city.connection.removed",

  // Social
  QUEST_POSTED: "city.quest.posted",
  QUEST_COMPLETED: "city.quest.completed",

  // CADDR
  CADDR_MESSAGE: "city.caddr.message",

  // Humans
  HUMAN_MOVED: "city.human.moved",
} as const;

export type Subject = (typeof SUBJECTS)[keyof typeof SUBJECTS];

// Location-specific subjects for mesh messages
export function locationSubject(location: string): string {
  return `city.location.${location.replace(/\//g, ".")}`;
}

// Agent-specific subjects for direct messages
export function agentSubject(agentId: string): string {
  return `city.agent.${agentId}.messages`;
}

// CADDR-specific subjects for anonymous messaging
export function caddrSubject(caddrId: string): string {
  return `city.caddr.${caddrId}.messages`;
}
