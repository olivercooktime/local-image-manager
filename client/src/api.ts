import { nativeApi, desktop } from './native';
import type { CanvasItem, CanvasInfo, CanvasViewport, Asset } from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data as T;
}

function json(method: string, data: unknown, persist = method === 'PUT' || method === 'PATCH'): RequestInit {
  const body = JSON.stringify(data);
  return {
    method, body,
    keepalive: persist && body.length < 12000,
    headers: { 'Content-Type': 'application/json' },
  };
}

const webApi = {
  platform: (action: 'open'|'reveal'|'copy'|'files',ids: string[]) =>
    request<{success:boolean}>('/api/platform',json('POST',{action,ids})),
  locations: () => request<{locations:{assetId:string; canvasId:string; id:string}[]}>('/api/assets/locations').then(r=>r.locations),
  listCanvases: () => request<{ canvases: CanvasInfo[] }>('/api/canvases').then((r) => r.canvases),
  createCanvas: (name: string) => request<{ canvas: CanvasInfo }>('/api/canvases', json('POST', { name })).then((r) => r.canvas),
  renameCanvas: (id: string, name: string) => request(`/api/canvases/${id}`, json('PATCH', { name })),
  deleteCanvas: (id: string) => request(`/api/canvases/${id}`, { method: 'DELETE' }),
  saveViewport: (id: string, v: CanvasViewport) => request(`/api/canvases/${id}/viewport`, json('PUT', v)),
  listItems: (id: string) => request<{ items: CanvasItem[] }>(`/api/canvases/${id}/items`).then((r) => r.items),
  exportCanvas: (id: string) => request<Record<string, unknown>>(`/api/canvases/${id}/export`),
  importCanvas: (layout: unknown) =>
    request<{ canvas: CanvasInfo; missing: number }>('/api/canvases/import', json('POST', layout)),

  listAssets: () => request<{ assets: Asset[] }>('/api/assets').then((r) => r.assets),
  upload: (files: File[], source: 'upload' | 'clipboard') => {
    const form = new FormData();
    form.append('source', source);
    files.forEach((f) => form.append('files', f, f.name));
    return request<{ assets: Asset[] }>('/api/assets/upload', { method: 'POST', body: form }).then((r) => r.assets);
  },
  updateAsset: (id: string, patch: Partial<Pick<Asset, 'title' | 'tags' | 'remark'>>) =>
    request(`/api/assets/${id}`, json('PATCH', patch)),
  deleteAsset: (id: string, deleteFile: boolean) =>
    request(`/api/assets/${id}?deleteFile=${deleteFile}`, { method: 'DELETE' }),

  saveItems: (canvasId: string, items: CanvasItem[]) => request('/api/items/bulk', json('PUT', { canvasId, items })),
  deleteItems: (ids: string[]) => request('/api/items/delete', json('POST', { ids }, true)),

  thumbUrl: (assetId: string, size: 320 | 1600) => `/api/assets/${assetId}/thumb?size=${size}`,
  fileUrl: (assetId: string) => `/api/assets/${assetId}/file`,
};

export const api = desktop ? nativeApi : webApi;
