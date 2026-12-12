import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save, message, confirm } from '@tauri-apps/plugin-dialog';
import type { CanvasItem, CanvasInfo, CanvasViewport, Asset } from './types';

export const desktop = isTauri();
const paths = new Map<string, string>();

async function call<T>(op: string, payload: unknown = {}): Promise<T> {
  try {
    return await invoke<T>('workspace', { op, payload });
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
}

function remember(list: Asset[]) {
  for (const a of list) paths.set(a.id, a.filePath);
  return list;
}

// 原生对话框和拖放只传路径。只有剪贴板或网页提供的 File 对象需要分块传输。
async function upload(files: File[], source: 'upload' | 'clipboard') {
  const list: Asset[] = [];
  for (const file of files) {
    const token = await call<string>('startUpload');
    try {
      for (let start = 0; start < file.size; start += 512 * 1024) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file.slice(start, start + 512 * 1024));
        });
        await call('uploadChunk', { token, data });
      }
      list.push(await call<Asset>('finishUpload', { token, name: file.name, source }));
    } catch (err) {
      await call('cancelUpload', { token });
      throw err;
    }
  }
  return remember(list);
}

export const nativeApi = {
  platform: (action: 'open' | 'reveal' | 'copy' | 'files' | 'pixels', ids: string[]) =>
    call<{success: boolean}>('platform', { action, ids }),
  locations: () => call<{assetId: string; canvasId: string; id: string}[]>('locations'),
  listCanvases: () => call<CanvasInfo[]>('listCanvases'),
  createCanvas: (name: string) => call<CanvasInfo>('createCanvas', {name}),
  renameCanvas: (id: string, name: string) => call('renameCanvas', {id,name}),
  deleteCanvas: (id: string) => call('deleteCanvas', {id}),
  saveViewport: (id: string, viewport: CanvasViewport) => call('saveViewport', {id,viewport}),
  listItems: (id: string) => call<CanvasItem[]>('listItems', {id}),
  exportCanvas: (id: string) => call<Record<string, unknown>>('exportCanvas', {id}),
  importCanvas: (layout: unknown) => call<{canvas:CanvasInfo;missing:number}>('importCanvas',layout),
  listAssets: async () => remember(await call<Asset[]>('listAssets')),
  importFiles: async (paths: string[]) => remember(await call<Asset[]>('importFiles',{paths})),
  upload,
  updateAsset: (id:string,patch:Partial<Pick<Asset,'title'|'tags'|'remark'>>) => call('updateAsset',{id,patch}),
  deleteAsset: (id:string,deleteFile:boolean) => call('deleteAsset',{id,deleteFile}),
  saveItems: (canvasId:string, items:CanvasItem[]) => call('saveItems',{canvasId,items}),
  deleteItems: (ids:string[]) => call('deleteItems',{ids}),
  thumbUrl: (id:string,size:320|1600) => convertFileSrc(id,'thumb') + '?size=' + size,
  fileUrl: (id:string) => convertFileSrc(paths.get(id) || ''),
};

export const writeText = (text:string) => desktop ? call('text',{text}) : navigator.clipboard.writeText(text);
export const pickFiles = () => open({multiple:true,directory:false,title:'选择要导入的文件'});
export async function saveAs(defaultPath: string, data: {layout:unknown}|{id:string}) {
  const destination = await save({defaultPath});
  if (destination) await call('saveFile',{destination,...data});
}

async function flush() {
  const ready = await (window as Window & {saveBeforeClose?:()=>Promise<boolean>}).saveBeforeClose?.();
  if (ready === false) await message('请先完成文件导入，或保存、取消文本编辑。');
  return ready;
}
export async function switchLibrary() {
  const current = await call<string>('libraryRoot');
  const path = await open({directory:true,title:'选择包含 data/library.db 的素材库根目录',defaultPath:current});
  if (!path || path === current) return;
  if (await confirm('切换并重新启动 LocalCanvas？\n当前库：'+current+'\n目标库：'+path) && await flush()) {
    await call('switchLibrary',{path});
  }
}

export async function setupDesktop(onDrop:(paths:string[],x:number,y:number)=>void) {
  const win = getCurrentWindow();
  await win.onCloseRequested(async e=>{
    e.preventDefault();
    try {
      if (await flush()) await win.destroy();
    } catch (err) {
      if (await confirm('保存失败：'+String(err)+'\n放弃未保存内容并关闭？')) await win.destroy();
    }
  });
  await getCurrentWebview().onDragDropEvent(({payload})=>{
    if (payload.type !== 'drop') return;
    const {x,y}=payload.position.toLogical(window.devicePixelRatio);
    onDrop(payload.paths,x,y);
  });
  const sample = await call<string | null>('ready');
  if (sample) {
    const [asset] = await nativeApi.importFiles([sample]);
    for (const url of [nativeApi.fileUrl(asset.id), nativeApi.thumbUrl(asset.id, 320)]) {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!img.naturalWidth) throw new Error('预览加载失败');
    }
    await call('smokeDone');
  }
}
