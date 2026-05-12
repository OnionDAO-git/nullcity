export interface LocationExit {
  id: string;
  name: string;
  type: string;
}

export interface ResidentPresent {
  id: string;
  name: string;
  status: string;
}

export interface ChatMessage {
  id: string;
  from: string;
  fromType: 'resident' | 'visitor' | 'system';
  content: string;
  timestamp: string;
  isWhisper?: boolean;
}

export interface LocationInfo {
  id: string;
  name: string;
  type: string;
  description?: string;
  exits: LocationExit[];
  residentsPresent: ResidentPresent[];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid location response');
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function fromType(value: Record<string, unknown>): 'resident' | 'visitor' {
  const explicit = stringValue(value.fromType);
  if (explicit === 'resident' || explicit === 'visitor') return explicit;

  const from = stringValue(value.fromId, stringValue(value.from));
  return from.startsWith('visitor-') ? 'visitor' : 'resident';
}

function senderLabel(value: Record<string, unknown>): string {
  return stringValue(
    value.fromName,
    stringValue(value.displayName, stringValue(value.from, stringValue(value.fromId, 'unknown'))),
  );
}

function presenceActorId(value: Record<string, unknown>): string {
  return stringValue(
    value.residentId,
    stringValue(value.visitorId, stringValue(value.from, stringValue(value.fromId, 'unknown'))),
  );
}

function presenceActorName(value: Record<string, unknown>): string {
  const id = presenceActorId(value);
  return stringValue(value.name, stringValue(value.displayName, id));
}

function locationType(locationId: string): string {
  if (locationId === 'null-city-commons') return 'commons';
  if (locationId.startsWith('null-city-housing/')) return 'home';
  return 'place';
}

export function normalizeLocationResponse(response: unknown): LocationInfo {
  const body = asRecord(response);
  const id = stringValue(body.id, stringValue(body.location));

  if (!id) {
    throw new Error('Location response missing id');
  }

  const exits = Array.isArray(body.exits) ? body.exits : [];
  const residents = Array.isArray(body.residentsPresent)
    ? body.residentsPresent
    : Array.isArray(body.residents)
      ? body.residents
      : [];

  return {
    id,
    name: stringValue(body.name, id),
    type: stringValue(body.type, locationType(id)),
    description: stringValue(body.description) || undefined,
    exits: exits.map((item) => {
      const exit = asRecord(item);
      const exitId = stringValue(exit.id, stringValue(exit.exitId));
      return {
        id: exitId,
        name: stringValue(
          exit.name,
          stringValue(exit.description, stringValue(exit.destination, exitId)),
        ),
        type: stringValue(exit.type, 'exit'),
      };
    }),
    residentsPresent: residents.map((item) => {
      const resident = asRecord(item);
      return {
        id: stringValue(resident.id, stringValue(resident.residentId)),
        name: stringValue(resident.name, stringValue(resident.id)),
        status: stringValue(resident.status, 'alive'),
      };
    }),
  };
}

export function normalizeRoomChatResponse(response: unknown): ChatMessage[] {
  const body = asRecord(response);
  const rows = Array.isArray(body.messages) ? body.messages : [];

  return rows
    .map((item, index) => {
      const message = asRecord(item);
      const type = stringValue(message.type);
      const timestamp = stringValue(message.timestamp, new Date().toISOString());
      return {
        id: stringValue(
          message.id,
          stringValue(message.messageId, `${timestamp}-${index}`),
        ),
        from: senderLabel(message),
        fromType: fromType(message),
        content: stringValue(message.content),
        timestamp,
        isWhisper: type === 'whisper' || message.isWhisper === true,
      };
    })
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export function normalizeSentChatResponse(
  response: unknown,
  content: string,
): ChatMessage {
  const body = asRecord(response);
  const timestamp = stringValue(body.timestamp, new Date().toISOString());

  return {
    id: stringValue(body.messageId, stringValue(body.id, timestamp)),
    from: 'you',
    fromType: 'visitor',
    content,
    timestamp,
    isWhisper: false,
  };
}

export function normalizeRoomSocketMessage(message: unknown): ChatMessage {
  const body = asRecord(message);
  const timestamp = stringValue(body.timestamp, new Date().toISOString());
  const type = stringValue(body.type);

  return {
    id: stringValue(
      body.messageId,
      stringValue(body.id, `${timestamp}-${stringValue(body.from, 'unknown')}`),
    ),
    from: senderLabel(body),
    fromType: fromType(body),
    content: stringValue(body.content),
    timestamp,
    isWhisper: type === 'whisper' || body.isWhisper === true,
  };
}

export function normalizePresenceSocketMessage(message: unknown): ChatMessage {
  const body = asRecord(message);
  const timestamp = stringValue(body.timestamp, new Date().toISOString());
  const type = stringValue(body.type);
  const actorId = presenceActorId(body);
  const actorName = presenceActorName(body);
  const from = stringValue(body.fromName, stringValue(body.from));
  const to = stringValue(body.toName, stringValue(body.to));
  const action = type.endsWith('_left') ? 'exited' : 'entered';
  const target = action === 'exited' ? to : from;
  const direction = action === 'exited' ? 'to' : 'from';
  const suffix = target ? ` ${direction} ${target}` : '';

  return {
    id: `presence-${type}-${actorId}-${timestamp}`,
    from: 'system',
    fromType: 'system',
    content: `${actorName} ${action}${suffix}.`,
    timestamp,
    isWhisper: false,
  };
}
