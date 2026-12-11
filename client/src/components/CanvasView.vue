<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { CanvasEngine } from '../canvas/engine';
import { engineRef } from '../canvas/instance';
import { useWorkspace } from '../stores/workspace';
import ContextMenu from './ContextMenu.vue';

const DRAWER_WIDTH = 360;

const store = useWorkspace();
const { items, highlightIds, selection, focusRequest, tool, activeCanvasId, ready } = storeToRefs(store);
const host = ref<HTMLDivElement>();
const menu = ref<InstanceType<typeof ContextMenu>>();
let engine: CanvasEngine | null = null;
let observer: ResizeObserver | null = null;

/** 输入框内的按键不应触发画布快捷键 */
function isTyping(e: Event) {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

function onKeyDown(e: KeyboardEvent) {
  if (isTyping(e) || !engine) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (e.code === 'Space') {
    e.preventDefault();
    engine.setSpace(true);
  } else if (e.key === 'Delete') {
    e.preventDefault();
    store.removeSelected();
  } else if (e.key === 'Escape') {
    store.clearSelection();
  } else if (e.shiftKey && e.code === 'Digit1') {
    e.preventDefault();
    engine.fit('all');
  } else if (e.shiftKey && e.code === 'Digit2') {
    e.preventDefault();
    if (selection.value.length) engine.fit(selection.value);
  } else if (ctrl && (e.code === 'Digit0' || e.code === 'Numpad0')) {
    e.preventDefault();
    engine.resetZoom();
  } else if (ctrl && key === 'z') {
    e.preventDefault();
    e.shiftKey ? store.redo() : store.undo();
  } else if (ctrl && key === 'y') {
    e.preventDefault();
    store.redo();
  } else if (ctrl && key === 'a') {
    e.preventDefault();
    store.selectAll();
  } else if (ctrl && key === 'd') {
    e.preventDefault();
    store.duplicateSelected();
  } else if (ctrl && key === 'g') {
    e.preventDefault();
    e.shiftKey ? store.ungroupSelected() : store.groupSelected();
  } else if (!ctrl && key === 'v') {
    tool.value = 'select';
  } else if (!ctrl && key === 'h') {
    tool.value = 'hand';
  } else if (e.key === ']') {
    store.reorder('front');
  } else if (e.key === '[') {
    store.reorder('back');
  }
}

function onKeyUp(e: KeyboardEvent) {
  if (e.code === 'Space') engine?.setSpace(false);
}

/** Ctrl+V 粘贴截图或复制的图片 */
function onPaste(e: ClipboardEvent) {
  if (isTyping(e)) return;
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    e.preventDefault();
    store.importFiles(files, 'clipboard');
  }
}

/** 拖入文件：放置到鼠标对应的画布位置 */
function onDrop(e: DragEvent) {
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length || !engine) return;
  store.importFiles(files, 'upload', engine.clientToWorld(e.clientX, e.clientY));
}

/** 载入当前画布：恢复上次的视口并渲染图片 */
function loadCurrent() {
  if (!engine) return;
  engine.applyViewport(store.viewport);
  engine.sync(items.value, highlightIds.value);
  engine.setSelection(selection.value);
}

onMounted(() => {
  engine = new CanvasEngine(host.value!, {
    select: (ids, additive) => store.select(ids, additive),
    clearSelection: () => store.clearSelection(),
    geometry: (list) => store.updateGeometry(list),
    viewport: (v) => store.setViewport(v),
    contextMenu: (id, x, y) => {
      if (id && !selection.value.includes(id)) store.select([id]);
      menu.value?.open(id, x, y);
    },
    preview: (assetId) => (store.previewAssetId = assetId),
  });
  engineRef.value = engine;

  observer = new ResizeObserver(() => {
    const w = host.value!.clientWidth;
    const h = host.value!.clientHeight;
    engine?.resize(w, h);
    store.stageSize = { width: w, height: h };
  });
  observer.observe(host.value!);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => engine?.setSpace(false));
  window.addEventListener('paste', onPaste);
  if (ready.value) loadCurrent();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('paste', onPaste);
  observer?.disconnect();
  engine?.destroy();
  engineRef.value = null;
});

// 切换画布或首次加载完成：恢复视口与图片
watch([ready, activeCanvasId], () => ready.value && loadCurrent());
watch([items, highlightIds], () => engine?.sync(items.value, highlightIds.value));
watch(tool, (t) => engine?.setTool(t));

watch(selection, (ids) => {
  if (!engine) return;
  engine.rightInset = ids.length === 1 ? DRAWER_WIDTH + 16 : 0;
  engine.setSelection(ids);
  if (ids.length === 1) engine.reveal(ids[0]);
});

// 聚焦：单张图片只居中保持缩放，多张则适应视口
watch(focusRequest, (req) => {
  if (!req || !engine) return;
  if (req.ids !== 'all' && req.ids.length === 1) {
    const it = items.value.get(req.ids[0]);
    if (it) engine.centerOn(it.x + it.width / 2, it.y + it.height / 2);
  } else {
    engine.fit(req.ids);
  }
});
</script>

<template>
  <div ref="host" class="canvas-host" @dragover.prevent @drop.prevent="onDrop" />
  <ContextMenu ref="menu" />
</template>

<style scoped>
.canvas-host {
  position: absolute;
  inset: 0;
  background: #f2f3f5;
}
</style>
