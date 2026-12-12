<script setup lang="ts">
import { copyItem, copySelection, fileAction } from '../clipboard';
import { computed, ref } from 'vue';
import { ElMessageBox, ElMessage } from 'element-plus';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';

const store = useWorkspace();
const dropdown = ref();
const position = ref({ x: 0, y: 0 });
const targetItemId = ref<string | null>(null);

const targetAsset = computed(() => store.assets.get(store.items.get(targetItemId.value || '')?.assetId || ''));
const isText = computed(() => !!targetItemId.value && store.items.get(targetItemId.value)?.markdown !== undefined);

// Element Plus 官方的右键菜单做法：用虚拟元素作为触发点
const triggerRef = ref({
  getBoundingClientRect: () => DOMRect.fromRect({ x: position.value.x, y: position.value.y, width: 0, height: 0 }),
});

/** 在指定屏幕位置打开菜单；imageId 为空表示点击了画布空白处 */
function open(imageId: string | null, x: number, y: number) {
  position.value = { x, y };
  targetItemId.value = imageId;
  dropdown.value?.handleClose();
  requestAnimationFrame(() => dropdown.value?.handleOpen());
}
defineExpose({ open });

async function deleteOriginal() {
  const item = targetItemId.value ? store.items.get(targetItemId.value) : null;
  const asset = item ? store.assets.get(item.assetId) : null;
  if (!asset) return;
  try {
    await ElMessageBox.confirm(
      `将永久删除磁盘上的原始文件「${asset.fileName}」，且该资源在所有画布中的实例都会消失。此操作不可撤销。`,
      '删除原始文件',
      { type: 'warning', confirmButtonText: '永久删除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger' }
    );
  } catch {
    return;
  }
  try {
    await store.deleteOriginal(asset.id);
    ElMessage.success('原始文件已删除');
  } catch (err) {
    ElMessage.error((err as Error).message);
  }
}

function handle(cmd: string) {
  const id = targetItemId.value;
  const item = id ? store.items.get(id) : null;
  switch (cmd) {
    case 'text':
      store.editor = {origin: engineRef.value?.clientToWorld(position.value.x, position.value.y)};
      break;
    case 'detail':
      if (id) store.openDrawer(id);
      break;
    case 'preview':
      if (item) store.previewAssetId = item.assetId;
      break;
    case 'open':
    case 'reveal':
      if (item) void fileAction(item.assetId,cmd);
      break;
    case 'pixels':
      if (item) void copyItem(item);
      break;
    case 'files':
    case 'path':
    case 'name':
    case 'copy':
      if (item) void copySelection(isText.value ? [item] : store.selected,cmd);
      break;
    case 'duplicate':
      store.duplicateSelected();
      break;
    case 'front':
      if (id) store.reorderItem(id, 'front');
      break;
    case 'back':
      if (id) store.reorderItem(id, 'back');
      break;
    case 'reset':
      if (id) store.resetItemScale([id]);
      break;
    case 'remove':
      store.removeSelected();
      break;
    case 'deleteOriginal':
      deleteOriginal();
      break;
    case 'size':
    case 'masonry':
      store.arrangeItems(cmd);
      break;
    case 'compact':
      store.arrangeItems('compact');
      break;
    case 'grid':
      store.arrangeItems('grid');
      break;
    case 'equalHeight':
      store.arrangeItems('equalHeight');
      break;
    case 'fitAll':
      engineRef.value?.fit('all');
      break;
  }
}
</script>

<template>
  <el-dropdown
    ref="dropdown"
    :virtual-ref="triggerRef"
    :show-arrow="false"
    :popper-options="{ modifiers: [{ name: 'offset', options: { offset: [0, 0] } }] }"
    virtual-triggering
    trigger="contextmenu"
    placement="bottom-start"
    @command="handle"
  >
    <span />
    <template #dropdown>
      <el-dropdown-menu v-if="targetItemId">
        <el-dropdown-item command="detail">{{ isText ? '编辑文本' : '查看详情' }}</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="preview">预览</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="open">使用系统应用打开</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="reveal">打开所在文件夹</el-dropdown-item>
        <el-dropdown-item command="copy" divided>{{ isText ? '复制文本' : '复制到剪贴板' }}</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="files">仅复制文件</el-dropdown-item>
        <el-dropdown-item v-if="targetAsset?.kind === 'image'" command="pixels">复制为图片</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="path">复制文件路径</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="name">复制文件名称</el-dropdown-item>
        <el-dropdown-item command="duplicate">创建副本</el-dropdown-item>
        <el-dropdown-item command="front" divided>置顶</el-dropdown-item>
        <el-dropdown-item command="back">置底</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="reset">恢复原始比例</el-dropdown-item>
        <el-dropdown-item command="remove" divided>从画布移除所选</el-dropdown-item>
        <el-dropdown-item v-if="!isText" command="deleteOriginal">
          <span style="color: var(--el-color-danger)">删除原始文件…</span>
        </el-dropdown-item>
      </el-dropdown-menu>
      <el-dropdown-menu v-else>
        <el-dropdown-item command="text">添加文本</el-dropdown-item>
        <el-dropdown-item command="compact">紧凑排列</el-dropdown-item>
        <el-dropdown-item command="grid">网格排列</el-dropdown-item>
        <el-dropdown-item command="masonry">瀑布流</el-dropdown-item>
        <el-dropdown-item command="size">按原图面积从大到小</el-dropdown-item>
        <el-dropdown-item command="equalHeight">等高排列</el-dropdown-item>
        <el-dropdown-item command="fitAll" divided>适应全部元素</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>
