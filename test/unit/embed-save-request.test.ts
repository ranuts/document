import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import {
  markSaveRequestAnswered,
  SAVE_ANSWER_TIMEOUT_MS,
  setSaveRequestedListener,
} from '../../lib/embed-save-request';
import { installServerlessSaveSemantics } from '../../lib/onlyoffice/guards/serverless-save';
import { invalidateDocumentLifetime, resetOpenState } from '../../lib/onlyoffice/open-state';

let frame: HTMLIFrameElement;
let api: { asc_Save: (auto?: boolean) => unknown };
let origSave: Mock<() => boolean>;
let downloadAs: Mock<() => void>;
let requested: Mock<() => void>;

/** An editor frame whose `asc_Save` the guard replaces, with spies for what Save ends up doing. */
function installGuard(search: string): void {
  history.replaceState(null, '', `/editor${search}`);
  origSave = vi.fn(() => true);
  downloadAs = vi.fn();
  requested = vi.fn();
  frame = document.createElement('iframe');
  frame.name = 'frameEditor';
  document.body.append(frame);
  const win = frame.contentWindow!;
  Object.assign(win, {
    Asc: {
      editor: { asc_Save: origSave, asc_DownloadAs: downloadAs, documentFormatSave: 65 },
      asc_CDownloadOptions: class {},
    },
  });
  api = (win as any).Asc.editor;
  installServerlessSaveSemantics(win);
  setSaveRequestedListener(requested);
}

beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/editor');
});

afterEach(() => {
  markSaveRequestAnswered();
  vi.useRealTimers();
  setSaveRequestedListener(null);
  frame.remove();
  history.replaceState(null, '', '/editor');
});

it('tells the host and downloads nothing when it asked for Save with embedSave=1', () => {
  installGuard('?embed=1&embedSave=1');

  expect(api.asc_Save()).toBe(true);

  expect(requested).toHaveBeenCalledTimes(1);
  expect(downloadAs).not.toHaveBeenCalled();
});

it('downloads a copy as before when the host did not opt in', () => {
  installGuard('?embed=1');

  api.asc_Save();

  expect(requested).not.toHaveBeenCalled();
  expect(downloadAs).toHaveBeenCalledTimes(1);
});

it('ignores embedSave outside the embed mode', () => {
  installGuard('?embedSave=1');

  api.asc_Save();

  expect(requested).not.toHaveBeenCalled();
  expect(downloadAs).toHaveBeenCalledTimes(1);
});

it('does not treat embedSave=0 as opt-in', () => {
  installGuard('?embed=1&embedSave=0');

  api.asc_Save();

  expect(requested).not.toHaveBeenCalled();
  expect(downloadAs).toHaveBeenCalledTimes(1);
});

it('leaves autosave calls to the original save, whatever the host asked for', () => {
  installGuard('?embed=1&embedSave=1');

  api.asc_Save(true);

  expect(origSave).toHaveBeenCalledTimes(1);
  expect(requested).not.toHaveBeenCalled();
  expect(downloadAs).not.toHaveBeenCalled();
});

it('downloads when nobody listens for the request', () => {
  installGuard('?embed=1&embedSave=1');
  setSaveRequestedListener(null);

  api.asc_Save();

  expect(downloadAs).toHaveBeenCalledTimes(1);
});

it('downloads one copy when the host does not answer, however often Save is pressed', () => {
  installGuard('?embed=1&embedSave=1');

  api.asc_Save();
  vi.advanceTimersByTime(SAVE_ANSWER_TIMEOUT_MS - 1);
  api.asc_Save();
  expect(downloadAs).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(downloadAs).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(SAVE_ANSWER_TIMEOUT_MS);
  expect(downloadAs).toHaveBeenCalledTimes(1);
});

it('does not download once the host answered', () => {
  installGuard('?embed=1&embedSave=1');

  api.asc_Save();
  markSaveRequestAnswered();
  vi.advanceTimersByTime(SAVE_ANSWER_TIMEOUT_MS);

  expect(downloadAs).not.toHaveBeenCalled();
});

it('drops the wait of a replaced document and starts a new one for the next', () => {
  installGuard('?embed=1&embedSave=1');

  api.asc_Save();
  invalidateDocumentLifetime('replaced');
  resetOpenState();
  vi.advanceTimersByTime(SAVE_ANSWER_TIMEOUT_MS - 1);
  api.asc_Save();
  vi.advanceTimersByTime(1);
  expect(downloadAs).not.toHaveBeenCalled();

  vi.advanceTimersByTime(SAVE_ANSWER_TIMEOUT_MS);
  expect(downloadAs).toHaveBeenCalledTimes(1);
});
