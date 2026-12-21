# C2 第一轮：锁车自动账单与付款凭证
日期 2026-12-21。基线 C1 部署记录提交 fa3a8872496fa5ebebd026e1ccfca6dbf943ea6b。

- 用户确认锁车后直接自动发起账单，去掉第二次收款确认。cl_web_c2 sets.lock 将 B2 锁车与 C1 生成账单放在同一事务，复用原账单唯一明细及命令去重。锁车前可选择付款截止（预填 7 天）及说明。旧 C1、B2 版本保留回退，仅新网页使用自动账单 RPC；旧已锁车未收款记录不自动补账。
- 车员从我的账单上传 JPEG/PNG/WebP，经客户端压缩成 JPEG，服务端限制尺寸并验证 JPEG 边界；待核款后不可重复提交。车主查看/核款通过/驳回（必填原因），车员可重提；保留历史。订单变化保留原提交金额和凭证，私下处理，不自动退款。
- 封闭内测的证据图片存于独立无直接客户端权限的 PostgreSQL bytea 表，仅上传车员及对应车主经 RPC 读，账单列表只返回凭证元数据。未使用公开卡面存储或公开 URL。此为内测的限量私有证据存储方案，不是生产对象存储最终设计。当前只允许模拟截图；真实支付凭证的存储容量、保留期限、平台政策需后续核实。
- 未实现：车主收款码管理、同车主合并付款、补款、通知、采购/发货/Excel 等，不标记已完成。
- 本地测试 67/67 通过；实际 PostgreSQL 组合回滚事务测试通过，返回 C2 auto lock billing, private JPEG, rejection, resubmission and cancellation passed; rollback；验证结构回滚与测试账号未残留。正式增量迁移成功，C2 RPC、权限、私有凭证表、C1 RPC 均验证正常，凭证表为 0 行，测试账号未残留。独立 /web-c2/ 上传 7 个前端文件，线上登录页及 C2 资源版本验证通过。真人双邮箱手机端到端仍待验收。

- 已部署代码提交 ab67bf9705ca54f2d48a8d43338ad06a85b5896e；分支 feature/web-c2-payment-proofs。内测入口：https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=20261221-payment
