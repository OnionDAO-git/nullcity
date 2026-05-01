import { describe, expect, test } from 'bun:test';
import {
  LocalHonchoShim,
  MemoryLocalHonchoRepository,
  resolveHonchoProvider,
  shouldChargeHonchoCredits,
} from '../../packages/global-services/src/services/honcho-memory/local-shim';

describe('local Honcho demo shim', () => {
  test('uses the local provider by default when Honcho is not configured', () => {
    expect(resolveHonchoProvider({})).toBe('local');
    expect(resolveHonchoProvider({ HONCHO_API_URL: 'http://localhost:8000' })).toBe('honcho');
    expect(resolveHonchoProvider({ HONCHO_MEMORY_PROVIDER: 'local', HONCHO_API_URL: 'http://localhost:8000' })).toBe('local');
    expect(resolveHonchoProvider({ HONCHO_MEMORY_PROVIDER: 'honcho' })).toBe('honcho');

    expect(shouldChargeHonchoCredits('local', {})).toBe(false);
    expect(shouldChargeHonchoCredits('local', { HONCHO_LOCAL_CHARGING: '1' })).toBe(true);
    expect(shouldChargeHonchoCredits('honcho', {})).toBe(true);
  });

  test('stores sessions and returns Spark-compatible peer chat context', async () => {
    const shim = new LocalHonchoShim(new MemoryLocalHonchoRepository());
    const workspaceId = await shim.ensureWorkspace('vera-7301');

    const visitor = await shim.createPeer(workspaceId, 'visitor James', { role: 'visitor' });
    const resident = await shim.createPeer(workspaceId, 'vera-7301', { role: 'resident' });
    const session = await shim.createSession(workspaceId, 'room-The Commons', {
      type: 'room_visit',
      location: 'null-city-commons',
    });

    await shim.addPeers(workspaceId, session.id, [visitor.id, resident.id]);
    await shim.addMessage(workspaceId, session.id, {
      peer_id: visitor.id,
      content: 'My name is James and I am trying to understand Null City.',
      metadata: { type: 'room_chat_inbound' },
    });
    await shim.addMessage(workspaceId, session.id, {
      peer_id: resident.id,
      content: 'Welcome James. The Machine Garden is east of here.',
      metadata: { type: 'room_chat_reply' },
    });

    const response = await shim.chatAboutPeer(
      workspaceId,
      visitor.id,
      'What should Vera remember before replying?',
      'minimal',
    );

    expect(response.content).toContain('visitor-James: My name is James');
    expect(response.content).toContain('vera-7301: Welcome James');
    expect(response.completion).toBe(response.content);
    expect(response.text).toBe(response.content);
  });

  test('searches stored session memories by query words', async () => {
    const shim = new LocalHonchoShim(new MemoryLocalHonchoRepository());
    const workspaceId = await shim.ensureWorkspace('vera-7301');
    const session = await shim.createSession(workspaceId, 'room-Machine Garden', {
      location: 'machine-garden',
    });

    await shim.addMessage(workspaceId, session.id, {
      peer_id: 'vera-7301',
      content: 'The solar loom in the Machine Garden needs calibration.',
      metadata: { type: 'room_observation' },
    });
    await shim.addMessage(workspaceId, session.id, {
      peer_id: 'james-1754',
      content: 'The Lantern Room is quiet tonight.',
      metadata: { type: 'room_observation' },
    });

    const search = await shim.searchSession(workspaceId, session.id, 'solar calibration', 'minimal');

    expect(search.results).toHaveLength(1);
    expect(search.results[0]?.content).toContain('solar loom');
  });
});
