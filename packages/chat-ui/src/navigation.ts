import type { ChatNavigationSnapshot } from './types';

// Compact identity for ephemeral presentation snapshots; never persisted or used for authorization.
export function navigationFingerprint(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return `${text.length}:${hash >>> 0}`;
}

export interface CaptureNavigationInput {
  messagesEl: HTMLElement;
  input: HTMLTextAreaElement;
  following: boolean;
  nativeScrollInterrupted: boolean;
  historyStart: number;
  historyLength: number;
  navigationAnchors: WeakMap<ChatNavigationSnapshot, HTMLElement>;
}

/** Capture reader attachment and draft selection without taking ownership of draft text. */
export function captureChatNavigation(ctx: CaptureNavigationInput): ChatNavigationSnapshot {
  const rows = Array.from(ctx.messagesEl.querySelectorAll<HTMLElement>('.cui-msg[data-source]'));
  const bounds = ctx.messagesEl.getBoundingClientRect();
  const anchor = rows.find((row) => row.getBoundingClientRect().bottom > bounds.top) ?? rows[0];
  const key = (row: HTMLElement) => navigationFingerprint(`${row.dataset.role}:${row.dataset.source}`);
  const fingerprint = anchor ? key(anchor) : undefined;
  const snapshot: ChatNavigationSnapshot = {
    composer: {
      fingerprint: navigationFingerprint(ctx.input.value),
      scrollTop: ctx.input.scrollTop,
      start: ctx.input.selectionStart,
      end: ctx.input.selectionEnd,
      direction: ctx.input.selectionDirection,
      focused: document.activeElement === ctx.input,
    },
    transcript: {
      focused: ctx.messagesEl.contains(document.activeElement),
      following: ctx.following,
      interrupted: ctx.nativeScrollInterrupted,
      top: ctx.messagesEl.scrollTop,
      historyStart: ctx.historyStart,
      historyLength: ctx.historyLength,
      anchor:
        anchor && fingerprint
          ? {
              fingerprint,
              occurrence: rows.slice(0, rows.indexOf(anchor)).filter((row) => key(row) === fingerprint).length,
              offset: anchor.getBoundingClientRect().top - bounds.top,
            }
          : undefined,
    },
  };
  if (anchor) ctx.navigationAnchors.set(snapshot, anchor);
  return snapshot;
}

export interface RestoreNavigationHost {
  messagesEl: HTMLElement;
  input: HTMLTextAreaElement;
  composing: boolean;
  historyStart(): number;
  historyLength(): number;
  navigationAnchors: WeakMap<ChatNavigationSnapshot, HTMLElement>;
  resetNativeScroll(): void;
  scrollToEnd(): void;
  prependHistoryWindow(): void;
  setDetached(): void;
  recordScrollGeometry(): void;
  updateScrollBtn(): void;
}

/** Restore only matching content. Focus is explicit; active IME composition is untouched. */
export function restoreChatNavigation(
  host: RestoreNavigationHost,
  snapshot: ChatNavigationSnapshot,
  options: { focus?: boolean } = {},
): void {
  const { composer, transcript } = snapshot;
  if (!host.composing && composer.fingerprint === navigationFingerprint(host.input.value)) {
    host.input.setSelectionRange(
      Math.min(composer.start, host.input.value.length),
      Math.min(composer.end, host.input.value.length),
      composer.direction,
    );
    if (options.focus && composer.focused) host.input.focus({ preventScroll: true });
    host.input.scrollTop = composer.scrollTop;
  }
  if (options.focus && !host.composing && !composer.focused) host.messagesEl.focus({ preventScroll: true });
  host.resetNativeScroll();
  if (transcript.following) {
    host.scrollToEnd();
    return;
  }
  // Recreate only the already visited history window, never fetch additional host data.
  if (transcript.historyLength === host.historyLength()) {
    while (host.historyStart() > transcript.historyStart) host.prependHistoryWindow();
  }
  const rows = Array.from(host.messagesEl.querySelectorAll<HTMLElement>('.cui-msg[data-source]'));
  const anchor = transcript.anchor;
  const mountedAnchor = host.navigationAnchors.get(snapshot);
  const row =
    mountedAnchor && host.messagesEl.contains(mountedAnchor)
      ? mountedAnchor
      : anchor
        ? rows.filter((r) => navigationFingerprint(`${r.dataset.role}:${r.dataset.source}`) === anchor.fingerprint)[
            anchor.occurrence
          ]
        : undefined;
  if (!row) return;
  host.setDetached();
  const bounds = host.messagesEl.getBoundingClientRect();
  const delta = row.getBoundingClientRect().top - bounds.top - anchor!.offset;
  const measured = row.getBoundingClientRect().height > 0;
  host.messagesEl.scrollTop = Math.max(
    0,
    Math.min(
      host.messagesEl.scrollHeight - host.messagesEl.clientHeight,
      measured ? host.messagesEl.scrollTop + delta : transcript.top,
    ),
  );
  host.recordScrollGeometry();
  host.updateScrollBtn();
}

/** Conservative bounded probe checking whether any non-whitespace text in `candidate` is painted in `messagesEl`. */
export function isElementPresentedInViewport(candidate: HTMLElement, messagesEl: HTMLElement): boolean {
  try {
    if (typeof candidate.checkVisibility === 'function') {
      if (!candidate.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
        return false;
    } else {
      // Older engines: cap ancestor work and leave deeper/unobservable trees unmeasured.
      let ancestor: HTMLElement | null = candidate;
      for (let visited = 0; ancestor && visited < 16; visited++, ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if (
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          style.display === 'none' ||
          style.opacity === '0'
        )
          return false;
      }
      if (ancestor) return false;
    }
    const viewport = messagesEl.getBoundingClientRect();
    const left = Math.max(0, viewport.left);
    const top = Math.max(0, viewport.top);
    const right = Math.min(window.innerWidth, viewport.right);
    const bottom = Math.min(window.innerHeight, viewport.bottom);
    if (left >= right || top >= bottom) return false;
    // Conservative bounded probe: never create a Range spanning a growing reply.
    const text = document.createTreeWalker(candidate, NodeFilter.SHOW_TEXT);
    for (let visited = 0, node = text.nextNode(); node && visited < 16; visited++, node = text.nextNode()) {
      const sample = (node as Text).data.slice(0, 64);
      const start = sample.search(/\S/);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, sample.length);
      for (const rect of range.getClientRects()) {
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.right <= left ||
          rect.left >= right ||
          rect.bottom <= top ||
          rect.top >= bottom
        )
          continue;
        return true;
      }
    }
  } catch {
    /* Unsupported geometry/diagnostics never affect chat behavior. */
  }
  return false;
}
