<script setup lang="ts">
import { computed } from 'vue';
import { useWorkspace } from '../stores/workspace';
import { api } from '../api';

const store = useWorkspace();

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
    :modal="false"
    modal-penetrable
    :close-on-press-escape="false"
    :lock-scroll="false"
    :size="360"
    :with-header="false"
    class="detail-drawer"
  >
    <template v-if="asset && item">
      <div class="head">
        <b>图片详情</b>
        <div>
          <el-button text type="primary" size="small" @click="store.previewAssetId = asset.id">查看原图</el-button>
          <el-button text size="small" @click="visible = false">关闭</el-button>
        </div>
      </div>

      <div class="preview"><img :src="api.thumbUrl(asset.id, 320)" title="点击查看原图" style="cursor: zoom-in" @click="store.previewAssetId = asset.id" /></div>

      <section>
        <h4>基础信息</h4>
        <div class="row"><span>文件名</span><em>{{ asset.fileName }}</em></div>
        <div class="row"><span>格式</span><em>{{ ext }}</em></div>
        <el-input :model-value="asset.title" placeholder="标题" @update:model-value="store.updateAsset(asset.id, { title: $event })" />
      </section>

      <section>
        <h4>文件属性</h4>
        <div class="row"><span>原始尺寸</span><em>{{ asset.originalWidth }} × {{ asset.originalHeight }} px</em></div>
        <div class="row"><span>文件大小</span><em>{{ formatSize(asset.fileSize) }}</em></div>
        <div class="row"><span>文件路径</span><em class="path">{{ asset.filePath }}</em></div>
      </section>

      <section>
        <h4>时间与来源</h4>
        <div class="row"><span>创建时间</span><em>{{ formatTime(asset.createdAt) }}</em></div>
        <div class="row"><span>修改时间</span><em>{{ formatTime(asset.modifiedAt) }}</em></div>
        <div class="row"><span>导入时间</span><em>{{ formatTime(asset.importedAt) }}</em></div>
        <div class="row"><span>来源</span><em>{{ sourceLabel[asset.source] }}</em></div>
      </section>

      <section>
        <h4>标签与备注</h4>
        <el-input-tag
          :model-value="asset.tags"
          placeholder="输入标签后回车"
          @update:model-value="store.updateAsset(asset.id, { tags: $event })"
        />
        <el-input
          :model-value="asset.remark"
          type="textarea"
          :rows="4"
          placeholder="添加图片备注..."
          style="margin-top: 10px"
          @update:model-value="store.updateAsset(asset.id, { remark: $event })"
        />
      </section>

      <section>
        <h4>画布属性</h4>
        <div class="row"><span>显示尺寸</span><em>{{ Math.round(item.width) }} × {{ Math.round(item.height) }}</em></div>
        <div class="row">
          <span>缩放比例</span>
          <em>{{ scalePercent }}% <el-button link type="primary" size="small" @click="store.resetItemScale([item.id])">重置</el-button></em>
        </div>
        <div class="row"><span>位置坐标</span><em>{{ Math.round(item.x) }}, {{ Math.round(item.y) }}</em></div>
      </section>
    </template>
  </el-drawer>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.preview {
  display: flex;
  justify-content: center;
  padding: 10px;
  border-radius: 10px;
  background: #f2f3f5;
}
.preview img {
  max-width: 100%;
  max-height: 200px;
  object-fit: contain;
}
section {
  margin-top: 18px;
}
h4 {
  margin: 0 0 8px;
  font-size: 12px;
  color: #8a919c;
  font-weight: 500;
}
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
}
.path {
  font-size: 12px;
  color: #4b5563;
}
</style>
