import { shallowRef } from 'vue';
import type { CanvasEngine } from './engine';

/** 全局唯一的画布引擎实例，供工具栏、小地图等组件调用视口操作 */
export const engineRef = shallowRef<CanvasEngine | null>(null);
