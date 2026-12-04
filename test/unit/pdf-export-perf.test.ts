import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_TERMINATE_MS } from '../../lib/onlyoffice/guards/x2t-worker';
import { SAVE_PDF_TIMEOUT_MS, SAVE_REQUEST_TIMEOUT_MS, saveRequestTimeoutMs } from '../../lib/onlyoffice/save-stream';

const HELPER = resolve(__dirname, '../../public/sdkjs/common/wasm/x2t/x2t_helper.js');

describe('saveRequestTimeoutMs', () => {
  it('keeps the ordinary 180 s budget for non-PDF targets', () => {
    expect(saveRequestTimeoutMs('DOCX')).toBe(SAVE_REQUEST_TIMEOUT_MS);
    expect(saveRequestTimeoutMs('XLSX', 50_000_000)).toBe(SAVE_REQUEST_TIMEOUT_MS);
  });

  it('floors PDF/PDFA at 180 s for small or non-finite sources', () => {
    expect(saveRequestTimeoutMs('PDF', 0)).toBe(SAVE_REQUEST_TIMEOUT_MS);
    expect(saveRequestTimeoutMs('pdfa', 1024)).toBe(SAVE_REQUEST_TIMEOUT_MS);
    expect(saveRequestTimeoutMs('PDF', Number.NaN)).toBe(SAVE_REQUEST_TIMEOUT_MS);
  });

  it('scales PDF with source size and caps at SAVE_PDF_TIMEOUT_MS', () => {
    // 10 MB → 10*1024 KB * 50 ms = 512_000 ms
    expect(saveRequestTimeoutMs('PDF', 10 * 1024 * 1024)).toBe(512_000);
    // Far past the ceiling
    expect(saveRequestTimeoutMs('PDFA', 100 * 1024 * 1024)).toBe(SAVE_PDF_TIMEOUT_MS);
  });
});

describe('x2t worker idle window', () => {
  it('keeps the worker for 90 s so open→PDF can reuse warm fonts', () => {
    expect(IDLE_TERMINATE_MS).toBe(90_000);
  });
});

describe('x2t_helper PDF params and font FS reuse', () => {
  afterEach(() => {
    delete (window as unknown as { AscCommon?: unknown }).AscCommon;
    vi.unstubAllGlobals();
  });

  it('sets m_bIsPDFA only when formatTo === 521, not for ordinary PDF', () => {
    const src = readFileSync(HELPER, 'utf8');
    expect(src).toContain('formatTo === 521');
    expect(src).toContain("targetLower === '.pdfa' ? 521 : PDF_OUTPUT_FORMAT");
    // The old unconditional concat must not come back.
    expect(src).not.toMatch(/PDF_OUTPUT_FORMAT \+ '<\/m_nFormatTo>\\n' \+\s*'<m_bIsPDFA>true<\/m_bIsPDFA>\\n'/);
  });

  it('skips fetch when the font is already in the warm worker FS', async () => {
    const w = window as unknown as {
      AscCommon?: {
        x2t: {
          x2tModule: unknown;
          setFontSources: (sources: unknown[]) => void;
          fetchFonts: () => Promise<void>;
          _fontAlreadyInFs: (fileName: string) => boolean;
        };
      };
    };
    delete w.AscCommon;
    new Function(readFileSync(HELPER, 'utf8'))();

    const written: string[] = [];
    w.AscCommon!.x2t.x2tModule = {
      FS: {
        stat(path: string) {
          if (path === '/working/fonts/Warm.ttf') return { size: 4096 };
          throw new Error('ENOENT');
        },
        writeFile(path: string) {
          written.push(path);
        },
      },
    };

    const fetchMock = vi.fn(async () => {
      throw new Error('Warm font must not be fetched again');
    });
    vi.stubGlobal('fetch', fetchMock);

    w.AscCommon!.x2t.setFontSources([{ fileName: 'Warm.ttf', url: '/fonts/warm' }]);
    await w.AscCommon!.x2t.fetchFonts();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(written).toEqual([]);
    expect(w.AscCommon!.x2t._fontAlreadyInFs('Warm.ttf')).toBe(true);
    expect(w.AscCommon!.x2t._fontAlreadyInFs('Missing.ttf')).toBe(false);
  });

  it('recognizes .pdfa in getDocumentType so PDF/A export does not throw', () => {
    const w = window as unknown as {
      AscCommon?: { x2t: { getDocumentType: (ext: string) => string } };
    };
    delete w.AscCommon;
    new Function(readFileSync(HELPER, 'utf8'))();
    expect(w.AscCommon!.x2t.getDocumentType('.pdfa')).toBe('pdf');
    expect(w.AscCommon!.x2t.getDocumentType('pdfa')).toBe('pdf');
  });
});
