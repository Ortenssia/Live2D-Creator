# 魔导工坊 · Grimoire Atelier

独立、跨平台的 Live2D 拆层与伊蕾娜装扮包工坊（Windows / macOS / Linux 通用）。与 `elaina-rs` 本体物理隔离，零运行时内存占用，双方仅通过 `.elaina-avatar.zip` 标准装扮包互通。

## 快速开始

- **一键入口（推荐）**：
  - Windows：直接双击 `Startup/elaina-workshop.cmd`（或 `Workshop/scripts/launch-workshop.cmd`），自动启动并打开浏览器；关闭终端窗口即可退出。
  - macOS / Linux：运行 `./Workshop/scripts/launch-workshop.sh`。
- **命令行开发模式**：

```bash
cd Workshop
npm install
npm run dev
```

启动后访问 `http://localhost:3470`。

- 也可以只启纯前端静态模式：`npm run dev:web`（在右上角「回路设定」切换为浏览器直连模式即可，无需本地代理）。
- 生产构建：`npm run build && npm run start`。

## 核心流程

1. **上传立绘**：拖入角色全身立绘（支持任意分辨率与服装品类，不预设披风或魔女帽）。
2. **规划图层**：
   - 点击 **「AI 看图规划图层」**，由视觉模型分析当前服装结构并自动生成分组、语义角色（`role`）、骨架绑定（`bone`）、柔性布料参数（`deformer`）与拆层提示词；
   - 或一键载入 **「标准基础模板」**，再按需增删分组与图层，或直接为任意图层上传手绘透明 PNG。
3. **拆层与精修**：单层提取、按组批量拆层、调节边缘去白阈值、检查 Alpha 通道与自动推导骨架枢轴。
4. **导出装扮包**：点击「导出」，通过内置解剖与结构校验后生成 `<id>.elaina-avatar.zip`（同时也支持导出 Photoshop / Live2D Cubism `.psd` 和全画布 PNG 压缩包）。
5. **一键穿戴**：在伊蕾娜主程序的「魔女衣橱」中点击 **「导入装扮包 (.zip)」**，自动校验安装并即时换装。
