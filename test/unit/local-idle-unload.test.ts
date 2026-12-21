// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalIdleUnload, DEFAULT_LOCAL_IDLE_UNLOAD_MS } from '../../lib/agent-plugin/ui/local-idle-unload';

describe('createLocalIdleUnload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('unloads the local model after the idle threshold when inactive and not busy', () => {
    let active = false;
    let ready = true;
    const unload = vi.fn(() => {
      ready = false;
    });
    const handle = createLocalIdleUnload({
      isActive: () => active,
      isReady: () => ready,
      isBusy: () => false,
      unload,
    });

    handle.sync();
    vi.advanceTimersByTime(DEFAULT_LOCAL_IDLE_UNLOAD_MS - 1);
    expect(unload).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(unload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('cancels a pending unload when the panel becomes active again before timeout', () => {
    let active = false;
    const unload = vi.fn();
    const handle = createLocalIdleUnload({
      isActive: () => active,
      isReady: () => true,
      isBusy: () => false,
      unload,
      idleMs: 10_000,
    });

    handle.sync();
    vi.advanceTimersByTime(6_000);
    active = true;
    handle.sync();
    vi.advanceTimersByTime(20_000);
    expect(unload).not.toHaveBeenCalled();

    // Becoming inactive again starts a fresh countdown.
    active = false;
    handle.sync();
    vi.advanceTimersByTime(9_999);
    expect(unload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(unload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('never unloads while a generation or load is in progress', () => {
    let busy = true;
    const unload = vi.fn();
    const handle = createLocalIdleUnload({
      isActive: () => false,
      isReady: () => true,
      isBusy: () => busy,
      unload,
      idleMs: 5_000,
    });

    handle.sync();
    vi.advanceTimersByTime(15_000);
    expect(unload).not.toHaveBeenCalled();

    busy = false;
    handle.sync();
    vi.advanceTimersByTime(5_000);
    expect(unload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('catches up via wall-clock time when timers were frozen in a background tab', () => {
    let clock = 1_000;
    const unload = vi.fn();
    const handle = createLocalIdleUnload({
      isActive: () => false,
      isReady: () => true,
      isBusy: () => false,
      unload,
      idleMs: 300_000,
      now: () => clock,
    });

    handle.sync();
    // Simulate OS/browser tab freeze where 10 minutes pass without timers firing,
    // followed by a visibility/state sync while the panel is still closed.
    clock += 600_000;
    handle.sync();
    expect(unload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('clamps backward wall-clock skew so timers do not stretch past idleMs', () => {
    let clock = 50_000;
    const unload = vi.fn();
    const handle = createLocalIdleUnload({
      isActive: () => false,
      isReady: () => true,
      isBusy: () => false,
      unload,
      idleMs: 10_000,
      now: () => clock,
    });

    handle.sync();
    // Simulate NTP stepping the system clock backward by 1 hour.
    clock -= 3_600_000;
    vi.advanceTimersByTime(10_000);
    expect(unload).not.toHaveBeenCalled();

    // Rescheduled timer should fire after a fresh idleMs from the clamped clock.
    clock += 10_000;
    vi.advanceTimersByTime(10_000);
    expect(unload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('does not unload after dispose', () => {
    const unload = vi.fn();
    const handle = createLocalIdleUnload({
      isActive: () => false,
      isReady: () => true,
      isBusy: () => false,
      unload,
      idleMs: 5_000,
    });

    handle.sync();
    handle.dispose();
    vi.advanceTimersByTime(10_000);
    expect(unload).not.toHaveBeenCalled();
  });
});
