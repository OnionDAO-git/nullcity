import { afterEach, describe, expect, test } from 'bun:test';
import {
  addVisitorConnection,
  removeVisitorConnection,
} from '../../services/portal-gateway/src/services/portal';
import { broadcastToLocation } from '../../services/portal-gateway/src/websocket/events';

const visitorId = 'visitor-websocket-test';

afterEach(() => {
  removeVisitorConnection(visitorId);
});

describe('portal gateway websocket event forwarding', () => {
  test('broadcasts room messages to visitor sockets watching that location', () => {
    const sent: string[] = [];
    const ws = {
      data: {
        type: 'visitor',
        visitorId,
        currentLocation: 'null-city-commons',
      },
      send(payload: string) {
        sent.push(payload);
      },
    };

    addVisitorConnection(visitorId, ws as never);

    broadcastToLocation('null-city-commons', {
      type: 'room_message',
      messageId: 'msg-test',
      from: 'vera-7301',
      content: 'I heard you.',
      timestamp: '2026-04-30T16:45:00.000Z',
    });

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0])).toEqual({
      type: 'room_message',
      messageId: 'msg-test',
      from: 'vera-7301',
      content: 'I heard you.',
      timestamp: '2026-04-30T16:45:00.000Z',
    });
  });
});
