import { describe, expect, test } from 'bun:test';
import { createSerialTickRunner } from '../../frameworks/spark/src/loop/event-loop';

describe('Spark event loop scheduling', () => {
  test('skips overlapping ticks while the previous tick is still running', async () => {
    let releaseTick!: () => void;
    let started = 0;
    const runner = createSerialTickRunner(async () => {
      started++;
      if (started > 1) return;
      await new Promise<void>((resolve) => {
        releaseTick = resolve;
      });
    });

    const first = runner.run();
    const second = await runner.run();

    expect(second).toEqual({ started: false });
    expect(started).toBe(1);

    releaseTick();
    expect(await first).toEqual({ started: true });
    expect(await runner.run()).toEqual({ started: true });
    expect(started).toBe(2);
  });
});
