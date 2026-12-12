# 素材工作台

## GitHub 云端打包

推送到 main 后自动运行 Windows desktop（仅修改 Markdown 时跳过），也可以在 GitHub 的 Actions → Windows desktop → Run workflow 手动运行。流程使用 Windows x64，执行依赖安装、资源测试、前端构建、Electron 打包和隔离启动测试。

在成功运行的 Artifacts 区域下载 Workspace-Windows-x64 ZIP，保留期 14 天。将压缩包完整解压到独立文件夹，双击 Workspace.exe。压缩包不含个人数据库、素材或本机配置。要复用已有工作台，首次启动前可将 LIM_HOME 指向含有 data/library.db 的项目根目录。媒体工具需在目标电脑另行安装。

使用 Vue 3、Konva、Node.js 和 SQLite 的本地多媒体画布。支持 Windows 桌面版和本地浏览器版。

## 启动

- Windows 桌面版双击 `release/Workspace/Workspace.exe`。保留整个 Workspace 目录。原位置会使用本项目的 `data/library.db`，整个目录移到其他位置后默认使用 Electron 的用户数据目录。可以在启动前设置 `LIM_HOME` 指向原数据根目录。桌面版内置服务占用 127.0.0.1:39816。
- 浏览器开发模式在根目录运行 `npm install`、`npm --prefix client install`、`npm run dev`，打开 http://localhost:5173 。默认后端端口 3001，可在项目根目录 .env.local 设置 `LIM_API_PORT=3003`。开发模式和桌面版可以共享数据，请避免同时编辑同一画布。
- 本机项目的 SQLite 模块使用 Node 20.20.0 编译。开发时应使用匹配的 Node 版本，切换运行时后重新安装本机依赖。FFmpeg 和 FFprobe 由系统 PATH 提供，缺少时音视频仍可导入，视频封面退回文件卡片，时长可能为空。
- 运行 `npm test` 验证资源导入、媒体信息、原生剪贴板数据构造、连线与布局恢复。测试使用临时数据库和测试文件，不写入系统剪贴板。运行 `npm run desktop:build` 构建 Windows x64 免安装版，需 Windows .NET Framework 4 编译器、tar 和 Electron 45.7.0 压缩包（自动下载并校验 SHA-256）。

## 资源库

- 将文件拖入、粘贴或点「导入文件」。按文件内容查重；重名但内容不同的文件可独立保存。新文件放在 `library/类型/资源ID/原文件名`，旧版文件留在原路径，不移动源文件。
- 「资源列表」可以切换当前画布和全部资源，筛选类型，按名称、标题、加入时间或大小排序。点击缩略图预览，点定位跳转到所在画布，点加入当前复用同一文件。旧画布记录缺少加入时间时使用首次导入时间。
- 双击文件查看详情并编辑标题、标签和备注。图片、PDF、可解码音视频支持预览。其他文件可另存为或打开所在文件夹。系统打开仅支持常见媒体、PDF、文本和部分 Office 文档。
- Delete 仅移除画布实例。「删除原始文件」会删除磁盘文件和所有画布实例，不可撤销。移除画布上的实例后仍可在「全部资源」再次放置。
- 导出布局会保存位置、视口、文本、分组、画框和连线，文件按原路径引用。布局不含文件内容。备份请关闭应用及本地服务，保留 data、library、uploads 和任何外部索引文件。数据库保存绝对路径。

## 复制与画布操作

- Ctrl+C 复制文件，单张图同时提供原文件和图片像素。由粘贴目标选择格式。右键可选择仅复制文件、复制为图片、复制文件路径（Ctrl+Shift+C）、复制文件名称（Ctrl+Alt+C）。Windows 原生组件使用文件列表，旧版 UUID 文件首次复制会在 data/clipboard 创建原名缓存。
- 单选文本复制 Markdown 源文；拖选正文复制选中文字。Ctrl+V 粘贴浏览器提供的文件或文字。混合文件与文本的选区请分别复制，Ctrl+D 可在画布中创建混合副本。
- T 或右键空白处添加 Markdown 文本，双击编辑，Ctrl+Enter 保存。拖动留白或按住 Ctrl 拖动正文移动卡片。禁用原始 HTML 和嵌入图片。
- 直接拖动资源，空白处或中键拖动平移画布。Shift 单击增减选择，Shift 拖动空白区域追加框选。Ctrl+A 全选，Esc 取消。Ctrl+滚轮缩放所选元素。
- Ctrl+G 组合，Ctrl+Shift+G 解组，F 折叠或展开。多选后点「画框」命名分组，留空移除边框。选两个元素点「连线」或「断开」，连线随元素移动。Ctrl+Z 撤销，Ctrl+Shift+Z 重做。
- 方向键移动 1 像素，按住 Shift 移动 10 像素。Shift+1 查看全部，Shift+2 查看选区。「排列」按组处理，按面积排序时使用资源尺寸或文件卡片尺寸。
