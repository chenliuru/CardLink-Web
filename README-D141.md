# CardLink D1.4.1 内测站增量包

**2026-12-22 已发布**。内测入口 https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=d1-4-1-20261222 。当前部署版本 cardlink-web-c24-010，无需重复部署。以下步骤用于后续维护。

目标是现有 CloudBase 项目 redundant-crayfish-d5cmyf12f507e 的 /web-c2/。仅适用于已有 D1.2.1 或 D1.3 的环境。这个包不含完整建库基线。

1. 发布前留存线上 cl_web_d1(text,jsonb) 函数、当前网页版本及有效 CLOSED 节点 ID。确认当前为原内测环境，有 active 字段和 cl_web_arrivals_claim_member_key 唯一约束。
2. 仅执行 backend/cardlink-web-d1-3.sql。文件名沿用开发时的名称，内容已合并至 D1.4.1。其他 SQL 供离线回归用，无需在线重放。脚本以事务创建私有截图表、来源字段、索引并替换 RPC，旧 CLOSED 只停用。原来没有来源的到货行保留，不会推测其来源。
3. 数据库验证通过后，将 cardlink-d141-static.zip 内容部署至 /web-c2/，避免覆盖根目录及 /beta/。确认页脚 D1.4.1 和脚本版本 d1-4-1-20261222。若迁移失败则保持旧网页。若需回退，先暂停新写入，按发布前备份恢复网页和函数，核对受影响的历史节点，保留新增表列及已上传的截图。
4. 用模拟截图和测试车验收。车主下单，车员查看，运输中选择部分或全部，手动登记后再全部到货，撤回检查原登记和期限，另用无关账号确认权限。采购在全部到货结束，发货功能另行开发。

Node.js 本地回归可用 npm ci --ignore-scripts 和 npm test。测试使用隔离 PostgreSQL、模拟鉴权及 DOM，未连接线上数据。模拟图片编码和 JPEG 边界样本不代替真机图像测试。
