import { buildDocx, toBase64 } from './lib/ooxml';
import { expect, test } from './lib/l0';

test('PDF measure tool calibrates scale and measures distance and area (#217)', async ({ page }) => {
  test.setTimeout(150_000);

  // Produce a real PDF via the editor's own DOCX -> PDF pipeline (accepted by the PDF engine).
  await page.goto('/embed-demo.html');
  await expect(page.locator('#status')).toHaveText('ready', { timeout: 60_000 });
  const pdfBytes = await page.evaluate(
    async (base64) => {
      const source = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      await post('document:open-buffer', { fileName: 'plan.docx', buffer: source.buffer, readonly: false });
      const saved = await post('document:save', { targetExt: 'PDF' });
      return Array.from(new Uint8Array(await saved.file.arrayBuffer()));
    },
    toBase64(buildDocx('Floor plan 10m x 5m')),
  );

  // Open the non-embed editor and load the PDF via the file input.
  await page.goto('/editor?locale=en');
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'plan.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(pdfBytes),
    });

  // Wait for the PDF editor frame and the PDF-only Measure sidebar button.
  await expect.poll(() => page.frames().some((f) => f.url().includes('/pdfeditor/')), { timeout: 60_000 }).toBe(true);
  const editorFrame = page.frameLocator('#app iframe');
  const measureBtn = editorFrame.locator('.pdf-measure-sidebar-entry');
  await expect(measureBtn).toBeVisible({ timeout: 60_000 });

  // Open measurement overlay.
  await measureBtn.click();
  const bar = page.locator('.pdf-measure-bar');
  const stage = page.locator('.pdf-measure-stage');
  await expect(bar).toBeVisible();
  await expect(stage).toBeVisible();

  const box = await stage.boundingBox();
  expect(box).not.toBeNull();
  const ox = box!.x + 140;
  const oy = box!.y + 180;

  // 1. Calibrate: 100 px = 10 m
  await bar.getByRole('button', { name: 'Calibrate' }).click();
  await page.mouse.click(ox, oy);
  await page.mouse.click(ox + 100, oy);
  await bar.locator('.pdf-measure-select').selectOption('m');
  await bar.locator('.pdf-measure-input').fill('10');
  await bar.getByRole('button', { name: 'Apply' }).click();
  await expect(bar.locator('.pdf-measure-readout')).toContainText('Calibrated (m)');

  // 2. Measure distance: 50 px -> 5 m
  await page.mouse.click(ox, oy + 40);
  await page.mouse.click(ox + 50, oy + 40);
  await page.keyboard.press('Enter');
  await expect(bar.locator('.pdf-measure-readout')).toContainText('5 m');

  // 3. Measure area: 100 px x 50 px -> 50 m²
  await bar.getByRole('button', { name: 'Area' }).click();
  await page.mouse.click(ox, oy + 90);
  await page.mouse.click(ox + 100, oy + 90);
  await page.mouse.click(ox + 100, oy + 140);
  await page.mouse.click(ox, oy + 140);
  await page.keyboard.press('Enter');
  await expect(bar.locator('.pdf-measure-readout')).toContainText('50.00 m²');

  // 4. Escape closes the overlay cleanly.
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});
