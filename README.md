# Local Image Manager

基于 **Node.js (Express + better-sqlite3 + multer) + Vue 3** 实现的本地图片管理工具。

## 核心功能

- **极速保存**：支持全局拖拽图片到页面保存，以及 `Ctrl+V` 直接粘贴剪贴板图片（如微信截图）保存。
- **引入本地目录**：支持输入本地文件夹路径，递归扫描图片并建立索引（不移动原文件）。
- **详情与备注**：点击图片可预览大图，支持编辑标题、标签（逗号分隔）和备注信息，支持按关键词和来源筛选。

## 本地运行

```bash
# 安装后端依赖
npm install

# 安装前端依赖
npm --prefix client install

# 开发模式（同时启动后端 3001 与前端 5173）
npm run dev

# 生产构建与启动
npm run build
npm start
```
