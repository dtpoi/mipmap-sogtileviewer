# MipMap 3DGS SOG Tile Viewer

MipMap 3DGS SOG Tile 进度监控与网页预览工具，基于 PlayCanvas Engine 2、File System Access API 和 Service Worker。

## 功能

- 本地目录读取：打开本地 `result` 目录或 `model-gs-sog-tile` 目录，定时扫描 `task/tiles.json` 和 SOG 分片状态，自动加载新完成的 Tile。
- 空间视图：提供 2D Tile 分布图和 3D 包围盒线框，点击 Tile 定位视角。
- 视角控制：左键旋转，右键平移，滚轮缩放，双击可见高斯点设为中心，`WASD`/`QE` 移动，`Shift` 加速，`Alt` 减速，`F` 适配视角。
- 界面设置：自动适配中英文并提供网页内切换按钮，右侧信息栏支持拖拽调宽和折叠。

## 部署到 EdgeOne Pages

1. 导入 GitHub 仓库 `dtpoi/mipmap-sogtileviewer`。
2. 构建配置：
   - 框架预设：`None`
   - 构建命令：留空
   - 输出目录：`.`
3. 执行部署。

## 本地 Node.js 启动（可选）

```bash
node server.mjs --dir "D:\path\to\result\3D\model-gs-sog-tile" --port 8765
```

访问 `http://localhost:8765`。

## 浏览器要求

纯静态页面模式需要桌面版 Chrome 或 Edge 86+。
