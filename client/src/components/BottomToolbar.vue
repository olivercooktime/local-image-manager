<script setup lang="ts">
import { computed } from 'vue';
import { Hand, LayoutGrid, Maximize, MousePointer2, Redo2, Undo2, ZoomIn, ZoomOut } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';
import type { ArrangeMode } from '../types';

const store = useWorkspace();
const percent = computed(() => `${Math.round(store.viewport.scale * 100)}%`);
const scopeText = computed(() => (store.selection.length ? `（选中的 ${store.selection.length} 张）` : '（全部图片）'));

function arrange(mode: string) {
  store.arrangeItems(mode as ArrangeMode, true);
}
</script>

<template>
  <div class="bottombar float-panel">
    <button class="icon-btn" :class="{ active: store.tool === 'select' }" title="选择工具 (V)" @click="store.tool = 'select'">
      <MousePointer2 :size="16" />
    </button>
    <button class="icon-btn" :class="{ active: store.tool === 'hand' }" title="抓手工具 (H)" @click="store.tool = 'hand'">
      <Hand :size="16" />
    </button>
    <span class="sep" />

    <el-dropdown trigger="click" @command="arrange">
      <button class="icon-btn" title="自动排列"><LayoutGrid :size="16" />排列</button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item command="compact">紧凑排列 {{ scopeText }}</el-dropdown-item>
          <el-dropdown-item command="grid">网格排列 {{ scopeText }}</el-dropdown-item>
          <el-dropdown-item command="equalHeight">等高排列 {{ scopeText }}</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <span class="sep" />

    <button class="icon-btn" :disabled="!store.canUndo" title="撤销 (Ctrl+Z)" @click="store.undo()"><Undo2 :size="16" /></button>
    <button class="icon-btn" :disabled="!store.canRedo" title="重做 (Ctrl+Shift+Z)" @click="store.redo()"><Redo2 :size="16" /></button>
    <span class="sep" />

    <button class="icon-btn" title="缩小" @click="engineRef?.zoomBy(1 / 1.25)"><ZoomOut :size="16" /></button>
    <button class="icon-btn percent" title="恢复 100% (Ctrl+0)" @click="engineRef?.resetZoom()">{{ percent }}</button>
    <button class="icon-btn" title="放大" @click="engineRef?.zoomBy(1.25)"><ZoomIn :size="16" /></button>
    <button class="icon-btn" title="适应全部图片 (Shift+1)" @click="engineRef?.fit('all')"><Maximize :size="16" /></button>
  </div>
</template>

<style scoped>
.bottombar {
  position: absolute;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 8px;
}
.sep {
  width: 1px;
  height: 18px;
  margin: 0 6px;
  background: #e3e6eb;
}
.percent {
  min-width: 52px;
  font-variant-numeric: tabular-nums;
}
</style>
