export interface VisitorProfile {
  id: string;
  username: string;
  displayName: string;
  role: string;
  soulTokens: number;
  currentLocation: string | null;
  registeredAt?: string;
}

export interface LoginResult {
  token: string;
  visitor: VisitorProfile;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid visitor response');
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function numberValue(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function normalizeVisitor(value: unknown, fallbackUsername: string): VisitorProfile {
  const visitor = asRecord(value);
  const id = stringValue(visitor.id);
  const displayName = stringValue(visitor.displayName, fallbackUsername);

  if (!id) {
    throw new Error('Visitor response missing id');
  }

  return {
    id,
    username: stringValue(visitor.username, fallbackUsername),
    displayName,
    role: stringValue(visitor.role, 'user'),
    soulTokens: numberValue(visitor.soulTokens, 0),
    currentLocation: stringValue(visitor.currentLocation, 'null-city-commons'),
    registeredAt: stringValue(visitor.registeredAt) || undefined,
  };
}

export function normalizeLoginResponse(
  response: unknown,
  fallbackUsername: string,
): LoginResult {
  const body = asRecord(response);

  if (typeof body.token === 'string' && body.visitor) {
    return {
      token: body.token,
      visitor: normalizeVisitor(body.visitor, fallbackUsername),
    };
  }

  if (typeof body.apiToken === 'string') {
    return {
      token: body.apiToken,
      visitor: normalizeVisitor(body, fallbackUsername),
    };
  }

  throw new Error('Visitor response missing token');
}

export function normalizeProfileResponse(
  response: unknown,
  fallbackUsername: string,
): VisitorProfile {
  const body = asRecord(response);
  return normalizeVisitor(body.visitor ?? body, fallbackUsername);
}
