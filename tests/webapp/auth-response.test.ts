import { describe, expect, test } from 'bun:test';
import {
  normalizeLoginResponse,
  normalizeProfileResponse,
} from '../../webapp/src/lib/stores/auth-response';

describe('visitor auth response normalization', () => {
  test('accepts the portal register response shape', () => {
    const result = normalizeLoginResponse(
      {
        id: 'visitor-1234',
        displayName: 'James',
        apiToken: 'vt_abc123',
        currentLocation: 'null-city-commons',
        registeredAt: '2026-04-28T18:00:00.000Z',
      },
      'james',
    );

    expect(result.token).toBe('vt_abc123');
    expect(result.visitor).toEqual({
      id: 'visitor-1234',
      username: 'james',
      displayName: 'James',
      role: 'user',
      soulTokens: 0,
      currentLocation: 'null-city-commons',
      registeredAt: '2026-04-28T18:00:00.000Z',
    });
  });

  test('accepts the visitor profile response shape', () => {
    const visitor = normalizeProfileResponse(
      {
        id: 'visitor-1234',
        displayName: 'James',
        role: 'admin',
        soulTokens: 10,
        currentLocation: 'null-city-commons',
        registeredAt: '2026-04-28T18:00:00.000Z',
      },
      'james',
    );

    expect(visitor.username).toBe('james');
    expect(visitor.role).toBe('admin');
    expect(visitor.soulTokens).toBe(10);
  });
});
