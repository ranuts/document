import type { PagePoint } from './geometry';

export type SnapPointKind = 'endpoint' | 'midpoint';

export interface SnapPoint extends PagePoint {
  kind: SnapPointKind;
}

export type Matrix2D = [number, number, number, number, number, number];

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
const CELL_SIZE_PT = 24;
const MAX_POINTS_PER_PAGE = 20_000;
const MAX_CACHED_PAGES = 10;
const MAX_CTM_STACK_DEPTH = 256;

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export interface PdfOpCodes {
  save: number;
  restore: number;
  transform: number;
  moveTo: number;
  lineTo: number;
  curveTo: number;
  curveTo2: number;
  curveTo3: number;
  closePath: number;
  rectangle: number;
  constructPath: number;
}

/**
 * Pure PDF operator-list vector extractor: walks save/restore/transform + path ops
 * and emits deduplicated vector endpoints & segment midpoints in visual top-left page coordinates
 * using `viewportTransform` (which accounts for /Rotate, /CropBox origin, and Y-flip).
 */
export function extractSnapPointsFromOps(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PdfOpCodes,
  pageIndex: number,
  pageHeightPt: number,
  viewportTransform?: Matrix2D,
): SnapPoint[] {
  const vpMatrix: Matrix2D = viewportTransform ?? [1, 0, 0, -1, 0, pageHeightPt];
  const stack: Matrix2D[] = [];
  let ctm: Matrix2D = [...IDENTITY];
  const points: SnapPoint[] = [];
  const seen = new Set<string>();

  const pushPoint = (pdfX: number, pdfY: number, kind: SnapPointKind) => {
    if (points.length >= MAX_POINTS_PER_PAGE) return;
    const [xPt, yPt] = applyMatrix(vpMatrix, pdfX, pdfY);
    if (!Number.isFinite(xPt) || !Number.isFinite(yPt)) return;
    const key = `${kind[0]}:${Math.round(xPt * 4)},${Math.round(yPt * 4)}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ pageIndex, xPt, yPt, kind });
  };

  const pushSegment = (ax: number, ay: number, bx: number, by: number) => {
    pushPoint(ax, ay, 'endpoint');
    pushPoint(bx, by, 'endpoint');
    if (Math.hypot(bx - ax, by - ay) >= 4) {
      pushPoint((ax + bx) / 2, (ay + by) / 2, 'midpoint');
    }
  };

  let curX = 0;
  let curY = 0;
  let subStartX = 0;
  let subStartY = 0;
  let hasCur = false;

  const handlePathOp = (op: number, vals: ArrayLike<number>, offset: number): number => {
    if (op === ops.moveTo) {
      const [x, y] = applyMatrix(ctm, vals[offset], vals[offset + 1]);
      curX = x;
      curY = y;
      subStartX = x;
      subStartY = y;
      hasCur = true;
      pushPoint(x, y, 'endpoint');
      return 2;
    }
    if (op === ops.lineTo) {
      const [x, y] = applyMatrix(ctm, vals[offset], vals[offset + 1]);
      if (hasCur) pushSegment(curX, curY, x, y);
      else pushPoint(x, y, 'endpoint');
      curX = x;
      curY = y;
      hasCur = true;
      return 2;
    }
    if (op === ops.curveTo) {
      const [x, y] = applyMatrix(ctm, vals[offset + 4], vals[offset + 5]);
      pushPoint(x, y, 'endpoint');
      curX = x;
      curY = y;
      hasCur = true;
      return 6;
    }
    if (op === ops.curveTo2 || op === ops.curveTo3) {
      const [x, y] = applyMatrix(ctm, vals[offset + 2], vals[offset + 3]);
      pushPoint(x, y, 'endpoint');
      curX = x;
      curY = y;
      hasCur = true;
      return 4;
    }
    if (op === ops.closePath) {
      if (hasCur && Math.hypot(curX - subStartX, curY - subStartY) >= 0.5) {
        pushSegment(curX, curY, subStartX, subStartY);
      }
      curX = subStartX;
      curY = subStartY;
      return 0;
    }
    if (op === ops.rectangle) {
      const rx = vals[offset];
      const ry = vals[offset + 1];
      const rw = vals[offset + 2];
      const rh = vals[offset + 3];
      const p0 = applyMatrix(ctm, rx, ry);
      const p1 = applyMatrix(ctm, rx + rw, ry);
      const p2 = applyMatrix(ctm, rx + rw, ry + rh);
      const p3 = applyMatrix(ctm, rx, ry + rh);
      pushSegment(p0[0], p0[1], p1[0], p1[1]);
      pushSegment(p1[0], p1[1], p2[0], p2[1]);
      pushSegment(p2[0], p2[1], p3[0], p3[1]);
      pushSegment(p3[0], p3[1], p0[0], p0[1]);
      curX = p0[0];
      curY = p0[1];
      subStartX = p0[0];
      subStartY = p0[1];
      hasCur = true;
      return 4;
    }
    return 0;
  };

  for (let i = 0; i < fnArray.length && points.length < MAX_POINTS_PER_PAGE; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[];
    if (fn === ops.save) {
      if (stack.length < MAX_CTM_STACK_DEPTH) stack.push([...ctm] as Matrix2D);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [...IDENTITY];
    } else if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, [
        Number(args[0]),
        Number(args[1]),
        Number(args[2]),
        Number(args[3]),
        Number(args[4]),
        Number(args[5]),
      ]);
    } else if (fn === ops.constructPath && Array.isArray(args)) {
      const first = args[0];
      const second = args[1];
      if (Array.isArray(first) && Array.isArray(second)) {
        let coordIdx = 0;
        const flat = second as number[];
        for (const subOp of first as number[]) {
          coordIdx += handlePathOp(subOp, flat, coordIdx);
        }
      } else if (Array.isArray(second) && second[0] && typeof (second[0] as ArrayLike<number>).length === 'number') {
        // PDF.js v5/v6 compact constructPath buffer uses DrawOPS codes:
        // 0 = moveTo(x,y), 1 = lineTo(x,y), 2 = curveTo(x1,y1,x2,y2,x3,y3),
        // 3 = quadraticCurveTo(x1,y1,x2,y2), 4 = closePath.
        const buf = second[0] as ArrayLike<number>;
        let idx = 0;
        while (idx < buf.length && points.length < MAX_POINTS_PER_PAGE) {
          const drawOp = buf[idx++];
          if (drawOp === 0) {
            idx += handlePathOp(ops.moveTo, buf, idx);
          } else if (drawOp === 1) {
            idx += handlePathOp(ops.lineTo, buf, idx);
          } else if (drawOp === 2) {
            idx += handlePathOp(ops.curveTo, buf, idx);
          } else if (drawOp === 3) {
            idx += handlePathOp(ops.curveTo2, buf, idx);
          } else if (drawOp === 4) {
            handlePathOp(ops.closePath, buf, idx);
          } else {
            break;
          }
        }
      }
    } else if (
      (fn === ops.moveTo ||
        fn === ops.lineTo ||
        fn === ops.curveTo ||
        fn === ops.curveTo2 ||
        fn === ops.curveTo3 ||
        fn === ops.closePath ||
        fn === ops.rectangle) &&
      Array.isArray(args)
    ) {
      handlePathOp(fn, args as number[], 0);
    }
  }

  return points;
}

export class PageSnapIndex {
  private readonly grid = new Map<string, SnapPoint[]>();

  constructor(points: readonly SnapPoint[]) {
    for (const pt of points) {
      const key = `${Math.floor(pt.xPt / CELL_SIZE_PT)},${Math.floor(pt.yPt / CELL_SIZE_PT)}`;
      let bucket = this.grid.get(key);
      if (!bucket) {
        bucket = [];
        this.grid.set(key, bucket);
      }
      bucket.push(pt);
    }
  }

  /** Find nearest snap point within `radiusPt`, prioritizing endpoints over midpoints. */
  findNearest(xPt: number, yPt: number, radiusPt: number): SnapPoint | null {
    const cx = Math.floor(xPt / CELL_SIZE_PT);
    const cy = Math.floor(yPt / CELL_SIZE_PT);
    const span = Math.max(1, Math.ceil(radiusPt / CELL_SIZE_PT));
    const maxDistSq = radiusPt * radiusPt;

    let bestEndpoint: SnapPoint | null = null;
    let bestEndpointD2 = maxDistSq;
    let bestMidpoint: SnapPoint | null = null;
    let bestMidpointD2 = maxDistSq;

    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        const bucket = this.grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const pt of bucket) {
          const d2 = (pt.xPt - xPt) * (pt.xPt - xPt) + (pt.yPt - yPt) * (pt.yPt - yPt);
          if (pt.kind === 'endpoint') {
            if (d2 <= bestEndpointD2) {
              bestEndpointD2 = d2;
              bestEndpoint = pt;
            }
          } else if (d2 <= bestMidpointD2) {
            bestMidpointD2 = d2;
            bestMidpoint = pt;
          }
        }
      }
    }

    return bestEndpoint ?? bestMidpoint;
  }
}

/**
 * Lazily parses vector paths from a PDF using the already-bundled `pdfjs-dist`
 * and builds an LRU-bounded per-page spatial snap index on demand.
 */
export async function createPdfVectorSnapProvider(bytes: Uint8Array): Promise<{
  findSnap(pageIndex: number, xPt: number, yPt: number, radiusPt: number): SnapPoint | null;
  ensurePage(pageIndex: number): void;
  dispose(): void;
}> {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  const port = new Worker(workerUrl, { type: 'module' });
  const worker = new pdfjs.PDFWorker({ port: port as never });
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    worker,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
  });

  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (err) {
    void task.destroy().catch(() => undefined);
    worker.destroy();
    port.terminate();
    throw err;
  }

  const pageIndexes = new Map<number, PageSnapIndex>();
  const loading = new Set<number>();
  let disposed = false;

  const ops: PdfOpCodes = {
    save: pdfjs.OPS.save,
    restore: pdfjs.OPS.restore,
    transform: pdfjs.OPS.transform,
    moveTo: pdfjs.OPS.moveTo,
    lineTo: pdfjs.OPS.lineTo,
    curveTo: pdfjs.OPS.curveTo,
    curveTo2: pdfjs.OPS.curveTo2,
    curveTo3: pdfjs.OPS.curveTo3,
    closePath: pdfjs.OPS.closePath,
    rectangle: pdfjs.OPS.rectangle,
    constructPath: pdfjs.OPS.constructPath,
  };

  const cachePageIndex = (pageIndex: number, idx: PageSnapIndex) => {
    pageIndexes.delete(pageIndex);
    pageIndexes.set(pageIndex, idx);
    if (pageIndexes.size > MAX_CACHED_PAGES) {
      const oldest = pageIndexes.keys().next().value;
      if (oldest !== undefined) pageIndexes.delete(oldest);
    }
  };

  const ensurePage = (pageIndex: number) => {
    if (disposed || pageIndexes.has(pageIndex) || loading.has(pageIndex)) return;
    if (pageIndex < 0 || pageIndex >= pdf.numPages) return;
    loading.add(pageIndex);
    void pdf
      .getPage(pageIndex + 1)
      .then(async (page) => {
        if (disposed) return;
        const viewport = page.getViewport({ scale: 1 });
        const opList = await page.getOperatorList();
        if (disposed) return;
        const pts = extractSnapPointsFromOps(
          opList.fnArray,
          opList.argsArray,
          ops,
          pageIndex,
          viewport.height,
          viewport.transform as Matrix2D,
        );
        cachePageIndex(pageIndex, new PageSnapIndex(pts));
        page.cleanup();
      })
      .catch(() => {
        /* Ignore unreadable pages; snapping simply stays inactive for that page. */
      })
      .finally(() => {
        loading.delete(pageIndex);
      });
  };

  return {
    ensurePage,
    findSnap: (pageIndex, xPt, yPt, radiusPt) => {
      const idx = pageIndexes.get(pageIndex);
      if (!idx) {
        ensurePage(pageIndex);
        return null;
      }
      // Refresh LRU position on hit.
      pageIndexes.delete(pageIndex);
      pageIndexes.set(pageIndex, idx);
      return idx.findNearest(xPt, yPt, radiusPt);
    },
    dispose: () => {
      disposed = true;
      pageIndexes.clear();
      void task.destroy().catch(() => undefined);
      worker.destroy();
      port.terminate();
    },
  };
}
