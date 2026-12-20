# 内测后端 V0.6（预发布）

当前生产体验版仍为 V0.5，未覆盖。独立内测网页源代码在 `backend/web`，已部署在同一静态托管环境的 `/beta/index.html`；该网页已实际加载显示邮箱验证码和账号密码登录入口。CloudBase 已启用内置邮箱验证码身份源，并配置 `anon` 角色的公开 Publishable Key，服务端密钥不进入网页。短信发送仍禁用。云端已创建 `cardlink-auth` 普通云函数（Node.js 24.11），CloudBase 自定义登录已开启；`auth/guard.sql` 与 `cardlink-beta.sql` 已执行。数据库实际检查：15 张 cl_ 表、SMS 开关 false、初次安装内测准入 0 人，现已有 3 个合成测试账户准入、anon 无业务 RPC 执行权限、authenticated 无认证限额 RPC 执行权限或账单直接读取权限。云端回滚式模拟测试通过：邀请访问、未加入隔离、严格更多冷位挤位及旧认领释放、锁车。本地 13 项回归测试通过；独立内测页面已加载，真实邮箱接收、登录及跨账号浏览器同步仍待测试，短信供应商链路仍待验证。

V0.6.2 在 `cardlink-beta.sql` 中加入了幂等的延期字段和 `request_extension`、`review_extension` RPC。当前源码已经接入网页端申请、批准、驳回和截止日展示。部署时需要以现有管理员身份执行更新后的 `cardlink-beta.sql`，该脚本使用 `alter table ... add column if not exists` 和 `create or replace function`，不会删除现有业务数据。执行前仍建议保留当前数据库备份。

## 当前真实账号内测流程
- 打开 `/beta/index.html`，使用邮箱验证码注册/登录；邮箱仅用于身份验证。首次登录显示本人 UID，管理员审核后加入 `cl_beta_allowed`，重新检查即可继续。邮箱验证码由 CloudBase 内置服务代发；不开放陌生人直接使用业务数据。
- 准入测试期间使用模拟车次、付款凭证及地址，不使用真实敏感信息。先验证建立车次、邀请、认领及不同车主隔离，再逐步放开。
- 账号密码登录仅用于管理员预先创建的内测账户；不允许客户端任意指定用户身份。

## 安全配置（仅在用户批准真实测试之后）
- 使用阿里云 RAM 专用用户及 `auth/permissions.json` 的最小权限策略。不要使用主账号 AccessKey。不要把任何密钥发给聊天、提交 git 或放入网页。
- CloudBase 后端秘密环境变量：`ALIBABA_CLOUD_ACCESS_KEY_ID`，`ALIBABA_CLOUD_ACCESS_KEY_SECRET`，腾讯云云函数 API Key 设置注入的 `CLOUDBASE_APIKEY`（服务端 API key，专用、30天有效期），`CARDLINK_CUSTOM_LOGIN_JSON`（自定义登录 RSA 私钥 JSON），`CARDLINK_IDENTITY_SECRET`（随机持久化 32 字符以上），`CARDLINK_TEST_PHONES`（逗号分隔的测试者已授权大陆手机号）。保持 `CARDLINK_AUTH_ENABLED=false`。创建私钥可能使旧私钥失效，先核实此前是否存在。仅在关闭短信时可通过云函数控制台测试事件 `{"__cardlink_check":"backend"}` 检查数据库 RPC 与本地签票，返回布尔状态，不返回私钥或签票，也不发送短信。
- 专用 HTTP 网关路径仍待配置。只接受已部署独立站点 Origin 的 POST；Origin 不是安全认证，数据库全局限额、服务端内测手机号白名单才是实际防刷。不要在用户批准费用前开放匿名 HTTP 网关。
- 准备验证时确认安全防护：10 次/滚动24小时、50 次/滚动30天、每号码每天3次、60秒冷却、每一 challenge 5次尝试/5分钟有效、仅成功核验且原子消费后签发 ticket。发送不自动补偿重试。费率和额度仍需用户确认。
- 将真实验证后的 CloudBase 用户 uid 加入 `cl_beta_allowed`（管理员审核）。禁止直接给匿名或其他普通账号业务表权限。
- 内测站点 `config.js` 仅可使用 Publishable Key（若所选 SDK 版本需要）、公开网关地址及 enabled 开关。后端 key 永远不可放前端。
- 先模拟回归、确认实际返回格式和授权策略，再受控发送一条短信，核对用户登录及跨设备。H5 一键登录使用已建方案，后续实现运营商 SDK 授权及服务端取号，未启用。
- 内测支付与采购资料、收货人信息全部使用虚拟/脱敏数据；无支付服务、鉴真、真实物流查询、自动外部提醒。公开推广前须补齐正式的隐私保护、数据保留/删除机制、图片私有云存储、短信防刷等。
