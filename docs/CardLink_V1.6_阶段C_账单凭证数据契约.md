# CardLink V1.6 阶段 C 数据契约

## 业务边界

阶段 C 支持卡款和额外补款账单。团员可以选择同一车主下的多笔未完成账单合并提交一张付款凭证，原账单继续独立保存。审核通过代表车主确认收款，系统不接入支付机构回调，也不执行自动退款。

付款图片通过 `files.begin` 初始化、微信 CloudBase Storage 上传、`files.finalize` 固化，业务记录只保存 `proofFileId`。本地临时路径、Base64 图片和未授权下载地址不得进入账单或凭证记录。

## 账单状态

| 状态 | 含义 |
| --- | --- |
| `UNPAID` | 可以提交付款凭证 |
| `PENDING_REVIEW` | 已有待审核凭证，不能重复提交 |
| `PAID` | 对应车主已确认收款 |
| `REJECTED` | 凭证被驳回，可以重新提交 |
| `CANCELLED` | 账单作废，不能加入合并付款 |

逾期是 `overdue` 独立标记。逾期不会自动取消账单或释放站位。

## 云函数动作

| 动作 | 作用 | 关键权限 |
| --- | --- | --- |
| `bills.list` | 查询当前用户账单和车主管理账单 | 仅本人账单或本人车主账单 |
| `bills.createExtra` | 创建额外补款账单 | 仅车主，服务端计算身份 |
| `payments.list` | 查询本人可见凭证摘要 | 不返回 proof file ID 给无关用户 |
| `payments.get` | 查看单笔凭证元数据 | 付款人或对应车主 |
| `payments.submit` | 提交合并付款凭证 | 所有账单属于本人且属于同一车主 |
| `payments.review` | 通过或驳回凭证 | 仅对应车主，驳回必须写原因 |
| `files.begin` | 创建上传任务 | 当前登录用户，限制用途、格式和大小 |
| `files.finalize` | 固化已上传文件 | 仅上传任务创建者，校验 Storage file ID |
| `files.resolve` | 生成短时预览地址 | 付款人或对应车主 |

## 持久化结构

`backend/cardlink-v161-billing.sql` 使用新增的 `cl_v16_bills`、`cl_v16_payment_receipts`、`cl_v16_file_objects` 和 `cl_v16_commands`。旧版 `cl_bills` 与 `cl_receipts` 保留，便于已有内测数据读取和回滚。新云函数完成事务实现后应使用新增表，禁止把阶段 C 图片写入旧的 `proof` 文本列。

## 幂等和并发

`commandId` 在 `cl_v16_commands` 中唯一。账单提交和审核需要在同一事务中锁定相关账单与凭证，重复命令返回第一次结果。待审核凭证覆盖的账单不能再次提交，驳回后账单回到 `REJECTED` 并允许重新提交。
