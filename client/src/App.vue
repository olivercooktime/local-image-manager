<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Images, Keyboard, Plus } from 'lucide-vue-next';
import { ElMessage } from 'element-plus';
import { useWorkspace } from './stores/workspace';
import PictureList from './components/PictureList.vue';
import TextEditor from './components/TextEditor.vue';
import CanvasView from './components/CanvasView.vue';
import TopBar from './components/TopBar.vue';
import BottomToolbar from './components/BottomToolbar.vue';
import DetailDrawer from './components/DetailDrawer.vue';
import PreviewDialog from './components/PreviewDialog.vue';
import Minimap from './components/Minimap.vue';

const top = ref<InstanceType<typeof TopBar>>();
const store = useWorkspace();

onMounted(() => {
  store.init().catch((err: Error) => ElMessage.error(`加载失败：${err.message}`));
});
</script>

<template>
  <TopBar ref="top" />
  <main class="workspace" :class="{ inspecting: store.drawerItemId }">
    <CanvasView />
    <BottomToolbar />
    <Minimap />
    <button class="help icon-btn float-panel" title="快捷键说明" aria-label="快捷键说明" @click="top?.showHelp()">
      <Keyboard :size="18" />
    </button>
    <div v-if="store.busy" class="busy float-panel" role="status">{{ store.busy }}</div>
    <div v-else-if="store.ready && !store.itemCount" class="empty-tip">
      <div class="art"><Images :size="34" :stroke-width="1.65" /></div>
      <h1>把文件拖到这里</h1>
      <p>也可以粘贴截图，或按 T 添加文本</p>
      <button class="icon-btn primary" @click="top?.upload()"><Plus :size="17" />添加文件</button>
    </div>
  </main>
  <DetailDrawer />
  <PreviewDialog />
  <PictureList />
  <TextEditor />
</template>

<style scoped>
.workspace {
  position: absolute;
  inset: var(--header) 0 0;
  container-type: size;
  isolation: isolate;
}
@media (min-width: 900px) {
  .inspecting { right: var(--drawer); }
}
.help { background: white; border: 1px solid #e2e4eb; position: absolute; bottom: var(--edge); right: var(--edge); width: 40px; height: 40px; }
.busy, .empty-tip { position: absolute; left: 50%; transform: translateX(-50%); text-align: center; }
.busy { top: 16px; padding: 10px 20px; font-size: 13px; }
.empty-tip { width: 100%; top: 46%; transform: translate(-50%, -50%); pointer-events: none; }
.art {
  width: 76px; height: 76px; margin: 0 auto 24px; display: grid; place-items: center;
  background: white; color: var(--accent); border-radius: 20px; transform: rotate(-7deg);
  box-shadow: 7px 7px #dcd7fc, 0 8px 24px #39336518;
}
h1 { font-size: clamp(21px, 2vw, 27px); letter-spacing: .02em; margin: 0; }
p { margin: 10px 0 22px; color: #697287; font-size: 14px; }
.empty-tip button { pointer-events: auto; padding: 0 18px; }
@container (width < 660px) or (height < 380px) { .help { display: none; } }
@container (height < 380px) {
  .art, p { display: none; }
  .empty-tip { top: 36%; }
  h1 { font-size: 18px; margin-bottom: 12px; }
}
</style>
