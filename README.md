# CardLink Web

韩娱小卡拼车管理工具。当前内测版本 **D2.7.1**。车主可管理车次、核款、采购、登记到货与发货。车员可认领、模拟付款、合邮和确认收货。仅限获准的测试账号、模拟收件信息和模拟付款。

[内测网页](https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=d2-7-1-20261222) · [版本和提交](docs/WEB_发布记录.md) · [接手说明](docs/WEB_跨账号开发交接.md) · [验收清单](docs/WEB_需求与验收追踪.md) · [业务需求](docs/CardLink_PRD_V1.6.md)

## 从哪里开始

| 目录 | 用途 |
| --- | --- |
| frontend | 当前网页入口及静态发布目录 |
| backend | CloudBase PostgreSQL 增量脚本、预演及早期服务代码 |
| tests 和 shared | 业务逻辑、界面和数据库测试 |
| docs | 需求、版本、交接和验收记录 |
| dist、miniprogram 和 backend/web | 早期原型和历史实现，保留供追溯 |

新开发从 GitHub 最新 main 建分支。版本说明文件保留当时的测试情况和限制。部分早期文档仍提及旧路径与旧分支，当前流程以此页和 [AGENTS.md](AGENTS.md) 为准。

## 本地验证

建议使用 Node.js 22 或 24 及 Git。在项目根目录执行以下命令。测试通过 jsdom 与 PGlite 使用本地模拟数据，无需生产数据库权限。

```sh
npm ci --ignore-scripts
npm test
```

双账号手机端完整流程、并发与真实环境权限仍需专项验收。真实收件地址、真实付款和自动退款未开放。

## 每次更新都同步 GitHub

1. 更新本地 main 并建开发分支。检查差异，只暂存本次需要提交的代码、迁移、文档和测试。
2. 执行 `npm run sync -- "版本和变更摘要"`。脚本拒绝在 main 直接提交，检查暂存文件和目标仓库，运行测试后自动提交、推送并比对 GitHub 分支的提交编号。若推送中断，可在核对分支后重新执行。脚本不会自动暂存其他文件。
3. 创建 PR，列出测试、已知限制、云端迁移及回退方式。审查并合并到 main 后，再拉取最新 main。
4. 获得云端发布授权后，执行 `npm run release:package`。仅当本地工作区干净、当前提交与 GitHub main 一致且测试通过时，才从该提交的 frontend 生成带提交编号的 ZIP。脚本不会修改腾讯云。无法直连 Git 时按 AGENTS.md 使用 GitHub 连接器完成同等核验。

仓库中不得上传服务端密钥、数据库备份、真实地址、账单截图和用户数据。GitHub 负责保存源码历史，腾讯云负责网页托管与运行数据。只将本次需要的增量迁移用于相应基线，禁止直接对已有环境按文件名字母顺序批量执行 SQL。详见 [D2.7.1 说明](README-D271.md)。
