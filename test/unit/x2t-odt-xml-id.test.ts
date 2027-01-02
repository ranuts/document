// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');

/** Build a minimal uncompressed ZIP archive (stored method 0) in memory. */
function buildStoredZip(entries: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, part) => n + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(entries).length, true);
  end.setUint16(10, Object.keys(entries).length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const total = all.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of all) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

describe('x2t.wasm ODT xml:id regression (#384)', () => {
  it('converts an ODT containing xml:id attributes without indirect call signature mismatch', async () => {
    const wasmBinary = brotliDecompressSync(readFileSync(resolve(ROOT, 'public/sdkjs/common/wasm/x2t/x2t.wasm.br')));
    const jsCode = readFileSync(resolve(ROOT, 'public/sdkjs/common/wasm/x2t/x2t.js'), 'utf8');

    const odtBytes = buildStoredZip({
      mimetype: 'application/vnd.oasis.opendocument.text',
      'META-INF/manifest.xml':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
        '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>' +
        '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
        '</manifest:manifest>',
      'content.xml':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">' +
        '<office:body><office:text>' +
        '<text:p xml:id="p1">Paragraph with xml:id</text:p>' +
        '<text:list xml:id="list1"><text:list-item><text:p xml:id="li1">List item</text:p></text:list-item></text:list>' +
        '</office:text></office:body></office:document-content>',
    });

    const outcome = await new Promise<{ rc: number; outSize: number }>((resolvePromise, rejectPromise) => {
      const sandbox: Record<string, unknown> = {
        console: { log() {}, warn() {}, error() {} },
        TextDecoder,
        TextEncoder,
        WebAssembly,
        Uint8Array,
        Int8Array,
        Uint16Array,
        Int16Array,
        Uint32Array,
        Int32Array,
        Float32Array,
        Float64Array,
        BigInt64Array,
        BigUint64Array,
        ArrayBuffer,
        DataView,
        Math,
        Date,
        performance,
        setTimeout,
        clearTimeout,
        URL,
        Blob,
        crypto,
        process: undefined,
        Module: {
          wasmBinary,
          onAbort(what: unknown) {
            rejectPromise(new Error(`x2t aborted: ${String(what)}`));
          },
          printErr() {},
          onRuntimeInitialized() {
            try {
              const mod = sandbox.Module as {
                FS: {
                  mkdir(p: string): void;
                  writeFile(p: string, data: Uint8Array | string): void;
                  analyzePath(p: string): { exists: boolean };
                  stat(p: string): { size: number };
                };
                ccall(name: string, ret: string, argTypes: string[], args: string[]): number;
              };
              mod.FS.mkdir('/working');
              mod.FS.mkdir('/working/media');
              mod.FS.writeFile('/working/in.odt', odtBytes);
              mod.FS.writeFile(
                '/working/params.xml',
                '<?xml version="1.0" encoding="utf-8"?>' +
                  '<TaskQueueDataConvert>' +
                  '<m_sFileFrom>/working/in.odt</m_sFileFrom>' +
                  '<m_sThemeDir>/working/themes</m_sThemeDir>' +
                  '<m_sFileTo>/working/out.bin</m_sFileTo>' +
                  '<m_bIsNoBase64>false</m_bIsNoBase64>' +
                  '</TaskQueueDataConvert>',
              );
              const rc = mod.ccall('main1', 'number', ['string'], ['/working/params.xml']);
              const outSize = mod.FS.analyzePath('/working/out.bin').exists ? mod.FS.stat('/working/out.bin').size : 0;
              resolvePromise({ rc, outSize });
            } catch (error) {
              rejectPromise(error instanceof Error ? error : new Error(String(error)));
            }
          },
        },
      };
      sandbox.self = sandbox;
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      vm.runInNewContext(jsCode, sandbox, { filename: 'x2t.js' });
    });

    expect(outcome.rc).toBe(0);
    expect(outcome.outSize).toBeGreaterThan(0);
  }, 30_000);
});
