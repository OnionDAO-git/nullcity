// NATS JetStream subject hierarchy for Null City events

export const SUBJECTS = {
  // Resident lifecycle
  RESIDENT_BORN: "city.resident.born",
  RESIDENT_DIED: "city.resident.died",
  RESIDENT_MOVED: "city.resident.moved",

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

  // Visitors
  VISITOR_MOVED: "city.visitor.moved",
} as const;

export type Subject = (typeof SUBJECTS)[keyof typeof SUBJECTS];

// Location-specific subjects for mesh messages
export function locationSubject(location: string): string {
  return `city.location.${location.replace(/\//g, ".")}`;
}

// Resident-specific subjects for direct messages
export function residentSubject(residentId: string): string {
  return `city.resident.${residentId}.messages`;
}

// CADDR-specific subjects for anonymous messaging
export function caddrSubject(caddrId: string): string {
  return `city.caddr.${caddrId}.messages`;
}
