import type { ArrangeMode } from './types';

export interface Box {
  pixels?: number;
  id: string;
  width: number;
  height: number;
}

export interface Placed {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const GAP = 12;
const ROW_HEIGHT = 240;
const TARGET_RATIO = 1.6;

/** 紧凑排列：按行填充并拉伸行高使每行刚好对齐，保留宽高比，几乎没有空白 */
function compact(boxes: Box[]): Placed[] {
  if (!boxes.length) return [];
  const aspects = boxes.map((b) => b.width / b.height);
  const area = aspects.reduce((s, a) => s + a * ROW_HEIGHT * ROW_HEIGHT, 0);
  const rowWidth = Math.max(Math.sqrt(area * TARGET_RATIO), ROW_HEIGHT * 2);

  const result: Placed[] = [];
  let y = 0;
  let row: number[] = [];
  let rowAspect = 0;

  const flush = (justify: boolean) => {
    if (!row.length) return;
    const usable = rowWidth - GAP * (row.length - 1);
    // 末行不拉伸，避免少量图片被放得过大
    const h = justify ? usable / rowAspect : ROW_HEIGHT;
    let x = 0;
    for (const i of row) {
      const w = aspects[i] * h;
      result.push({ id: boxes[i].id, x, y, width: w, height: h });
      x += w + GAP;
    }
    y += h + GAP;
    row = [];
    rowAspect = 0;
  };

  aspects.forEach((a, i) => {
    row.push(i);
    rowAspect += a;
    // 当按目标行高排列已超出行宽时，该行满
    if (rowAspect * ROW_HEIGHT + GAP * (row.length - 1) >= rowWidth) flush(true);
  });
  flush(false);
  return result;
}

/** 网格排列：统一单元格，图片等比缩放后居中 */
function grid(boxes: Box[]): Placed[] {
  const cell = ROW_HEIGHT;
  const cols = Math.max(1, Math.ceil(Math.sqrt(boxes.length * TARGET_RATIO)));
  return boxes.map((b, i) => {
    const scale = Math.min(cell / b.width, cell / b.height);
    const w = b.width * scale;
    const h = b.height * scale;
    const cx = (i % cols) * (cell + GAP);
    const cy = Math.floor(i / cols) * (cell + GAP);
    return { id: b.id, x: cx + (cell - w) / 2, y: cy + (cell - h) / 2, width: w, height: h };
  });
}

/** 等高排列：统一高度，按行换行，不拉伸 */
function equalHeight(boxes: Box[]): Placed[] {
  const aspects = boxes.map((b) => b.width / b.height);
  const total = aspects.reduce((s, a) => s + a * ROW_HEIGHT, 0);
  const rowWidth = Math.max(Math.sqrt(total * ROW_HEIGHT * TARGET_RATIO), ROW_HEIGHT * 2);
  const result: Placed[] = [];
  let x = 0;
  let y = 0;
  boxes.forEach((b, i) => {
    const w = aspects[i] * ROW_HEIGHT;
    if (x > 0 && x + w > rowWidth) {
      x = 0;
      y += ROW_HEIGHT + GAP;
    }
    result.push({ id: b.id, x, y, width: w, height: ROW_HEIGHT });
    x += w + GAP;
  });
  return result;
}

/** 计算排列结果，坐标以 (0, 0) 为块的左上角 */
export function arrange(mode: ArrangeMode, boxes: Box[]): Placed[] {
  if (mode === 'masonry') {
    const cols = Math.max(1, Math.round(Math.sqrt(boxes.length * TARGET_RATIO)));
    const heights = Array<number>(cols).fill(0);
    return boxes.map(({ id, width, height }) => {
      const y = Math.min(...heights);
      const col = heights.indexOf(y);
      const h = ROW_HEIGHT * height / width;
      heights[col] += h + GAP;
      return { id, x: col * (ROW_HEIGHT + GAP), y, width: ROW_HEIGHT, height: h };
    });
  }
  if (mode === 'size') return grid([...boxes].sort((a, b) => (b.pixels ?? b.width * b.height) - (a.pixels ?? a.width * a.height)));
  if (mode === 'grid') return grid(boxes);
  if (mode === 'equalHeight') return equalHeight(boxes);
  return compact(boxes);
}

export function boundsOf(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of rects) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.width);
    y2 = Math.max(y2, r.y + r.height);
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** 从起点向下寻找不与已有图片重叠的位置，保证导入不会打乱现有布局 */
export function findFreeOrigin(startX: number, startY: number, block: Rect, existing: Rect[]): { x: number; y: number } {
  let y = startY;
  for (let guard = 0; guard < 2000; guard++) {
    const probe = { x: startX, y, width: block.width, height: block.height };
    const hit = existing.filter((r) => overlaps(probe, r));
    if (!hit.length) break;
    y = Math.max(...hit.map((r) => r.y + r.height)) + GAP * 2;
  }
  return { x: startX, y };
}
