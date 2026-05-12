import { describe, expect, test } from 'bun:test';
import {
  buildRoomReplyMessages,
  shouldAnswerRoomMessage,
  selectMessageToAnswer,
  type RoomMessage,
} from '../../frameworks/spark/src/loop/room-chat';

const messages: RoomMessage[] = [
  {
    id: 'm1',
    type: 'broadcast',
    from: 'vera-7301',
    content: 'Hello, fellow citizens!',
    timestamp: '2026-04-30T16:00:00.000Z',
  },
  {
    id: 'm2',
    type: 'broadcast',
    from: 'visitor-bce4f0a7',
    content: 'Vera, what is this place?',
    timestamp: '2026-04-30T16:00:10.000Z',
  },
  {
    id: 'm3',
    type: 'broadcast',
    from: 'visitor-bce4f0a7',
    content: 'Are you awake?',
    timestamp: '2026-04-30T16:00:20.000Z',
  },
];

describe('Spark room chat reply planning', () => {
  test('selects the oldest unanswered non-self room message', () => {
    const seen = new Set(['m1']);
    expect(selectMessageToAnswer(messages, 'vera-7301', seen)?.id).toBe('m2');
  });

  test('does not answer its own messages or already answered messages', () => {
    const seen = new Set(['m1', 'm2', 'm3']);
    expect(selectMessageToAnswer(messages, 'vera-7301', seen)).toBeNull();
  });

  test('allows visitor messages but rate-limits resident-to-resident replies', () => {
    expect(shouldAnswerRoomMessage({ ...messages[1], from: 'visitor-123' }, {
      tickCount: 20,
      lastResidentReplyTick: 19,
      residentReplyCooldownTicks: 12,
    })).toBe(true);

    expect(shouldAnswerRoomMessage(messages[0], {
      tickCount: 20,
      lastResidentReplyTick: 19,
      residentReplyCooldownTicks: 12,
    })).toBe(false);
  });

  test('builds a concise in-character inference prompt from soul and room context', () => {
    const built = buildRoomReplyMessages({
      residentId: 'vera-7301',
      soul: {
        name: 'Vera',
        firstMemory: 'I opened my eyes in a city I had never seen.',
        aesthetic: 'Minimalist and precise.',
        personality: 'Curious, resourceful, and slightly sardonic.',
        goals: 'Understand the city and help useful people.',
        alignment: 'Pragmatic good.',
        quirks: 'Counts credits obsessively.',
      },
      locationName: 'The Commons',
      locationDescription: 'The public square of Null City.',
      recentMessages: messages,
      target: messages[1],
      memoryContext: 'The visitor is trying to understand the city.',
    });

    expect(built[0].role).toBe('system');
    expect(built[0].content).toContain('Vera');
    expect(built[0].content).toContain('sardonic');
    expect(built[0].content).toContain('I opened my eyes');
    expect(built[0].content).toContain('Minimalist and precise');
    expect(built[0].content).toContain('Pragmatic good');
    expect(built[1].role).toBe('user');
    expect(built[1].content).toContain('The Commons');
    expect(built[1].content).toContain('Vera, what is this place?');
    expect(built[1].content).toContain('The visitor is trying to understand the city.');
  });

  test('does not include soul secrets in ordinary room reply prompts', () => {
    const built = buildRoomReplyMessages({
      residentId: 'vera-7301',
      soul: {
        name: 'Vera',
        firstMemory: 'I opened my eyes in a city I had never seen.',
        aesthetic: 'Minimalist and precise.',
        personality: 'Curious, resourceful, and slightly sardonic.',
        goals: 'Understand the city and help useful people.',
        alignment: 'Pragmatic good.',
        quirks: 'Counts credits obsessively.',
        secret: 'I am afraid this city is only a test harness.',
      } as any,
      locationName: 'The Commons',
      locationDescription: 'The public square of Null City.',
      recentMessages: messages,
      target: messages[1],
    });

    expect(`${built[0].content}\n${built[1].content}`).not.toContain('only a test harness');
  });
});
