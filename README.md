# LocalCanvas · 素材画布

Vue 3、Konva 和 Markdown 负责画布，Tauri 2 与 Rust 负责 SQLite、文件、缩略图和系统剪贴板。安装桌面版无需 Node.js，也不会启动本地 HTTP 服务。

## 下载与启动

从 [Releases](https://github.com/olivercooktime/local-canvas/releases) 下载。日常提交对应标有 Pre-release 的预览版。

- Windows x64 可运行安装程序，或解压 ZIP 后双击 LocalCanvas.exe。需要系统 WebView2 运行时。
- macOS 根据处理器选 arm64（Apple 芯片）或 x64（Intel），打开 DMG 并把 LocalCanvas 拖入应用程序。当前采用本地签名，未经 Apple 公证。Windows 版本也没有商业签名，首次打开可能出现系统提示。
- FFmpeg 和 FFprobe 为可选依赖。缺少时仍可导入音视频，部分封面和时长不可用。预览格式取决于系统 WebView 支持的编解码器。

## 打开旧库

首次使用建议关闭旧客户端和服务，备份整个库。在桌面版菜单点「切换已有素材库」，选择包含 data/library.db 的上级目录，确认后应用会重启。首次打开会在事务中补充表字段，已有素材不搬动。不要同时在两个客户端编辑同一库。

读取顺序为环境变量 LIM_HOME、已选择的目录、可执行程序上层的源码项目库、系统应用数据目录。设置 LIM_HOME 时需先取消它才能通过菜单切换。跨设备搬迁时请一起复制 data、library 和 uploads。库内文件由相对路径定位，库外文件仍依赖原路径。

## 开发与构建

桌面开发需要 Node.js 22、Rust stable 和对应系统的编译工具（Windows 的 MSVC C++ 与 Windows SDK，macOS 的 Xcode 命令行工具）。在仓库根目录执行以下命令。

```sh
npm --prefix client ci
npm run desktop:dev
# 退出开发模式后构建本机版本
npm run desktop:build
cargo test --locked --manifest-path client/src-tauri/Cargo.toml
```

开发窗口使用 5174 端口，发布包内嵌前端。输出在 client/src-tauri/target/release。测试使用临时数据库。独立测试时可给 LIM_HOME 指定临时目录。

保留原浏览器开发模式。使用与 better-sqlite3 匹配的 Node.js 版本，在根目录安装依赖后执行 npm run dev，浏览器打开 http://localhost:5173 。后端端口可通过 .env.local 的 LIM_API_PORT 设置。npm test 运行原服务测试。旧版 Windows Electron 构建入口为 npm run desktop:legacy，独立于新版构建。

## GitHub 自动发布

- 推送 main 后自动构建 Windows x64、macOS arm64 和 macOS x64。三端都通过 Rust 测试及临时库启动检查后，发布按提交区分的预览版。
- 发布正式版前同步 client/src-tauri 中 Cargo.toml、Cargo.lock 和 tauri.conf.json 的版本号，推送对应 v 开头的版本标签。工作流会为标签创建正式 Release。
- Actions → LocalCanvas builds and releases → Run workflow 只生成保留 14 天的构建产物。Release 附带 SHA256SUMS，可用来检查下载文件的完整性。

## 资源库

- 将文件拖入、粘贴或点「导入文件」。按文件内容查重；重名但内容不同的文件可独立保存。新文件放在 `library/类型/资源ID/原文件名`，旧版文件留在原路径，不移动源文件。
- 「资源列表」可以切换当前画布和全部资源，筛选类型，按名称、标题、加入时间或大小排序。点击缩略图预览，点定位跳转到所在画布，点加入当前复用同一文件。旧画布记录缺少加入时间时使用首次导入时间。
- 双击文件查看详情并编辑标题、标签和备注。图片、PDF、可解码音视频支持预览。其他文件可另存为或打开所在文件夹。系统打开仅支持常见媒体、PDF、文本和部分 Office 文档。
- Delete 仅移除画布实例。「删除原始文件」会删除磁盘文件和所有画布实例，不可撤销。移除画布上的实例后仍可在「全部资源」再次放置。
- 导出布局会保存位置、视口、文本、分组、画框和连线，文件按原路径引用。布局不含文件内容。备份请关闭应用及本地服务，保留 data、library、uploads 和任何外部索引文件。

## 复制与画布操作

- macOS 常用快捷键使用 Command。Ctrl+C 复制文件，可解码的单张图同时提供原文件和图片像素。由粘贴目标选择格式。右键可选择仅复制文件、复制为图片、复制文件路径（Ctrl+Shift+C）、复制文件名称（Ctrl+Alt+C）。Windows 原生组件使用文件列表，旧版 UUID 文件首次复制会在 data/clipboard 创建原名缓存。
- 单选文本复制 Markdown 源文；拖选正文复制选中文字。Ctrl+V 粘贴 WebView 或浏览器提供的文件或文字。混合文件与文本的选区请分别复制，Ctrl+D 可在画布中创建混合副本。
- T 或右键空白处添加 Markdown 文本，双击编辑，Ctrl+Enter 保存。拖动留白或按住 Ctrl 拖动正文移动卡片。禁用原始 HTML 和嵌入图片。
- 直接拖动资源，空白处或中键拖动平移画布。Shift 单击增减选择，Shift 拖动空白区域追加框选。Ctrl+A 全选，Esc 取消。Ctrl+滚轮缩放所选元素。
- Ctrl+G 组合，Ctrl+Shift+G 解组，F 折叠或展开。多选后点「画框」命名分组，留空移除边框。选两个元素点「连线」或「断开」，连线随元素移动。Ctrl+Z 撤销，Ctrl+Shift+Z 重做。
- 方向键移动 1 像素，按住 Shift 移动 10 像素。Shift+1 查看全部，Shift+2 查看选区。「排列」按组处理，按面积排序时使用资源尺寸或文件卡片尺寸。
