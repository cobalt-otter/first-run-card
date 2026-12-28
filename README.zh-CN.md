# FirstRun Card 快速开始

FirstRun Card 会打开一个离线应用，按已审阅的步骤完成用户的第一次操作，并记录结果。演示会选择合成数据文件、导出报告，再核对下载文件名和 SHA-256 摘要。卡片分别显示“应用已就绪”和“操作已成功”。

[English guide](README.md) · [macOS 实测样例](examples/macos/demo-pass/card.md) · [JSON 格式说明](schema/README.md)

## 第一次运行

准备 Node.js 22 或更新版本、npm，以及支持 Playwright Chromium 的桌面或 CI 系统。进入项目目录执行以下命令。前两步需要联网，安装完成后可断网运行演示。

```sh
npm ci --ignore-scripts
npm run browser:install
node bin/first-run-card.mjs recipes
node bin/first-run-card.mjs show demo-pass
node bin/first-run-card.mjs run demo-pass --out results/first
```

用浏览器打开 **results/first/card.html**，在当前系统一栏查看各阶段结果及实测的 Chromium 版本。本地结果通过时，`run` 返回 0。同一张卡片将其余系统标为 **Unverified（未验证）**。**receipt.json** 保存本机测量记录，**card.json** 保存汇总结果，**card.md** 提供文本报告。再次运行时请换一个新目录，也可以省略 `--out` 自动选择新路径。

| 配方 | 用途和预期结果 |
| --- | --- |
| `demo-pass` | 选择合成 JSON，点击 **Export report**，核对下载的报告，应通过 |
| `demo-fail` | 页面和按钮正常显示。点击导出后出现受控错误，卡片标出失败步骤 **Click Export report**，预期退出码为 1 |
| `submitcheck-v0.1` | 在只读静态快照的独立工作副本中点击 **下载规则模板**，核对文件名和摘要，应通过 |

```sh
node bin/first-run-card.mjs show demo-fail
node bin/first-run-card.mjs run demo-fail --out results/negative
```

受控失败仍会生成记录和报告。在 **results/negative/card.html** 中，**App readiness** 阶段通过，随后 **First useful action** 阶段显示失败。

```sh
node bin/first-run-card.mjs show submitcheck-v0.1
node bin/first-run-card.mjs run submitcheck-v0.1 --out results/submitcheck
```

## 合并三个操作系统的结果

在 GitHub Actions 的 **First-run evidence** 工作流中，下载 **first-run-card** 压缩包即可离线阅读 HTML、Markdown 和 JSON。要自行合并，从同一次工作流运行下载 **receipt-darwin**、**receipt-linux** 和 **receipt-win32**，分别解压至同名目录。每个系统提供一份记录，记录中的 `recipeId` 和 `recipeRevision` 应一致。`recipeRevision` 根据已审阅的配方清单、运行代码和锁定的 Playwright 依赖生成。

```sh
node bin/first-run-card.mjs combine receipt-darwin/receipt.json receipt-linux/receipt.json receipt-win32/receipt.json --out results/matrix
```

也可以只提供已有的记录。缺少系统记录，或记录虽标为通过但缺少配方修订标识或实测 Chromium 版本时，相应系统显示 **Unverified（未验证）**。打开该系统的报告栏查看原因，再在相应系统上使用相同的项目版本重新运行。实测失败继续显示为失败。本地记录可以没有 CI 链接。

用首次运行生成的记录也能建卡。以下命令会生成卡片，并因缺少其余系统的记录返回 3。

```sh
node bin/first-run-card.mjs combine results/first/receipt.json --out results/partial
```

本地验证通过或汇总中所有系统均通过时返回 0。实测失败返回 1。配方修订标识不一致，或参数、输入、输出出错时返回 2。结果为跳过或未验证时返回 3。项目中的 macOS 样例来自 v1.0.0，验证当前版本时请重新生成记录。

合并前也可以只读核验记录，不会创建任何文件：`first-run-card inspect 文件.json [文件.json ...]` 只评估所给 1–3 条记录里出现的操作系统（因此单独一条通过的 macOS 记录会返回 0；跨三平台完整性仍由 `combine` 检查），加 `--json` 输出完整卡片 JSON。输入或参数错误返回 2 且 stdout 为空。本地重跑 `scripts/ci-combine.mjs` 时可通过 `FIRST_RUN_COMBINED_OUT` 指定新的输出目录，避免与已有目录冲突。

## 测量边界与排错

- 四个阶段依次是依赖发现（5 秒）、校验并准备副本（5 秒）、浏览器和页面就绪（18 秒）、完成首次操作（8 秒）。某一阶段失败后，后续阶段会标记为跳过。卡片包含具体步骤、耗时、运行环境和可用的 CI 链接。
- 配方仅允许内置操作。浏览器使用独立的离线配置和项目内的临时目录。Linux 另在 /tmp 下创建私有短路径供 Chromium 运行文件和 Unix 套接字使用，结束后清理。时间从依赖已安装时算起。首次联网下载、冷缓存、其他浏览器内核和读屏软件需要单独测量。
- 若提示找不到 Chromium，请重新运行 `npm run browser:install`。自定义的 `PLAYWRIGHT_BROWSERS_PATH` 可移除或设为 `0`。Linux 环境还需要 Chromium 的系统共享库。
- 若提示摘要不符，请从同一提交恢复配方和输入文件。若输出目录已存在，请换一个新目录。
- 若合并时提示配方修订标识不同，请核对各记录的 `recipeRevision`，然后从同一次 CI 运行下载记录，或在各系统上用相同的项目版本重新运行。
- 在项目根目录执行 `npm test` 运行测试。macOS 上五次完整演示的中位数为 **785 毫秒**，帮助命令的启动中位数为 **38 毫秒**。[原始数据](examples/macos/benchmark.json)

项目采用 [MITNC-1.0 许可证](LICENSE)。[第三方许可说明](THIRD-PARTY-NOTICES.md)
