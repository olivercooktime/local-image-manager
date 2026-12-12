import { nativeApi } from '../native';
import { noteCard, noteHeight, noteWidth } from '../markdown';
import { ElMessage } from 'element-plus';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';
import { api } from '../api';
import { arrange, boundsOf, findFreeOrigin } from '../layout';
import type {
  ArrangeMode,
  CanvasItem,
  CanvasInfo,
  CanvasViewport,
  Asset,
} from '../types';

/** 一次可撤销的变更：id -> 变更前/后的状态（null 表示不存在） */
interface Change {
  id: string;
  before: CanvasItem | null;
  after: CanvasItem | null;
}

const HISTORY_LIMIT = 200;
const uid = () => crypto.randomUUID();

export const useWorkspace = defineStore('workspace', () => {
  // ---------- 基础状态 ----------
  const canvases = ref<CanvasInfo[]>([]);
  const activeCanvasId = ref('');
  const assets = shallowRef(new Map<string, Asset>());
  const items = shallowRef(new Map<string, CanvasItem>());
  const drawerItemId = ref<string | null>(null);
  const viewport = ref<CanvasViewport>({ x: 0, y: 0, scale: 1 });
  const stageSize = ref({ width: 1280, height: 720 });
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
  const editor = ref<{ id?: string; origin?: {x: number; y: number} } | null>(null);
  const listOpen = ref(false);
  const canvasAssets = computed(() => [...items.value.values()].flatMap(item => {
    const asset = assets.value.get(item.assetId);
    return asset ? [{item, asset}] : [];
  }));
  const itemCount = computed(() => items.value.size);

  const drawerItem = computed(() => (drawerItemId.value ? (items.value.get(drawerItemId.value) ?? null) : null));
  const drawerAsset = computed(() => (drawerItem.value ? (assets.value.get(drawerItem.value.assetId) ?? null) : null));

  const selection = shallowRef(new Set<string>());
  const groups = computed(() => {
    const map = new Map<string, CanvasItem[]>();
    for (const it of items.value.values()) {
      if (!it.groupId) continue;
      if (!map.has(it.groupId)) map.set(it.groupId, []);
      map.get(it.groupId)!.push(it);
    }
    return map;
  });
  const visibleItems = computed(() => {
    const visible = new Map(items.value);
    for (const members of groups.value.values()) {
      if (members[0].collapsed) {
        // 以最靠左的图片作为封面，平移和等比缩放不会改变封面。
        const cover = members.reduce((a,b) => a.x < b.x || (a.x === b.x && a.id < b.id) ? a : b);
        for (const it of members) if (it !== cover) visible.delete(it.id);
      }
    }
    return visible;
  });
  // 组内也记住实际点击的成员，复制时只取该成员。
  const copyTargetId = ref('');
  const copyTarget = computed(() => items.value.get(copyTargetId.value));
  function select(ids: Iterable<string>) {
    const requested = [...ids];
    const next = new Set<string>();
    for (const id of requested) {
      if (next.has(id)) continue;
      const it = items.value.get(id);
      if (!it) continue;
      if (it.groupId) groups.value.get(it.groupId)?.forEach(m => next.add(m.id));
      else next.add(id);
    }
    if (ids !== selection.value || !next.has(copyTargetId.value)) {
      copyTargetId.value = requested.filter(id => next.has(id)).at(-1) ?? '';
    }
    selection.value = next;
  }
  const selected = computed(() => [...selection.value].map(id => items.value.get(id)!).filter(Boolean));
  const singleGroup = computed(() => {
    const id = selected.value[0]?.groupId;
    return !!id && selected.value.every(it => it.groupId === id);
  });
  function group(action: 'group' | 'ungroup' | 'toggle') {
    if (action === 'group' && (selected.value.length < 2 || singleGroup.value)) return;
    if (action === 'toggle' && !singleGroup.value) return;
    const groupId = action === 'group' ? uid() : action === 'toggle' ? selected.value[0].groupId : null;
    const collapsed = action === 'toggle' && !selected.value[0].collapsed;
    commit(selected.value.map(before => ({ id: before.id, before, after: { ...before, groupId, collapsed, frame: action === 'toggle' ? before.frame : undefined } })));
  }
  function frameSelection(name: string) {
    const groupId = singleGroup.value ? selected.value[0].groupId : uid();
    commit(selected.value.map(before => ({ id:before.id, before,
      after:{...before,groupId,frame:name.trim() || undefined} })));
  }
  function toggleLink() {
    if (selected.value.length !== 2) return;
    const [a,b] = selected.value;
    const [from,to] = b.links?.includes(a.id) ? [b,a] : [a,b];
    const links = new Set(from.links);
    if (!links.delete(to.id)) links.add(to.id);
    commit([{id:from.id,before:from,after:{...from,links:[...links]}}]);
  }
  function removeSelected() {
    commit(selected.value.map(before => ({ id: before.id, before, after: null })));
  }
  function duplicateSelected() {
    const ids = new Map<string,string>();
    let z = Math.max(0, ...[...items.value.values()].map(it => it.zIndex));
    const copyIds = new Map(selected.value.map(it => [it.id,uid()]));
    const copies = [...selected.value].sort((a,b) => a.zIndex-b.zIndex).map(it => {
      if (it.groupId && !ids.has(it.groupId)) ids.set(it.groupId, uid());
      return { ...it, id: copyIds.get(it.id)!, links:it.links?.flatMap(id=>copyIds.get(id) ?? []), addedAt: Date.now(), x: it.x + 24, y: it.y + 24, zIndex: ++z,
        groupId: it.groupId ? ids.get(it.groupId)! : null };
    });
    commit(copies.map(after => ({id: after.id, before: null, after})));
    select(copies.map(it => it.id));
  }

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
    const kw = query.value.trim().toLowerCase();
    for (const it of items.value.values()) {
      if (matchedAssetIds.value.has(it.assetId) || it.markdown?.toLowerCase().includes(kw)) set.add(it.id);
    }
    return set;
  });
  const searchResults = computed(() => {
    if (!searching.value) return [];
    const out: { item: CanvasItem; asset?: Asset }[] = [];
    for (const it of items.value.values()) {
      const asset = assets.value.get(it.assetId);
      if (highlightIds.value?.has(it.id)) out.push({ item: it, asset });
      if (out.length >= 50) break;
    }
    return out;
  });

  // ---------- 持久化（拖拽过程中不写库，操作结束后批量保存） ----------
  const pendingUpsert = new Map<string, CanvasItem>();
  const pendingDelete = new Set<string>();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const viewportTimers = new Map<string, number>();

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushSave().catch(() => {}), 300);
  }

  let writing: Promise<void> | undefined;
  async function flushSave(): Promise<void> {
    if (writing) {
      await writing;
      return flushSave();
    }
    if (!pendingDelete.size && !pendingUpsert.size) return;
    writing = writeBatch().finally(() => { writing = undefined; });
    return writing;
  }

  async function writeBatch() {
    clearTimeout(saveTimer);
    const canvasId = activeCanvasId.value;
    const upserts = [...pendingUpsert.values()];
    const deletes = [...pendingDelete];
    pendingUpsert.clear();
    pendingDelete.clear();
    try {
      await Promise.all([
        deletes.length && api.deleteItems(deletes),
        upserts.length && api.saveItems(canvasId, upserts),
      ]);
    } catch (err) {
      // 失败的批次只恢复尚未被新操作覆盖的记录。
      if (canvasId === activeCanvasId.value) {
        for (const it of upserts) if (items.value.get(it.id) === it) pendingUpsert.set(it.id, it);
        for (const id of deletes) if (!items.value.has(id)) pendingDelete.add(id);
      }
      ElMessage.error('画布未保存，请检查本地服务后重试');
      throw err;
    }
  }

  function saveView(canvas: CanvasInfo) {
    clearTimeout(viewportTimers.get(canvas.id));
    viewportTimers.delete(canvas.id);
    return api.saveViewport(canvas.id, canvas.viewport);
  }

  function setViewport(v: CanvasViewport) {
    viewport.value = v;
    const canvas = activeCanvas.value;
    if (!canvas) return;
    canvas.viewport = v;
    clearTimeout(viewportTimers.get(canvas.id));
    viewportTimers.set(canvas.id, window.setTimeout(() => saveView(canvas), 250));
  }

  // ---------- 变更与历史 ----------
  function applyChanges(changes: Change[], direction: 'redo' | 'undo') {
    const next = new Map(items.value);
    for (const c of changes) {
      const state = direction === 'redo' ? c.after : c.before;
      if (state) {
        next.set(state.id, state);
        pendingUpsert.set(state.id, state);
        pendingDelete.delete(state.id);
      } else {
        next.delete(c.id);
        pendingUpsert.delete(c.id);
        pendingDelete.add(c.id);
      }
    }
    items.value = next;
    select(selection.value);
    if (drawerItemId.value && !next.has(drawerItemId.value)) drawerItemId.value = null;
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
    const last = localStorage.getItem('workspace.lastCanvas');
    await loadCanvas(list.find(c => c.id === last)?.id ?? list[0].id);
    ready.value = true;
  }

  let loadVersion = 0;
  async function loadCanvas(id: string) {
    const version = ++loadVersion;
    if (activeCanvas.value) {
      await Promise.all([flushSave(), saveView(activeCanvas.value)]);
    }
    const canvas = canvases.value.find((c) => c.id === id)!;
    const list = await api.listItems(id);
    if (version !== loadVersion) return;
    items.value = new Map(list.map((i) => [i.id, i]));
    drawerItemId.value = null;
    clearHistory();
    select([]);
    editor.value = null;
    activeCanvasId.value = id;
    localStorage.setItem('workspace.lastCanvas', id);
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
    await flushSave();
    clearTimeout(viewportTimers.get(id));
    viewportTimers.delete(id);
    await api.deleteCanvas(id);
    canvases.value = canvases.value.filter((c) => c.id !== id);
    if (activeCanvasId.value === id) {
      activeCanvasId.value = '';
      await loadCanvas(canvases.value[0].id);
    }
  }

  async function exportLayout() {
    if (activeCanvas.value) await saveView(activeCanvas.value);
    await flushSave();
    return api.exportCanvas(activeCanvasId.value);
  }

  async function importLayout(layout: unknown) {
    const { canvas, missing } = await api.importCanvas(layout);
    canvases.value.push(canvas);
    await loadCanvas(canvas.id);
    return missing;
  }

  // ---------- 详情抽屉 ----------
  function openDrawer(itemId: string) {
    const it = items.value.get(itemId);
    if (!it) return;
    if (it.markdown !== undefined) editor.value = { id: itemId };
    else drawerItemId.value = itemId;
  }

  function closeDrawer() {
    drawerItemId.value = null;
  }

  // ---------- 导入 ----------
  /** 把一批资源紧凑排列后放上画布；origin 为世界坐标，缺省放在当前视野中心 */
  function placeAssets(list: Asset[], origin?: { x: number; y: number }) {
    const seen = new Set([...items.value.values()].map(it => it.assetId));
    const count = list.length;
    list = list.filter(a => {
      if (seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    });
    if (count > list.length) ElMessage.info('已跳过 ' + (count - list.length) + ' 个重复资源');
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
      const item: CanvasItem = {
        id: uid(),
        assetId: list[Number(p.id)].id,
        addedAt: Date.now(),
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
    focusRequest.value = { ids, nonce: Date.now() };
  }

  async function importFiles(files: File[] | string[], source: 'upload' | 'clipboard', origin?: { x: number; y: number }) {
    const targetCanvas = activeCanvasId.value;
    if (!files.length) return;
    busy.value = `正在导入 ${files.length} 个文件…`;
    try {
      const created: Asset[] = [];
      // 分批上传，避免单个请求过大
      for (let i = 0; i < files.length; i += 20) {
        const batch = files.slice(i, i + 20);
        const incoming = typeof batch[0] === 'string'
          ? await nativeApi.importFiles(batch as string[])
          : await api.upload(batch as File[], source);
        created.push(...incoming);
      }
      const nextAssets = new Map(assets.value);
      created.forEach((a) => nextAssets.set(a.id, a));
      assets.value = nextAssets;
      if (targetCanvas === activeCanvasId.value) placeAssets(created, origin);
      else ElMessage.info('文件已保存到全部资源，可在需要的画布中添加');
    } catch (err) {
      ElMessage.error((err as Error).message);
    } finally {
      busy.value = '';
    }
  }

  function saveText(markdown: string) {
    if (!editor.value || !markdown.trim()) return;
    const {id, origin} = editor.value;
    const before = id ? items.value.get(id) : null;
    if (id && !before) return;
    const width = before?.width ?? noteWidth;
    const height = noteHeight(noteCard(markdown)) * width / noteWidth;
    const v = viewport.value;
    const after: CanvasItem = before ? { ...before, markdown, height } : {
      id: uid(), addedAt: Date.now(), assetId: '', markdown, width, height,
      x: origin?.x ?? (stageSize.value.width / 2 - v.x) / v.scale - width / 2,
      y: origin?.y ?? (stageSize.value.height / 2 - v.y) / v.scale - height / 2,
      groupId: null, zIndex: Math.max(0,...[...items.value.values()].map(it => it.zIndex)) + 1,
    };
    if (!before && !origin) {
      Object.assign(after, findFreeOrigin(after.x, after.y, after, [...items.value.values()]));
    }
    commit([{id: after.id, before: before ?? null, after}]);
    select([after.id]);
    editor.value = null;
    if (!before && !origin) {
      query.value = '';
      focusItem(after.id);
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

  function reorderItem(id: string, position: 'front' | 'back') {
    const target = items.value.get(id);
    if (!target) return;
    const all = [...items.value.values()].map((i) => i.zIndex);
    const z = position === 'front' ? Math.max(0, ...all) + 1 : Math.min(0, ...all) - 1;
    commit([{ id: target.id, before: target, after: { ...target, zIndex: z } }]);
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

  // 将每个组视为一个矩形，按组内相对坐标等比变换。
  function arrangeItems(mode: ArrangeMode) {
    const targets = [...items.value.values()];
    if (!targets.length) return;
    targets.sort((a,b) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x);
    const units = new Map<string, CanvasItem[]>();
    for (const it of targets) units.set(it.groupId ?? it.id, it.groupId ? groups.value.get(it.groupId)! : [it]);
    const boxes = [...units].map(([id, members]) => {
      const rect = boundsOf(members)!;
      const pixels = members.reduce((sum, it) => {
        const a = assets.value.get(it.assetId);
        return sum + (a ? a.originalWidth * a.originalHeight : it.width * it.height);
      }, 0);
      return { id, width: rect.width, height: rect.height, pixels };
    });
    const origin = boundsOf(targets)!;
    commit(arrange(mode, boxes).flatMap(p => {
      const members = units.get(p.id)!;
      const rect = boundsOf(members)!;
      const k = p.width / rect.width;
      return members.map(before => ({
        id: before.id, before, after: { ...before,
          x: origin.x + p.x + (before.x - rect.x) * k,
          y: origin.y + p.y + (before.y - rect.y) * k,
          width: before.width * k, height: before.height * k }
      }));
    }));
    focus('all');
  }

  // ---------- 文件资源元信息（自动保存） ----------
  const metaTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function updateAsset(id: string, patch: Partial<Pick<Asset, 'title' | 'tags' | 'remark'>>) {
    const asset = assets.value.get(id);
    if (!asset) return;
    const nextAssets = new Map(assets.value);
    nextAssets.set(id, { ...asset, ...patch });
    assets.value = nextAssets;
    clearTimeout(metaTimers.get(id));
    metaTimers.set(id,setTimeout(() => saveMeta(id).catch(() => ElMessage.error('资源信息保存失败')),500));
  }

  async function saveMeta(id: string) {
    clearTimeout(metaTimers.get(id));
    const a = assets.value.get(id);
    if (a) await api.updateAsset(id, { title:a.title, tags:a.tags, remark:a.remark });
    if (assets.value.get(id) === a) metaTimers.delete(id);
  }

  /** 删除磁盘上的原始文件及其所有画布实例，不可撤销 */
  async function deleteOriginal(assetId: string) {
    await flushSave();
    await api.deleteAsset(assetId, true);
    const nextAssets = new Map(assets.value);
    nextAssets.delete(assetId);
    assets.value = nextAssets;
    const nextItems = new Map(items.value);
    for (const it of nextItems.values()) if (it.assetId === assetId) nextItems.delete(it.id);
    items.value = nextItems;
    select(selection.value);
    if (drawerItemId.value && !nextItems.has(drawerItemId.value)) drawerItemId.value = null;
    clearHistory();
  }

  function focus(ids: string[] | 'all') {
    focusRequest.value = { ids, nonce: Date.now() };
  }

  function focusItem(id: string) {
    if (items.value.get(id)?.collapsed) {
      select([id]);
      group('toggle');
    }
    select([id]);
    focus([id]);
  }

  // 视图变化时保存状态；页面关闭前尽力写入
  watch(activeCanvasId, () => (previewAssetId.value = null));
  async function saveWorkspace() {
    await Promise.all([
      flushSave(),
      ...canvases.value.filter(c => viewportTimers.has(c.id)).map(saveView),
      ...[...metaTimers.keys()].map(saveMeta),
    ]);
  }
  window.addEventListener('pagehide', saveWorkspace);
  Object.assign(window, { saveBeforeClose: async () => {
    if (busy.value || editor.value) return false;
    await saveWorkspace();
    return true;
  }});

  return {
    frameSelection, toggleLink, flushSave, copyTarget, editor, listOpen, canvasAssets, saveText,
    visibleItems, selection, selected, singleGroup, select, group, removeSelected, duplicateSelected,
    canvases, activeCanvasId, activeCanvas, assets, items, drawerItemId, viewport, stageSize, query,
    previewAssetId, busy, ready, focusRequest, canUndo, canRedo, itemCount, drawerAsset,
    drawerItem, searching, highlightIds, searchResults,
    init, loadCanvas, createCanvas, renameCanvas, deleteCanvas, exportLayout, importLayout, setViewport,
    openDrawer, closeDrawer, importFiles, placeAssets, updateGeometry,
    reorderItem, resetItemScale, arrangeItems,
    updateAsset, deleteOriginal, undo, redo, focus, focusItem,
  };
});
