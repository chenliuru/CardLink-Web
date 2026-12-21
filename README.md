# CardLink Web — 网页 C2 第一轮 · 锁车自动账单与付款凭证（已部署，待真人验收）

面向韩娱小卡拼车管理，不是交易平台。PRD V1.6 为业务基线；仅登录、分享、通知载体由微信原生改为网页。不要以页面数量或单元测试数代替真实验收。

## 跨账号接手

先读 [项目交接入口](docs/WEB_跨账号开发交接.md)。A0.1 与 B1 单账号规定范围已由用户实际验收；B2 最新体验经用户反馈当前无明显问题；C1 从最新 B2 开发分支建立 feature/web-c1-billing 独立分支并发布至 /web-c1/，不覆盖旧版。双真实账号完整端到端验证仍待执行。

## 当前工程

- frontend/：新的唯一开发入口。邮箱验证码注册/登录、内测准入提示、昵称保存与身份读取。使用既有 CloudBase JS SDK v3 和 cl_beta 的 me/profile 两个已存在动作。A0.1 单账号实际验证通过；B1 接入独立创建、详情与邀请 RPC，跨账号验收待执行。
- shared/：V1.6 排位、价格、锁车、取消与账单纯业务算法，优先复用。
- backend/：B1 与 B2 增量 SQL、历史 SQL、旧 Web、阶段 C 云函数。B2 使用 `cl_web_b2`，提供认领预览/确认、自动排位、挤位、成车、取消、减套、分批锁车和截车处理。旧 cl_beta 的建车/认领有冷热绑定及手选套等规则冲突，禁止直接用于新版业务。身份仅调用 me/profile，新车发布仍调用独立的 cl_web_b1。
- dist/：历史模拟体验版；miniprogram/：暂停开发的历史小程序；均不是新版部署入口。
- docs/：原 PRD、技术设计、交互原型与需求/验收跟踪。B2 当前记录见 WEB_B2_开发记录.md；微信相关技术表述由 WEB_需求与验收追踪.md 中的载体调整覆盖。
- tests/：历史算法、合约及新的邮箱流程模拟测试。

## 本地测试

Node.js 18+：
    node --test tests/*.test.cjs

本地页面：在 frontend 目录使用 python -m http.server 8080，浏览器打开 http://localhost:8080/。如 SDK 或云安全域名阻止本地访问，使用已授权的独立测试网页域名，不绕过权限。

## GitHub 与部署

建立私有 repo CardLink-Web，上传本目录内容。不要提交服务端密钥、数据库备份、真实用户凭证、地址等。
config.js 使用旧版公开 anon Publishable Key（非服务端 key），只负责客户端启动。后端权限仍由数据库约束。新增功能不能信任客户端自报角色/UID。不要覆盖原站点；仅将 frontend/ 内容发布到 CloudBase 独立测试路径（例如 /web-a/），并检查安全域名。A0.1 已部署至 /web-a/；B1 部署与验收见 WEB_B1_开发记录.md；B2 代码和增量迁移见 WEB_B2_开发记录.md，已部署至 /web-b2/。C1 使用独立 cl_web_c1 RPC，已通过云端回滚测试、独立增量迁移及网页入口验证；内测地址 https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c1/index.html?v=20261221-c1-billing；详见 docs/WEB_C1_开发记录.md。

先由两个不同测试邮箱完成：收码、错误码、注册、准入、独立 UID、昵称、刷新保持会话、退出、再登录；再实现与验证私有图片存储。仅用模拟数据。

C2 变更见 [WEB_C2_开发记录](docs/WEB_C2_开发记录.md)。当前先实现锁车自动账单及单账单凭证核款。C1 已部署地址保留。

C2 内测入口：https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=20261221-payment。实际云端回滚测试和正式增量迁移成功，未残留测试资料。
