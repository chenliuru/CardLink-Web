# cardlink-api

这是微信小程序 V1.6 的普通云函数入口和 RPC 白名单，已部署到 CloudBase 内测环境 `redundant-crayfish-d5cmyf12f507e`。小程序通过 `wx.cloud.callFunction({ name: 'cardlink-api' })` 调用，函数使用 CloudBase 可信身份获取当前用户。

正式实现时需要在服务端完成以下约束：

- 使用云函数可信身份获取当前用户，客户端传入的 `userId` 不得作为身份依据。
- `claims.preview` 只读，`claims.confirm` 必须在事务内重算 revision 和 digest。
- 车主、车员、账单、付款凭证和物流文件按车次与订单做权限校验。
- 文件上传通过 `files.begin`、CloudBase Storage 文件 ID 和 `files.finalize` 完成，禁止持久化本地路径。
- 阶段 C 使用 `backend/cardlink-v161-billing.sql` 中的新增表保存账单、凭证、Storage 文件元数据和幂等命令，旧版账单表只保留兼容读取。
- 文件路径使用 `cardlink/<uid>/payment-proofs/<token>`，Storage bucket 为私有 bucket，业务记录只保存 file ID。
- `bills.list`、`payments.list/get/submit/review` 和 `files.begin/finalize/resolve` 已实现。`bills.createExtra` 及其余尚未落地的 V1.6 动作仍返回 `NOT_IMPLEMENTED`。
- 当前 `payments.submit/review` 使用顺序写入，尚未升级为单事务。`files.finalize` 目前记录占位的图片元数据，正式上线前应从上传结果补齐真实 MIME 和字节数。
