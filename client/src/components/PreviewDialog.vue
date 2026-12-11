<script setup lang="ts">
import { computed } from 'vue';
import { useWorkspace } from '../stores/workspace';
import { api } from '../api';

const store = useWorkspace();
const visible = computed({
  get: () => !!store.previewAssetId,
  set: (v) => !v && (store.previewAssetId = null),
});
const asset = computed(() => (store.previewAssetId ? store.assets.get(store.previewAssetId) : undefined));
</script>

<template>
  <el-dialog v-model="visible" fullscreen append-to-body :title="asset?.fileName" class="preview-dialog">
    <div class="stage" @click="visible = false">
      <img v-if="asset" :src="api.fileUrl(asset.id)" @click.stop />
    </div>
  </el-dialog>
</template>

<style scoped>
.stage {
  display: flex;
  align-items: center;
  justify-content: center;
  height: calc(100vh - 90px);
}
img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
</style>
