<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue';
import { useWorkspace } from '../stores/workspace';
import { noteCard } from '../markdown';

const store = useWorkspace();
const source = ref('');
const preview = ref<HTMLDivElement>();
const visible = computed({
  get: () => !!store.editor,
  set: v => { if (!v) store.editor = null; },
});
watch(() => store.editor, editor => {
  if (editor) source.value = editor.id ? store.items.get(editor.id)?.markdown ?? '' : '';
});
watchEffect(() => {
  if (!preview.value) return;
  const card = noteCard(source.value || '预览会显示在这里');
  card.style.maxWidth = '100%';
  preview.value.replaceChildren(card);
});
</script>

<template>
  <el-dialog v-model="visible" :title="store.editor?.id ? '编辑文本' : '添加文本'" width="830px"
    append-to-body destroy-on-close :close-on-click-modal="false">
    <div class="editor">
      <label>Markdown
        <textarea v-model="source" autofocus placeholder="输入文字，支持 # 标题、**粗体**、列表和代码块"
          @keydown.ctrl.enter.prevent="store.saveText(source)" @keydown.meta.enter.prevent="store.saveText(source)" />
      </label>
      <div>实时预览<div class="preview" ref="preview" /></div>
    </div>
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :disabled="!source.trim()" @click="store.saveText(source)">保存文本</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.editor { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; font-size:13px; }
textarea,.preview { box-sizing:border-box; display:block; margin-top:9px; height:46dvh; width:100%; overflow:auto; border-radius:12px; }
textarea { resize:none; padding:14px; border:1px solid #dadce7; font:15px/1.65 Consolas,"Microsoft YaHei",monospace; color:#28273c; }
textarea:focus { outline:2px solid #b3a8ff; }
.preview { background:#f5f6fa; padding:10px; user-select:text; }
@media(max-width:720px){
  .editor { grid-template-columns:minmax(0,1fr); }
  textarea,.preview { height:24dvh; }
}
</style>