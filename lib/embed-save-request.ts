/**
 * Lets an embedding host page handle "Save" itself.
 *
 * In embed mode the user's Save (Ctrl+S, the toolbar icon, File > Save) downloads a copy of the file, and the host
 * is never told. A host that keeps its documents on a server wants to save them there instead. With
 * `?embedSave=1` in the editor address the editor sends `document:save-requested` to the host, downloads nothing,
 * and the host answers with the existing `document:save` command and receives the file in `document:saved`.
 *
 * Opt-in on purpose: existing embeds keep downloading as before. "Download as" and the File tab exports are not
 * Save and stay unchanged.
 *
 * The listener is injected (see `initEmbedApi`) instead of importing the embed API here: the guard that replaces
 * `asc_Save` calls this module, and importing the embed API back would close an import cycle.
 */
import { isEmbedMode } from './embed-mode';

const EMBED_SAVE_QUERY_KEY = 'embedSave';

let saveRequestedListener: (() => void) | null = null;

export function setSaveRequestedListener(listener: (() => void) | null): void {
  saveRequestedListener = listener;
}

/** True in embed mode when the address carries `embedSave` as `1`, `true` or empty (the same rule as `embed`). */
export function isEmbedSaveEnabled(): boolean {
  if (!isEmbedMode()) return false;
  const params = new URLSearchParams(window.location.search);
  if (!params.has(EMBED_SAVE_QUERY_KEY)) return false;
  const value = params.get(EMBED_SAVE_QUERY_KEY);
  return value === '' || value === '1' || value === 'true';
}

/**
 * Tells the host that the user asked to save. Returns true if the host was told, so that the caller skips the
 * download; false if the host did not opt in or nobody is listening, in which case Save works as before.
 */
export function notifySaveRequested(): boolean {
  if (!isEmbedSaveEnabled() || !saveRequestedListener) return false;
  saveRequestedListener();
  return true;
}
