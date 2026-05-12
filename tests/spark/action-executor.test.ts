import { describe, expect, test } from 'bun:test';
import { choosePublicExit, executeAction } from '../../frameworks/spark/src/loop/action-executor';
import type { CityClient } from '../../frameworks/spark/src/city/api';

function makeCity(overrides: Partial<CityClient>): CityClient {
  return overrides as CityClient;
}

describe('Spark action executor', () => {
  test('moves through the first public exit when exploring', async () => {
    const moves: string[] = [];
    const city = makeCity({
      getExits: async () => ({
        exits: [
          {
            id: 'private-exit',
            access: 'private',
            targetPod: 'locked-room',
            description: 'A locked door.',
          },
          {
            id: 'lantern-room-exit',
            access: 'public',
            targetPod: 'lantern-room',
            description: 'A warm doorway.',
          },
        ],
      }),
      move: async (exitId: string) => {
        moves.push(exitId);
        return { success: true, newLocation: 'lantern-room' };
      },
    });

    const result = await executeAction(city, { type: 'explore', priority: 5, params: {} });

    expect(result.success).toBe(true);
    expect(moves).toEqual(['lantern-room-exit']);
    expect(result.data).toMatchObject({ moved: true, exitId: 'lantern-room-exit' });
  });

  test('observes available exits without moving when no public exits exist', async () => {
    const moves: string[] = [];
    const city = makeCity({
      getExits: async () => ({
        exits: [{ id: 'private-exit', access: 'private', targetPod: 'locked-room' }],
      }),
      move: async (exitId: string) => {
        moves.push(exitId);
        return { success: true };
      },
    });

    const result = await executeAction(city, { type: 'explore', priority: 5, params: {} });

    expect(result.success).toBe(true);
    expect(moves).toEqual([]);
    expect(result.data).toMatchObject({ moved: false });
  });

  test('socialize uses a quiet ambient line instead of the debug greeting', async () => {
    const broadcasts: string[] = [];
    const city = makeCity({
      broadcast: async (content: string) => {
        broadcasts.push(content);
        return { success: true };
      },
    });

    const result = await executeAction(city, { type: 'socialize', priority: 4, params: {} });

    expect(result.success).toBe(true);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).not.toBe('Hello, fellow citizens!');
  });

  test('does not broadcast a room reply after the resident leaves that room', async () => {
    const broadcasts: string[] = [];
    const city = makeCity({
      complete: async () => ({
        completion: 'I am still thinking about the Commons.',
        usage: {},
        cost: 0,
        model: 'local',
      }),
      getLocation: async () => ({ id: 'demo-riverwalk-terminal' }),
      broadcast: async (content: string) => {
        broadcasts.push(content);
        return { success: true };
      },
    });

    const result = await executeAction(city, {
      type: 'reply_room_chat',
      priority: 6,
      params: {
        locationId: 'null-city-commons',
        messages: [{ role: 'user', content: 'What is this place?' }],
      },
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('location changed');
    expect(broadcasts).toEqual([]);
  });

  test('chooses among public exits using the supplied random source', () => {
    const exits = [
      { id: 'a', access: 'public' },
      { id: 'b', access: 'public' },
      { id: 'c', access: 'public' },
    ];

    expect(choosePublicExit(exits, () => 0.67)?.id).toBe('c');
  });
});
