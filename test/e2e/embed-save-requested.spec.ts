import type { Page } from '@playwright/test';
import { expect, test } from './lib/l0';
import { buildDocx, buildPptx, toBase64 } from './lib/ooxml';
import { buildXlsx } from './actions/fixtures';
import { focusEditor, typeIntoDocument, waitForEditorReady } from './actions/editor';

/**
 * `?embedSave=1`: the user's Save goes to the host instead of the disk (#377).
 *
 * The unit test covers the replaced `asc_Save`; only the real editor proves
 * that Ctrl+S, the title-bar icon and File > Save still end up calling it. A
 * vendor upgrade that reroutes one of them would bring the download back.
 */

const FIXTURES = [
  { fileName: 'host-save.docx', build: () => buildDocx('host save') },
  { fileName: 'host-save.xlsx', build: () => buildXlsx() },
  { fileName: 'host-save.pptx', build: () => buildPptx('host save') },
];

const editorFrame = (page: Page) => page.frameLocator('#editorFrame').frameLocator('iframe[name="frameEditor"]');

async function openEmbedded(page: Page, fixture: (typeof FIXTURES)[number], query: string) {
  const downloads: string[] = [];
  page.on('download', (download) => downloads.push(download.suggestedFilename()));
  // The native picker emits no download event; without it saveFileToDisk uses the anchor.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
  await page.goto('/embed-demo.html');
  await expect(page.locator('#status')).toHaveText('ready', { timeout: 60_000 });
  await page.evaluate(
    (src) =>
      new Promise<void>((resolve) => {
        (window as any).__saveRequests = 0;
        window.addEventListener('message', (event) => {
          if (event.data?.type === 'document:save-requested') (window as any).__saveRequests += 1;
          if (event.data?.type === 'document:ready') resolve();
        });
        (document.getElementById('editorFrame') as HTMLIFrameElement).src = src;
      }),
    `./editor?${query}`,
  );
  await page.evaluate(
    async ({ fileName, base64 }) => {
      await post('document:open-buffer', { fileName, base64, readonly: false });
    },
    { fileName: fixture.fileName, base64: toBase64(fixture.build()) },
  );
  const { kind } = await waitForEditorReady(page);
  const saveRequests = () => page.evaluate(() => (window as any).__saveRequests as number);
  return { kind, downloads, saveRequests };
}

test.describe('embedSave (real editor)', () => {
  test.describe.configure({ timeout: 180_000 });

  for (const fixture of FIXTURES) {
    test(`${fixture.fileName}: every Save control asks the host and downloads nothing`, async ({ page }) => {
      const { kind, downloads, saveRequests } = await openEmbedded(page, fixture, 'embed=1&embedSave=1');
      const editor = editorFrame(page);

      await typeIntoDocument(page, kind, 'first');
      await focusEditor(page);
      await page.keyboard.press('Control+s');
      await expect.poll(saveRequests, { timeout: 15_000 }).toBe(1);

      // The host has not answered yet, so the user must be able to ask again.
      await editor.locator('#slot-btn-dt-save button').click();
      await expect.poll(saveRequests, { timeout: 15_000 }).toBe(2);

      await editor.locator('.toolbar .ribtab a[data-tab="file"]').first().click();
      await editor.locator('#fm-btn-save').click();
      await expect.poll(saveRequests, { timeout: 15_000 }).toBe(3);

      const saved = await page.evaluate(() => post('document:save', {}));
      expect(saved.fileName).toBe(fixture.fileName);
      expect(saved.size).toBeGreaterThan(0);
      expect(saved.dirty).toBe(false);
      expect(await saveRequests(), "the host's own save must not ask the host again").toBe(3);
      expect(downloads).toEqual([]);
    });
  }

  test('without embedSave, Save still downloads a copy and sends no request', async ({ page }) => {
    const { kind, downloads, saveRequests } = await openEmbedded(page, FIXTURES[0], 'embed=1');

    await typeIntoDocument(page, kind, 'first');
    await focusEditor(page);
    await page.keyboard.press('Control+s');

    await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(1);
    expect(await saveRequests()).toBe(0);
  });
});
