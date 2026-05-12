import { describe, expect, test } from 'bun:test';
import { applyActionCooldowns, type Action } from '../../frameworks/spark/src/loop/deliberation';

describe('Spark action cooldowns', () => {
  test('turns repeated socialize actions into observation during cooldown', () => {
    const action: Action = { type: 'socialize', priority: 4, params: {} };

    expect(
      applyActionCooldowns(action, {
        tickCount: 4,
        lastSocializeTick: 1,
        socialCooldownTicks: 6,
      }),
    ).toEqual({ type: 'observe', priority: 1, params: { reason: 'social_cooldown' } });
  });

  test('allows socialize after the cooldown has elapsed', () => {
    const action: Action = { type: 'socialize', priority: 4, params: {} };

    expect(
      applyActionCooldowns(action, {
        tickCount: 9,
        lastSocializeTick: 1,
        socialCooldownTicks: 6,
      }),
    ).toEqual(action);
  });

  test('turns repeated explore actions into observation during cooldown', () => {
    const action: Action = { type: 'explore', priority: 5, params: {} };

    expect(
      applyActionCooldowns(action, {
        tickCount: 12,
        lastSocializeTick: null,
        socialCooldownTicks: 6,
        lastExploreTick: 5,
        exploreCooldownTicks: 12,
      }),
    ).toEqual({ type: 'observe', priority: 1, params: { reason: 'explore_cooldown' } });
  });
});
