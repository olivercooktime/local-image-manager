import { desktop, nativeApi, writeText } from './native';
import { useWorkspace } from './stores/workspace';
import { ElMessage } from 'element-plus';
import { api } from './api';
import type { CanvasItem } from './types';

// 系统剪贴板通用的图片格式是 PNG。始终读取原件，避免带入缩略图或画布缩放。
async function originalPng(assetId: string): Promise<Blob> {
  const response = await fetch(api.fileUrl(assetId), { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取原图');
  const file = await response.blob();
  if (file.type === 'image/png') return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法转换图片');
    ctx.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片过大')), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function selectedWords() {
  const range = window.getSelection();
  if (!range || range.isCollapsed || !range.anchorNode?.parentElement?.closest('.note-selection')) return '';
  return range.toString();
}

export async function copyItem(item?: CanvasItem, fragment = '') {
  if (!item) return;
  try {
    const text = fragment || item.markdown;
    if (text !== undefined) {
      await writeText(text);
    } else if (desktop && useWorkspace().assets.get(item.assetId)?.mimeType !== 'image/svg+xml') {
      await nativeApi.platform('pixels',[item.assetId]);
    } else {
      if (!navigator.clipboard?.write || !window.ClipboardItem) throw new Error('浏览器不支持复制图片');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': originalPng(item.assetId) })]);
    }
    ElMessage.success({message: text !== undefined ? '文字已复制' : '原图已复制', duration: 1200, grouping: true});
  } catch {
    ElMessage.error('复制失败，请检查原文件和浏览器剪贴板权限');
  }
}

export async function fileAction(id: string, action: 'open'|'reveal') {
  try {
    await api.platform(action,[id]);
  } catch (e) { ElMessage.error((e as Error).message); }
}

export async function copySelection(items: CanvasItem[], action: 'copy'|'files'|'name'|'path' = 'copy', fragment = '') {
  if (!items.length) return;
  const store = useWorkspace();
  const ids = [...new Set(items.map(i=>i.assetId).filter(Boolean))];
  const texts = items.flatMap(i=>i.markdown === undefined ? [] : [i.markdown]);
  if (fragment) return copyItem(items[0],fragment);
  if (!ids.length) return copyItem(items[0],texts.join('\n\n'));
  if (texts.length && action==='copy') {
    ElMessage.warning('请选择文件或文本单独复制，混合选区可用 Ctrl+D 创建副本');
    return;
  }
  try {
    if (action === 'path' || action === 'name') {
      const value = ids.map(id=>store.assets.get(id)![action==='path'?'filePath':'fileName']).join('\n');
      await writeText(value);
      ElMessage.success(action==='path' ? '已复制路径' : '已复制文件名');
    } else {
      const result = await api.platform(action,ids);
      if (!result.success) throw Error('系统剪贴板不可用');
      ElMessage.success('已复制 ' + ids.length + ' 个文件');
    }
  } catch (err) {
    if (action==='copy' && ids.length===1 && store.assets.get(ids[0])?.kind==='image') {
      ElMessage.warning('原文件复制失败，尝试复制图片像素');
      await copyItem(items[0]);
    } else ElMessage.error((err as Error).message);
  }
}
