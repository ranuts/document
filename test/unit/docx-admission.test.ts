import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ZipLimitError, createZip, readZipEntries } from 'ranuts/utils';
import { DocxAdmissionError, validateDocxAdmission } from '@ranuts/converter';

const enc = new TextEncoder();

const minimalDocx = (documentXml: string, extra: Array<{ name: string; data: Uint8Array | string }> = []) =>
  createZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    },
    { name: 'word/document.xml', data: documentXml },
    ...extra,
  ]);

const makePngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
};

describe('validateDocxAdmission', () => {
  it('accepts a normal DOCX including ordinary customXml without DTD (X4c)', async () => {
    const docx = minimalDocx(
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>',
      [
        { name: 'customXml/item1.xml', data: '<?xml version="1.0"?><meta><author>test</author></meta>' },
        { name: 'word/media/logo.png', data: makePngHeader(800, 600) },
      ],
    );

    await expect(validateDocxAdmission(docx)).resolves.toBeUndefined();
  });

  it('rejects encrypted CFB containers (Z6) with a clear error', async () => {
    const cfb = new Uint8Array(512);
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    await expect(validateDocxAdmission(cfb)).rejects.toMatchObject({
      name: 'DocxAdmissionError',
      code: 'encrypted-container',
    });
  });

  it('rejects overlapping ZIP entries (Z1 quoted-overlap bomb)', async () => {
    const docx = new Uint8Array(minimalDocx('<w:document/>', [{ name: 'word/styles.xml', data: '<w:styles/>' }]));
    const entries = readZipEntries(docx);
    new DataView(docx.buffer).setUint32(entries[2]!.centralStart + 42, entries[1]!.localOffset, true);

    await expect(validateDocxAdmission(docx)).rejects.toMatchObject({
      name: 'ZipLimitError',
      code: 'overlapping-entries',
    });
  });

  it('rejects declared-size lies during bounded XML inflation (Z2)', async () => {
    const raw = enc.encode(`<w:document>${' '.repeat(128 * 1024)}</w:document>`);
    const compressed = new Uint8Array(deflateRawSync(raw));
    const nameBytes = enc.encode('word/document.xml');

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, 16, true); // lie: claim 16 bytes
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, 16, true); // lie in central directory too
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, 0, true);
    central.set(nameBytes, 46);

    const cdStart = local.length + compressed.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, cdStart, true);

    const zip = new Uint8Array(cdStart + central.length + eocd.length);
    zip.set(local, 0);
    zip.set(compressed, local.length);
    zip.set(central, cdStart);
    zip.set(eocd, cdStart + central.length);

    await expect(validateDocxAdmission(zip, { maxXmlEntryBytes: 1024 })).rejects.toBeInstanceOf(ZipLimitError);
  });

  it('rejects DTD and ENTITY declarations in XML and SVG parts (B5, X2, I2, Q1, Q3, Q4)', async () => {
    const withDtd = minimalDocx('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/hosts">]><w:document/>');
    await expect(validateDocxAdmission(withDtd)).rejects.toMatchObject({ code: 'dtd-forbidden' });

    const withSvgEntity = minimalDocx('<w:document/>', [
      {
        name: 'word/media/bomb.svg',
        data: '<!DOCTYPE svg [<!ENTITY lol "lol">]><svg xmlns="http://www.w3.org/2000/svg">&lol;</svg>',
      },
    ]);
    await expect(validateDocxAdmission(withSvgEntity)).rejects.toMatchObject({ code: 'dtd-forbidden' });
  });

  it('rejects invalid UTF-8 in XML parts (B10)', async () => {
    const docx = minimalDocx('<w:document/>', [
      { name: 'word/styles.xml', data: new Uint8Array([0x3c, 0xff, 0xfe, 0x3e]) },
    ]);
    await expect(validateDocxAdmission(docx)).rejects.toMatchObject({ code: 'malformed-xml' });
  });

  it('rejects element, attribute, table-row, section, and comment-reference floods (E2-E6, B3, S7-S9)', async () => {
    const elemFlood = minimalDocx(`<w:document>${'<w:p/>'.repeat(100)}</w:document>`);
    await expect(validateDocxAdmission(elemFlood, { maxElements: 50 })).rejects.toMatchObject({
      code: 'element-budget',
    });

    const attrs = Array.from({ length: 50 }, (_, i) => `a${i}="1"`).join(' ');
    const attrFlood = minimalDocx(`<w:document><w:p ${attrs}/></w:document>`);
    await expect(validateDocxAdmission(attrFlood, { maxAttributesPerElement: 20 })).rejects.toMatchObject({
      code: 'attribute-budget',
    });

    const rowFlood = minimalDocx(`<w:document><w:tbl>${'<w:tr/>'.repeat(40)}</w:tbl></w:document>`);
    await expect(validateDocxAdmission(rowFlood, { maxTableRows: 20 })).rejects.toMatchObject({
      code: 'table-row-budget',
    });

    const sectFlood = minimalDocx(`<w:document>${'<w:sectPr/>'.repeat(30)}</w:document>`);
    await expect(validateDocxAdmission(sectFlood, { maxSections: 10 })).rejects.toMatchObject({
      code: 'section-budget',
    });

    const commentFlood = minimalDocx(`<w:document>${'<w:commentReference w:id="0"/>'.repeat(30)}</w:document>`);
    await expect(validateDocxAdmission(commentFlood, { maxCommentRefs: 10 })).rejects.toMatchObject({
      code: 'comment-ref-budget',
    });
  });

  it('rejects absurd (S4) and degenerate (S5) page geometry', async () => {
    const absurd = minimalDocx(
      '<w:document><w:body><w:sectPr><w:pgSz w:w="2147483647" w:h="2147483647"/><w:pgMar w:top="-2147483648"/></w:sectPr></w:body></w:document>',
    );
    await expect(validateDocxAdmission(absurd)).rejects.toMatchObject({ code: 'page-geometry' });

    const zero = minimalDocx(
      '<w:document><w:body><w:sectPr><w:pgSz w:w="0" w:h="0"/><w:pgMar w:top="0"/></w:sectPr></w:body></w:document>',
    );
    await expect(validateDocxAdmission(zero)).rejects.toMatchObject({ code: 'page-geometry' });
  });

  it('rejects PNG image decompression bombs via IHDR dimensions (I1)', async () => {
    const docx = minimalDocx('<w:document/>', [{ name: 'word/media/bomb.png', data: makePngHeader(32768, 32768) }]);
    await expect(validateDocxAdmission(docx)).rejects.toMatchObject({
      name: 'DocxAdmissionError',
      code: 'image-dimensions',
    });
  });

  it('rejects deeply nested altChunk archives (Z4)', async () => {
    const inner2 = minimalDocx('<w:document><w:body><w:p/></w:body></w:document>');
    const inner1 = minimalDocx('<w:document/>', [{ name: 'word/afchunk2.docx', data: inner2 }]);
    const outer = minimalDocx('<w:document/>', [{ name: 'word/afchunk1.docx', data: inner1 }]);

    await expect(validateDocxAdmission(outer)).rejects.toBeInstanceOf(DocxAdmissionError);
    await expect(validateDocxAdmission(outer)).rejects.toMatchObject({ code: 'nested-archive' });
  });

  it('allows external hyperlinks in .rels while rejecting external resource fetches (N1-N4)', async () => {
    const withHyperlink = minimalDocx('<w:document/>', [
      {
        name: 'word/_rels/document.xml.rels',
        data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>',
      },
    ]);
    await expect(validateDocxAdmission(withHyperlink)).resolves.toBeUndefined();

    for (const [part, type, target] of [
      [
        'word/_rels/settings.xml.rels',
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate',
        'http://127.0.0.1:47613/N1/tpl.dotx',
      ],
      [
        'word/_rels/document.xml.rels',
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
        'http://127.0.0.1:47613/N2/img.png',
      ],
      [
        'word/_rels/document.xml.rels',
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships/subDocument',
        'http://127.0.0.1:47613/N4/sub.docx',
      ],
    ] as const) {
      const hostile = minimalDocx('<w:document/>', [
        {
          name: part,
          data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${type}" Target="${target}" TargetMode="External"/></Relationships>`,
        },
      ]);
      await expect(validateDocxAdmission(hostile)).rejects.toMatchObject({
        name: 'DocxAdmissionError',
        code: 'external-reference',
      });
    }
  });
});
