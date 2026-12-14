import { expect, test } from './lib/l0';
import { buildDocx, toBase64 } from './lib/ooxml';
import { buildPptx, buildXlsx } from './actions/fixtures';
import { waitForEditorReady, saveAndCapture, SAVE_FORMAT_CODE } from './actions/editor';

/**
 * Regression suite driving the real editor (OnlyOffice Personal vendor)
 * through the embed postMessage API via embed-demo.html -- the exact
 * scenarios that were verified manually during the v9 migration and its
 * issue sweep (docs/explorations/2026-08-11-v9-vendor-swap-*.md and
 * 2026-08-12-v9-pure-ui-and-issue-regression-sweep.md).
 *
 * The demo page provides two globals the tests lean on:
 *   - post(type, payload): sends an embed-API message to the editor iframe
 *     and resolves with the reply payload (200 s internal timeout);
 *   - XLSX (SheetJS): used to build and parse workbook fixtures in-page, so
 *     no binary fixture files need to live in the repo.
 */

declare const XLSX: any;
test.describe('embed regression (real editor)', () => {
  // Each test boots the real editor iframe and loads the ~9 MB x2t WASM for
  // the save round-trip -- far heavier than the smoke tests sharing this
  // suite, so give them their own generous timeout.
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({ page }) => {
    await page.goto('/embed-demo.html');
    await expect(page.locator('#status')).toHaveText('ready', { timeout: 60_000 });
  });

  test('STDEVA ignores empty references but counts zero after a cell edit', async ({ page }) => {
    await page.evaluate(async () => {
      const wb = XLSX.utils.book_new();
      // Store styled blanks explicitly. Omitted cells can bypass SDK coercion.
      const blank = { t: 'z', z: '0.00' };
      const sheet = XLSX.utils.aoa_to_sheet([
        [1, blank, blank, { t: 'n', f: 'STDEVA(A1:C2)', v: -1 }],
        [4, blank, blank, { t: 'n', f: 'STDEVA(A1,B1,A2)', v: -1 }],
        [0, blank, blank, { t: 'n', f: 'STDEVA(A1:C3)', v: -1 }],
        [null, null, null, { t: 'n', f: 'STDEVA(A1:C1)', v: -1 }],
      ]);
      sheet['!merges'] = ['A1:C1', 'A2:C2'].map((address) => XLSX.utils.decode_range(address));
      XLSX.utils.book_append_sheet(wb, sheet, 'Data');
      const report = XLSX.utils.aoa_to_sheet([
        [
          { t: 'n', f: 'Data!D1', v: -1 },
          { t: 'n', f: 'STDEVA(Data!A1:C2)', v: -1 },
        ],
      ]);
      XLSX.utils.book_append_sheet(wb, report, 'Report');
      await post('document:open-buffer', {
        fileName: 'stdeva.xlsx',
        buffer: XLSX.write(wb, { bookType: 'xlsx', type: 'array', sheetStubs: true, cellStyles: true }),
        readonly: false,
      });
    });
    await waitForEditorReady(page);
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    const result = await page.evaluate(async () => {
      const saved = await post('document:save', {});
      const { Data, Report } = XLSX.read(await saved.file.arrayBuffer(), { type: 'array' }).Sheets;
      return [Data.A1.v, Data.D1.v, Data.D2.v, Data.D3.v, Report.A1.v, Report.B1.v, Data.D4.w];
    });
    expect(result[0]).toBe(2);
    expect(result[1]).toBeCloseTo(Math.SQRT2, 10);
    expect(result[2]).toBeCloseTo(Math.SQRT2, 10);
    expect(result[3]).toBeCloseTo(2, 10);
    expect(result[4]).toBeCloseTo(Math.SQRT2, 10);
    expect(result[5]).toBeCloseTo(Math.SQRT2, 10);
    expect(result[6]).toBe('#DIV/0!');
  });

  test('HTML paste preserves adjacent rowspans and empty continuation rows in XLSX', async ({ page, l0 }) => {
    await page.evaluate(async () => {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[1]]), 'Data');
      await post('document:open-buffer', {
        fileName: 'merged.xlsx',
        buffer: XLSX.write(book, { bookType: 'xlsx', type: 'array' }),
        readonly: false,
      });
    });
    await waitForEditorReady(page);
    const frame = page.frames().find((item) => item.url().includes('/spreadsheeteditor/'))!;
    // The SDK stages HTML in a script-disabled iframe. Chrome blocks the
    // test harness's init scripts there, as intended for clipboard data.
    l0.allowConsole(
      /^Blocked script execution in '[^']*\/spreadsheeteditor\/main\/index\.html[^']*' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/,
    );
    await frame.evaluate(() => {
      // Both whitespace-only and empty rows can be covered by the cells above.
      const row = (values: number[]) =>
        '<tr>' +
        values.map((n) => `<td rowspan="2" colspan="3" style="width:90px;border:1px solid black">${n}</td>`).join('') +
        '</tr>';
      const data = new DataTransfer();
      data.setData(
        'text/html',
        '<table>' + row([10, 20, 30]) + '<tr>\n</tr>' + row([40, 50, 60]) + '<tr></tr></table>',
      );
      document.activeElement!.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    });
    await frame.waitForFunction(() => {
      const sheet = (window as any).Asc.editor.wb.getWorksheet().model;
      return sheet.getRange2('A1').getValue() === '10';
    });
    const result = await page.evaluate(async () => {
      const { file } = await post('document:save', {});
      const sheet = XLSX.read(await file.arrayBuffer(), { type: 'array' }).Sheets.Data;
      return {
        merges: (sheet['!merges'] || []).map(XLSX.utils.encode_range).sort(),
        values: ['A1', 'D1', 'G1', 'A3', 'D3', 'G3'].map((address) => sheet[address]?.v),
      };
    });
    expect(result.merges).toEqual(['A1:C2', 'A3:C4', 'D1:F2', 'D3:F4', 'G1:I2', 'G3:I4']);
    expect(result.values).toEqual([10, 20, 30, 40, 50, 60]);
  });

  test('opens a multi-sheet workbook from a buffer and saves it back intact (#113, #31)', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ['alpha', 1],
          ['beta', 2],
        ]),
        'First',
      );
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['gamma', 3]]), 'Second');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['delta', 4]]), 'Third');
      const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

      await post('document:open-buffer', {
        fileName: 'multi-sheet.xlsx',
        buffer: new Uint8Array(data).buffer,
        readonly: false,
      });
      const saved = await post('document:save', {});

      const parsed = XLSX.read(new Uint8Array(await saved.file.arrayBuffer()), { type: 'array' });
      const sheets: Record<string, string> = {};
      for (const name of parsed.SheetNames) {
        sheets[name] = XLSX.utils.sheet_to_csv(parsed.Sheets[name]).trim();
      }
      return { fileName: saved.file.name as string, sheets };
    });

    expect(result.fileName).toBe('multi-sheet.xlsx');
    expect(Object.keys(result.sheets)).toEqual(['First', 'Second', 'Third']);
    expect(result.sheets['First']).toBe('alpha,1\nbeta,2');
    expect(result.sheets['Second']).toBe('gamma,3');
    expect(result.sheets['Third']).toBe('delta,4');
  });

  test('exports a spreadsheet as PDF through the canvas render pipeline (#28)', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['pdf export test', 42]]), 'Sheet1');
      const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

      await post('document:open-buffer', {
        fileName: 'pdf-source.xlsx',
        buffer: new Uint8Array(data).buffer,
        readonly: false,
      });
      const saved = await post('document:save', { targetExt: 'PDF' });

      const bytes = new Uint8Array(await saved.file.arrayBuffer());
      const magic = new TextDecoder().decode(bytes.slice(0, 5));
      return { fileName: saved.file.name as string, size: bytes.byteLength, magic };
    });

    expect(result.fileName).toBe('pdf-source.pdf');
    expect(result.magic).toBe('%PDF-');
    expect(result.size).toBeGreaterThan(500);
  });

  test('opens a CSV and saves it back as CSV with the data intact (#13, #33)', async ({ page }) => {
    const original = 'name,score\nalice,90\nbob,85';
    const result = await page.evaluate(async (csvText) => {
      await post('document:open-buffer', {
        fileName: 'roundtrip.csv',
        buffer: new TextEncoder().encode(csvText).buffer,
        mimeType: 'text/csv',
        readonly: false,
      });
      const saved = await post('document:save', { targetExt: 'CSV' });
      return { fileName: saved.file.name as string, type: saved.file.type as string, text: await saved.file.text() };
    }, original);

    expect(result.fileName).toBe('roundtrip.csv');
    expect(result.type).toBe('text/csv');
    expect(result.text.trim()).toBe(original);
  });

  test('readonly open reports readonly state and still allows export (#25, #87, #307)', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['view only']]), 'Sheet1');
      const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

      const opened = await post('document:open-buffer', {
        fileName: 'readonly.xlsx',
        buffer: new Uint8Array(data).buffer,
        readonly: true,
      });
      const state = await post('document:get-state', {});
      // Read-only blocks editing, not exporting (#307).
      const saved = await post('document:save', {});
      const parsed = XLSX.read(new Uint8Array(await saved.file.arrayBuffer()), { type: 'array' });
      const text = XLSX.utils.sheet_to_csv(parsed.Sheets[parsed.SheetNames[0]]).trim();
      return { opened, state, savedName: saved.file.name as string, text };
    });

    expect(result.opened.readonly).toBe(true);
    expect(result.state).toEqual({ readonly: true, hasDocument: true, dirty: false });
    expect(result.savedName).toBe('readonly.xlsx');
    expect(result.text).toBe('view only');
  });

  test('runtime readonly toggle locks and unlocks the live editor without a rebuild', async ({ page }) => {
    const result = await page.evaluate(async () => {
      // Read the restriction value off the live SDK instance inside the
      // (same-origin, nested) editor iframe: 0 = none, 128 = view. This
      // asserts the lock actually reached the editor, not just the
      // embed-api readonly flag.
      const readRestriction = (): number | null => {
        type SdkApi = { restrictions?: unknown; asc_setRestriction?: unknown };
        // The vendor build has no asc_getRestriction getter, but the backing
        // `restrictions` property is not name-mangled. Read it off the window
        // rather than returning it from the walk: 0 is a real restriction.
        const visit = (): number | null => {
          const win = window.__ooFrames.find((w) => {
            const scope = w as unknown as { Asc?: { editor?: SdkApi }; editor?: SdkApi };
            const api = scope.Asc?.editor || scope.editor;
            return typeof api?.asc_setRestriction === 'function' && typeof api.restrictions === 'number';
          }) as unknown as { Asc?: { editor?: SdkApi }; editor?: SdkApi } | null;
          const api = win?.Asc?.editor || win?.editor;
          return api ? (api.restrictions as number) : null;
        };
        return visit();
      };
      const waitForRestriction = async (expected: number, timeoutMs = 30_000) => {
        const start = Date.now();
        while (readRestriction() !== expected) {
          if (Date.now() - start > timeoutMs) {
            throw new Error(`restriction did not become ${expected}, got ${readRestriction()}`);
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      };

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['toggle', 1]]), 'Sheet1');
      const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

      await post('document:open-buffer', {
        fileName: 'toggle.xlsx',
        buffer: new Uint8Array(data).buffer,
        readonly: false,
      });
      await waitForRestriction(0);

      await post('document:set-readonly', { readonly: true });
      await waitForRestriction(128);
      // Export still works while locked (#307).
      const lockedSaved = await post('document:save', {});

      await post('document:set-readonly', { readonly: false });
      await waitForRestriction(0);
      const saved = await post('document:save', {});
      const parsed = XLSX.read(new Uint8Array(await saved.file.arrayBuffer()), { type: 'array' });
      const text = XLSX.utils.sheet_to_csv(parsed.Sheets[parsed.SheetNames[0]]).trim();

      return {
        lockedSavedName: lockedSaved.file.name as string,
        lockedSize: lockedSaved.file.size as number,
        savedFileName: saved.file.name as string,
        text,
      };
    });

    expect(result.lockedSavedName).toBe('toggle.xlsx');
    expect(result.lockedSize).toBeGreaterThan(0);
    expect(result.savedFileName).toBe('toggle.xlsx');
    expect(result.text).toBe('toggle,1');
  });

  test('opens a docx from a buffer and saves it back as docx (#113)', async ({ page }) => {
    const result = await page.evaluate(async () => {
      // Hand-build a minimal OOXML docx (stored zip, no compression) so no
      // binary fixture needs to live in the repo. Mirrors the shape that
      // triggered #113: document:open-buffer with real docx bytes.
      const crcTable = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
          let c = n;
          for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
          table[n] = c >>> 0;
        }
        return table;
      })();
      const crc32 = (bytes: Uint8Array) => {
        let c = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const encoder = new TextEncoder();
      const makeZip = (entries: Array<{ name: string; text: string }>) => {
        const chunks: number[] = [];
        const central: number[] = [];
        const pushU16 = (arr: number[], v: number) => arr.push(v & 0xff, (v >> 8) & 0xff);
        const pushU32 = (arr: number[], v: number) =>
          arr.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
        for (const { name, text } of entries) {
          const nameBytes = encoder.encode(name);
          const data = encoder.encode(text);
          const crc = crc32(data);
          const offset = chunks.length;
          pushU32(chunks, 0x04034b50);
          pushU16(chunks, 20); // version needed
          pushU16(chunks, 0); // flags
          pushU16(chunks, 0); // method: stored
          pushU32(chunks, 0); // dos time+date
          pushU32(chunks, crc);
          pushU32(chunks, data.length);
          pushU32(chunks, data.length);
          pushU16(chunks, nameBytes.length);
          pushU16(chunks, 0); // extra length
          chunks.push(...nameBytes, ...data);

          pushU32(central, 0x02014b50);
          pushU16(central, 20); // version made by
          pushU16(central, 20);
          pushU16(central, 0);
          pushU16(central, 0);
          pushU32(central, 0);
          pushU32(central, crc);
          pushU32(central, data.length);
          pushU32(central, data.length);
          pushU16(central, nameBytes.length);
          pushU16(central, 0);
          pushU16(central, 0); // comment length
          pushU16(central, 0); // disk number
          pushU16(central, 0); // internal attrs
          pushU32(central, 0); // external attrs
          pushU32(central, offset);
          central.push(...nameBytes);
        }
        const centralOffset = chunks.length;
        chunks.push(...central);
        pushU32(chunks, 0x06054b50);
        pushU16(chunks, 0);
        pushU16(chunks, 0);
        pushU16(chunks, entries.length);
        pushU16(chunks, entries.length);
        pushU32(chunks, central.length);
        pushU32(chunks, centralOffset);
        pushU16(chunks, 0);
        return new Uint8Array(chunks);
      };

      const docx = makeZip([
        {
          name: '[Content_Types].xml',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
            '</Types>',
        },
        {
          name: '_rels/.rels',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
            '</Relationships>',
        },
        {
          name: 'word/document.xml',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
            '<w:body><w:p><w:r><w:t>hello from e2e</w:t></w:r></w:p></w:body></w:document>',
        },
      ]);

      const opened = await post('document:open-buffer', {
        fileName: 'buffer-open.docx',
        buffer: docx.buffer,
        readonly: false,
      });
      const state = await post('document:get-state', {});
      const saved = await post('document:save', { targetExt: 'DOCX' });
      const bytes = new Uint8Array(await saved.file.arrayBuffer());
      return {
        opened,
        state,
        savedFileName: saved.file.name as string,
        magic: Array.from(bytes.slice(0, 4)),
        size: bytes.byteLength,
      };
    });

    expect(result.opened.readonly).toBe(false);
    expect(result.state).toEqual({ readonly: false, hasDocument: true, dirty: false });
    expect(result.savedFileName).toBe('buffer-open.docx');
    expect(result.magic).toEqual([0x50, 0x4b, 0x03, 0x04]); // PK zip container
    expect(result.size).toBeGreaterThan(500);
  });

  test('saves a docx after inserting an image by URL, with the image bytes in the output', async ({ page }) => {
    // Guards the serverless image pipeline (prepareEditorIframe patch 4).
    // Without it the SDK serializes the raw external URL into the DOCY and
    // x2t.wasm blocks the main thread forever (the save never returns and
    // the whole tab freezes) -- see
    // docs/explorations/2026-08-15-image-save-hang-and-verification-gap.md.
    const result = await page.evaluate(async () => {
      const crcTable = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
          let c = n;
          for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
          t[n] = c >>> 0;
        }
        return t;
      })();
      const crc32 = (b: Uint8Array) => {
        let c = 0xffffffff;
        for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const enc = new TextEncoder();
      const makeZip = (entries: Array<{ name: string; text: string }>) => {
        const ch: number[] = [];
        const cen: number[] = [];
        const u16 = (a: number[], v: number) => a.push(v & 0xff, (v >> 8) & 0xff);
        const u32 = (a: number[], v: number) => a.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
        for (const { name, text } of entries) {
          const nb = enc.encode(name);
          const d = enc.encode(text);
          const crc = crc32(d);
          const off = ch.length;
          u32(ch, 0x04034b50);
          u16(ch, 20);
          u16(ch, 0);
          u16(ch, 0);
          u32(ch, 0);
          u32(ch, crc);
          u32(ch, d.length);
          u32(ch, d.length);
          u16(ch, nb.length);
          u16(ch, 0);
          ch.push(...nb, ...d);
          u32(cen, 0x02014b50);
          u16(cen, 20);
          u16(cen, 20);
          u16(cen, 0);
          u16(cen, 0);
          u32(cen, 0);
          u32(cen, crc);
          u32(cen, d.length);
          u32(cen, d.length);
          u16(cen, nb.length);
          u16(cen, 0);
          u16(cen, 0);
          u16(cen, 0);
          u16(cen, 0);
          u32(cen, 0);
          u32(cen, off);
          cen.push(...nb);
        }
        const co = ch.length;
        ch.push(...cen);
        u32(ch, 0x06054b50);
        u16(ch, 0);
        u16(ch, 0);
        u16(ch, entries.length);
        u16(ch, entries.length);
        u32(ch, cen.length);
        u32(ch, co);
        u16(ch, 0);
        return new Uint8Array(ch);
      };
      const docx = makeZip([
        {
          name: '[Content_Types].xml',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
            '</Types>',
        },
        {
          name: '_rels/.rels',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
            '</Relationships>',
        },
        {
          name: 'word/document.xml',
          text:
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
            '<w:body><w:p><w:r><w:t>image save</w:t></w:r></w:p></w:body></w:document>',
        },
      ]);
      await post('document:open-buffer', { fileName: 'imgsave.docx', buffer: docx.buffer, readonly: false });

      // Locate the editor API and insert an image by URL (the flow that
      // used to freeze the tab on save).
      const findApi = (): any => {
        const visit = (): any => {
          const win = window.__ooFrames.find((w) => {
            const api = (w as any).Asc?.editor || (w as any).editor;
            return typeof api?.AddImageUrlAction === 'function';
          }) as any;
          return win ? win.Asc?.editor || win.editor : null;
        };
        return visit();
      };
      const start = Date.now();
      let api = findApi();
      while ((!api || !api.isDocumentLoadComplete) && Date.now() - start < 60_000) {
        await new Promise((r) => setTimeout(r, 500));
        api = api || findApi();
      }
      api.AddImageUrlAction(`${location.origin}/icons/document-192.png`);
      await new Promise((r) => setTimeout(r, 6000));

      const saved = await Promise.race([
        post('document:save', { targetExt: 'DOCX' }),
        new Promise<never>((_, rej) =>
          setTimeout(
            () => rej(new Error('image save timed out (the historical symptom was a permanent hang)')),
            60_000,
          ),
        ),
      ]);
      const bytes = new Uint8Array(await (saved as any).file.arrayBuffer());
      const dec = new TextDecoder();
      const mediaEntries: Array<{ name: string; size: number }> = [];
      for (let i = 0; i < bytes.length - 4; i++) {
        if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x01 && bytes[i + 3] === 0x02) {
          const nameLen = bytes[i + 28] | (bytes[i + 29] << 8);
          const size = bytes[i + 24] | (bytes[i + 25] << 8) | (bytes[i + 26] << 16) | (bytes[i + 27] << 24);
          const name = dec.decode(bytes.slice(i + 46, i + 46 + nameLen));
          if (/media\//i.test(name)) mediaEntries.push({ name, size });
        }
      }
      return {
        savedName: (saved as any).file.name as string,
        isZip: bytes[0] === 0x50 && bytes[1] === 0x4b,
        mediaEntries,
      };
    });

    expect(result.isZip).toBe(true);
    expect(result.savedName).toBe('imgsave.docx');
    expect(result.mediaEntries.length).toBeGreaterThan(0);
    expect(result.mediaEntries[0].size).toBeGreaterThan(100);
  });

  test('a keyboard edit lights the toolbar Save button and Ctrl+S produces the file stream', async ({ page }) => {
    // Guards the serverless save semantics (prepareEditorIframe patch 5).
    // Without them the SDK's coauthoring autosave loop "commits" every edit
    // to a nonexistent server within 2s, isDocumentCanSave flips back to
    // false, and the Save button + Ctrl+S stay permanently disabled -- the
    // user simply cannot save (the "why is Save always grey" report).
    const result = await page.evaluate(async () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['save', 'button']]), 'Sheet1');
      const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      await post('document:open-buffer', {
        fileName: 'savebtn.xlsx',
        buffer: new Uint8Array(data).buffer,
        readonly: false,
      });

      const findEditorWin = (): any => {
        const visit = (): any =>
          window.__ooFrames.find((w) => {
            const api = (w as any).Asc?.editor;
            return api && 'isDocumentLoadComplete' in api;
          });
        return visit();
      };
      const start = Date.now();
      let ed = findEditorWin();
      while ((!ed || !ed.Asc.editor.isDocumentLoadComplete) && Date.now() - start < 60_000) {
        await new Promise((r) => setTimeout(r, 500));
        ed = ed || findEditorWin();
      }
      const api = ed.Asc.editor;
      const btn = ed.document.querySelector('#id-toolbar-btn-save') as HTMLElement;
      const initiallyDisabled = btn.classList.contains('disabled');

      // Raw export bytes return only to the editor's immediate host.
      (window as any).__stream = null;
      for (const w of [ed.parent]) {
        w.addEventListener('message', (e: MessageEvent) => {
          const d = e.data;
          if (
            d &&
            d.type === 'onlyoffice-file-stream' &&
            Object.prototype.toString.call(d.buffer) === '[object ArrayBuffer]'
          ) {
            (window as any).__stream = { bytes: d.buffer.byteLength };
          }
        });
      }
      (ed.document.getElementById('area_id') as HTMLElement | null)?.focus();
      return { initiallyDisabled, focused: ed.document.activeElement?.id, gap: api.autoSaveGap };
    });
    expect(result.initiallyDisabled).toBe(true);
    expect(result.gap).toBe(0);

    // Real trusted keyboard input into a cell, then wait past the old
    // autosave gap (2s) to prove the enabled state sticks.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('QA');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3500);

    const afterEdit = await page.evaluate(() => {
      const visit = (): any =>
        window.__ooFrames.find((w) => {
          const api = (w as any).Asc?.editor;
          return api && 'isDocumentLoadComplete' in api;
        });
      const ed = visit();
      return {
        canSave: ed.Asc.editor.isDocumentCanSave,
        btnDisabled: (ed.document.querySelector('#id-toolbar-btn-save') as HTMLElement).classList.contains('disabled'),
      };
    });
    expect(afterEdit.canSave, 'isDocumentCanSave should stay true after an edit').toBe(true);
    expect(afterEdit.btnDisabled, 'toolbar Save button should be enabled after an edit').toBe(false);

    // Trigger the save the way the toolbar/shortcut does (asc_Save with no
    // autosave flag), inside the editor frame; the patched path routes it
    // to asc_DownloadAs and the file stream must appear.
    await page.evaluate(() => {
      const visit = (): any =>
        window.__ooFrames.find((w) => {
          const api = (w as any).Asc?.editor;
          return api && 'isDocumentLoadComplete' in api;
        });
      visit().Asc.editor.asc_Save();
    });
    await expect.poll(() => page.evaluate(() => (window as any).__stream), { timeout: 60_000 }).toBeTruthy();
    const stream = await page.evaluate(() => (window as any).__stream);
    expect(stream.bytes).toBeGreaterThan(500);
  });

  test('a failed chart-editor entry does not disable saving for the session (long-action counter leak)', async ({
    page,
    l0,
  }) => {
    // Guards prepareEditorIframe patch 6. asc_editChartInFrameEditor with no
    // chart under the selection increments the SDK long-action counter and
    // then throws before releasing it; isLongAction() stays true and every
    // later asc_DownloadAs is silently dropped -- the document can never be
    // saved again. Found by the api-surface sweep, reachable from the UI
    // (chart context menu / double-click) in real decks.
    l0.allowConsole(/long-action counter restored|isExternal/);
    await page.evaluate(
      async ({ b64 }) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        await post('document:open-buffer', { fileName: 'chart-entry.pptx', buffer: arr.buffer, readonly: false });
      },
      { b64: toBase64(buildPptx('long action')) },
    );
    const ready = await waitForEditorReady(page);
    expect(ready.kind).toBe('slide');

    const state = await page.evaluate(() => {
      const visit = (): any =>
        (window.__ooFrames.find((w) => typeof (w as any).Asc?.editor?.asc_registerCallback === 'function') as any)?.Asc
          .editor ?? null;
      const api = visit();
      const before = api.isLongAction();
      // Vendor throws here (no chart selected); the guard must swallow it
      // AND restore the counter.
      api.asc_editChartInFrameEditor();
      return { before, after: api.isLongAction() };
    });
    expect(state.before).toBe(false);
    expect(state.after, 'isLongAction must not stay true after a failed chart-editor entry').toBe(false);

    const saved = await saveAndCapture(page, SAVE_FORMAT_CODE.pptx, 60_000);
    expect(saved.isZip).toBe(true);
    expect(saved.bytes).toBeGreaterThan(500);
  });

  test('select-all then chart series settings neither hangs the sheet nor breaks saving (whole-sheet series guard)', async ({
    page,
    l0,
  }) => {
    // Guards prepareEditorIframe patch 7. After Ctrl+A the selection is the
    // full 1048576 x 16384 grid; asc_GetSeriesSettings (what the insert-
    // chart dialog calls) built series over every cell, pinning the main
    // thread until "Array buffer allocation failed" killed the renderer or
    // at least every later save. Found by the api-surface sweep with the
    // minimal repro asc_EditSelectAll -> asc_GetSeriesSettings.
    l0.allowConsole(/series-settings guard/);
    await page.evaluate(
      async ({ b64 }) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        await post('document:open-buffer', { fileName: 'series-guard.xlsx', buffer: arr.buffer, readonly: false });
      },
      { b64: toBase64(buildXlsx()) },
    );
    const ready = await waitForEditorReady(page);
    expect(ready.kind).toBe('cell');

    const probe = await page.evaluate(() => {
      const visit = (): any =>
        (window.__ooFrames.find((w) => typeof (w as any).Asc?.editor?.asc_registerCallback === 'function') as any)?.Asc
          .editor ?? null;
      const api = visit();
      api.asc_EditSelectAll();
      const t0 = Date.now();
      const settings = api.asc_GetSeriesSettings();
      const ms = Date.now() - t0;
      const sel = api.wb.getWorksheet().model.selectionRange.getLast();
      return { ms, gotSettings: !!settings, selectionStillWholeSheet: sel.r2 >= 1048575 && sel.c2 >= 16383 };
    });
    expect(probe.gotSettings).toBe(true);
    // Unguarded this never returns; anything under a few seconds proves the clamp ran.
    expect(probe.ms).toBeLessThan(5000);
    expect(probe.selectionStillWholeSheet, 'the user selection must be restored after the call').toBe(true);

    const saved = await saveAndCapture(page, SAVE_FORMAT_CODE.xlsx, 60_000);
    expect(saved.isZip).toBe(true);
  });

  test('document fonts are requested in parallel and the default-font preload is off (font-load acceleration)', async ({
    page,
    l0,
  }) => {
    // Guards prepareEditorIframe patch 8. The vendor loads document fonts
    // one family at a time; on a cold CDN path a CJK deck's 30 families
    // took minutes and the user saw "Loading presentation" forever. With
    // the guard, every queued face is requested at once and the 3.2 MB
    // Arial/Symbol/Wingdings/Courier/Times "just in case" preload is
    // skipped (the runtime path still fetches any of them on first use).
    l0.allowConsole(/font prefetch|font-load acceleration/);
    await page.evaluate(
      async ({ b64 }) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        await post('document:open-buffer', { fileName: 'font-accel.pptx', buffer: arr.buffer, readonly: false });
      },
      { b64: toBase64(buildPptx('font acceleration')) },
    );
    const ready = await waitForEditorReady(page);
    expect(ready.kind).toBe('slide');

    const stats = await page.evaluate(() => {
      const visit = (): any => {
        const win = window.__ooFrames.find(
          (w) => typeof (w as any).Asc?.editor?.asc_registerCallback === 'function',
        ) as any;
        return win ? { api: win.Asc.editor, win } : null;
      };
      const { api, win } = visit();
      const fonts = (win.performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((e) =>
        /\/fonts\/\d{3}$/.test(e.name),
      );
      const starts = fonts.map((e) => e.startTime).sort((a, b) => a - b);
      // Family names of what was loaded (via the fontFiles -> AllFonts map is
      // indirect; assert on the loader flags instead).
      return {
        accelerated: !!win.__ooFontLoadAccelerated,
        defaultPreload: api.IsNeedDefaultFonts(),
        fontCount: fonts.length,
        // Time between the first and last font request being *started*: with
        // the serial vendor path this grows with the number of families; with
        // the guard everything is dispatched within a few frames.
        dispatchSpreadMs: starts.length ? Math.round(starts[starts.length - 1] - starts[0]) : 0,
      };
    });
    expect(stats.accelerated).toBe(true);
    expect(stats.defaultPreload).toBe(false);
    expect(stats.fontCount).toBeGreaterThan(0);
    // The synthetic deck references only the theme font(s); the vendor path
    // alone would still serialize them. Generous bound: everything requested
    // inside 1.5s regardless of family count.
    expect(stats.dispatchSpreadMs).toBeLessThan(1500);
  });

  test('open-time NeedStyles is clamped from Document_CreateFontMap (font-load 15c)', async ({ page, l0 }) => {
    // Without the clamp, CheckFontNeeds builds CFont(name) so NeedStyles is
    // always 15 and every face file of every family is queued. Reverse: disable
    // installNeedStylesClamp / LoadDocumentFonts rewrite in font-loading.ts and
    // this asserts __ooFontNeedStylesClamped false or Arial stays at 15.
    l0.allowConsole(/font prefetch|font-load acceleration|NeedStyles clamp/);
    const body =
      '<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>' +
      '<w:b/></w:rPr><w:t>Bold Arial</w:t></w:r></w:p>' +
      '<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>' +
      '</w:rPr><w:t>Regular Arial</w:t></w:r></w:p>';
    await page.evaluate(
      async ({ b64 }) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        await post('document:open-buffer', { fileName: 'need-styles.docx', buffer: arr.buffer, readonly: false });
      },
      { b64: toBase64(buildDocx('need styles', body)) },
    );
    const ready = await waitForEditorReady(page);
    expect(ready.kind).toBe('word');

    const stats = await page.evaluate(() => {
      const win = window.__ooFrames.editor() as any;
      if (!win) return { clamped: false, hooked: false, arial: null as number | null };
      const infos: Array<{ Name?: string; NeedStyles?: number }> = win.AscFonts?.g_font_infos || [];
      const arial = infos.find((info) => info?.Name === 'Arial');
      return {
        clamped: !!win.__ooFontNeedStylesClamped,
        hooked: !!win.__ooFontNeedStylesHooked,
        arial: typeof arial?.NeedStyles === 'number' ? arial.NeedStyles : null,
      };
    });
    expect(stats.hooked).toBe(true);
    expect(stats.clamped).toBe(true);
    // CreateFontMap saw Regular + Bold; clamp also keeps Italic for chrome.
    // Regular (1) | Italic (2) | Bold (4) = 7; must not stay at all-faces 15.
    expect(stats.arial).not.toBeNull();
    expect(stats.arial! & 1).toBe(1);
    expect(stats.arial! & 2).toBe(2);
    expect(stats.arial! & 4).toBe(4);
    expect(stats.arial).toBe(7);
  });

  test('opens a PDF through the vendor pdf editor', async ({ page }) => {
    await page.evaluate(async () => {
      // Build a minimal but structurally valid single-page PDF, computing the
      // xref offsets for real so strict parsers accept it.
      const head = '%PDF-1.4\n';
      const objects = [
        '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n',
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n',
      ];
      let body = head;
      const offsets: number[] = [];
      for (const obj of objects) {
        offsets.push(body.length);
        body += obj;
      }
      const xrefOffset = body.length;
      const pad = (n: number) => String(n).padStart(10, '0');
      body +=
        `xref\n0 4\n0000000000 65535 f \n` +
        offsets.map((o) => `${pad(o)} 00000 n \n`).join('') +
        `trailer<</Size 4/Root 1 0 R>>\nstartxref\n${xrefOffset}\n%%EOF`;
      const pdf = new TextEncoder().encode(body);

      await post('document:open-buffer', {
        fileName: 'mini.pdf',
        buffer: pdf.buffer,
        readonly: false,
      });
    });

    // The api layer routes fileType pdf to the pdfeditor app: assert the
    // editor iframe actually mounted it (not a silent fallback to word).
    await expect
      .poll(() => page.frames().some((frame) => frame.url().includes('/pdfeditor/')), { timeout: 30_000 })
      .toBe(true);

    const state = await page.evaluate(async () => post('document:get-state', {}));
    expect(state).toEqual({ readonly: false, hasDocument: true, dirty: false });
  });
});
