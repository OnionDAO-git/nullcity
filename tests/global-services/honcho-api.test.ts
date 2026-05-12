import { describe, expect, test } from 'bun:test';
import {
  buildHonchoChatBody,
  buildHonchoMessageBatchBody,
  buildHonchoPeerBody,
  buildHonchoSessionBody,
  buildHonchoSessionPeersBody,
  buildHonchoWorkspaceBody,
  toHonchoId,
} from '../../packages/global-services/src/services/honcho-memory/honcho-api';

describe('Honcho v3 API helpers', () => {
  test('uses id fields expected by Honcho v3 get-or-create endpoints', () => {
    expect(buildHonchoWorkspaceBody('vera-7301')).toEqual({ id: 'vera-7301' });
    expect(buildHonchoPeerBody('visitor-bce4f0a7', { role: 'visitor' })).toEqual({
      id: 'visitor-bce4f0a7',
      metadata: { role: 'visitor' },
    });
    expect(buildHonchoSessionBody('room-null-city-commons', { location: 'null-city-commons' })).toEqual({
      id: 'room-null-city-commons',
      metadata: { location: 'null-city-commons' },
    });
  });

  test('sanitizes generated IDs to Honcho v3 path-safe IDs', () => {
    expect(toHonchoId('room-null-city-housing/vera-7301')).toBe('room-null-city-housing_vera-7301');
    expect(toHonchoId('  strange room/name!  ')).toBe('strange-room_name_');
  });

  test('wraps session messages in a v3 batch payload', () => {
    expect(
      buildHonchoMessageBatchBody({
        content: 'hello',
        peerId: 'visitor-bce4f0a7',
        metadata: { type: 'room_chat' },
        createdAt: '2026-04-30T16:00:00.000Z',
      }),
    ).toEqual({
      messages: [
        {
          content: 'hello',
          peer_id: 'visitor-bce4f0a7',
          metadata: { type: 'room_chat' },
          created_at: '2026-04-30T16:00:00.000Z',
        },
      ],
    });
  });

  test('builds session peer config and chat body with current v3 names', () => {
    expect(buildHonchoSessionPeersBody(['visitor-bce4f0a7', 'vera-7301'])).toEqual({
      'visitor-bce4f0a7': {},
      'vera-7301': {},
    });

    expect(buildHonchoChatBody('What does this visitor care about?', 'minimal')).toEqual({
      query: 'What does this visitor care about?',
      reasoning_level: 'minimal',
      stream: false,
    });
  });
});
