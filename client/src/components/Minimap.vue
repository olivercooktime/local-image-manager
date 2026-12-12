<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { Map as MapIcon, ChevronDown } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';
import { boundsOf } from '../layout';

const expanded = ref(true);
const W = 168;
const H = 98;
const store = useWorkspace();
const canvas = ref<HTMLCanvasElement>();
let frame = 0;
// 当前绘制所用的世界坐标变换，用于把点击位置换算回画布坐标
let transform = { minX: 0, minY: 0, scale: 1, offX: 0, offY: 0 };

function viewWorldRect() {
  const v = store.viewport;
  const { width, height } = store.stageSize;
  return { x: -v.x / v.scale, y: -v.y / v.scale, width: width / v.scale, height: height / v.scale };
}

function draw() {
  const ctx = canvas.value?.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.value!.width = W * dpr;
  canvas.value!.height = H * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  const rects = [...store.visibleItems.values()];
  const view = viewWorldRect();
  const bounds = boundsOf([...rects, view]);
  if (!bounds) return;
  const pad = 8;
  const scale = Math.min((W - pad * 2) / bounds.width, (H - pad * 2) / bounds.height);
  transform = {
    minX: bounds.x,
    minY: bounds.y,
    scale,
    offX: (W - bounds.width * scale) / 2,
    offY: (H - bounds.height * scale) / 2,
  };
  const sx = (x: number) => (x - bounds.x) * scale + transform.offX;
  const sy = (y: number) => (y - bounds.y) * scale + transform.offY;

  for (const r of rects) {
    ctx.fillStyle = store.drawerItemId === r.id ? '#7864ed' : '#b8b4d6';
    ctx.fillRect(sx(r.x), sy(r.y), Math.max(1.5, r.width * scale), Math.max(1.5, r.height * scale));
  }
  ctx.fillStyle = '#7963ed0c';
  ctx.fillRect(sx(view.x), sy(view.y), view.width * scale, view.height * scale);
  ctx.strokeStyle = '#7462df';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx(view.x), sy(view.y), view.width * scale, view.height * scale);
}

function schedule() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(draw);
}

/** 点击或拖动小地图：把视野中心移动到对应位置 */
function onPointer(e: MouseEvent) {
  const box = canvas.value!.getBoundingClientRect();
  const t = transform;
  engineRef.value?.centerOn(
    (e.clientX - box.left - t.offX) / t.scale + t.minX,
    (e.clientY - box.top - t.offY) / t.scale + t.minY
  );
}

onMounted(draw);
watch([() => store.visibleItems, () => store.viewport, () => store.drawerItemId, () => store.stageSize], schedule, { deep: false });
</script>

<template>
  <div v-if="store.itemCount" class="minimap float-panel" :style="{ width: expanded ? W + 6 + 'px' : '108px' }">
    <button class="icon-btn" :aria-expanded="expanded" @click="expanded = !expanded">
      <MapIcon :size="15"/>导航图<ChevronDown :size="15" :class="{ folded: !expanded }"/>
    </button>
    <canvas v-show="expanded" ref="canvas" :style="{ width: W + 'px', height: H + 'px' }" @mousedown="onPointer" />
  </div>
</template>

<style scoped>
.minimap { position: absolute; left: var(--edge); bottom: var(--edge); padding: 3px; line-height: 0; }
.icon-btn { width: 100%; height: 32px; font-size: 12px; color: #61697e; }
.icon-btn svg:last-child { margin-left: auto; }
.folded { transform: rotate(180deg); }
canvas { display: block; margin: 3px; background: #f6f7fb; border-radius: 8px; cursor: pointer; }
@container (width < 856px) or (height < 500px) {
  .minimap { display: none; }
}
</style>
