# Architecture Atlas Core (`featured/atlas-core/`)

统一驱动本站点所有开源大模型交互式架构图谱（居中单画布原位展开 + 原子算子 DAG + SmoothStep 零穿模连线 + 原生零运行时 MathML + 动态多模型对照）。

## 目录结构

- `atlas-core.css`：全系列共享样式（浅/深双主题、原位展开、并行支路标签、自适应移动端顶栏、简洁模式与可选模型对比弹窗）。
- `flow-view.js`：原子算子 DAG 布局与几何避障 SmoothStep 路由。
- `atlas-shared.js`：宏观画布连线避障（`drawMacroWires`）、历史状态同步（`syncAtlasHash`）、简洁符号表切换、以及由 `registry.js` 驱动的**可勾选 N 模型横向对照**弹窗。
- `registry.js`：**唯一模型注册表与不可变源码 SHA 单一数据源**（暴露 `window.atlasPinnedSha(modelId, key)`）；新增模型只需追加一条记录，即可自动纳入全系列对照表、跨站互链与各页源码链接。
- `tools/blocks.mjs`：**构建期**参数化积木库（`gqaSpec`、`swigluSpec`、`moeSpec`、`kvBytesPerToken` 与公式求值器 `evalVectorExample`），由 `atlas-cli.mjs` 在离线脚手架生成与公式预编译阶段使用，不注入浏览器运行时。
- `tools/atlas-cli.mjs`：脚手架与自动校验 CLI。

## 新增一个开源模型图谱的标准流程

1. **拉取官方 `config.json` 与固定 commit SHA，自动识别积木并生成公式模板**：
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs new --hf zai-org/GLM-4.5 --slug glm45-atlas --name "GLM-4.5"
   ```
2. **在 `registry.js` 登记 `pinnedSha`，各页 `operators.js` 一律通过 `window.atlasPinnedSha(id)` 读取**：
   - 手算示例优先调用 `tools/blocks.mjs` 中的 `evalVectorExample(...)` 离线求值验算，不手填近似小数。
   - 不在浏览器端动态拼接未预编译的 LaTeX 字符串；所有公式均在下一步离线编译为静态 MathML。
3. **预编译新增公式为原生 MathML（零前端依赖）**：
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs compile-math glm45-atlas
   ```
4. **把新模型加入 `featured/atlas-core/registry.js` 与 `featured.html`，运行全量校验**：
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs verify --online
   ```
   校验会检查全部模型的 MathML 完备性、SHA 固定性以及所有源码 `#L<n>` 锚点是否落在可执行代码行上。
