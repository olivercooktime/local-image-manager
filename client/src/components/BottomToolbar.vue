<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { copySelection, selectedWords } from '../clipboard';
import { computed } from 'vue';
import { LayoutGrid, Scan, Redo2, Undo2, Plus, Minus, X, Copy, Trash2, ChevronDown } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';
import type { ArrangeMode } from '../types';

const store = useWorkspace();
const percent = computed(() => `${Math.round(store.viewport.scale * 100)}%`);

async function nameFrame() {
  const value = store.selected[0]?.frame || '';
  const input = await ElMessageBox.prompt('输入画框名称，留空可移除边框并保留组合', '命名画框', {
    inputValue:value, inputPattern:/^.{0,80}$/,inputErrorMessage:'限 80 字',confirmButtonText:'保存',cancelButtonText:'取消'
  }).catch(()=>null);
  if (input) store.frameSelection(input.value || '');
}
function arrange(mode: string) {
  store.arrangeItems(mode as ArrangeMode);
}
</script>

<template>
  <div v-if="store.selection.size" class="selection-bar float-panel">
    <span>{{ store.singleGroup ? '组合' : '已选' }} · {{ store.selection.size }} 项</span>
    <button v-if="store.selected.length === 1 && store.selected[0].markdown !== undefined" class="icon-btn" @click="store.openDrawer(store.selected[0].id)">编辑</button>
    <button v-if="store.singleGroup" class="icon-btn" title="折叠 / 展开 (F)" @click="store.group('toggle')">{{ store.selected[0].collapsed ? '展开' : '折叠' }}</button>
    <button v-if="store.singleGroup" class="icon-btn" title="Ctrl + Shift + G" @click="store.group('ungroup')">取消组合</button>
    <button v-else-if="store.selection.size > 1" class="icon-btn" title="Ctrl + G" @click="store.group('group')">组合</button>
    <button v-if="store.selection.size > 1" class="icon-btn" title="命名画框" @click="nameFrame">画框</button>
    <button v-if="store.selection.size === 2" class="icon-btn" title="连接或断开两个元素" @click="store.toggleLink()">{{ store.selected.some(i=>i.links?.some(id=>store.selection.has(id))) ? '断开' : '连线' }}</button>
    <button class="icon-btn" title="复制到剪贴板 (Ctrl + C)" @mousedown.prevent @click="copySelection(store.selected, 'copy', selectedWords())"><Copy  :size="17" /><span>复制</span></button>
    <button class="icon-btn" title="仅从画布移除 (Delete)" @click="store.removeSelected()"><Trash2  :size="17" /><span>移除</span></button>
    <button class="icon-btn" title="取消选择 (Esc)" @click="store.select([])"><X  :size="17" /></button>
  </div>
  <div class="bottombar float-panel">
    <el-dropdown trigger="click" @command="arrange">
      <button class="icon-btn" title="自动排列"><LayoutGrid :size="17" /><span>排列</span><ChevronDown :size="13" /></button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item command="compact">紧凑排列</el-dropdown-item>
          <el-dropdown-item command="grid">网格排列</el-dropdown-item>
          <el-dropdown-item command="masonry">瀑布流</el-dropdown-item>
          <el-dropdown-item command="size">按原图面积从大到小</el-dropdown-item>
          <el-dropdown-item command="equalHeight">等高排列</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <span class="sep" />

    <button class="icon-btn" :disabled="!store.canUndo" title="撤销 (Ctrl+Z)" @click="store.undo()"><Undo2  :size="17" /></button>
    <button class="icon-btn" :disabled="!store.canRedo" title="重做 (Ctrl+Shift+Z)" @click="store.redo()"><Redo2  :size="17" /></button>
    <span class="sep" />

    <button class="icon-btn" title="缩小" @click="engineRef?.zoomBy(1 / 1.25)"><Minus  :size="17" /></button>
    <button class="icon-btn percent" title="恢复 100% (Ctrl+0)" @click="engineRef?.resetZoom()">{{ percent }}</button>
    <button class="icon-btn" title="放大" @click="engineRef?.zoomBy(1.25)"><Plus  :size="17" /></button>
    <button class="icon-btn" title="适应全部元素 (Shift+1)" @click="engineRef?.fit('all')"><Scan  :size="17" /></button>
  </div>
</template>

<style scoped>
.selection-bar, .bottombar {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 6px;
  max-width: calc(100% - 20px);
  box-sizing: border-box;
  white-space: nowrap;
  z-index: 20;
}
.selection-bar {
  bottom: calc(var(--edge) + 64px);
  flex-wrap: wrap;
  justify-content: center;
  width: max-content;
  box-shadow: 0 5px 20px #28284110;
}
.selection-bar > span { color: var(--accent); padding: 0 9px; font-size: 13px; font-weight: 600; }
.selection-bar .icon-btn { font-size: 13px; height: 34px; }
.bottombar {
  bottom: max(var(--edge), env(safe-area-inset-bottom));
  background: #252736;
  border-color: #fff1;
  border-radius: 16px;
  box-shadow: 0 8px 26px #1b203329, 0 2px 5px #1919281c;
}
.bottombar .icon-btn { color: #f6f7ff; }
.bottombar .icon-btn:disabled { color: #888c9e; }
.bottombar .icon-btn:hover:not(:disabled) { background: #414455; }
.sep { flex: none; width: 1px; height: 19px; margin: 0 4px; background: #ffffff24; }
.percent { min-width: 58px; font-variant-numeric: tabular-nums; font-size: 13px; }
@container (width < 460px) {
  .bottombar, .selection-bar { gap: 0; padding: 4px; }
  .bottombar .icon-btn span, .selection-bar .icon-btn span { display: none; }
  .selection-bar { bottom: calc(max(var(--edge), env(safe-area-inset-bottom)) + 56px); }
  .icon-btn { min-width: 35px; padding: 0 7px; gap: 2px; }
  .percent { min-width: 49px; }
  .sep { margin: 0 2px; }
  .selection-bar > span { padding: 0 5px; }
}
@container (width < 350px) {
  .bottombar .icon-btn { padding: 0 4px; min-width: 32px; }
  .bottombar .percent { min-width: 46px; }
}
</style>
