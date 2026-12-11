<script setup lang="ts">
import { onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { useWorkspace } from './stores/workspace';
import CanvasView from './components/CanvasView.vue';
import TopBar from './components/TopBar.vue';
import BottomToolbar from './components/BottomToolbar.vue';
import DetailDrawer from './components/DetailDrawer.vue';
import PreviewDialog from './components/PreviewDialog.vue';
import Minimap from './components/Minimap.vue';

const store = useWorkspace();

onMounted(() => {
  store.init().catch((err: Error) => ElMessage.error(`加载失败：${err.message}`));
});
</script>

<template>
  <CanvasView />
  <TopBar />
  <BottomToolbar />
  <Minimap />
  <DetailDrawer />
  <PreviewDialog />
  <div v-if="store.busy" class="busy float-panel">{{ store.busy }}</div>
  <div v-if="store.ready && !store.itemCount" class="empty-tip">
    拖拽图片到此处，或使用 Ctrl+V 粘贴截图，也可以从顶部导入本地目录
  </div>
</template>

<style scoped>
.busy {
  position: absolute;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  padding: 8px 18px;
  font-size: 13px;
}
.empty-tip {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #9aa1ad;
  font-size: 15px;
  pointer-events: none;
}
</style>
