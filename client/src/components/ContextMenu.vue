<script setup lang="ts">
import { ref } from 'vue';
import { ElMessageBox, ElMessage } from 'element-plus';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';

const store = useWorkspace();
const dropdown = ref();
const position = ref({ x: 0, y: 0 });
const targetItemId = ref<string | null>(null);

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
      `将永久删除磁盘上的原始文件「${asset.fileName}」，且该图片在所有画布中的实例都会消失。此操作不可撤销。`,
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
    case 'detail':
      if (id) store.openDrawer(id);
      break;
    case 'preview':
      if (item) store.previewAssetId = item.assetId;
      break;
    case 'duplicate':
      if (id) store.duplicateItem(id);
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
      if (id) store.removeItem(id);
      break;
    case 'deleteOriginal':
      deleteOriginal();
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
        <el-dropdown-item command="detail">查看详情</el-dropdown-item>
        <el-dropdown-item command="preview">查看原图</el-dropdown-item>
        <el-dropdown-item command="duplicate" divided>复制</el-dropdown-item>
        <el-dropdown-item command="front" divided>置顶</el-dropdown-item>
        <el-dropdown-item command="back">置底</el-dropdown-item>
        <el-dropdown-item command="reset">恢复原始比例</el-dropdown-item>
        <el-dropdown-item command="remove" divided>从画布移除</el-dropdown-item>
        <el-dropdown-item command="deleteOriginal">
          <span style="color: var(--el-color-danger)">删除原始文件…</span>
        </el-dropdown-item>
      </el-dropdown-menu>
      <el-dropdown-menu v-else>
        <el-dropdown-item command="compact">紧凑排列</el-dropdown-item>
        <el-dropdown-item command="grid">网格排列</el-dropdown-item>
        <el-dropdown-item command="equalHeight">等高排列</el-dropdown-item>
        <el-dropdown-item command="fitAll" divided>适应全部图片</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>
