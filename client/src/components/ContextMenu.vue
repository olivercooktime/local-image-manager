<script setup lang="ts">
import { ref } from 'vue';
import { ElMessageBox, ElMessage } from 'element-plus';
import { useWorkspace } from '../stores/workspace';
import { engineRef } from '../canvas/instance';

const store = useWorkspace();
const dropdown = ref();
const position = ref({ x: 0, y: 0 });
const onImage = ref(false);

// Element Plus 官方的右键菜单做法：用虚拟元素作为触发点
const triggerRef = ref({
  getBoundingClientRect: () => DOMRect.fromRect({ x: position.value.x, y: position.value.y, width: 0, height: 0 }),
});

/** 在指定屏幕位置打开菜单；imageId 为空表示点击了画布空白处 */
function open(imageId: string | null, x: number, y: number) {
  position.value = { x, y };
  onImage.value = !!imageId;
  dropdown.value?.handleClose();
  requestAnimationFrame(() => dropdown.value?.handleOpen());
}
defineExpose({ open });

async function deleteOriginal() {
  const asset = store.drawerAsset ?? store.assets.get(store.selectedItems[0]?.assetId ?? '');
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
  const first = store.selectedItems[0];
  switch (cmd) {
    case 'preview':
      if (first) store.previewAssetId = first.assetId;
      break;
    case 'duplicate': store.duplicateSelected(); break;
    case 'front': store.reorder('front'); break;
    case 'back': store.reorder('back'); break;
    case 'reset': store.resetItemScale(store.selection); break;
    case 'group': store.groupSelected(); break;
    case 'ungroup': store.ungroupSelected(); break;
    case 'remove': store.removeSelected(); break;
    case 'deleteOriginal': deleteOriginal(); break;
    case 'compact': store.arrangeItems('compact', false); break;
    case 'grid': store.arrangeItems('grid', false); break;
    case 'equalHeight': store.arrangeItems('equalHeight', false); break;
    case 'fitAll': engineRef.value?.fit('all'); break;
    case 'selectAll': store.selectAll(); break;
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
      <el-dropdown-menu v-if="onImage">
        <el-dropdown-item command="preview" :disabled="store.selection.length !== 1">查看原图</el-dropdown-item>
        <el-dropdown-item command="duplicate">复制</el-dropdown-item>
        <el-dropdown-item command="front" divided>置顶</el-dropdown-item>
        <el-dropdown-item command="back">置底</el-dropdown-item>
        <el-dropdown-item command="reset">恢复原始比例</el-dropdown-item>
        <el-dropdown-item command="group" divided :disabled="store.selection.length < 2">组合</el-dropdown-item>
        <el-dropdown-item command="ungroup">取消组合</el-dropdown-item>
        <el-dropdown-item command="remove" divided>从画布移除</el-dropdown-item>
        <el-dropdown-item command="deleteOriginal" :disabled="store.selection.length !== 1">
          <span style="color: var(--el-color-danger)">删除原始文件…</span>
        </el-dropdown-item>
      </el-dropdown-menu>
      <el-dropdown-menu v-else>
        <el-dropdown-item command="compact">紧凑排列</el-dropdown-item>
        <el-dropdown-item command="grid">网格排列</el-dropdown-item>
        <el-dropdown-item command="equalHeight">等高排列</el-dropdown-item>
        <el-dropdown-item command="fitAll" divided>适应全部图片</el-dropdown-item>
        <el-dropdown-item command="selectAll">全选</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>
