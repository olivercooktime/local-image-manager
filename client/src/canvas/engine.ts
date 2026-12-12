import { noteCard, noteImage, noteWidth } from '../markdown';
import { boundsOf } from '../layout';
import Konva from 'konva';
import { api } from '../api';
import type { CanvasItem, CanvasViewport } from '../types';

export interface Geometry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EngineHooks {
  selection(): Set<string>;
  select(ids: Iterable<string>): void;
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

/** 无限画布引擎：封装 Konva 舞台，负责渲染、视口平移缩放、多选变换与分级加载 */
export class CanvasEngine {
  private stage: Konva.Stage;
  private backdrop = new Konva.Layer({listening:false});
  private links: [Konva.Image,Konva.Image,Konva.Line][] = [];
  private frames: {nodes:Konva.Image[]; box:Konva.Rect; label:Konva.Text}[] = [];
  private imageLayer = new Konva.Layer({ listening: false });
  private overlay = new Konva.Layer({ listening: false });
  private marquee = new Konva.Rect({ stroke: '#6551dc', fill: 'rgba(52,120,239,.12)', strokeScaleEnabled: false, visible: false });
  private animation = 0;
  private finishDrag?: () => void;
  private nodes = new Map<string, Konva.Image>();
  private panning = false;
  private draggingItem = false;
  private frame = 0;
  private notifyViewport = false;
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
    this.stage.add(this.backdrop, this.imageLayer, this.overlay);
    this.overlay.add(this.marquee);
    window.addEventListener('pointerdown', this.flushGeometry, true);
    window.addEventListener('keydown', this.flushGeometry, true);
    window.addEventListener('pagehide', this.flushGeometry, true);

    container.addEventListener('wheel', this.onWheel, { passive: false });
    container.addEventListener('pointermove', this.hoverNote);
    container.addEventListener('pointerdown', this.onPointerDown);
    container.addEventListener('dblclick', this.onDblClick);
    container.addEventListener('contextmenu', this.onContextMenu);
    container.addEventListener('auxclick', (e) => e.preventDefault());
  }

  destroy() {
    this.container.removeEventListener('wheel', this.onWheel);
    this.clearNote();
    this.container.removeEventListener('pointermove', this.hoverNote);
    this.container.removeEventListener('pointerdown', this.onPointerDown);
    this.container.removeEventListener('dblclick', this.onDblClick);
    this.container.removeEventListener('contextmenu', this.onContextMenu);
    cancelAnimationFrame(this.frame);
    this.finishDrag?.();
    this.flushGeometry();
    window.removeEventListener('pointerdown', this.flushGeometry, true);
    window.removeEventListener('keydown', this.flushGeometry, true);
    window.removeEventListener('pagehide', this.flushGeometry, true);
    cancelAnimationFrame(this.animation);
    this.stage.destroy();
  }

  // ---------- 视口 ----------

  get viewport(): CanvasViewport {
    return { x: this.stage.x(), y: this.stage.y(), scale: this.stage.scaleX() };
  }

  /** 应用外部状态（切换画布、恢复上次工作状态）到舞台，不触发回调 */
  applyViewport(v: CanvasViewport) {
    cancelAnimationFrame(this.animation);
    this.notifyViewport = false;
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
    this.clearNote();
    this.notifyViewport ||= notify;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.updateVisibility();
      this.imageLayer.batchDraw();
      if (this.notifyViewport) this.hooks.viewport(this.viewport);
      this.notifyViewport = false;
    });
  }

  private zoomAt(px: number, py: number, scale: number) {
    cancelAnimationFrame(this.animation);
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
    cancelAnimationFrame(this.animation);
    this.clearNote();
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
      if (t < 1) this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  fitRect(rect: { x: number; y: number; width: number; height: number }, padding = 80) {
    const size = this.stage.size();
    const horizontal = Math.min(padding, size.width * 0.08);
    const availW = Math.max(100, size.width - this.rightInset - horizontal * 2);
    const availH = Math.max(100, size.height - padding * 2);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min(availW / rect.width, availH / rect.height, 4)));
    this.animateTo({
      scale,
      x: horizontal + (availW - rect.width * scale) / 2 - rect.x * scale,
      y: padding + (availH - rect.height * scale) / 2 - rect.y * scale,
    });
  }

  /** 适应视口：ids 为 'all' 时包含所有图片 */
  fit(ids: string[] | 'all') {
    const list = ids === 'all' ? [...this.nodes.values()] : ids.map((id) => this.nodes.get(id)).filter((n): n is Konva.Image => !!n);
    if (!list.length) return;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const n of list) {
      if (n.getAttr("hidden")) continue;
      x1 = Math.min(x1, n.x());
      y1 = Math.min(y1, n.y());
      x2 = Math.max(x2, n.x() + n.width());
      y2 = Math.max(y2, n.y() + n.height());
    }
    if (!Number.isFinite(x1)) return;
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
  sync(items: Map<string, CanvasItem>, visible: Map<string, CanvasItem>, highlight: Set<string> | null) {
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
      node.setAttr('hidden', !visible.has(item.id));
      node.setAttr('collapsed', !!item.collapsed);
      if (node.getAttr('markdown') !== item.markdown) {
        node.setAttr('markdown', item.markdown);
        node.image(undefined);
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
    this.backdrop.destroyChildren();
    this.links = [];
    this.frames = [];
    const groups = new Map<string,Konva.Image[]>();
    for (const it of visible.values()) {
      const from = this.nodes.get(it.id)!;
      if (it.groupId && it.frame) {
        if (!groups.has(it.groupId)) {
          const nodes: Konva.Image[] = [];
          groups.set(it.groupId,nodes);
          const box = new Konva.Rect({stroke:'#aaa0e5',strokeWidth:1.5,fill:'#8572dc12',cornerRadius:14});
          const label = new Konva.Text({text:it.frame,fontSize:15,fontStyle:'bold',fill:'#6551bf',wrap:'none',ellipsis:true});
          this.frames.push({nodes,box,label});
          this.backdrop.add(box,label);
        }
        groups.get(it.groupId)!.push(from);
      }
      for (const target of it.links ?? []) {
        if (!visible.has(target)) continue;
        const line = new Konva.Line({stroke:'#8674dc',strokeWidth:2.5,strokeScaleEnabled:false});
        this.links.push([from,this.nodes.get(target)!,line]);
        this.backdrop.add(line);
      }
    }
    this.positionRelations();
    this.paintSelection();
    this.refresh(false);
  }

  private positionRelations() {
    for (const {nodes,box,label} of this.frames) {
      const rect = boundsOf(nodes.map(n=>({...n.position(),...n.size()})))!;
      box.setAttrs({x:rect.x-18,y:rect.y-44,width:rect.width+36,height:rect.height+62});
      label.setAttrs({x:rect.x,y:rect.y-32,width:rect.width});
    }
    for (const [a,b,line] of this.links) {
      line.points([a.x()+a.width()/2,a.y()+a.height()/2,b.x()+b.width()/2,b.y()+b.height()/2]);
    }
  }

  paintSelection() {
    const selected = this.hooks.selection();
    for (const [id, node] of this.nodes) {
      node.stroke(selected.has(id) ? '#6551dc' : node.getAttr('collapsed') ? '#8956cf' : undefined);
      node.strokeWidth(selected.has(id) ? 3 : 2);
      node.dashEnabled(!!node.getAttr('collapsed'));
    }
  }

  private createNode(item: CanvasItem) {
    const node = new Konva.Image({
      id: item.id,
      image: undefined,
      fill: '#e4e7ec',
      strokeScaleEnabled: false,
      dash: [7, 4],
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
      const visible = !node.getAttr("hidden") &&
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
    const markdown = node.getAttr('markdown');
    if (typeof markdown === 'string') {
      if (!node.image()) {
        const image = noteImage(markdown);
        image.onload = () => this.imageLayer.batchDraw();
        node.image(image);
        node.fill('transparent');
      }
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const needed = Math.max(node.width(), node.height()) * this.stage.scaleX() * dpr;
    const level: 320 | 1600 = needed <= 300 ? 320 : 1600;
    if (node.getAttr('lod') === level || node.getAttr('loading') === level) return;
    node.setAttr('loading', level);
    this.loadImage(api.thumbUrl(node.getAttr('assetId'), level)).then((img) => {
      if (node.getAttr('loading') !== level) return;
      node.setAttr('loading', 0);
      if (!img || !node.getStage() || !node.visible()) return;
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

  // 只给鼠标下方的文本卡叠加透明排版层，利用浏览器原生选词和复制。
  private textLayer?: HTMLElement;
  private clearNote() {
    this.textLayer?.remove();
    this.textLayer = undefined;
  }

  private hoverNote = (e: PointerEvent) => {
    if (e.buttons || this.finishDrag || e.pointerType !== 'mouse') return;
    const selected = window.getSelection();
    if (selected && !selected.isCollapsed && this.textLayer?.contains(selected.anchorNode)) return;
    const box = this.container.getBoundingClientRect();
    const hit = this.hitNodeAt(e.clientX - box.left, e.clientY - box.top);
    if (this.textLayer && this.textLayer.dataset.id === hit?.id()) return;
    this.clearNote();
    const markdown = hit?.getAttr('markdown');
    if (!hit || typeof markdown !== 'string') return;
    const layer = noteCard(markdown);
    layer.classList.add('note-selection');
    layer.dataset.id = hit.id();
    const { x, y, scale } = this.viewport;
    const k = hit.width() * scale / noteWidth;
    layer.style.transform = `translate(${x + hit.x()*scale}px, ${y + hit.y()*scale}px) scale(${k})`;
    // 仅字形区域接收鼠标操作，段落空白和卡片边缘仍可拖动。
    layer.querySelectorAll('a').forEach(link => link.removeAttribute('href'));
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    const texts: Node[] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (text.parentElement?.tagName !== 'STYLE' && text.textContent?.trim()) texts.push(text);
    }
    for (const text of texts) {
      const span = document.createElement('span');
      text.parentNode!.replaceChild(span, text);
      span.append(text);
    }
    this.container.append(layer);
    this.textLayer = layer;
  };

  private onDblClick = (e: MouseEvent) => {
    const box = this.container.getBoundingClientRect();
    const hit = this.hitNodeAt(e.clientX - box.left, e.clientY - box.top);
    if (hit) {
      this.clearNote();
      this.hooks.openDetail(hit.id());
    }
  };

  private onContextMenu = (e: MouseEvent) => {
    if (this.textLayer?.contains(e.target as Node) && window.getSelection()?.toString()) return;
    e.preventDefault();
    const box = this.container.getBoundingClientRect();
    const hit = this.hitNodeAt(e.clientX - box.left, e.clientY - box.top);
    if (hit && !this.hooks.selection().has(hit.id())) this.hooks.select([hit.id()]);
    this.hooks.contextMenu(hit ? hit.id() : null, e.clientX, e.clientY);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const box = this.container.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    if (this.finishDrag) return;
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.stage.height() : 1);
    const factor = Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.0015);
    const hit = (e.ctrlKey || e.metaKey) && this.hitNodeAt(px, py);
    if (!hit) {
      this.zoomAt(px, py, this.stage.scaleX() * factor);
      return;
    }
    if (!this.hooks.selection().has(hit.id())) this.hooks.select([hit.id()]);
    const nodes = this.selectedNodes();
    const rect = boundsOf(nodes.filter(n => !n.getAttr('hidden')).map(n => this.geometryOf(n.id())!))!;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const k = Math.max(Math.min(1, MIN_ITEM_SIZE / Math.max(rect.width, rect.height)), factor);
    for (const n of nodes) {
      n.position({ x: cx + (n.x() - cx) * k, y: cy + (n.y() - cy) * k });
      n.size({ width: n.width() * k, height: n.height() * k });
      this.dirty.add(n.id());
    }
    this.positionRelations();
    this.refresh(false);
    clearTimeout(this.geometryTimer);
    this.geometryTimer = window.setTimeout(this.flushGeometry, 180);
  };

  private selectedNodes() {
    return [...this.hooks.selection()].map(id => this.nodes.get(id)).filter((n): n is Konva.Image => !!n);
  }

  private geometryTimer = 0;
  private dirty = new Set<string>();
  private flushGeometry = () => {
    clearTimeout(this.geometryTimer);
    if (!this.dirty.size) return;
    const list = [...this.dirty].map(id => this.geometryOf(id)).filter((g): g is Geometry => !!g);
    this.dirty.clear();
    this.hooks.geometry(list);
  };

  private lastTap = { id: '', time: 0 };
  private onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    if (e.button !== 0 && e.button !== 1) return;
    this.finishDrag?.();
    cancelAnimationFrame(this.animation);
    const box = this.container.getBoundingClientRect();
    const hit = e.button === 0 ? this.hitNodeAt(e.clientX - box.left, e.clientY - box.top) : null;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (hit && this.textLayer?.dataset.id === hit.id() && this.textLayer.contains(e.target as Node)
      && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (this.textLayer.contains(window.getSelection()?.anchorNode ?? null)) window.getSelection()?.removeAllRanges();
      this.hooks.select([hit.id()]);
      return;
    }
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    this.clearNote();
    const start = this.clientToWorld(e.clientX, e.clientY);
    const view = this.viewport;
    const initial = this.hooks.selection();
    const boxSelect = !hit && e.button === 0 && e.shiftKey;
    if (hit && !initial.has(hit.id())) this.hooks.select(e.shiftKey ? [...initial, hit.id()] : [hit.id()]);
    const moving = hit ? this.selectedNodes().map(node => ({ node, ...node.position() })) : [];
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (boxSelect) {
        this.marquee.setAttrs({ visible: true, x: start.x + Math.min(0, dx / view.scale),
          y: start.y + Math.min(0, dy / view.scale), width: Math.abs(dx / view.scale), height: Math.abs(dy / view.scale) });
      } else if (hit) {
        this.draggingItem = true;
        for (const {node,x,y} of moving) node.position({ x: x + dx / view.scale, y: y + dy / view.scale });
        this.positionRelations();
      } else {
        this.panning = true;
        this.stage.position({ x: view.x + dx, y: view.y + dy });
        this.refresh(true);
      }
      this.updateCursor();
    };
    const up = (event?: Event) => {
      if (event instanceof PointerEvent && event.pointerId !== e.pointerId) return;
      this.finishDrag = undefined;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', up);
      window.removeEventListener('pointercancel', up);
      this.panning = this.draggingItem = false;
      this.updateCursor();
      if (boxSelect && moved) {
        const r = this.marquee;
        const ids = new Set(initial);
        for (const [id,n] of this.nodes) {
          if (!n.getAttr('hidden') && n.x() < r.x()+r.width() && n.x()+n.width() > r.x()
            && n.y() < r.y()+r.height() && n.y()+n.height() > r.y()) ids.add(id);
        }
        r.hide();
        this.hooks.select(ids);
      } else if (hit && moved) {
        this.hooks.geometry(moving.map(({node}) => this.geometryOf(node.id())!));
      } else if (!moved && e.button === 0) {
        if (!hit) {
          this.hooks.select([]);
          this.hooks.closeDetail();
        } else if (e.shiftKey && initial.has(hit.id())) {
          this.hooks.select([hit.id()]);
          const remove = this.hooks.selection();
          this.hooks.select([...initial].filter(id => !remove.has(id)));
        } else if (!e.shiftKey) {
          this.hooks.select([hit.id()]);
          if (e.pointerType === 'touch') {
            const time = performance.now();
            if (this.lastTap.id === hit.id() && time - this.lastTap.time < 350) this.hooks.openDetail(hit.id());
            this.lastTap = { id: hit.id(), time };
          }
        }
      }
    };
    this.finishDrag = up;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('blur', up);
    window.addEventListener('pointercancel', up);
  };
}
