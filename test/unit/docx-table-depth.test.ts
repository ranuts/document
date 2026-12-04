import { describe, expect, it } from 'vitest';
import {
  DOCX_MAX_TABLE_DEPTH,
  DOCX_NUCLEAR_TABLE_DEPTH,
  countDocxTableOpens,
  flattenDocxTablesBeyondDepth,
  measureDocxTableDepth,
} from '@ranuts/converter';

const para = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

/** Nest `depth` tables around `inner` (depth 1 = one table). */
function nestTables(depth: number, inner: string): string {
  let xml = inner;
  for (let i = 0; i < depth; i++) {
    xml = `<w:tbl><w:tr><w:tc>${xml}</w:tc></w:tr></w:tbl>`;
  }
  return xml;
}

describe('docx table depth', () => {
  it('exports a positive depth cap', () => {
    expect(DOCX_MAX_TABLE_DEPTH).toBeGreaterThan(0);
  });

  it('measures nested w:tbl depth', () => {
    expect(measureDocxTableDepth(para('plain'))).toBe(0);
    expect(measureDocxTableDepth(nestTables(1, para('a')))).toBe(1);
    expect(measureDocxTableDepth(nestTables(5, para('a')))).toBe(5);
    expect(measureDocxTableDepth(nestTables(DOCX_MAX_TABLE_DEPTH + 3, para('a')))).toBe(DOCX_MAX_TABLE_DEPTH + 3);
  });

  it('counts table opens', () => {
    expect(countDocxTableOpens(para('x'))).toBe(0);
    expect(countDocxTableOpens(nestTables(3, para('x')))).toBe(3);
  });

  it('returns null when depth is within the cap', () => {
    const xml = nestTables(DOCX_MAX_TABLE_DEPTH, para('ok'));
    expect(flattenDocxTablesBeyondDepth(xml)).toBeNull();
  });

  it('unwraps tables beyond the depth cap into paragraphs', () => {
    const xml = nestTables(DOCX_MAX_TABLE_DEPTH + 2, para('leaf'));
    const flat = flattenDocxTablesBeyondDepth(xml);
    expect(flat).not.toBeNull();
    expect(measureDocxTableDepth(flat!)).toBeLessThanOrEqual(DOCX_MAX_TABLE_DEPTH);
    expect(flat!).toContain('leaf');
    expect(flat!).toContain('<w:p>');
    // Mid-range depth uses careful unwrap, not nuclear — outer tables remain.
    expect(countDocxTableOpens(flat!)).toBeGreaterThan(0);
  });

  it('leaves many shallow sibling tables untouched (no false nuclear)', () => {
    // Reports / catalogs can have hundreds of independent tables at depth 1.
    const many = Array.from({ length: 260 }, (_, i) => nestTables(1, para(`c${i}`))).join('');
    expect(countDocxTableOpens(many)).toBeGreaterThan(256);
    expect(measureDocxTableDepth(many)).toBe(1);
    expect(flattenDocxTablesBeyondDepth(many)).toBeNull();
  });

  it('nuclear-flattens when nesting depth is extreme', () => {
    const xml = nestTables(DOCX_NUCLEAR_TABLE_DEPTH + 1, para('leaf'));
    expect(measureDocxTableDepth(xml)).toBeGreaterThan(DOCX_NUCLEAR_TABLE_DEPTH);
    const flat = flattenDocxTablesBeyondDepth(xml);
    expect(flat).not.toBeNull();
    expect(countDocxTableOpens(flat!)).toBe(0);
    expect(flat!).toContain('leaf');
  });

  it('respects an explicit smaller maxDepth', () => {
    const xml = nestTables(4, para('deep'));
    const flat = flattenDocxTablesBeyondDepth(xml, 2);
    expect(flat).not.toBeNull();
    expect(measureDocxTableDepth(flat!)).toBeLessThanOrEqual(2);
    expect(flat!).toContain('deep');
  });

  it('preserves well-formed XML with self-closing <w:p/>, nested textbox <w:p>, and self-closing <w:tbl/>', () => {
    const textboxPara =
      '<w:p><w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>inside-box</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r></w:p>';
    const cellContent = `<w:p/>${textboxPara}<w:tbl/>${para('after')}`;
    const xml = nestTables(4, cellContent);
    const flat = flattenDocxTablesBeyondDepth(xml, 2);
    expect(flat).not.toBeNull();
    expect(flat!).toContain('<w:p/>');
    expect(flat!).toContain(textboxPara);
    expect(flat!).toContain(para('after'));
    // Must never leak stray cell/row closing tags into extracted paragraphs.
    expect(flat!).not.toContain('<w:p/></w:tc>');
    expect(measureDocxTableDepth(flat!)).toBeLessThanOrEqual(2);
  });
});
