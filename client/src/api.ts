import type { CanvasImage, CanvasInfo, CanvasViewport, ImageAsset } from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  listCanvases: () => request<{ canvases: CanvasInfo[] }>('/api/canvases').then((r) => r.canvases),
  createCanvas: (name: string) => request<{ canvas: CanvasInfo }>('/api/canvases', json('POST', { name })).then((r) => r.canvas),
  renameCanvas: (id: string, name: string) => request(`/api/canvases/${id}`, json('PATCH', { name })),
  deleteCanvas: (id: string) => request(`/api/canvases/${id}`, { method: 'DELETE' }),
  saveViewport: (id: string, v: CanvasViewport) => request(`/api/canvases/${id}/viewport`, json('PUT', v)),
  listItems: (id: string) => request<{ items: CanvasImage[] }>(`/api/canvases/${id}/items`).then((r) => r.items),
  exportCanvas: (id: string) => request<Record<string, unknown>>(`/api/canvases/${id}/export`),
  importCanvas: (layout: unknown) =>
    request<{ canvas: CanvasInfo; missing: number }>('/api/canvases/import', json('POST', layout)),

  listAssets: () => request<{ assets: ImageAsset[] }>('/api/assets').then((r) => r.assets),
  upload: (files: File[], source: 'upload' | 'clipboard') => {
    const form = new FormData();
    form.append('source', source);
    files.forEach((f) => form.append('files', f, f.name));
    return request<{ assets: ImageAsset[] }>('/api/assets/upload', { method: 'POST', body: form }).then((r) => r.assets);
  },
  scan: (dirPath: string) =>
    request<{ scanned: number; added: number; skipped: number; assets: ImageAsset[] }>(
      '/api/assets/scan',
      json('POST', { dirPath })
    ),
  updateAsset: (id: string, patch: Partial<Pick<ImageAsset, 'title' | 'tags' | 'remark'>>) =>
    request(`/api/assets/${id}`, json('PATCH', patch)),
  deleteAsset: (id: string, deleteFile: boolean) =>
    request(`/api/assets/${id}?deleteFile=${deleteFile}`, { method: 'DELETE' }),

  saveItems: (canvasId: string, items: CanvasImage[]) => request('/api/items/bulk', json('PUT', { canvasId, items })),
  deleteItems: (ids: string[]) => request('/api/items/delete', json('POST', { ids })),

  thumbUrl: (assetId: string, size: 320 | 1600) => `/api/assets/${assetId}/thumb?size=${size}`,
  fileUrl: (assetId: string) => `/api/assets/${assetId}/file`,
};
