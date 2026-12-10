<template>
  <div class="app-container">
    <!-- Top Header -->
    <header class="header">
      <div class="header-left">
        <h1 class="logo">🖼️ 本地图片管理工具</h1>
        <span class="badge-count">{{ images.length }} 张图片</span>
      </div>

      <div class="header-actions">
        <div class="search-box">
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索标题、标签、备注或文件名..."
            @input="debouncedFetch"
          />
          <button v-if="searchQuery" class="clear-btn" @click="searchQuery = ''; fetchImages()">✕</button>
        </div>

        <button class="btn btn-secondary" @click="showScanModal = true">
          📁 引入本地目录
        </button>

        <label class="btn btn-primary upload-label">
          ⬆️ 上传图片
          <input type="file" accept="image/*" multiple hidden @change="handleFileInput" />
        </label>
      </div>
    </header>

    <!-- Filter Bar & Tips -->
    <div class="toolbar">
      <div class="filter-tabs">
        <button
          v-for="tab in sourceTabs"
          :key="tab.value"
          :class="['tab-btn', { active: sourceFilter === tab.value }]"
          @click="sourceFilter = tab.value; fetchImages()"
        >
          {{ tab.label }}
        </button>
      </div>
      <div class="quick-tips">
        💡 提示：支持<strong>全局拖拽图片</strong>到页面，或按 <strong>Ctrl+V</strong> 直接粘贴剪贴板截图保存
      </div>
    </div>

    <!-- Image Grid -->
    <main class="main-content">
      <div v-if="loading" class="empty-state">加载中...</div>
      <div v-else-if="images.length === 0" class="empty-state">
        <p class="empty-title">暂无图片</p>
        <p class="empty-desc">拖拽图片到此处、按 Ctrl+V 粘贴截图，或点击「引入本地目录」建立索引</p>
      </div>

      <div v-else class="image-grid">
        <div
          v-for="img in images"
          :key="img.id"
          class="image-card"
          @click="openDetail(img)"
        >
          <div class="thumb-wrapper">
            <img :src="`/api/images/${img.id}/file`" :alt="img.title || img.filename" loading="lazy" />
            <span :class="['source-badge', `source-${img.source_type}`]">
              {{ sourceLabel(img.source_type) }}
            </span>
          </div>
          <div class="card-info">
            <div class="card-title" :title="img.title || img.filename">
              {{ img.title || img.filename }}
            </div>
            <div v-if="img.tags" class="card-tags">
              <span v-for="(tag, idx) in parseTags(img.tags)" :key="idx" class="tag-pill">
                {{ tag }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </main>

    <!-- Global Drag & Drop Overlay -->
    <div v-if="isDragging" class="drag-overlay">
      <div class="drag-box">
        <div class="drag-icon">📥</div>
        <p>松开鼠标即可极速保存图片</p>
      </div>
    </div>

    <!-- Scan Local Directory Modal -->
    <div v-if="showScanModal" class="modal-backdrop" @click.self="showScanModal = false">
      <div class="modal-card modal-sm">
        <div class="modal-header">
          <h2>📁 引入本地目录</h2>
          <button class="close-btn" @click="showScanModal = false">✕</button>
        </div>
        <div class="modal-body">
          <p class="modal-desc">
            输入本地文件夹路径，系统将递归扫描其中的图片并建立索引（不会移动或修改原文件）。
          </p>
          <div class="form-group">
            <label>文件夹路径</label>
            <input
              v-model="scanDirPath"
              type="text"
              placeholder="例如：/home/user/Pictures 或 C:\Users\name\Pictures"
              @keyup.enter="handleScan"
            />
          </div>
          <div v-if="scanError" class="error-msg">{{ scanError }}</div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" @click="showScanModal = false">取消</button>
          <button class="btn btn-primary" :disabled="scanning" @click="handleScan">
            {{ scanning ? '扫描中...' : '开始扫描' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Image Detail & Preview Modal -->
    <div v-if="selectedImage" class="modal-backdrop" @click.self="selectedImage = null">
      <div class="modal-card modal-lg">
        <div class="modal-header">
          <h2>{{ selectedImage.title || selectedImage.filename }}</h2>
          <button class="close-btn" @click="selectedImage = null">✕</button>
        </div>
        <div class="detail-layout">
          <div class="detail-preview">
            <img :src="`/api/images/${selectedImage.id}/file`" :alt="selectedImage.title" />
          </div>
          <div class="detail-sidebar">
            <div class="meta-info">
              <div><strong>文件名：</strong>{{ selectedImage.filename }}</div>
              <div><strong>来源：</strong>{{ sourceLabel(selectedImage.source_type) }}</div>
              <div><strong>大小：</strong>{{ formatSize(selectedImage.size) }}</div>
              <div class="meta-path" :title="selectedImage.file_path">
                <strong>路径：</strong>{{ selectedImage.file_path }}
              </div>
              <div><strong>时间：</strong>{{ selectedImage.created_at }}</div>
            </div>

            <div class="form-group">
              <label>标题</label>
              <input v-model="editForm.title" type="text" placeholder="输入图片标题" />
            </div>

            <div class="form-group">
              <label>标签（英文逗号分隔）</label>
              <input v-model="editForm.tags" type="text" placeholder="例如：截图, 设计, 参考" />
            </div>

            <div class="form-group">
              <label>备注</label>
              <textarea v-model="editForm.notes" rows="4" placeholder="添加备注信息..."></textarea>
            </div>

            <div class="detail-actions">
              <button class="btn btn-danger" @click="handleDelete">删除</button>
              <button class="btn btn-primary" :disabled="saving" @click="handleSaveDetail">
                {{ saving ? '保存中...' : '保存修改' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Toast Notification -->
    <div v-if="toastMessage" class="toast">{{ toastMessage }}</div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onUnmounted } from 'vue';

const images = ref([]);
const loading = ref(false);
const searchQuery = ref('');
const sourceFilter = ref('all');

const isDragging = ref(false);
let dragCounter = 0;

const showScanModal = ref(false);
const scanDirPath = ref('');
const scanning = ref(false);
const scanError = ref('');

const selectedImage = ref(null);
const saving = ref(false);
const editForm = reactive({
  title: '',
  tags: '',
  notes: ''
});

const toastMessage = ref('');
let toastTimer = null;

const sourceTabs = [
  { label: '全部', value: 'all' },
  { label: '拖拽/上传', value: 'upload' },
  { label: '剪贴板粘贴', value: 'paste' },
  { label: '本地目录', value: 'local' }
];

function showToast(msg) {
  toastMessage.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMessage.value = '';
  }, 3000);
}

function sourceLabel(type) {
  const map = { upload: '上传', paste: '剪贴板', local: '本地目录' };
  return map[type] || type;
}

function parseTags(tagsStr) {
  return tagsStr
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function formatSize(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

let searchTimer = null;
function debouncedFetch() {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(fetchImages, 250);
}

async function fetchImages() {
  loading.value = true;
  try {
    const params = new URLSearchParams();
    if (searchQuery.value.trim()) params.set('q', searchQuery.value.trim());
    if (sourceFilter.value !== 'all') params.set('source', sourceFilter.value);

    const res = await fetch(`/api/images?${params.toString()}`);
    const data = await res.json();
    images.value = data.images || [];
  } catch (err) {
    showToast('获取图片列表失败');
  } finally {
    loading.value = false;
  }
}

async function uploadFiles(fileList, sourceType = 'upload') {
  const imageFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (imageFiles.length === 0) {
    showToast('未检测到图片文件');
    return;
  }

  const formData = new FormData();
  formData.append('sourceType', sourceType);
  for (const file of imageFiles) {
    formData.append('files', file);
  }

  try {
    const res = await fetch('/api/images/upload', {
      method: 'POST',
      body: formData
    });
    if (!res.ok) throw new Error('上传失败');
    const data = await res.json();
    showToast(`成功保存 ${data.images.length} 张图片`);
    await fetchImages();
  } catch (err) {
    showToast('图片保存失败：' + err.message);
  }
}

function handleFileInput(e) {
  if (e.target.files?.length) {
    uploadFiles(e.target.files, 'upload');
    e.target.value = '';
  }
}

// Global Drag & Drop handlers
function onDragEnter(e) {
  e.preventDefault();
  dragCounter++;
  if (e.dataTransfer?.types?.includes('Files')) {
    isDragging.value = true;
  }
}

function onDragOver(e) {
  e.preventDefault();
}

function onDragLeave(e) {
  e.preventDefault();
  dragCounter--;
  if (dragCounter <= 0) {
    dragCounter = 0;
    isDragging.value = false;
  }
}

function onDrop(e) {
  e.preventDefault();
  dragCounter = 0;
  isDragging.value = false;
  if (e.dataTransfer?.files?.length) {
    uploadFiles(e.dataTransfer.files, 'upload');
  }
}

// Global Ctrl+V Paste handler
function onPaste(e) {
  const items = e.clipboardData?.items;
  if (!items) return;

  const imageFiles = [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        const ext = item.type.split('/')[1] || 'png';
        const namedFile = new File([file], `screenshot-${Date.now()}.${ext}`, { type: item.type });
        imageFiles.push(namedFile);
      }
    }
  }

  if (imageFiles.length > 0) {
    e.preventDefault();
    uploadFiles(imageFiles, 'paste');
  }
}

async function handleScan() {
  if (!scanDirPath.value.trim()) {
    scanError.value = '请输入文件夹路径';
    return;
  }
  scanning.value = true;
  scanError.value = '';
  try {
    const res = await fetch('/api/images/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dirPath: scanDirPath.value.trim() })
    });
    const data = await res.json();
    if (!res.ok) {
      scanError.value = data.error || '扫描失败';
      return;
    }
    showScanModal.value = false;
    scanDirPath.value = '';
    showToast(`扫描完成：共发现 ${data.scanned} 张，新增 ${data.added} 张`);
    await fetchImages();
  } catch (err) {
    scanError.value = '请求失败：' + err.message;
  } finally {
    scanning.value = false;
  }
}

function openDetail(img) {
  selectedImage.value = img;
  editForm.title = img.title || '';
  editForm.tags = img.tags || '';
  editForm.notes = img.notes || '';
}

async function handleSaveDetail() {
  if (!selectedImage.value) return;
  saving.value = true;
  try {
    const res = await fetch(`/api/images/${selectedImage.value.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: editForm.title,
        tags: editForm.tags,
        notes: editForm.notes
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '保存失败');
    selectedImage.value = data.image;
    const idx = images.value.findIndex((i) => i.id === data.image.id);
    if (idx !== -1) images.value[idx] = data.image;
    showToast('已保存修改');
  } catch (err) {
    showToast('保存失败：' + err.message);
  } finally {
    saving.value = false;
  }
}

async function handleDelete() {
  if (!selectedImage.value) return;
  try {
    const res = await fetch(`/api/images/${selectedImage.value.id}`, {
      method: 'DELETE'
    });
    if (!res.ok) throw new Error('删除失败');
    images.value = images.value.filter((i) => i.id !== selectedImage.value.id);
    selectedImage.value = null;
    showToast('已删除');
  } catch (err) {
    showToast('删除失败：' + err.message);
  }
}

onMounted(() => {
  fetchImages();
  window.addEventListener('dragenter', onDragEnter);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop);
  window.addEventListener('paste', onPaste);
});

onUnmounted(() => {
  window.removeEventListener('dragenter', onDragEnter);
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('dragleave', onDragLeave);
  window.removeEventListener('drop', onDrop);
  window.removeEventListener('paste', onPaste);
});
</script>

<style>
* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  background: #0f172a;
  color: #e2e8f0;
  min-height: 100vh;
}

.app-container {
  max-width: 1400px;
  margin: 0 auto;
  padding: 20px 24px;
}

.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid #1e293b;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.logo {
  font-size: 1.35rem;
  font-weight: 700;
  color: #f8fafc;
}

.badge-count {
  background: #1e293b;
  color: #94a3b8;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.8rem;
}

.header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
}

.search-box input {
  width: 260px;
  padding: 8px 30px 8px 12px;
  border-radius: 8px;
  border: 1px solid #334155;
  background: #1e293b;
  color: #f8fafc;
  font-size: 0.9rem;
  outline: none;
}

.search-box input:focus {
  border-color: #6366f1;
}

.clear-btn {
  position: absolute;
  right: 8px;
  background: none;
  border: none;
  color: #94a3b8;
  cursor: pointer;
  font-size: 0.85rem;
}

.btn {
  padding: 8px 14px;
  border-radius: 8px;
  border: none;
  font-size: 0.9rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-primary {
  background: #6366f1;
  color: #fff;
}

.btn-primary:hover:not(:disabled) {
  background: #4f46e5;
}

.btn-secondary {
  background: #1e293b;
  color: #e2e8f0;
  border: 1px solid #334155;
}

.btn-secondary:hover {
  background: #334155;
}

.btn-danger {
  background: #ef4444;
  color: #fff;
}

.btn-danger:hover {
  background: #dc2626;
}

.upload-label {
  display: inline-flex;
  align-items: center;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 16px 0 20px;
}

.filter-tabs {
  display: flex;
  gap: 8px;
}

.tab-btn {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid #334155;
  background: transparent;
  color: #94a3b8;
  font-size: 0.85rem;
  cursor: pointer;
}

.tab-btn.active {
  background: #6366f1;
  border-color: #6366f1;
  color: #fff;
}

.quick-tips {
  font-size: 0.82rem;
  color: #94a3b8;
}

.empty-state {
  text-align: center;
  padding: 80px 20px;
  color: #64748b;
}

.empty-title {
  font-size: 1.2rem;
  margin-bottom: 8px;
  color: #94a3b8;
}

.image-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 16px;
}

.image-card {
  background: #1e293b;
  border: 1px solid #334155;
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.15s;
}

.image-card:hover {
  transform: translateY(-2px);
  border-color: #6366f1;
}

.thumb-wrapper {
  position: relative;
  height: 170px;
  background: #0f172a;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.thumb-wrapper img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.source-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  color: #fff;
  background: rgba(15, 23, 42, 0.75);
  backdrop-filter: blur(4px);
}

.source-paste {
  background: rgba(16, 185, 129, 0.85);
}

.source-local {
  background: rgba(245, 158, 11, 0.85);
}

.source-upload {
  background: rgba(99, 102, 241, 0.85);
}

.card-info {
  padding: 10px 12px;
}

.card-title {
  font-size: 0.9rem;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-bottom: 6px;
}

.card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.tag-pill {
  background: #334155;
  color: #cbd5e1;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 0.72rem;
}

/* Drag Overlay */
.drag-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.85);
  backdrop-filter: blur(4px);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.drag-box {
  border: 3px dashed #6366f1;
  border-radius: 16px;
  padding: 60px 80px;
  text-align: center;
  background: rgba(30, 41, 59, 0.8);
}

.drag-icon {
  font-size: 3rem;
  margin-bottom: 12px;
}

/* Modals */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.75);
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal-card {
  background: #1e293b;
  border: 1px solid #334155;
  border-radius: 12px;
  width: 100%;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.modal-sm {
  max-width: 480px;
}

.modal-lg {
  max-width: 960px;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid #334155;
}

.modal-header h2 {
  font-size: 1.1rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.close-btn {
  background: none;
  border: none;
  color: #94a3b8;
  font-size: 1.2rem;
  cursor: pointer;
}

.modal-body {
  padding: 20px;
}

.modal-desc {
  font-size: 0.88rem;
  color: #94a3b8;
  margin-bottom: 14px;
  line-height: 1.5;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  border-top: 1px solid #334155;
}

.detail-layout {
  display: grid;
  grid-template-columns: 1fr 320px;
  overflow: hidden;
  min-height: 450px;
}

@media (max-width: 768px) {
  .detail-layout {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
}

.detail-preview {
  background: #0f172a;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  overflow: auto;
}

.detail-preview img {
  max-width: 100%;
  max-height: 70vh;
  object-fit: contain;
  border-radius: 6px;
}

.detail-sidebar {
  padding: 16px 20px;
  border-left: 1px solid #334155;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.meta-info {
  font-size: 0.8rem;
  color: #94a3b8;
  background: #0f172a;
  padding: 10px 12px;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.meta-path {
  word-break: break-all;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 0.82rem;
  color: #cbd5e1;
  font-weight: 500;
}

.form-group input,
.form-group textarea {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #334155;
  background: #0f172a;
  color: #f8fafc;
  font-size: 0.88rem;
  font-family: inherit;
  outline: none;
}

.form-group input:focus,
.form-group textarea:focus {
  border-color: #6366f1;
}

.detail-actions {
  display: flex;
  justify-content: space-between;
  margin-top: auto;
  padding-top: 8px;
}

.error-msg {
  color: #f87171;
  font-size: 0.85rem;
  margin-top: 8px;
}

.toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  background: #1e293b;
  border: 1px solid #6366f1;
  color: #f8fafc;
  padding: 10px 20px;
  border-radius: 999px;
  font-size: 0.9rem;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
  z-index: 1100;
}
</style>
