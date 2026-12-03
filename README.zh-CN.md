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

直接用浏览器打开 **results/first/card.html**。目录中的 **receipt.json** 是当前机器的原始记录，**card.json** 和 **card.md** 是同一张汇总卡片。再次运行时请换一个新目录，也可以省略 `--out` 自动选择新路径。

| 配方 | 用途和预期结果 |
| --- | --- |
| `demo-pass` | 选择合成 JSON，点击 **Export report**，核对下载的报告，应通过 |
| `demo-fail` | 页面和按钮正常显示，点击导出后出现受控错误；卡片指明失败步骤 **Click Export report**，预期退出码为 1 |
| `submitcheck-v0.1` | 在只读静态快照的独立工作副本中点击 **下载规则模板**，核对文件名和摘要，应通过 |

```sh
node bin/first-run-card.mjs show demo-fail
node bin/first-run-card.mjs run demo-fail --out results/negative
node bin/first-run-card.mjs show submitcheck-v0.1
node bin/first-run-card.mjs run submitcheck-v0.1 --out results/submitcheck
```

## 合并三个操作系统的结果

在 GitHub Actions 的 **First-run evidence** 工作流中，下载 **first-run-card** 压缩包即可离线阅读 HTML、Markdown 和 JSON。三个原始记录以 **receipt-darwin**、**receipt-linux** 和 **receipt-win32** 命名。也可以把同一次提交、同一配方的记录分别解压至同名目录，运行：

```sh
node bin/first-run-card.mjs combine receipt-darwin/receipt.json receipt-linux/receipt.json receipt-win32/receipt.json --out results/matrix
```

可以只提供已收到的记录。缺少记录的系统显示 **Unverified（未验证）**。本地动作成功时 `run` 返回 0。汇总覆盖不完整时 `combine` 返回 3 并保留卡片。实测失败返回 1，参数、输入或输出错误返回 2。

## 测量边界与排错

- 四个阶段依次是依赖发现（5 秒）、校验并准备副本（5 秒）、浏览器和页面就绪（18 秒）、完成首次操作（8 秒）。某一阶段失败后，后续阶段会标记为跳过。卡片包含具体步骤、耗时、运行环境和可用的 CI 链接。
- 配方仅允许内置操作。浏览器使用独立的离线配置和项目内的临时目录。Linux 另在 /tmp 下创建私有短路径供 Chromium 运行文件和 Unix 套接字使用，结束后清理。时间从依赖已安装时算起。首次联网下载、冷缓存、其他浏览器内核和读屏软件需要单独测量。
- 若提示找不到 Chromium，请重新运行 `npm run browser:install`。自定义的 `PLAYWRIGHT_BROWSERS_PATH` 可移除或设为 `0`。Linux 环境还需要 Chromium 的系统共享库。
- 若提示摘要不符，请从同一提交恢复配方和输入文件。若输出目录已存在，请换一个新目录。
- 在项目根目录执行 `npm test` 运行测试。macOS 上五次完整演示的中位数为 **785 毫秒**，帮助命令的启动中位数为 **38 毫秒**。[原始数据](examples/macos/benchmark.json)

项目采用 [MIT 许可证](LICENSE)。[第三方许可说明](THIRD-PARTY-NOTICES.md)
