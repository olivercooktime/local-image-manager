/** 本地资源（对应磁盘上的一个文件） */
export const kinds = { image:'图片', video:'视频', audio:'音频', pdf:'PDF', archive:'压缩包', file:'文件' };
export interface Asset {
  kind: keyof typeof kinds;
  duration?: number;
  id: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  fileSize: number;
  originalWidth: number;
  originalHeight: number;
  source: 'upload' | 'clipboard' | 'directory';
  title: string;
  tags: string[];
  remark: string;
  createdAt: number;
  modifiedAt: number;
  importedAt: number;
}

/** 画布元素：同一资源可在画布上有多个实例 */
export interface CanvasItem {
  id: string;
  assetId: string;
  addedAt: number;
  markdown?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  groupId: string | null;
  collapsed?: boolean;
  frame?: string;
  links?: string[];
}

/** 画布视口状态 */
export interface CanvasViewport {
  x: number;
  y: number;
  scale: number;
}

export interface CanvasInfo {
  id: string;
  name: string;
  viewport: CanvasViewport;
}

export type ArrangeMode = 'masonry' | 'size' | 'compact' | 'grid' | 'equalHeight';
