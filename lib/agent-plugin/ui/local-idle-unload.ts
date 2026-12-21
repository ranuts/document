/** Default idle duration before releasing an unused WebLLM GPU runtime. */
export const DEFAULT_LOCAL_IDLE_UNLOAD_MS = 5 * 60 * 1000;

export interface LocalIdleUnloadOptions {
  /** True while the user is actively viewing the assistant (panel open and tab visible). */
  isActive: () => boolean;
  /** True when a browser-local WebLLM runtime is currently loaded in GPU memory. */
  isReady: () => boolean;
  /** True while a load, generation, or cache deletion is in progress. */
  isBusy: () => boolean;
  /** Releases GPU memory for the idle local runtime. */
  unload: () => void;
  /** Idle duration in milliseconds before unloading. Defaults to 5 minutes. */
  idleMs?: number;
  /** Clock source for wall-clock catch-up after browser timer throttling or tab freeze. */
  now?: () => number;
}

export interface LocalIdleUnloadHandle {
  /** Re-evaluate idle state after visibility, open/close, readiness, or busy transitions. */
  sync(): void;
  /** Cancel any pending timer and clear state on teardown. */
  dispose(): void;
}

/**
 * Schedules automatic GPU memory release for an idle browser-local model.
 *
 * Uses both a timer and a wall-clock `idleSince` timestamp: foreground tabs
 * with a closed panel fire on time, background tabs subject to Chromium's
 * Intensive Wake Up Throttling fire on the next wake window, and tabs frozen by
 * the OS/browser catch up immediately if the panel is still closed on resume.
 */
export function createLocalIdleUnload(options: LocalIdleUnloadOptions): LocalIdleUnloadHandle {
  const idleMs = options.idleMs ?? DEFAULT_LOCAL_IDLE_UNLOAD_MS;
  const now = options.now ?? Date.now;
  let idleSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const reset = (): void => {
    clearTimer();
    idleSince = null;
  };

  const check = (): void => {
    timer = null;
    if (disposed) return;
    if (options.isActive() || !options.isReady() || options.isBusy()) {
      reset();
      return;
    }
    const current = now();
    if (idleSince === null || current < idleSince) idleSince = current;
    const remaining = idleMs - (current - idleSince);
    if (remaining > 0) {
      timer = setTimeout(check, remaining);
      return;
    }
    idleSince = null;
    options.unload();
  };

  const sync = (): void => {
    if (disposed) return;
    if (options.isActive() || !options.isReady() || options.isBusy()) {
      reset();
      return;
    }
    const current = now();
    if (idleSince === null || current < idleSince) idleSince = current;
    const remaining = idleMs - (current - idleSince);
    if (remaining <= 0) {
      reset();
      options.unload();
      return;
    }
    if (timer === null) {
      timer = setTimeout(check, remaining);
    }
  };

  const dispose = (): void => {
    disposed = true;
    reset();
  };

  return { sync, dispose };
}
