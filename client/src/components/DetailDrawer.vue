<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { useWorkspace } from '../stores/workspace';
import { kinds } from '../types';
import { copySelection } from '../clipboard';
import { api } from '../api';

const store = useWorkspace();
const media = window.matchMedia('(max-width: 899px)');
const narrow = ref(media.matches);
function resize() { narrow.value = media.matches; }
media.addEventListener('change', resize);
onBeforeUnmount(() => media.removeEventListener('change', resize));

const visible = computed({
  get: () => !!store.drawerAsset,
  set: (v) => !v && store.closeDrawer(),
});

const asset = computed(() => store.drawerAsset);
const item = computed(() => store.drawerItem);

const sourceLabel = { directory: '本地目录', upload: '上传', clipboard: '剪贴板' } as const;

function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
const formatTime = (t: number) => (t ? new Date(t).toLocaleString() : '—');
const ext = computed(() => asset.value?.fileName.split('.').pop()?.toUpperCase() ?? '');
const scalePercent = computed(() =>
  asset.value && item.value ? Math.round((item.value.width / asset.value.originalWidth) * 100) : 100
);
</script>

<template>
  <el-drawer
    v-model="visible"
    :modal="narrow"
    :modal-penetrable="!narrow"
    :close-on-press-escape="false"
    :lock-scroll="false"
    :direction="narrow ? 'btt' : 'rtl'"
    :size="narrow ? 'min(60dvh, 330px)' : 'var(--drawer)'"
    :with-header="false"
    class="detail-drawer"
  >
    <template v-if="asset && item">
      <div class="head">
        <b>资源详情</b>
        <div>
          <el-button text size="small" @click="copySelection([item])">复制文件</el-button>
          <el-button text type="primary" size="small" @click="store.previewAssetId = asset.id">预览</el-button>
          <el-button text size="small" @click="visible = false">关闭</el-button>
        </div>
      </div>

      <div class="summary">
        <button class="preview" title="预览" @click="store.previewAssetId = asset.id">
          <img :src="api.thumbUrl(asset.id, 320)" alt="" />
        </button>
        <div class="info">
          <strong :title="asset.fileName">{{ asset.fileName }}</strong>
          <span v-if="asset.kind==='image' || asset.kind==='video'">{{ asset.originalWidth }} × {{ asset.originalHeight }} px</span>
          <span v-else>{{ kinds[asset.kind] }}</span>
          <span v-if="asset.duration">{{ asset.duration.toFixed(1) }} 秒</span>
          <span>{{ ext }} · {{ formatSize(asset.fileSize) }}</span>
        </div>
      </div>
      <div class="fields">
        <el-input :model-value="asset.title" aria-label="标题" placeholder="标题" @update:model-value="store.updateAsset(asset.id, { title: $event })" />
        <el-input-tag :model-value="asset.tags" placeholder="添加标签，回车确认"
          @update:model-value="store.updateAsset(asset.id, { tags: $event })" />
        <el-input :model-value="asset.remark" type="textarea" :autosize="{minRows: 2, maxRows: 5}"
          placeholder="添加备注" @update:model-value="store.updateAsset(asset.id, { remark: $event })" />
      </div>
      <details :key="item.id">
        <summary>文件与画布信息</summary>
        <div class="row"><span>文件路径</span><em class="path">{{ asset.filePath }}</em></div>

        <div class="row"><span>创建时间</span><em>{{ formatTime(asset.createdAt) }}</em></div>
        <div class="row"><span>修改时间</span><em>{{ formatTime(asset.modifiedAt) }}</em></div>
        <div class="row"><span>导入时间</span><em>{{ formatTime(asset.importedAt) }}</em></div>
        <div class="row"><span>来源</span><em>{{ sourceLabel[asset.source] }}</em></div>
        <hr />
        <div class="row"><span>显示尺寸</span><em>{{ Math.round(item.width) }} × {{ Math.round(item.height) }}</em></div>
        <div class="row">
          <span>缩放比例</span>
          <em>{{ scalePercent }}% <el-button link type="primary" size="small" @click="store.resetItemScale([item.id])">重置</el-button></em>
        </div>
        <div class="row"><span>位置坐标</span><em>{{ Math.round(item.x) }}, {{ Math.round(item.y) }}</em></div>
      </details>
    </template>
  </el-drawer>
</template>

<style>
body .detail-drawer.el-drawer {
  box-shadow: none;
  border-left: 1px solid #e1e4ec;
  top: var(--header);
  height: calc(100% - var(--header));
  --el-drawer-padding-primary: 14px;
}
body .detail-drawer.el-drawer.btt {
  top: auto;
  border-radius: 20px 20px 0 0;
  border: none;
  --el-drawer-padding-primary: 14px;
}
</style>
<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: sticky;
  top: calc(-1 * var(--el-drawer-padding-primary));
  background: white;
  padding: 9px 0;
  font-size: 14px;
  margin-top: calc(-1 * var(--el-drawer-padding-primary));
  z-index: 3;
  margin-bottom: 6px;
}
.head :deep(.el-button) { margin: 0; padding: 5px; }
.summary { display: flex; gap: 10px; align-items: center; }
.preview { border: 0; border-radius: 8px; background: #f3f4f8; padding: 0; cursor: zoom-in; flex: none; }
.preview img { display: block; width: 68px; height: 62px; object-fit: contain; border-radius: inherit; }
.info { min-width: 0; display: grid; gap: 3px; color: #70778a; font-size: 12px; user-select: text; }
.info strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #2c3246; font-size: 13px; }
.fields { display: grid; gap: 8px; margin: 12px 0; }
.fields > * { min-width: 0; }
details { border-top: 1px solid #eceef4; }
summary { cursor: pointer; padding: 10px 0; font-size: 13px; color: #555c73; }
hr { border: none; border-top: 1px solid #eceef4; }
.row {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  padding: 4px 0;
  font-size: 13px;
}
.row span {
  flex: none;
  color: #6b7280;
}
.row em {
  font-style: normal;
  text-align: right;
  word-break: break-all;
  user-select: text;
}
.path {
  font-size: 12px;
  color: #4b5563;
}
</style>
