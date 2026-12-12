<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ChevronDown, List, Type, Search, Settings2, Upload, X } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { desktop, pickFiles, saveAs, switchLibrary } from '../native';
import { api } from '../api';

const store = useWorkspace();
const fileInput = ref<HTMLInputElement>();
const layoutInput = ref<HTMLInputElement>();
const searchFocused = ref(false);

const helpDialog = ref(false);

const searchInput = ref<HTMLInputElement>();
const searchOpen = ref(false);
function openSearch() {
  searchOpen.value = window.matchMedia('(max-width: 720px)').matches;
  nextTick(() => searchInput.value?.focus());
}
function closeSearch() {
  searchOpen.value = false;
  searchInput.value?.blur();
}
function shortcut(e: KeyboardEvent) {
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing &&
      !(e.target as HTMLElement)?.closest('input, textarea, [contenteditable], [role="dialog"]') &&
      !store.listOpen && !store.editor && !helpDialog.value && !store.previewAssetId) {
    e.preventDefault();
    openSearch();
  }
}
onMounted(() => window.addEventListener('keydown', shortcut));
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut));
async function upload() {
  if (!desktop) return fileInput.value?.click();
  try {
    const paths = await pickFiles();
    if (paths?.length) await store.importFiles(paths, 'upload');
  } catch (err) { ElMessage.error(String(err)); }
}
defineExpose({ showHelp: () => helpDialog.value = true, upload });

const showResults = computed(() => searchFocused.value && store.searching);

function onFilesPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) store.importFiles([...input.files], 'upload');
  input.value = '';
}

function pick(itemId: string) {
  store.focusItem(itemId);
  closeSearch();
}

async function newCanvas() {
  try {
    const { value } = await ElMessageBox.prompt('画布名称', '新建画布', { inputValue: `画布 ${store.canvases.length + 1}` });
    await store.createCanvas(value);
  } catch {
    /* 取消 */
  }
}

async function renameCanvas() {
  const current = store.activeCanvas;
  if (!current) return;
  try {
    const { value } = await ElMessageBox.prompt('画布名称', '重命名画布', { inputValue: current.name });
    await store.renameCanvas(current.id, value);
  } catch {
    /* 取消 */
  }
}

async function deleteCanvas() {
  const current = store.activeCanvas;
  if (!current) return;
  try {
    await ElMessageBox.confirm(`删除画布「${current.name}」？仅删除画布布局，不影响原始资源。`, '删除画布', { type: 'warning' });
    await store.deleteCanvas(current.id);
  } catch (err) {
    if (err instanceof Error) ElMessage.error(err.message);
  }
}

async function exportLayout() {
  const layout = await store.exportLayout();
  if (desktop) return saveAs((store.activeCanvas?.name || 'canvas') + '.layout.json',{layout}).catch(e=>ElMessage.error(String(e)));
  const blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${store.activeCanvas?.name ?? 'canvas'}.layout.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function onLayoutPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const missing = await store.importLayout(JSON.parse(await file.text()));
    ElMessage.success(missing ? `布局已导入，${missing} 个资源因文件未索引而跳过` : '布局已导入');
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function onSettings(cmd: string) {
  if (cmd === 'library') switchLibrary().catch(e=>ElMessage.error(String(e)));
  else if (cmd === 'export') exportLayout();
  else if (cmd === 'import') layoutInput.value?.click();
  else if (cmd === 'help') helpDialog.value = true;
}

function onCanvasCommand(cmd: string) {
  if (cmd === 'new') newCanvas();
  else if (cmd === 'rename') renameCanvas();
  else if (cmd === 'delete') deleteCanvas();
  else store.loadCanvas(cmd);
}

const shortcutLabel = (key: string) => /Mac/i.test(navigator.platform) ? key.replaceAll('Ctrl','⌘').replaceAll('Alt','Option') : key;
const shortcuts = [
  ['T / 双击文本', '新增 / 编辑文本'],
  ['Ctrl + Enter', '保存文本'],
  ['/', '搜索当前画布'],
  ['滚轮', '缩放画布（以鼠标为中心）'],
  ['空白处拖拽 / 中键拖拽', '平移画布'],
  ['单击 / 拖动资源', '选择 / 移动所选资源'],
  ['Shift + 单击 / 空白处拖动', '增减选择 / 追加框选'],
  ['Ctrl + 滚轮（悬停资源）', '等比缩放所选资源'],
  ['Ctrl + A / Esc', '全选 / 取消选择'],
  ['Ctrl + G / Ctrl + Shift + G', '组合 / 取消组合'],
  ['F', '折叠 / 展开所选组合'],
  ['Ctrl + Shift + C / Ctrl + Alt + C', '复制路径 / 文件名'],
  ['Ctrl + C', '复制文件、文本或选中文字'],
  ['拖动正文 / 拖动留白', '选择文字 / 移动文本卡'],
  ['Ctrl + D / Delete', '创建副本 / 从画布移除'],
  ['方向键 / Shift + 方向键', '微调 1 / 10 像素'],
  ['Shift + 2', '适应选区'],
  ['双击资源', '打开资源详情'],
  ['右键资源', '打开资源快捷菜单'],
  ['Shift + 1', '适应全部元素'],
  ['Ctrl + 0', '恢复 100% 缩放'],
  ['Ctrl + Z / Ctrl + Shift + Z', '撤销 / 重做'],
  ['Ctrl + V', '粘贴文件或文本'],
  ['Esc', '关闭详情抽屉 / 预览'],
];
</script>

<template>
  <header class="topbar" :class="{ searching: searchOpen }">
    <div class="identity" :title="store.activeCanvas?.name">
      <svg class="mark" width="36" height="36" viewBox="0 0 36 36" aria-label="LocalCanvas" role="img">
        <rect width="36" height="36" rx="11" fill="#6251dc"/>
        <rect x="7" y="10" width="17" height="16" rx="3" transform="rotate(-13 15 18)" fill="#c5bcff"/>
        <rect x="11" y="9" width="18" height="17" rx="3.5" fill="white" stroke="#6251dc" stroke-width="1.5"/>
        <circle cx="16.3" cy="14.1" r="1.8" fill="#7966ef"/>
        <path d="M13 23l4-5 2.5 2 4-5 3.5 4.5V23z" fill="#6251dc"/>
      </svg>
    <el-dropdown trigger="click" @command="onCanvasCommand">
      <button class="icon-btn title-btn">
        <span>{{ store.activeCanvas?.name ?? 'LocalCanvas' }}</span>
        <ChevronDown :size="14" />
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-for="c in store.canvases" :key="c.id" :command="c.id">
            <b v-if="c.id === store.activeCanvasId">{{ c.name }}</b>
            <span v-else>{{ c.name }}</span>
          </el-dropdown-item>
          <el-dropdown-item command="new" divided>新建画布</el-dropdown-item>
          <el-dropdown-item command="rename">重命名当前画布</el-dropdown-item>
          <el-dropdown-item command="delete" :disabled="store.canvases.length <= 1">删除当前画布</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <span class="count">{{ store.canvasAssets.length }} 个资源</span>

    </div>
    <div class="search" :class="{ expanded: searchOpen }">
      <Search :size="15" class="search-icon" />
      <input
        ref="searchInput"
        v-model="store.query"
        aria-label="搜索当前画布"
        placeholder="搜索资源、标签或文本"
        @focus="searchFocused = true"
        @blur="searchFocused = false"
        @keydown.esc="closeSearch" @keydown.enter="store.searchResults[0] && pick(store.searchResults[0].item.id)"
      />
      <span v-if="!store.query && !searchFocused" class="key">/</span>
      <button v-if="store.query" class="clear" aria-label="清空搜索" @mousedown.prevent @click="store.query = ''"><X :size="14" /></button>
      <button class="icon-btn cancel" @click="closeSearch">取消</button>
      <div v-if="showResults" class="results float-panel" @mousedown.prevent>
        <div v-if="!store.searchResults.length" class="empty">画布中没有匹配的内容</div>
        <div v-for="r in store.searchResults" :key="r.item.id" class="result" @click="pick(r.item.id)">
          <img v-if="r.asset" :src="api.thumbUrl(r.asset.id, 320)" loading="lazy" /><Type v-else :size="20" />
          <div class="meta">
            <div class="name">{{ r.asset?.title || r.asset?.fileName || r.item.markdown }}</div>
            <div class="sub">{{ r.asset?.fileName || '画布文本' }}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="actions">
      <button class="icon-btn mobile-search" :class="{ filtered: store.query }" title="搜索资源" @click="openSearch"><Search :size="19" /></button>
      <button class="icon-btn folder" title="资源列表" @click="store.listOpen = true"><List :size="18" /><span>资源列表</span></button>
      <button class="icon-btn folder" title="添加文本 (T)" @click="store.editor = {}"><Type :size="18" /><span>文本</span></button>
    <button class="icon-btn primary" title="导入文件" @click="upload"><Upload :size="17" /><span>导入文件</span></button>
    <el-dropdown trigger="click" @command="onSettings">
      <button class="icon-btn" title="设置"><Settings2 :size="19" /></button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="desktop" command="library">切换已有素材库</el-dropdown-item>
          <el-dropdown-item command="export">导出画布布局</el-dropdown-item>
          <el-dropdown-item command="import">导入画布布局</el-dropdown-item>
          <el-dropdown-item command="help" divided>快捷键说明</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    </div>
    <input ref="fileInput" type="file" multiple hidden @change="onFilesPicked" />
    <input ref="layoutInput" type="file" accept="application/json,.json" hidden @change="onLayoutPicked" />
  </header>



  <el-dialog v-model="helpDialog" title="快捷键说明" width="520px" append-to-body>
    <div style="max-height: 65vh; overflow: auto">
      <div v-for="[k, v] in shortcuts" :key="k" class="shortcut">
          <kbd>{{ shortcutLabel(k) }}</kbd><span>{{ v }}</span>
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
.topbar {
  position: relative;
  height: var(--header);
  padding: 0 var(--edge);
  box-sizing: border-box;
  z-index: 40;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(240px, 32vw, 580px) minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  background: white;
  border-bottom: 1px solid #e3e5ed;
}
.identity, .actions, .search { display: flex; align-items: center; min-width: 0; }
.identity { gap: 6px; }
.identity :deep(.el-dropdown) { min-width: 0; }
.identity .mark, .count { flex: none; }
.actions { justify-self: end; gap: 8px; }
.title-btn { min-width: 0; color: #1c2131; font-size: 17px; font-weight: 650; }
.title-btn span { overflow: hidden; text-overflow: ellipsis; }
.count { font-size: 12px; color: #697187; padding-left: 14px; border-left: 1px solid #e2e4eb; }
.folder { border: 1px solid #e0e3eb; }
.search { position: relative; }
.search input {
  min-width: 0; width: 100%; height: 39px; box-sizing: border-box;
  padding: 0 38px; border: 1px solid transparent; border-radius: 11px;
  background: #f3f4f8; font-size: 14px; outline: none; color: #272a3a;
}
.search input::placeholder { color: #81889a; }
.search input:focus { border-color: #a89cf6; background: white; box-shadow: 0 0 0 3px #6351dc0e; }
.search-icon { position: absolute; left: 14px; color: #73798b; pointer-events: none; }
.key, .clear { position: absolute; right: 10px; color: #83899a; }
.key { padding: 0 6px; border-radius: 5px; border: 1px solid #dddfea; font: 13px/20px monospace; }
.clear { display: flex; padding: 6px; border: none; cursor: pointer; background: none; }
.cancel, .mobile-search { display: none; }
@media (max-width: 1240px) {
  .topbar { grid-template-columns: minmax(0, 1fr) minmax(200px, 34vw) auto; }
  .folder span { display: none; }
  .folder { border: none; }
  .count { display: none; }
  .actions { gap: 3px; }
}
@media (max-width: 720px) {
  .topbar { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; }
  .mark { width: 31px; height: 31px; }
  .title-btn { font-size: 15px; padding: 0 4px; gap: 3px; }
  .search { display: none; }
  .mobile-search, .cancel { display: inline-flex; }
  .filtered { color: var(--accent); background: #f2efff; }
  .search.expanded { display: flex; grid-column: 1/-1; }
  .expanded .clear { right: 52px; }
  .expanded .key, .searching .identity, .searching .actions { display: none; }
  .expanded input { font-size: 16px; }
  .actions .icon-btn { padding: 0 9px; }
}
@media (max-width: 540px) {
  .primary span { display: none; }
  .actions { gap: 1px; }
  .actions .icon-btn { padding: 0 7px; min-width: 34px; }
}
@media (max-width: 370px) { .mark { display: none; } }
.results {
  position: absolute;
  top: 46px;
  left: 0;
  right: 0;
  max-height: min(380px, 60dvh);
  overflow-y: auto;
  padding: 6px;
}
.empty {
  padding: 14px;
  text-align: center;
  font-size: 13px;
  color: #8a919c;
}
.result {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px;
  border-radius: 8px;
  cursor: pointer;
}
.result:hover {
  background: #f0f4ff;
}
.result img {
  width: 40px;
  height: 40px;
  object-fit: cover;
  border-radius: 6px;
  background: #e4e7ec;
}
.meta {
  min-width: 0;
}
.name {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sub {
  font-size: 11px;
  color: #8a919c;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hint {
  margin: 0 0 12px;
  font-size: 13px;
  color: #6b7280;
}
.shortcut {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 6px 0;
  font-size: 13px;
  border-bottom: 1px solid #f0f1f3;
}
kbd {
  flex: 0 0 48%;
  font-family: inherit;
  color: #2f6fed;
}
</style>
