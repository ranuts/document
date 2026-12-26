import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { setSaveRequestedListener } from '../../lib/embed-save-request';
import { installServerlessSaveSemantics } from '../../lib/onlyoffice/guards/serverless-save';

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
  history.replaceState(null, '', '/editor');
});

afterEach(() => {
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
