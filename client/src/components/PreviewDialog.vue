<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useWorkspace } from '../stores/workspace';
import { desktop, saveAs } from '../native';
import { ElMessage } from 'element-plus';
import { fileAction } from '../clipboard';
import { api } from '../api';

const store = useWorkspace();
const visible = computed({
  get: () => !!store.previewAssetId,
  set: (v) => !v && (store.previewAssetId = null),
});
const asset = computed(() => (store.previewAssetId ? store.assets.get(store.previewAssetId) : undefined));
const failed = ref(false);
watch(asset,()=>failed.value=false);
</script>

<template>
  <el-dialog v-model="visible" fullscreen destroy-on-close append-to-body :title="asset?.fileName" class="preview-dialog">
    <div v-if="asset" class="stage" :key="asset.id">
      <p v-if="failed">当前播放器无法解码此文件，请使用系统打开。</p>
      <img v-else-if="asset.kind==='image'" @error="failed=true" :src="api.fileUrl(asset.id)" @click="visible = false" />
      <video v-else-if="asset.kind==='video'" :src="api.fileUrl(asset.id)" @error="failed=true" controls playsinline preload="metadata" />
      <audio v-else-if="asset.kind==='audio'" :src="api.fileUrl(asset.id)" @error="failed=true" controls preload="metadata" />
      <iframe v-else-if="asset.kind==='pdf'" :src="api.fileUrl(asset.id)" title="PDF 预览" />
      <img v-else :src="api.thumbUrl(asset.id,1600)" alt="文件" />
      <div class="tools">
        <el-button @click="fileAction(asset.id,'open')">系统打开</el-button>
        <el-button @click="fileAction(asset.id,'reveal')">所在文件夹</el-button>
        <el-button v-if="desktop" @click="saveAs(asset.fileName,{id:asset.id}).catch(e=>ElMessage.error(String(e)))">另存为</el-button>
        <a v-else :href="api.fileUrl(asset.id)" :download="asset.fileName">另存为</a>
      </div>
    </div>
  </el-dialog>
</template>

<style>
.preview-dialog .el-dialog__title {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
<style scoped>
.stage {
  display: flex;
  align-items: center;
  justify-content: center;
  height: calc(100dvh - 135px);
  flex-direction: column;
  gap: 12px;
}
iframe { border: 0; width: 100%; height: 100%; }
.tools { display:flex; align-items:center; flex:none; }
.tools a { color:var(--accent); margin-left:10px; font-size:13px; }
img, video, audio {
  max-width: 100%;
  max-height: calc(100% - 42px);
  object-fit: contain;
}
</style>
