<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { kinds } from '../types';
import { computed, ref, watch } from 'vue';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, LocateFixed, Search } from 'lucide-vue-next';
import { useWorkspace } from '../stores/workspace';
import { api } from '../api';

const store = useWorkspace();
const keyword = ref('');
const category = ref('');
const library = ref(false);
const locations = ref<Awaited<ReturnType<typeof api.locations>>>([]);
watch(() => store.listOpen, async open => {
  if (!open) return;
  try {
    await store.flushSave();
    locations.value = await api.locations();
  } catch { ElMessage.error('画布位置读取失败，请重新打开资源列表'); }
});
const sources = computed(() => {
  const current = store.canvasAssets.map(({item,asset})=>({asset,id:item.id,time:item.addedAt,canvasId:store.activeCanvasId}));
  if (!library.value) return current;
  const index = new Map(locations.value.filter(l=>l.canvasId!==store.activeCanvasId).map(l=>[l.assetId,l]));
  const here = new Map(current.map(row=>[row.asset.id,row]));
  return [...store.assets.values()].map(asset=>{
    const location = here.get(asset.id) ?? index.get(asset.id);
    return { asset, id:location?.id ?? '',canvasId:location?.canvasId ?? '',time:asset.importedAt };
  });
});
const sort = ref('time');
const desc = ref(true);
const names = new Intl.Collator('zh-CN', {numeric:true, sensitivity:'base'});
const date = new Intl.DateTimeFormat('zh-CN', {
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
const rows = computed(() => {
  const q = keyword.value.toLowerCase().trim();
  return sources.value.filter(({asset:a}) => (!category.value || category.value === a.kind) &&
    [a.fileName,a.title,a.remark,...a.tags].some(v => v.toLowerCase().includes(q))
  ).sort((a,b) => {
    const n = sort.value === 'name' ? names.compare(a.asset.fileName,b.asset.fileName)
      : sort.value === 'title' ? names.compare(a.asset.title,b.asset.title)
      : sort.value === 'size' ? a.asset.fileSize - b.asset.fileSize
      : a.time - b.time;
    return (desc.value ? -n : n) || names.compare(a.asset.fileName,b.asset.fileName);
  });
});
async function locate(row: typeof rows.value[number]) {
  if (!row.id) return add(row.asset.id);
  const {id,canvasId} = row;
  if (canvasId !== store.activeCanvasId) await store.loadCanvas(canvasId);
  store.listOpen = false;
  store.closeDrawer();
  store.query = '';
  store.focusItem(id);
}
function add(assetId:string) {
  store.listOpen = false;
  store.query = '';
  store.placeAssets([store.assets.get(assetId)!]);
}
</script>

<template>
  <el-dialog v-model="store.listOpen" title="资源列表" width="800px" append-to-body destroy-on-close>
    <div class="tabs">
      <button :class="{active:!library}" @click="library=false">当前画布</button>
      <button :class="{active:library}" @click="library=true">全部资源</button>
      <select v-model="category" aria-label="资源分类">
        <option value="">所有类型</option>
        <option v-for="(label,key) in kinds" :key="key" :value="key">{{ label }}</option>
      </select>
    </div>
    <div class="filters">
      <el-input v-model="keyword" clearable placeholder="搜索资源名、标题、标签或备注" :prefix-icon="Search"
        @keydown.enter="rows.length && locate(rows[0])" />
      <select v-model="sort" aria-label="排序方式" @change="desc = sort === 'time' || sort === 'size'">
        <option value="time">加入时间</option><option value="name">资源名称</option>
        <option value="title">资源标题</option><option value="size">文件大小</option>
      </select>
      <button class="icon-btn" :title="desc ? '降序，点击切换' : '升序，点击切换'" @click="desc = !desc">
        <ArrowDownWideNarrow v-if="desc" :size="17"/><ArrowUpNarrowWide v-else :size="17"/>{{ desc ? '降序' : '升序' }}
      </button>
    </div>
    <div class="summary">{{ library ? '按首次导入时间统计' : '按加入画布时间统计' }} · {{ rows.length }} / {{ sources.length }} 项</div>
    <div class="rows">
      <p v-if="!rows.length">{{ keyword ? '没有匹配的资源' : '当前画布还没有资源' }}</p>
      <div v-for="row in rows" :key="row.id || row.asset.id" class="picture">
        <img loading="lazy" :src="api.thumbUrl(row.asset.id,320)" alt="" @click="store.previewAssetId = row.asset.id" />
        <button class="info" :title="row.asset.fileName" @click="locate(row)">
          <strong>{{ row.asset.fileName }}</strong>
          <small>{{ kinds[row.asset.kind] }} · {{ Math.ceil(row.asset.fileSize/1024) }} KB · {{ store.canvases.find(c=>c.id===row.canvasId)?.name || '尚未放置' }}</small>
        </button>
        <time>{{ date.format(row.time) }}</time>
        <div class="locate">
          <button v-if="row.id" title="定位到画布" @click="locate(row)"><LocateFixed :size="16"/>定位</button>
          <button v-if="row.canvasId !== store.activeCanvasId" @click="add(row.asset.id)">加入当前</button>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
.filters,.locate { display:flex; align-items:center; gap:8px; }
.tabs { display:flex; gap:4px; align-items:center; flex-wrap:wrap; margin-bottom:10px; }
button { font:inherit; color:inherit; border:none; background:none; cursor:pointer; padding:0; }
.tabs button { padding:6px; border-radius:8px; font-size:13px; }
.tabs .active { color:var(--accent); background:#efedff; }
.tabs select { margin-left:auto; font-size:12px; }
.info { min-width:0; text-align:left; }
.locate button { display:flex; gap:3px; align-items:center; white-space:nowrap; }
select { font:inherit; color:inherit; background:white; border:1px solid #d9dce5; border-radius:9px; padding:8px; }
.summary,small,time { color:#778095; font-size:12px; }
.summary { padding:16px 0 8px; }
.rows { max-height:54dvh; overflow:auto; }
.rows p { text-align:center; padding:36px 0; }
.picture { display:grid; grid-template-columns:54px minmax(0,1fr) auto auto; align-items:center;
  gap:12px; width:100%; border:none; border-top:1px solid #eceef5; background:white; padding:10px 6px;
  text-align:left; cursor:pointer; font-size:14px; color:#34394b; }
.picture:hover,.picture:focus-visible { background:#f5f4ff; }
.picture img { width:54px; height:54px; object-fit:cover; border-radius:9px; background:#edeff4; }
strong,small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
strong { font-weight:600; margin-bottom:4px; }
.locate { color:var(--accent); gap:4px; font-size:13px; }
@media(max-width:630px){
  .filters { flex-wrap:wrap; }
  .filters select { flex:1; }
  .picture { grid-template-columns:46px minmax(0,1fr) auto; gap:4px 8px; padding:12px 0; }
  .picture img,.locate { grid-row:1/3; }
  .picture img { width:46px; height:46px; }
  .locate { grid-column:3; flex-direction:column; gap:8px; }
  time { grid-column:2; font-size:11px; }
  small { font-size:11px; }
  .rows { max-height:42dvh; }
}
</style>