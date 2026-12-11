import { defineStore } from 'pinia';
import { computed, ref, shallowRef, triggerRef, watch } from 'vue';
import { api } from '../api';
import { arrange, boundsOf, findFreeOrigin } from '../layout';
import type {
  ArrangeMode,
  CanvasImage,
  CanvasInfo,
  CanvasViewport,
  ImageAsset,
  ToolMode,
} from '../types';

/** 一次可撤销的变更：id -> 变更前/后的状态（null 表示不存在） */
interface Change {
  id: string;
  before: CanvasImage | null;
  after: CanvasImage | null;
}

const HISTORY_LIMIT = 200;
const uid = () => crypto.randomUUID();

export const useWorkspace = defineStore('workspace', () => {
  // ---------- 基础状态 ----------
  const canvases = ref<CanvasInfo[]>([]);
  const activeCanvasId = ref('');
  const assets = shallowRef(new Map<string, ImageAsset>());
  const items = shallowRef(new Map<string, CanvasImage>());
  const selection = ref<string[]>([]);
  const viewport = ref<CanvasViewport>({ x: 0, y: 0, scale: 1 });
  const stageSize = ref({ width: 1280, height: 720 });
  const tool = ref<ToolMode>('select');
  const query = ref('');
  const previewAssetId = ref<string | null>(null);
  const busy = ref('');
  const ready = ref(false);
  /** 视图聚焦请求：引擎监听 nonce 变化后执行平移/缩放 */
  const focusRequest = ref<{ ids: string[] | 'all'; nonce: number } | null>(null);

  const undoStack: Change[][] = [];
  const redoStack: Change[][] = [];
  const historyVersion = ref(0);
  const canUndo = computed(() => (historyVersion.value, undoStack.length > 0));
  const canRedo = computed(() => (historyVersion.value, redoStack.length > 0));

  const activeCanvas = computed(() => canvases.value.find((c) => c.id === activeCanvasId.value));
  const itemCount = computed(() => items.value.size);

  const selectedItems = computed(() =>
    selection.value.map((id) => items.value.get(id)).filter((i): i is CanvasImage => !!i)
  );
  const drawerAsset = computed(() => {
    if (selection.value.length !== 1) return null;
    const item = items.value.get(selection.value[0]);
    return item ? (assets.value.get(item.assetId) ?? null) : null;
  });
  const drawerItem = computed(() => (selection.value.length === 1 ? (items.value.get(selection.value[0]) ?? null) : null));

  // ---------- 搜索 ----------
  const searching = computed(() => query.value.trim().length > 0);
  const matchedAssetIds = computed(() => {
    const kw = query.value.trim().toLowerCase();
    const set = new Set<string>();
    if (!kw) return set;
    for (const a of assets.value.values()) {
      const hay = [a.title, a.fileName, a.filePath, a.remark, ...a.tags].join('\n').toLowerCase();
      if (hay.includes(kw)) set.add(a.id);
    }
    return set;
  });
  /** 画布中命中搜索的图片对象 id；未搜索时为 null */
  const highlightIds = computed<Set<string> | null>(() => {
    if (!searching.value) return null;
    const set = new Set<string>();
    for (const it of items.value.values()) if (matchedAssetIds.value.has(it.assetId)) set.add(it.id);
    return set;
  });
  const searchResults = computed(() => {
    if (!searching.value) return [];
    const out: { item: CanvasImage; asset: ImageAsset }[] = [];
    for (const it of items.value.values()) {
      const asset = assets.value.get(it.assetId);
      if (asset && matchedAssetIds.value.has(asset.id)) out.push({ item: it, asset });
      if (out.length >= 50) break;
    }
    return out;
  });

  // ---------- 持久化（拖拽过程中不写库，操作结束后批量保存） ----------
  const pendingUpsert = new Map<string, CanvasImage>();
  const pendingDelete = new Set<string>();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let viewportTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
  }

  async function flushSave() {
    clearTimeout(saveTimer);
    const canvasId = activeCanvasId.value;
    const upserts = [...pendingUpsert.values()];
    const deletes = [...pendingDelete];
    pendingUpsert.clear();
    pendingDelete.clear();
    if (deletes.length) await api.deleteItems(deletes);
    if (upserts.length) await api.saveItems(canvasId, upserts);
  }

  function setViewport(v: CanvasViewport) {
    viewport.value = v;
    clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      if (activeCanvasId.value) api.saveViewport(activeCanvasId.value, v);
    }, 600);
  }

  // ---------- 变更与历史 ----------
  function applyChanges(changes: Change[], direction: 'redo' | 'undo') {
    for (const c of changes) {
      const state = direction === 'redo' ? c.after : c.before;
      if (state) {
        items.value.set(state.id, state);
        pendingUpsert.set(state.id, state);
        pendingDelete.delete(state.id);
      } else {
        items.value.delete(c.id);
        pendingUpsert.delete(c.id);
        pendingDelete.add(c.id);
      }
    }
    selection.value = selection.value.filter((id) => items.value.has(id));
    triggerRef(items);
    scheduleSave();
  }

  function commit(changes: Change[]) {
    const real = changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
    if (!real.length) return;
    applyChanges(real, 'redo');
    undoStack.push(real);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
    historyVersion.value++;
  }

  function undo() {
    const changes = undoStack.pop();
    if (!changes) return;
    applyChanges(changes, 'undo');
    redoStack.push(changes);
    historyVersion.value++;
  }

  function redo() {
    const changes = redoStack.pop();
    if (!changes) return;
    applyChanges(changes, 'redo');
    undoStack.push(changes);
    historyVersion.value++;
  }

  function clearHistory() {
    undoStack.length = 0;
    redoStack.length = 0;
    historyVersion.value++;
  }

  // ---------- 加载 ----------
  async function init() {
    const [list, allAssets] = await Promise.all([api.listCanvases(), api.listAssets()]);
    canvases.value = list;
    assets.value = new Map(allAssets.map((a) => [a.id, a]));
    await loadCanvas(list[0].id);
    ready.value = true;
  }

  async function loadCanvas(id: string) {
    if (activeCanvasId.value) await flushSave();
    const canvas = canvases.value.find((c) => c.id === id)!;
    const list = await api.listItems(id);
    items.value = new Map(list.map((i) => [i.id, i]));
    selection.value = [];
    clearHistory();
    activeCanvasId.value = id;
    viewport.value = { ...canvas.viewport };
  }

  async function createCanvas(name: string) {
    const canvas = await api.createCanvas(name);
    canvases.value.push(canvas);
    await loadCanvas(canvas.id);
  }

  async function renameCanvas(id: string, name: string) {
    await api.renameCanvas(id, name);
    const c = canvases.value.find((x) => x.id === id);
    if (c) c.name = name;
  }

  async function deleteCanvas(id: string) {
    await api.deleteCanvas(id);
    canvases.value = canvases.value.filter((c) => c.id !== id);
    if (activeCanvasId.value === id) {
      activeCanvasId.value = '';
      await loadCanvas(canvases.value[0].id);
    }
  }

  async function exportLayout() {
    await flushSave();
    return api.exportCanvas(activeCanvasId.value);
  }

  async function importLayout(layout: unknown) {
    const { canvas, missing } = await api.importCanvas(layout);
    canvases.value.push(canvas);
    await loadCanvas(canvas.id);
    return missing;
  }

  // ---------- 选择 ----------
  /** 选中时自动扩展到同组图片 */
  function expandGroups(ids: string[]) {
    const groups = new Set<string>();
    for (const id of ids) {
      const g = items.value.get(id)?.groupId;
      if (g) groups.add(g);
    }
    if (!groups.size) return ids;
    const out = new Set(ids);
    for (const it of items.value.values()) if (it.groupId && groups.has(it.groupId)) out.add(it.id);
    return [...out];
  }

  function select(ids: string[], additive = false) {
    const expanded = expandGroups(ids);
    if (!additive) {
      selection.value = expanded;
      return;
    }
    const current = new Set(selection.value);
    const allIn = expanded.every((id) => current.has(id));
    for (const id of expanded) allIn ? current.delete(id) : current.add(id);
    selection.value = [...current];
  }

  function clearSelection() {
    selection.value = [];
  }

  function selectAll() {
    selection.value = [...items.value.keys()];
  }

  // ---------- 导入 ----------
  /** 把一批资源紧凑排列后放上画布；origin 为世界坐标，缺省放在当前视野中心 */
  function placeAssets(list: ImageAsset[], origin?: { x: number; y: number }) {
    if (!list.length) return;
    const placed = arrange(
      'compact',
      list.map((a, i) => ({ id: String(i), width: a.originalWidth, height: a.originalHeight }))
    );
    const block = boundsOf(placed)!;
    const vp = viewport.value;
    const start = origin ?? {
      x: (stageSize.value.width / 2 - vp.x) / vp.scale - block.width / 2,
      y: (stageSize.value.height / 2 - vp.y) / vp.scale - block.height / 2,
    };
    const free = findFreeOrigin(start.x, start.y, block, [...items.value.values()]);
    let z = Math.max(0, ...[...items.value.values()].map((i) => i.zIndex)) + 1;
    const changes: Change[] = placed.map((p) => {
      const item: CanvasImage = {
        id: uid(),
        assetId: list[Number(p.id)].id,
        x: free.x + p.x,
        y: free.y + p.y,
        width: p.width,
        height: p.height,
        zIndex: z++,
        groupId: null,
      };
      return { id: item.id, before: null, after: item };
    });
    commit(changes);
    const ids = changes.map((c) => c.id);
    selection.value = list.length === 1 ? ids : [];
    focusRequest.value = { ids, nonce: Date.now() };
  }

  async function importFiles(files: File[], source: 'upload' | 'clipboard', origin?: { x: number; y: number }) {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    busy.value = `正在导入 ${images.length} 张图片…`;
    try {
      const created: ImageAsset[] = [];
      // 分批上传，避免单个请求过大
      for (let i = 0; i < images.length; i += 20) {
        created.push(...(await api.upload(images.slice(i, i + 20), source)));
      }
      created.forEach((a) => assets.value.set(a.id, a));
      triggerRef(assets);
      placeAssets(created, origin);
    } finally {
      busy.value = '';
    }
  }

  async function importDirectory(dirPath: string) {
    busy.value = '正在扫描目录…';
    try {
      const result = await api.scan(dirPath);
      result.assets.forEach((a) => assets.value.set(a.id, a));
      triggerRef(assets);
      // 只放置画布上还没有实例的图片，避免重复扫描产生重复对象
      const onCanvas = new Set([...items.value.values()].map((i) => i.assetId));
      placeAssets(result.assets.filter((a) => !onCanvas.has(a.id)));
      return result;
    } finally {
      busy.value = '';
    }
  }

  // ---------- 图片对象操作 ----------
  /** 提交几何变更（拖拽、缩放结束后调用） */
  function updateGeometry(list: { id: string; x: number; y: number; width: number; height: number }[]) {
    commit(
      list.flatMap((g) => {
        const before = items.value.get(g.id);
        return before ? [{ id: g.id, before, after: { ...before, ...g } }] : [];
      })
    );
  }

  function removeSelected() {
    commit(selectedItems.value.map((i) => ({ id: i.id, before: i, after: null })));
    selection.value = [];
  }

  function duplicateSelected() {
    let z = Math.max(0, ...[...items.value.values()].map((i) => i.zIndex)) + 1;
    const copies = selectedItems.value.map((i) => ({ ...i, id: uid(), x: i.x + 24, y: i.y + 24, zIndex: z++, groupId: null }));
    commit(copies.map((c) => ({ id: c.id, before: null, after: c })));
    selection.value = copies.map((c) => c.id);
  }

  function reorder(position: 'front' | 'back') {
    const sel = [...selectedItems.value].sort((a, b) => a.zIndex - b.zIndex);
    const all = [...items.value.values()].map((i) => i.zIndex);
    let z = position === 'front' ? Math.max(0, ...all) + 1 : Math.min(0, ...all) - sel.length;
    commit(sel.map((i) => ({ id: i.id, before: i, after: { ...i, zIndex: z++ } })));
  }

  function groupSelected() {
    if (selectedItems.value.length < 2) return;
    const gid = uid();
    commit(selectedItems.value.map((i) => ({ id: i.id, before: i, after: { ...i, groupId: gid } })));
  }

  function ungroupSelected() {
    commit(selectedItems.value.filter((i) => i.groupId).map((i) => ({ id: i.id, before: i, after: { ...i, groupId: null } })));
  }

  /** 把图片恢复为原始尺寸比例（保持中心点不变） */
  function resetItemScale(ids: string[]) {
    commit(
      ids.flatMap((id) => {
        const it = items.value.get(id);
        const a = it && assets.value.get(it.assetId);
        if (!it || !a) return [];
        const h = it.height;
        const w = (a.originalWidth / a.originalHeight) * h;
        return [{ id, before: it, after: { ...it, width: w, height: h, x: it.x + (it.width - w) / 2 } }];
      })
    );
  }

  /** 自动排列：对选中图片或全部图片生效 */
  function arrangeItems(mode: ArrangeMode, onlySelected: boolean) {
    const targets = (onlySelected && selection.value.length ? selectedItems.value : [...items.value.values()]).slice();
    if (!targets.length) return;
    // 按视觉阅读顺序排列，使结果与用户当前看到的先后一致
    targets.sort((a, b) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x);
    const placed = arrange(mode, targets.map((t) => ({ id: t.id, width: t.width, height: t.height })));
    const old = boundsOf(targets)!;
    const block = boundsOf(placed)!;
    const targetIds = new Set(targets.map((t) => t.id));
    const others = [...items.value.values()].filter((i) => !targetIds.has(i.id));
    const origin = findFreeOrigin(old.x, old.y, block, others);
    commit(
      placed.map((p) => {
        const before = items.value.get(p.id)!;
        return { id: p.id, before, after: { ...before, x: origin.x + p.x, y: origin.y + p.y, width: p.width, height: p.height } };
      })
    );
    focusRequest.value = { ids: targets.map((t) => t.id), nonce: Date.now() };
  }

  // ---------- 图片资源元信息（自动保存） ----------
  const metaTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function updateAsset(id: string, patch: Partial<Pick<ImageAsset, 'title' | 'tags' | 'remark'>>) {
    const asset = assets.value.get(id);
    if (!asset) return;
    assets.value.set(id, { ...asset, ...patch });
    triggerRef(assets);
    clearTimeout(metaTimers.get(id));
    metaTimers.set(
      id,
      setTimeout(() => {
        const a = assets.value.get(id);
        if (a) api.updateAsset(id, { title: a.title, tags: a.tags, remark: a.remark });
      }, 500)
    );
  }

  /** 删除磁盘上的原始文件及其所有画布实例，不可撤销 */
  async function deleteOriginal(assetId: string) {
    await api.deleteAsset(assetId, true);
    assets.value.delete(assetId);
    triggerRef(assets);
    for (const it of [...items.value.values()]) if (it.assetId === assetId) items.value.delete(it.id);
    triggerRef(items);
    selection.value = selection.value.filter((id) => items.value.has(id));
    clearHistory();
  }

  function focus(ids: string[] | 'all') {
    focusRequest.value = { ids, nonce: Date.now() };
  }

  function focusItem(id: string) {
    select([id]);
    focus([id]);
  }

  // 视图变化时保存状态；页面关闭前尽力写入
  watch(activeCanvasId, () => (previewAssetId.value = null));
  window.addEventListener('pagehide', () => {
    flushSave();
  });

  return {
    canvases, activeCanvasId, activeCanvas, assets, items, selection, viewport, stageSize, tool, query,
    previewAssetId, busy, ready, focusRequest, canUndo, canRedo, itemCount, selectedItems, drawerAsset,
    drawerItem, searching, highlightIds, searchResults,
    init, loadCanvas, createCanvas, renameCanvas, deleteCanvas, exportLayout, importLayout, setViewport,
    select, clearSelection, selectAll, importFiles, importDirectory, placeAssets, updateGeometry,
    removeSelected, duplicateSelected, reorder, groupSelected, ungroupSelected, resetItemScale, arrangeItems,
    updateAsset, deleteOriginal, undo, redo, focus, focusItem,
  };
});
