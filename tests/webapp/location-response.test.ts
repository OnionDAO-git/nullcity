import { describe, expect, test } from 'bun:test';
import {
  normalizePresenceSocketMessage,
  normalizeLocationResponse,
  normalizeRoomChatResponse,
  normalizeRoomSocketMessage,
  normalizeSentChatResponse,
} from '../../webapp/src/lib/stores/location-response';

describe('visitor location response normalization', () => {
  test('accepts the portal location response shape', () => {
    const location = normalizeLocationResponse({
      location: 'null-city-commons',
      name: 'The Commons',
      description: 'The central public square.',
      residents: [{ id: 'vera-4898', name: 'Vera' }],
      exits: [
        {
          exitId: 'commons',
          destination: 'null-city-commons',
          description: 'Return to the Commons',
        },
      ],
    });

    expect(location).toEqual({
      id: 'null-city-commons',
      name: 'The Commons',
      type: 'commons',
      description: 'The central public square.',
      residentsPresent: [{ id: 'vera-4898', name: 'Vera', status: 'alive' }],
      exits: [
        {
          id: 'commons',
          name: 'Return to the Commons',
          type: 'exit',
        },
      ],
    });
  });

  test('accepts the portal room chat response shape', () => {
    const messages = normalizeRoomChatResponse({
      location: 'null-city-commons',
      messages: [
        {
          id: 'msg-new',
          type: 'broadcast',
          from: 'visitor-1234',
          content: 'newest',
          timestamp: '2026-04-28T22:00:10.000Z',
        },
        {
          id: 'msg-old',
          type: 'broadcast',
          from: 'vera-4898',
          content: 'oldest',
          timestamp: '2026-04-28T22:00:00.000Z',
        },
      ],
    });

    expect(messages).toEqual([
      {
        id: 'msg-old',
        from: 'vera-4898',
        fromType: 'resident',
        content: 'oldest',
        timestamp: '2026-04-28T22:00:00.000Z',
        isWhisper: false,
      },
      {
        id: 'msg-new',
        from: 'visitor-1234',
        fromType: 'visitor',
        content: 'newest',
        timestamp: '2026-04-28T22:00:10.000Z',
        isWhisper: false,
      },
    ]);
  });

  test('uses display names for portal room chat senders when provided', () => {
    const messages = normalizeRoomChatResponse({
      location: 'null-city-commons',
      messages: [
        {
          id: 'msg-dev',
          type: 'broadcast',
          from: 'dev-962',
          fromName: 'Dev',
          content: 'Checking the city map.',
          timestamp: '2026-04-28T22:00:10.000Z',
        },
      ],
    });

    expect(messages[0]?.from).toBe('Dev');
  });

  test('builds a local message from the send response', () => {
    const message = normalizeSentChatResponse(
      {
        messageId: 'msg-123',
        timestamp: '2026-04-28T22:00:00.000Z',
      },
      'hello room',
    );

    expect(message).toEqual({
      id: 'msg-123',
      from: 'you',
      fromType: 'visitor',
      content: 'hello room',
      timestamp: '2026-04-28T22:00:00.000Z',
      isWhisper: false,
    });
  });

  test('accepts live room websocket messages from the portal gateway', () => {
    expect(
      normalizeRoomSocketMessage({
        type: 'room_message',
        messageId: 'msg-live',
        from: 'vera-7301',
        content: 'I heard you.',
        timestamp: '2026-04-30T16:45:00.000Z',
      }),
    ).toEqual({
      id: 'msg-live',
      from: 'vera-7301',
      fromType: 'resident',
      content: 'I heard you.',
      timestamp: '2026-04-30T16:45:00.000Z',
      isWhisper: false,
    });
  });

  test('uses display names for live room websocket senders when provided', () => {
    expect(
      normalizeRoomSocketMessage({
        type: 'room_message',
        messageId: 'msg-live-dev',
        from: 'dev-962',
        fromName: 'Dev',
        content: 'I checked the exits.',
        timestamp: '2026-04-30T16:45:00.000Z',
      }),
    ).toEqual({
      id: 'msg-live-dev',
      from: 'Dev',
      fromType: 'resident',
      content: 'I checked the exits.',
      timestamp: '2026-04-30T16:45:00.000Z',
      isWhisper: false,
    });
  });

  test('builds local status messages from movement websocket events', () => {
    expect(
      normalizePresenceSocketMessage({
        type: 'resident_entered',
        residentId: 'vera-7301',
        name: 'Vera',
        from: '8b31c212-5b12-4ad3-88de-5f963da330a4',
        fromName: 'Lantern Room',
        to: 'null-city-commons',
        toName: 'The Commons',
        timestamp: '2026-04-30T23:55:00.000Z',
      }),
    ).toEqual({
      id: 'presence-resident_entered-vera-7301-2026-04-30T23:55:00.000Z',
      from: 'system',
      fromType: 'system',
      content: 'Vera entered from Lantern Room.',
      timestamp: '2026-04-30T23:55:00.000Z',
      isWhisper: false,
    });

    expect(
      normalizePresenceSocketMessage({
        type: 'visitor_left',
        visitorId: 'visitor-1234',
        name: 'James',
        to: 'Machine Garden',
        timestamp: '2026-04-30T23:56:00.000Z',
      }),
    ).toEqual({
      id: 'presence-visitor_left-visitor-1234-2026-04-30T23:56:00.000Z',
      from: 'system',
      fromType: 'system',
      content: 'James exited to Machine Garden.',
      timestamp: '2026-04-30T23:56:00.000Z',
      isWhisper: false,
    });
  });
});
