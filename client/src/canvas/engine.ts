import Konva from 'konva';
import { api } from '../api';
import type { CanvasImage, CanvasViewport } from '../types';

export interface Geometry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EngineHooks {
  openDetail(itemId: string): void;
  closeDetail(): void;
  geometry(list: Geometry[]): void;
  viewport(v: CanvasViewport): void;
  contextMenu(itemId: string | null, clientX: number, clientY: number): void;
}

const MIN_SCALE = 0.02;
const MAX_SCALE = 8;
const MIN_ITEM_SIZE = 24;
const IMAGE_CACHE_LIMIT = 500;
const MAX_CONCURRENT_LOADS = 8;

/** 无限画布引擎：封装 Konva 舞台，负责渲染、视口平移缩放、Ctrl 单图操作与分级加载 */
export class CanvasEngine {
  private stage: Konva.Stage;
  private imageLayer = new Konva.Layer();
  private nodes = new Map<string, Konva.Image>();
  private panning = false;
  private draggingItem = false;
  private frame = 0;
  /** 右侧详情抽屉占用的宽度，适应视口时需要避开 */
  rightInset = 0;

  // 图片加载：LRU 缓存 + 并发限制，避免同时解码大量图片
  private imageCache = new Map<string, HTMLImageElement>();
  private inflight = new Map<string, Promise<HTMLImageElement | null>>();
  private loadQueue: (() => void)[] = [];
  private activeLoads = 0;

  constructor(
    private container: HTMLDivElement,
    private hooks: EngineHooks
  ) {
    this.stage = new Konva.Stage({ container, width: container.clientWidth, height: container.clientHeight });
    this.stage.add(this.imageLayer);

    container.addEventListener('wheel', this.onWheel, { passive: false });
    container.addEventListener('mousedown', this.onMouseDown);
    container.addEventListener('dblclick', this.onDblClick);
    container.addEventListener('contextmenu', this.onContextMenu);
    container.addEventListener('auxclick', (e) => e.preventDefault());
  }

  destroy() {
    this.container.removeEventListener('wheel', this.onWheel);
    this.container.removeEventListener('mousedown', this.onMouseDown);
    this.container.removeEventListener('dblclick', this.onDblClick);
    this.container.removeEventListener('contextmenu', this.onContextMenu);
    cancelAnimationFrame(this.frame);
    this.stage.destroy();
  }

  // ---------- 视口 ----------

  get viewport(): CanvasViewport {
    return { x: this.stage.x(), y: this.stage.y(), scale: this.stage.scaleX() };
  }

  /** 应用外部状态（切换画布、恢复上次工作状态）到舞台，不触发回调 */
  applyViewport(v: CanvasViewport) {
    this.stage.scale({ x: v.scale, y: v.scale });
    this.stage.position({ x: v.x, y: v.y });
    this.refresh(false);
  }

  resize(width: number, height: number) {
    this.stage.size({ width, height });
    this.refresh(true);
  }

  clientToWorld(clientX: number, clientY: number) {
    const box = this.container.getBoundingClientRect();
    const s = this.stage.scaleX();
    return { x: (clientX - box.left - this.stage.x()) / s, y: (clientY - box.top - this.stage.y()) / s };
  }

  /** 视口变化后统一刷新：可见性裁剪、清晰度、回调、重绘 */
  private refresh(notify: boolean) {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.updateVisibility();
      this.imageLayer.batchDraw();
      if (notify) this.hooks.viewport(this.viewport);
    });
  }

  private zoomAt(px: number, py: number, scale: number) {
    const old = this.stage.scaleX();
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    const wx = (px - this.stage.x()) / old;
    const wy = (py - this.stage.y()) / old;
    this.stage.scale({ x: next, y: next });
    this.stage.position({ x: px - wx * next, y: py - wy * next });
    this.refresh(true);
  }

  zoomBy(factor: number) {
    const s = this.stage.size();
    this.zoomAt(s.width / 2, s.height / 2, this.stage.scaleX() * factor);
  }

  /** 恢复默认缩放比例（保持视野中心不变） */
  resetZoom() {
    const s = this.stage.size();
    this.zoomAt(s.width / 2, s.height / 2, 1);
  }

  /** 平滑过渡到目标视口 */
  private animateTo(target: CanvasViewport) {
    const from = this.viewport;
    const start = performance.now();
    const duration = 240;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      this.stage.scale({ x: from.scale + (target.scale - from.scale) * e, y: from.scale + (target.scale - from.scale) * e });
      this.stage.position({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e });
      this.updateVisibility();
      this.imageLayer.batchDraw();
      this.hooks.viewport(this.viewport);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  fitRect(rect: { x: number; y: number; width: number; height: number }, padding = 80) {
    const size = this.stage.size();
    const availW = Math.max(100, size.width - this.rightInset - padding * 2);
    const availH = Math.max(100, size.height - padding * 2);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(availW / rect.width, availH / rect.height, 4)));
    this.animateTo({
      scale,
      x: padding + (availW - rect.width * scale) / 2 - rect.x * scale,
      y: padding + (availH - rect.height * scale) / 2 - rect.y * scale,
    });
  }

  /** 适应视口：ids 为 'all' 时包含所有图片 */
  fit(ids: string[] | 'all') {
    const list = ids === 'all' ? [...this.nodes.values()] : ids.map((id) => this.nodes.get(id)).filter((n): n is Konva.Image => !!n);
    if (!list.length) return;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const n of list) {
      x1 = Math.min(x1, n.x());
      y1 = Math.min(y1, n.y());
      x2 = Math.max(x2, n.x() + n.width());
      y2 = Math.max(y2, n.y() + n.height());
    }
    this.fitRect({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
  }

  /** 将世界坐标点移到视野中心（用于缩略导航） */
  centerOn(wx: number, wy: number) {
    const size = this.stage.size();
    const s = this.stage.scaleX();
    this.animateTo({ scale: s, x: (size.width - this.rightInset) / 2 - wx * s, y: size.height / 2 - wy * s });
  }

  /** 打开详情抽屉时若图片被遮挡，向左平移让出位置 */
  reveal(id: string) {
    const node = this.nodes.get(id);
    if (!node) return;
    const s = this.stage.scaleX();
    const right = (node.x() + node.width()) * s + this.stage.x();
    const limit = this.stage.width() - this.rightInset - 24;
    if (right > limit) this.animateTo({ scale: s, x: this.stage.x() - (right - limit), y: this.stage.y() });
  }

  private viewWorldRect(margin = 0.4) {
    const s = this.stage.scaleX();
    const w = this.stage.width() / s;
    const h = this.stage.height() / s;
    return { x: -this.stage.x() / s - w * margin, y: -this.stage.y() / s - h * margin, width: w * (1 + margin * 2), height: h * (1 + margin * 2) };
  }

  private updateCursor() {
    this.container.style.cursor = this.draggingItem ? 'move' : this.panning ? 'grabbing' : 'default';
  }

  // ---------- 同步数据 ----------

  /** 将 store 中的图片对象同步为 Konva 节点（增删改 + 层级） */
  sync(items: Map<string, CanvasImage>, highlight: Set<string> | null) {
    let reorder = false;
    for (const [id, node] of this.nodes) {
      if (!items.has(id)) {
        node.destroy();
        this.nodes.delete(id);
      }
    }
    for (const item of items.values()) {
      let node = this.nodes.get(item.id);
      if (!node) {
        node = this.createNode(item);
        this.nodes.set(item.id, node);
        this.imageLayer.add(node);
        reorder = true;
      }
      node.position({ x: item.x, y: item.y });
      node.size({ width: item.width, height: item.height });
      node.scale({ x: 1, y: 1 });
      if (node.getAttr('z') !== item.zIndex) {
        node.setAttr('z', item.zIndex);
        reorder = true;
      }
      node.opacity(highlight && !highlight.has(item.id) ? 0.18 : 1);
    }
    if (reorder) {
      const children = this.imageLayer.children as Konva.Node[];
      children.sort((a, b) => (a.getAttr('z') ?? 0) - (b.getAttr('z') ?? 0));
      children.forEach((c, i) => ((c as unknown as { index: number }).index = i));
    }
    this.refresh(false);
  }

  private createNode(item: CanvasImage) {
    const node = new Konva.Image({
      id: item.id,
      image: undefined,
      fill: '#e4e7ec',
      draggable: false,
      visible: false,
      perfectDrawEnabled: false,
      shadowForStrokeEnabled: false,
    });
    node.setAttr('assetId', item.assetId);
    return node;
  }

  /** 按渲染层级从顶到底查找容器坐标 (px, py) 命中的图片节点 */
  private hitNodeAt(px: number, py: number): Konva.Image | null {
    const s = this.stage.scaleX();
    const wx = (px - this.stage.x()) / s;
    const wy = (py - this.stage.y()) / s;
    const children = this.imageLayer.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const n = children[i];
      if (!(n instanceof Konva.Image) || !n.visible()) continue;
      if (wx >= n.x() && wx <= n.x() + n.width() && wy >= n.y() && wy <= n.y() + n.height()) {
        return n;
      }
    }
    return null;
  }

  private geometryOf(id: string): Geometry | null {
    const n = this.nodes.get(id);
    return n ? { id, x: n.x(), y: n.y(), width: n.width() * n.scaleX(), height: n.height() * n.scaleY() } : null;
  }

  // ---------- 分级加载与视口裁剪 ----------

  /** 只渲染视口附近的图片，其余隐藏并释放图像引用 */
  private updateVisibility() {
    const view = this.viewWorldRect();
    for (const node of this.nodes.values()) {
      const visible =
        node.x() < view.x + view.width && node.x() + node.width() > view.x && node.y() < view.y + view.height && node.y() + node.height() > view.y;
      if (visible !== node.visible()) node.visible(visible);
      if (visible) this.ensureImage(node);
      else if (node.image()) {
        node.image(undefined);
        node.fill('#e4e7ec');
        node.setAttr('lod', 0);
      }
    }
  }

  private ensureImage(node: Konva.Image) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const needed = Math.max(node.width(), node.height()) * this.stage.scaleX() * dpr;
    const level: 320 | 1600 = needed <= 300 ? 320 : 1600;
    if (node.getAttr('lod') === level || node.getAttr('loading') === level) return;
    node.setAttr('loading', level);
    this.loadImage(api.thumbUrl(node.getAttr('assetId'), level)).then((img) => {
      node.setAttr('loading', 0);
      if (!img || !node.getStage()) return;
      node.image(img);
      node.fill('transparent');
      node.setAttr('lod', level);
      this.imageLayer.batchDraw();
    });
  }

  private loadImage(url: string): Promise<HTMLImageElement | null> {
    const cached = this.imageCache.get(url);
    if (cached) {
      this.imageCache.delete(url);
      this.imageCache.set(url, cached);
      return Promise.resolve(cached);
    }
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      const run = () => {
        this.activeLoads++;
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          this.imageCache.set(url, img);
          if (this.imageCache.size > IMAGE_CACHE_LIMIT) this.imageCache.delete(this.imageCache.keys().next().value!);
          done(img);
        };
        img.onerror = () => done(null);
        img.src = url;
        const done = (result: HTMLImageElement | null) => {
          this.activeLoads--;
          this.inflight.delete(url);
          this.loadQueue.shift()?.();
          resolve(result);
        };
      };
      if (this.activeLoads < MAX_CONCURRENT_LOADS) run();
      else this.loadQueue.push(run);
    });
    this.inflight.set(url, promise);
    return promise;
  }

  // ---------- 交互 ----------

  private onDblClick = (e: MouseEvent) => {
    const box = this.container.getBoundingClientRect();
    const hit = this.hitNodeAt(e.clientX - box.left, e.clientY - box.top);
    if (hit) this.hooks.openDetail(hit.id());
  };

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const box = this.container.getBoundingClientRect();
    const hit = this.hitNodeAt(e.clientX - box.left, e.clientY - box.top);
    this.hooks.contextMenu(hit ? hit.id() : null, e.clientX, e.clientY);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const box = this.container.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    const factor = Math.pow(1.0015, -e.deltaY);

    if (e.ctrlKey || e.metaKey) {
      // Ctrl + 滚轮：单独缩放鼠标所在的图片（以图片中心为基准）
      const hit = this.hitNodeAt(px, py);
      if (!hit) return;
      const w = hit.width();
      const h = hit.height();
      const nw = Math.max(MIN_ITEM_SIZE, w * factor);
      const nh = (nw / w) * h;
      hit.position({ x: hit.x() + (w - nw) / 2, y: hit.y() + (h - nh) / 2 });
      hit.size({ width: nw, height: nh });
      this.refresh(false);
      this.scheduleGeometryCommit(hit.id());
      return;
    }
    this.zoomAt(px, py, this.stage.scaleX() * factor);
  };

  private geometryTimer = 0;
  private geometryDirty = new Set<string>();

  /** 滚轮连续缩放结束后再统一提交，避免每个滚动刻度都写入历史 */
  private scheduleGeometryCommit(id: string) {
    this.geometryDirty.add(id);
    clearTimeout(this.geometryTimer);
    this.geometryTimer = window.setTimeout(() => {
      const list = [...this.geometryDirty].map((i) => this.geometryOf(i)).filter((g): g is Geometry => !!g);
      this.geometryDirty.clear();
      this.hooks.geometry(list);
    }, 250);
  }

  /**
   * 鼠标按下：
   * - Ctrl + 左键按住图片：拖动单个图片
   * - 左键拖拽 / 中键拖拽：平移画布
   * - 点击空白处（无拖动）：关闭右侧详情抽屉
   */
  private onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const box = this.container.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;

    // Ctrl + 左键拖拽：移动单个图片
    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
      const hit = this.hitNodeAt(px, py);
      if (hit) {
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = hit.x();
        const origY = hit.y();
        let moved = false;
        this.draggingItem = true;
        this.updateCursor();

        const move = (ev: MouseEvent) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (!moved && Math.hypot(dx, dy) < 2) return;
          moved = true;
          const s = this.stage.scaleX();
          hit.position({ x: origX + dx / s, y: origY + dy / s });
          this.refresh(false);
        };
        const up = () => {
          this.draggingItem = false;
          this.updateCursor();
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          if (moved) {
            const g = this.geometryOf(hit.id());
            if (g) this.hooks.geometry([g]);
          }
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        return;
      }
    }

    // 普通左键或中键拖拽：平移画布
    if (e.button === 1) e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let lastX = startX;
    let lastY = startY;
    let moved = false;

    const move = (ev: MouseEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
      if (!moved) {
        moved = true;
        this.panning = true;
        this.updateCursor();
      }
      this.stage.position({ x: this.stage.x() + ev.clientX - lastX, y: this.stage.y() + ev.clientY - lastY });
      lastX = ev.clientX;
      lastY = ev.clientY;
      this.refresh(true);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (this.panning) {
        this.panning = false;
        this.updateCursor();
      }
      if (!moved && e.button === 0) {
        if (!this.hitNodeAt(px, py)) this.hooks.closeDetail();
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
}
