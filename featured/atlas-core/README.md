# Architecture Atlas Core (`featured/atlas-core/`)

The shared engine behind every interactive architecture atlas of an open model on this site: a single centred canvas that expands in place, a DAG of atomic operators, SmoothStep wires that never cross a node, static MathML with no runtime, and a side-by-side comparison of any set of models.

## Layout

- `atlas-core.css`: styles shared by the whole series (light and dark themes, in-place expansion, parallel-branch labels, an adaptive mobile toolbar, the compact notation mode and the model-comparison dialog). The page header itself comes from `../../css/lab-bar.css`, shared with the other full-screen apps on the site.
- `flow-view.js`: layout of the atomic-operator DAG and obstacle-aware SmoothStep routing.
- `atlas-shared.js`: obstacle-aware wiring on the overview canvas (`drawMacroWires`), history-state sync (`syncAtlasHash`), the compact notation toggle, and the **N-model comparison dialog with checkboxes**, driven by `registry.js`.
- `registry.js`: **the single model registry and the one source of truth for pinned source SHAs** (exposes `window.atlasPinnedSha(modelId, key)`). Adding a model takes one new record; it then appears in the comparison table, the cross-links and every page's source links automatically.
- `tools/blocks.mjs`: a **build-time** library of parameterised blocks (`gqaSpec`, `swigluSpec`, `moeSpec`, `kvBytesPerToken` and the formula evaluator `evalVectorExample`). `atlas-cli.mjs` uses it for offline scaffolding and formula precompilation; it is never loaded in the browser.
- `tools/atlas-cli.mjs`: the scaffolding and verification CLI.

## Adding an atlas for a new open model

1. **Fetch the official `config.json` at a pinned commit SHA, detect the blocks and generate formula templates**:
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs new --hf zai-org/GLM-4.5 --slug glm45-atlas --name "GLM-4.5"
   ```
2. **Register the `pinnedSha` in `registry.js`; every page's `operators.js` reads it through `window.atlasPinnedSha(id)`**:
   - Worked examples are checked offline with `evalVectorExample(...)` from `tools/blocks.mjs`, never with hand-typed approximate decimals.
   - No LaTeX strings are assembled in the browser at run time; every formula is compiled offline to static MathML in the next step.
3. **Precompile the new formulas to native MathML (no front-end dependency)**:
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs compile-math glm45-atlas
   ```
   `compile-math` only adds formulas. After changing the wording of a formula, drop the stale entries from `math-rendered.js` before recompiling.
4. **Add the model to `featured/atlas-core/registry.js` and `featured.html`, then run the full check**:
   ```bash
   node featured/atlas-core/tools/atlas-cli.mjs verify --online
   ```
   The check covers MathML completeness for every model, that every SHA is pinned, and that every `#L<n>` source anchor lands on an executable line.
