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
});
