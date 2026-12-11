import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib';
import {
  MEASURE_UNITS,
  type MeasureScale,
  type MeasureUnit,
  type PagePoint,
  angleDegreesPt,
  formatAngleDeg,
  formatAreaPt2,
  formatDistancePt,
  polygonAreaPt2,
  polygonPerimeterPt,
  polylineLengthPt,
} from './geometry';
import type { CompletedMeasurement } from './store';

const RANUTS_NM_PREFIX = 'ranuts-measure-';

interface PdfRgb {
  r: number;
  g: number;
  b: number;
}

const COLORS: Record<CompletedMeasurement['kind'], PdfRgb> = {
  distance: { r: 0.145, g: 0.388, b: 0.922 }, // #2563eb
  area: { r: 0.02, g: 0.588, b: 0.412 }, // #059669
  angle: { r: 0.494, g: 0.133, b: 0.808 }, // #7e22ce
};

function fmtNum(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(3)).toString() : '0';
}

function escapePdfText(text: string): string {
  // Helvetica (WinAnsiEncoding) does not support superscript ² (U+00B2 is 0xB2 in WinAnsi) or ° (0xB0 in WinAnsi).
  // Encode non-ASCII safely as octal escapes so every PDF viewer renders ° and ² cleanly.
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code === 0x00b0) {
      out += '\\260'; // ° in WinAnsiEncoding
    } else if (code === 0x00b2) {
      out += '\\262'; // ² in WinAnsiEncoding
    } else {
      out += ' ';
    }
  }
  return out;
}

function measurementLabel(item: CompletedMeasurement, scale: MeasureScale): string {
  if (item.kind === 'area') {
    return `${formatAreaPt2(polygonAreaPt2(item.points), scale)} (P: ${formatDistancePt(
      polygonPerimeterPt(item.points),
      scale,
    )})`;
  }
  if (item.kind === 'angle' && item.points.length >= 3) {
    const deg = angleDegreesPt(item.points[0], item.points[1], item.points[2]);
    return deg !== null ? formatAngleDeg(deg) : '0.0°';
  }
  return formatDistancePt(polylineLengthPt(item.points), scale);
}

function buildMeasureDict(pdfDoc: PDFDocument, scale: MeasureScale): PDFRef {
  const ctx = pdfDoc.context;
  const distFmt = ctx.obj({
    Type: PDFName.of('NumberFormat'),
    U: PDFString.of(scale.unit),
    C: PDFNumber.of(scale.unitsPerPt),
    D: PDFNumber.of(100),
  });
  const areaFmt = ctx.obj({
    Type: PDFName.of('NumberFormat'),
    U: PDFString.of(`${scale.unit}2`),
    C: PDFNumber.of(scale.unitsPerPt * scale.unitsPerPt),
    D: PDFNumber.of(100),
  });
  const ratioLabel = scale.ratio ? `1:${scale.ratio}` : `1 pt = ${fmtNum(scale.unitsPerPt)} ${scale.unit}`;
  const measureDict = ctx.obj({
    Type: PDFName.of('Measure'),
    Subtype: PDFName.of('RL'),
    R: PDFString.of(ratioLabel),
    X: ctx.obj([distFmt]),
    D: ctx.obj([distFmt]),
    A: ctx.obj([areaFmt]),
  });
  return ctx.register(measureDict);
}

function buildAppearanceStream(
  pdfDoc: PDFDocument,
  fontRef: PDFRef,
  item: CompletedMeasurement,
  pdfPts: Array<{ x: number; y: number }>,
  label: string,
  rect: [number, number, number, number],
): PDFRef {
  const color = COLORS[item.kind];
  const ops: string[] = ['q'];

  // Stroke & optional translucent-like outline for polygon/polyline/line
  ops.push(`${fmtNum(color.r)} ${fmtNum(color.g)} ${fmtNum(color.b)} RG`);
  ops.push(`${fmtNum(color.r)} ${fmtNum(color.g)} ${fmtNum(color.b)} rg`);
  ops.push('1.5 w 1 J 1 j');

  if (pdfPts.length >= 2) {
    ops.push(`${fmtNum(pdfPts[0].x)} ${fmtNum(pdfPts[0].y)} m`);
    for (let i = 1; i < pdfPts.length; i++) {
      ops.push(`${fmtNum(pdfPts[i].x)} ${fmtNum(pdfPts[i].y)} l`);
    }
    if (item.kind === 'area' && pdfPts.length >= 3) {
      ops.push('h S');
    } else {
      ops.push('S');
    }
  }

  // Vertex markers (small squares)
  for (const p of pdfPts) {
    ops.push(`${fmtNum(p.x - 2)} ${fmtNum(p.y - 2)} 4 4 re f`);
  }

  // Label pill
  let anchorX = pdfPts[0].x;
  let anchorY = pdfPts[0].y;
  if (item.kind === 'area') {
    anchorX = pdfPts.reduce((s, p) => s + p.x, 0) / pdfPts.length;
    anchorY = pdfPts.reduce((s, p) => s + p.y, 0) / pdfPts.length;
  } else if (item.kind === 'angle' && pdfPts.length >= 3) {
    anchorX = pdfPts[1].x;
    anchorY = pdfPts[1].y + 12;
  } else {
    const a = pdfPts[pdfPts.length - 2] ?? pdfPts[0];
    const b = pdfPts[pdfPts.length - 1];
    anchorX = (a.x + b.x) / 2;
    anchorY = (a.y + b.y) / 2 + 10;
  }

  const fontSize = 9;
  const pillW = Math.max(32, label.length * 5.2 + 10);
  const pillH = 14;
  const px = anchorX - pillW / 2;
  const py = anchorY - pillH / 2;

  ops.push(`${fmtNum(color.r)} ${fmtNum(color.g)} ${fmtNum(color.b)} rg`);
  ops.push(`${fmtNum(px)} ${fmtNum(py)} ${fmtNum(pillW)} ${fmtNum(pillH)} re f`);
  ops.push('1 1 1 rg');
  ops.push('BT');
  ops.push(`/F1 ${fontSize} Tf`);
  ops.push(`${fmtNum(px + 5)} ${fmtNum(py + 4)} Td`);
  ops.push(`(${escapePdfText(label)}) Tj`);
  ops.push('ET');
  ops.push('Q');

  const streamContent = ops.join('\n');
  const resources = pdfDoc.context.obj({
    Font: pdfDoc.context.obj({ F1: fontRef }),
  });
  const formStream = pdfDoc.context.stream(streamContent, {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Form'),
    BBox: rect,
    Resources: resources,
  });
  return pdfDoc.context.register(formStream);
}

function readPdfString(val: unknown): string | null {
  if (val instanceof PDFString) return val.decodeText();
  if (val instanceof PDFHexString) return val.decodeText();
  return null;
}

function readPdfNumbers(arr: PDFArray | undefined, ctx: PDFDocument['context']): number[] {
  if (!arr) return [];
  const nums: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const item = ctx.lookup(arr.get(i));
    if (item instanceof PDFNumber) nums.push(item.asNumber());
  }
  return nums;
}

function isMeasureUnit(val: string): val is MeasureUnit {
  return (MEASURE_UNITS as readonly string[]).includes(val);
}

/**
 * Embed measurements as standard ISO 32000-1 §12.9 PDF dimension annotations
 * (/Line, /PolyLine, /Polygon with /IT /*Dimension, /Measure dictionary, and /AP appearance streams).
 */
export async function embedMeasurementsInPdf(
  pdfBytes: Uint8Array,
  measurements: readonly CompletedMeasurement[],
  scale: MeasureScale,
): Promise<Uint8Array> {
  if (measurements.length === 0) return pdfBytes;

  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const ctx = pdfDoc.context;
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const measureRef = buildMeasureDict(pdfDoc, scale);
  const pages = pdfDoc.getPages();

  // Remove any prior Ranuts measurement annotations so repeated saves never duplicate them.
  for (const page of pages) {
    const existing = page.node.Annots();
    if (!existing) continue;
    for (let i = existing.size() - 1; i >= 0; i--) {
      const annot = ctx.lookup(existing.get(i));
      if (!(annot instanceof PDFDict)) continue;
      const nm = readPdfString(annot.get(PDFName.of('NM')));
      if (nm?.startsWith(RANUTS_NM_PREFIX)) {
        existing.remove(i);
      }
    }
  }

  for (let idx = 0; idx < measurements.length; idx++) {
    const item = measurements[idx];
    if (item.points.length < 2) continue;
    const pageIndex = item.points[0].pageIndex;
    const page = pages[pageIndex];
    if (!page) continue;

    const pageH = page.getHeight();
    const pdfPts = item.points.map((p) => ({ x: p.xPt, y: pageH - p.yPt }));
    const label = measurementLabel(item, scale);
    const color = COLORS[item.kind];

    const xs = pdfPts.map((p) => p.x);
    const ys = pdfPts.map((p) => p.y);
    const pad = Math.max(40, label.length * 3 + 16);
    const rect: [number, number, number, number] = [
      Math.min(...xs) - pad,
      Math.min(...ys) - 24,
      Math.max(...xs) + pad,
      Math.max(...ys) + 28,
    ];

    const apRef = buildAppearanceStream(pdfDoc, font.ref, item, pdfPts, label, rect);
    const annotDict = ctx.obj({
      Type: PDFName.of('Annot'),
      Rect: rect,
      Contents: PDFString.of(label),
      NM: PDFString.of(`${RANUTS_NM_PREFIX}${item.kind}-${idx}`),
      F: PDFNumber.of(4), // Print flag
      C: [color.r, color.g, color.b],
      BS: ctx.obj({ W: PDFNumber.of(1.5) }),
      Measure: measureRef,
      AP: ctx.obj({ N: apRef }),
    });

    if (item.kind === 'distance' && pdfPts.length === 2) {
      annotDict.set(PDFName.of('Subtype'), PDFName.of('Line'));
      annotDict.set(PDFName.of('IT'), PDFName.of('LineDimension'));
      annotDict.set(PDFName.of('L'), ctx.obj([pdfPts[0].x, pdfPts[0].y, pdfPts[1].x, pdfPts[1].y]));
      annotDict.set(PDFName.of('Cap'), PDFBool.True);
    } else if (item.kind === 'area' && pdfPts.length >= 3) {
      annotDict.set(PDFName.of('Subtype'), PDFName.of('Polygon'));
      annotDict.set(PDFName.of('IT'), PDFName.of('PolygonDimension'));
      annotDict.set(PDFName.of('Vertices'), ctx.obj(pdfPts.flatMap((p) => [p.x, p.y])));
      annotDict.set(PDFName.of('IC'), ctx.obj([color.r, color.g, color.b]));
      annotDict.set(PDFName.of('CA'), PDFNumber.of(0.2));
    } else {
      annotDict.set(PDFName.of('Subtype'), PDFName.of('PolyLine'));
      annotDict.set(PDFName.of('IT'), PDFName.of('PolyLineDimension'));
      annotDict.set(PDFName.of('Vertices'), ctx.obj(pdfPts.flatMap((p) => [p.x, p.y])));
      if (item.kind === 'angle') {
        annotDict.set(PDFName.of('Subj'), PDFString.of('Angle'));
      }
    }

    const annotRef = ctx.register(annotDict);
    page.node.addAnnot(annotRef);
  }

  return pdfDoc.save();
}

/**
 * Parse ISO 32000-1 §12.9 measurement annotations (/Line, /PolyLine, /Polygon with /IT /*Dimension
 * or /Measure dictionary) back into editable overlay measurements + calibrated scale.
 */
export async function extractMeasurementsFromPdf(
  pdfBytes: Uint8Array,
): Promise<{ measurements: CompletedMeasurement[]; scale: MeasureScale | null }> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const ctx = pdfDoc.context;
  const pages = pdfDoc.getPages();
  const measurements: CompletedMeasurement[] = [];
  let extractedScale: MeasureScale | null = null;

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const annots = page.node.Annots();
    if (!annots) continue;
    const pageH = page.getHeight();

    for (let i = 0; i < annots.size(); i++) {
      const annot = ctx.lookup(annots.get(i));
      if (!(annot instanceof PDFDict)) continue;

      const subtype = annot.get(PDFName.of('Subtype'));
      const intent = annot.get(PDFName.of('IT'));
      const measureObj = ctx.lookup(annot.get(PDFName.of('Measure')));
      const nm = readPdfString(annot.get(PDFName.of('NM'))) ?? '';
      const subj = readPdfString(annot.get(PDFName.of('Subj'))) ?? '';

      const subtypeName = subtype instanceof PDFName ? subtype.decodeText() : '';
      const intentName = intent instanceof PDFName ? intent.decodeText() : '';
      const isDimensionIntent =
        intentName === 'LineDimension' || intentName === 'PolyLineDimension' || intentName === 'PolygonDimension';
      const isRanuts = nm.startsWith(RANUTS_NM_PREFIX);

      if (!isDimensionIntent && !isRanuts && !(measureObj instanceof PDFDict)) continue;

      // Extract scale from the first /Measure dictionary we encounter.
      if (!extractedScale && measureObj instanceof PDFDict) {
        const dArr = ctx.lookup(measureObj.get(PDFName.of('D'))) ?? ctx.lookup(measureObj.get(PDFName.of('X')));
        if (dArr instanceof PDFArray && dArr.size() > 0) {
          const fmt = ctx.lookup(dArr.get(0));
          if (fmt instanceof PDFDict) {
            const cVal = ctx.lookup(fmt.get(PDFName.of('C')));
            const uVal = readPdfString(ctx.lookup(fmt.get(PDFName.of('U')))) ?? '';
            if (cVal instanceof PDFNumber && cVal.asNumber() > 0 && isMeasureUnit(uVal)) {
              const rStr = readPdfString(ctx.lookup(measureObj.get(PDFName.of('R')))) ?? '';
              const ratioMatch = /^1:(\d+)$/.exec(rStr.trim());
              const ratio = ratioMatch ? Number(ratioMatch[1]) : undefined;
              extractedScale = {
                unitsPerPt: cVal.asNumber(),
                unit: uVal,
                calibrated: true,
                ...(ratio ? { ratio } : {}),
              };
            }
          }
        }
      }

      const toPagePoints = (coords: number[]): PagePoint[] => {
        const pts: PagePoint[] = [];
        for (let k = 0; k + 1 < coords.length; k += 2) {
          pts.push({ pageIndex, xPt: coords[k], yPt: pageH - coords[k + 1] });
        }
        return pts;
      };

      if (subtypeName === 'Line') {
        const lArr = ctx.lookup(annot.get(PDFName.of('L')));
        const pts = toPagePoints(readPdfNumbers(lArr instanceof PDFArray ? lArr : undefined, ctx));
        if (pts.length >= 2) measurements.push({ kind: 'distance', points: pts.slice(0, 2) });
      } else if (subtypeName === 'Polygon') {
        const vArr = ctx.lookup(annot.get(PDFName.of('Vertices')));
        const pts = toPagePoints(readPdfNumbers(vArr instanceof PDFArray ? vArr : undefined, ctx));
        if (pts.length >= 3) measurements.push({ kind: 'area', points: pts });
      } else if (subtypeName === 'PolyLine') {
        const vArr = ctx.lookup(annot.get(PDFName.of('Vertices')));
        const pts = toPagePoints(readPdfNumbers(vArr instanceof PDFArray ? vArr : undefined, ctx));
        if (pts.length >= 2) {
          const isAngle = (subj.toLowerCase() === 'angle' || nm.startsWith(`${RANUTS_NM_PREFIX}angle-`)) && pts.length === 3;
          measurements.push({ kind: isAngle ? 'angle' : 'distance', points: pts });
        }
      }
    }
  }

  return { measurements, scale: extractedScale };
}
