<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ChevronDown, FolderOpen, Search, Settings, Upload, X } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { api } from '../api';

const store = useWorkspace();
const fileInput = ref<HTMLInputElement>();
const layoutInput = ref<HTMLInputElement>();
const searchFocused = ref(false);
const dirDialog = ref(false);
const dirPath = ref('');
const helpDialog = ref(false);

const showResults = computed(() => searchFocused.value && store.searching);

function onFilesPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) store.importFiles([...input.files], 'upload');
  input.value = '';
}

async function importDirectory() {
  if (!dirPath.value.trim()) return;
  try {
    const r = await store.importDirectory(dirPath.value.trim());
    dirDialog.value = false;
    ElMessage.success(`扫描到 ${r.scanned} 张图片，新建索引 ${r.added} 张`);
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function pick(itemId: string) {
  store.focusItem(itemId);
  searchFocused.value = false;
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
    await ElMessageBox.confirm(`删除画布「${current.name}」？仅删除画布布局，不影响原始图片。`, '删除画布', { type: 'warning' });
    await store.deleteCanvas(current.id);
  } catch (err) {
    if (err instanceof Error) ElMessage.error(err.message);
  }
}

async function exportLayout() {
  const layout = await store.exportLayout();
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
    ElMessage.success(missing ? `布局已导入，${missing} 张图片因文件未索引而跳过` : '布局已导入');
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function onSettings(cmd: string) {
  if (cmd === 'export') exportLayout();
  else if (cmd === 'import') layoutInput.value?.click();
  else if (cmd === 'help') helpDialog.value = true;
}

function onCanvasCommand(cmd: string) {
  if (cmd === 'new') newCanvas();
  else if (cmd === 'rename') renameCanvas();
  else if (cmd === 'delete') deleteCanvas();
  else store.loadCanvas(cmd);
}

const shortcuts = [
  ['滚轮', '缩放画布（以鼠标为中心）'],
  ['中键 / 空格 + 左键拖拽', '平移画布'],
  ['空白处左键拖拽', '框选图片'],
  ['Alt + 滚轮', '单独缩放鼠标所在的图片'],
  ['Shift + 1 / Shift + 2', '适应全部 / 适应选中'],
  ['Ctrl + 0', '恢复 100% 缩放'],
  ['Delete', '从画布移除（不删除原文件）'],
  ['Ctrl + Z / Ctrl + Shift + Z', '撤销 / 重做'],
  ['Ctrl + D', '复制图片'],
  ['Ctrl + G / Ctrl + Shift + G', '组合 / 取消组合'],
  ['[ / ]', '置底 / 置顶'],
  ['V / H', '选择工具 / 抓手工具'],
  ['Ctrl + V', '粘贴剪贴板图片'],
];
</script>

<template>
  <div class="topbar float-panel">
    <el-dropdown trigger="click" @command="onCanvasCommand">
      <button class="icon-btn title-btn">
        {{ store.activeCanvas?.name ?? '图片工作台' }}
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
    <span class="count">{{ store.itemCount }} 张图片</span>

    <div class="search">
      <Search :size="15" class="search-icon" />
      <input
        v-model="store.query"
        placeholder="搜索标题、文件名、标签、备注、路径"
        @focus="searchFocused = true"
        @blur="searchFocused = false"
        @keydown.esc="($event.target as HTMLInputElement).blur()"
      />
      <button v-if="store.query" class="clear" @mousedown.prevent="store.query = ''"><X :size="14" /></button>
      <div v-if="showResults" class="results float-panel" @mousedown.prevent>
        <div v-if="!store.searchResults.length" class="empty">画布中没有匹配的图片</div>
        <div v-for="r in store.searchResults" :key="r.item.id" class="result" @click="pick(r.item.id)">
          <img :src="api.thumbUrl(r.asset.id, 320)" loading="lazy" />
          <div class="meta">
            <div class="name">{{ r.asset.title || r.asset.fileName }}</div>
            <div class="sub">{{ r.asset.fileName }}</div>
          </div>
        </div>
      </div>
    </div>

    <button class="icon-btn" @click="dirDialog = true"><FolderOpen :size="16" />导入目录</button>
    <button class="icon-btn" @click="fileInput?.click()"><Upload :size="16" />上传图片</button>
    <el-dropdown trigger="click" @command="onSettings">
      <button class="icon-btn" title="设置"><Settings :size="16" /></button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item command="export">导出画布布局</el-dropdown-item>
          <el-dropdown-item command="import">导入画布布局</el-dropdown-item>
          <el-dropdown-item command="help" divided>快捷键说明</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="onFilesPicked" />
    <input ref="layoutInput" type="file" accept="application/json,.json" hidden @change="onLayoutPicked" />
  </div>

  <el-dialog v-model="dirDialog" title="导入本地目录" width="480px" append-to-body>
    <p class="hint">输入服务器可访问的文件夹路径，将递归扫描图片并建立索引，不会移动或修改原文件。</p>
    <el-input v-model="dirPath" placeholder="例如 D:\Pictures" clearable @keyup.enter="importDirectory" />
    <template #footer>
      <el-button @click="dirDialog = false">取消</el-button>
      <el-button type="primary" :loading="!!store.busy" @click="importDirectory">开始导入</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="helpDialog" title="快捷键说明" width="520px" append-to-body>
    <div v-for="[k, v] in shortcuts" :key="k" class="shortcut">
      <kbd>{{ k }}</kbd><span>{{ v }}</span>
    </div>
  </el-dialog>
</template>

<style scoped>
.topbar {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  max-width: calc(100vw - 32px);
}
.title-btn {
  font-weight: 600;
  font-size: 14px;
}
.count {
  font-size: 12px;
  color: #7a828e;
  margin: 0 8px 0 2px;
  white-space: nowrap;
}
.search {
  position: relative;
  display: flex;
  align-items: center;
  width: 320px;
  margin-right: 6px;
}
.search input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  padding: 0 28px 0 30px;
  border: 1px solid #e1e4ea;
  border-radius: 8px;
  background: #f7f8fa;
  font-size: 13px;
  outline: none;
}
.search input:focus {
  border-color: #4f8cff;
  background: #fff;
}
.search-icon {
  position: absolute;
  left: 9px;
  color: #8a919c;
}
.clear {
  position: absolute;
  right: 6px;
  display: flex;
  border: none;
  background: none;
  color: #8a919c;
  cursor: pointer;
}
.results {
  position: absolute;
  top: 40px;
  left: 0;
  right: 0;
  max-height: 380px;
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
  flex: 0 0 210px;
  font-family: inherit;
  color: #2f6fed;
}
</style>
