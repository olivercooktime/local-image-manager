<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { desktop, setupDesktop } from '../native';
import { copySelection } from '../clipboard';
import { storeToRefs } from 'pinia';
import { CanvasEngine } from '../canvas/engine';
import { engineRef } from '../canvas/instance';
import { useWorkspace } from '../stores/workspace';
import ContextMenu from './ContextMenu.vue';

const store = useWorkspace();
const { items, highlightIds, drawerItemId, focusRequest, activeCanvasId, ready } = storeToRefs(store);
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
  if (isTyping(e) || !engine || store.previewAssetId || e.isComposing || document.querySelector('.el-overlay:not([style*="display: none"]):not(:has(.detail-drawer.rtl))')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (ctrl && key === 'c' && store.copyTarget) {
    // 输入框、详情字段、画布正文的原生选区优先。
    if (window.getSelection()?.toString()) return;
    e.preventDefault();
    if (!e.repeat) void copySelection(store.selected, e.shiftKey ? 'path' : e.altKey ? 'name' : 'copy');
  } else if (!ctrl && !e.altKey && key === 't') {
    e.preventDefault();
    store.editor = {};
  } else if (ctrl && key === 'a') {
    e.preventDefault();
    store.select(store.items.keys());
  } else if (ctrl && key === 'g') {
    e.preventDefault();
    store.group(e.shiftKey ? 'ungroup' : 'group');
  } else if (ctrl && key === 'd' && store.selection.size) {
    e.preventDefault();
    store.duplicateSelected();
  } else if (!ctrl && key === 'f' && store.singleGroup) {
    store.group('toggle');
  } else if ((e.key === 'Delete' || (e.key === 'Backspace' && !ctrl)) && store.selection.size) {
    e.preventDefault();
    store.removeSelected();
  } else if (e.shiftKey && e.code === 'Digit2' && store.selection.size) {
    e.preventDefault();
    engine.fit([...store.selection]);
  } else if (e.key.startsWith('Arrow') && store.selection.size) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
    const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
    store.updateGeometry(store.selected.map(it => ({ ...it, x: it.x + dx, y: it.y + dy })));
  } else if (e.key === 'Escape') {
    store.select([]);
    store.closeDrawer();
  } else if (e.shiftKey && e.code === 'Digit1') {
    e.preventDefault();
    engine.fit('all');
  } else if (ctrl && (e.code === 'Digit0' || e.code === 'Numpad0')) {
    e.preventDefault();
    engine.resetZoom();
  } else if (ctrl && key === 'z') {
    e.preventDefault();
    e.shiftKey ? store.redo() : store.undo();
  } else if (ctrl && key === 'y') {
    e.preventDefault();
    store.redo();
  }
}

/** Ctrl+V 粘贴截图或复制的图片 */
function onPaste(e: ClipboardEvent) {
  if (isTyping(e) || store.editor || store.listOpen || store.previewAssetId || document.querySelector('.el-overlay:not([style*="display: none"]):not(:has(.detail-drawer.rtl))')) return;
  const files = [...(e.clipboardData?.files ?? [])];
  if (!files.length && e.clipboardData?.getData('text/plain')) {
    e.preventDefault();
    store.editor = {};
    store.saveText(e.clipboardData.getData('text/plain'));
  } else if (files.length) {
    e.preventDefault();
    store.importFiles(files, 'clipboard');
  }
}

/** 拖入文件：放置到鼠标对应的画布位置 */
function onDrop(e: DragEvent) {
  if (desktop) return;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length || !engine) return;
  store.importFiles(files, 'upload', engine.clientToWorld(e.clientX, e.clientY));
}

/** 载入当前画布：恢复上次的视口并渲染图片 */
function loadCurrent() {
  if (!engine) return;
  engine.applyViewport(store.viewport);
  engine.sync(items.value, store.visibleItems, highlightIds.value);
}

onMounted(() => {
  engine = new CanvasEngine(host.value!, {
    selection: () => store.selection,
    select: ids => store.select(ids),
    openDetail: (itemId) => store.openDrawer(itemId),
    closeDetail: () => store.closeDrawer(),
    geometry: (list) => store.updateGeometry(list),
    viewport: (v) => store.setViewport(v),
    contextMenu: (id, x, y) => menu.value?.open(id, x, y),
  });
  engineRef.value = engine;
  if (desktop) {
    const start = () => setupDesktop((paths,x,y) => {
      if (!store.editor && !store.listOpen && !store.previewAssetId) {
        store.importFiles(paths, 'upload', engine?.clientToWorld(x,y));
      }
    });
    if (store.ready) void start();
    else watch(ready, start, {once:true});
  }

  observer = new ResizeObserver(() => {
    const w = host.value!.clientWidth;
    const h = host.value!.clientHeight;
    engine?.resize(w, h);
    store.stageSize = { width: w, height: h };
  });
  observer.observe(host.value!);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('paste', onPaste);
  if (ready.value) loadCurrent();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('paste', onPaste);
  observer?.disconnect();
  engine?.destroy();
  engineRef.value = null;
});

// 切换画布或首次加载完成：恢复视口与图片
watch([ready, activeCanvasId], () => ready.value && loadCurrent());
watch(() => store.selection, () => engine?.paintSelection());
watch([items, highlightIds], () => engine?.sync(items.value, store.visibleItems, highlightIds.value));

watch(drawerItemId, (id) => {
  if (!engine) return;
  if (id && window.innerWidth >= 900) requestAnimationFrame(() => engine?.reveal(id));
});

// 聚焦：单张图片只居中保持缩放，多张则适应视口
watch(focusRequest, (req) => {
  if (!req || !engine) return;
  if (req.ids !== 'all' && req.ids.length === 1) {
    const it = items.value.get(req.ids[0]);
    if (it) {
      const scale = engine.viewport.scale;
      const {width, height} = store.stageSize;
      if (it.width*scale > width-40 || it.height*scale > height-120 || Math.max(it.width,it.height)*scale < 100) {
        engine.fitRect(it, 64);
      } else engine.centerOn(it.x + it.width / 2, it.y + it.height / 2);
    }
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
  background-color: #f6f7fa;
  background-image: radial-gradient(circle, #d9dce6 1px, transparent 1.1px);
  background-size: 22px 22px;
  touch-action: none;
}
</style>
