# CardLink 技术设计 V0.1

- 日期：2026-12-20
- 依据：PRD V1.6、交互原型 V0.7。V1.5 已撤回，仍只允许单套挤一个完整认领组合。
- 当前阶段：技术设计及纯业务算法首批实现；未连接微信真实环境。
- 首版目标：车主与车员使用各自微信账户，围绕同一车次共享持久化数据，完成开车、认领、成车、锁车、卡款、到货、合邮的管理闭环，不提供交易撮合、代收、资金托管或自动退款。

## 1. 架构与环境

- 前端：微信原生小程序，WXML/WXSS/JS 与页面组件，不复刻第三方软件界面。
- 后端：腾讯云开发云函数（Node.js），按身份、车次、认领、账单、履约等业务域组织。核心纯函数与云存储适配层分离。
- 数据：云开发文档型数据库。先核实用户已有环境形态；新建环境时比较 PostgreSQL 文档能力与传统环境，依据 Mini Program SDK、服务端事务、访问规则及费用实测确定。不得盲目继承原网页后端。
- 文件：独立云存储，访问必须按实际业务对象鉴权；原网页图片链接和浏览器本地数据不直接迁移。
- 云函数由小程序原生接口调用；由服务端使用可信微信调用上下文取得账户身份。
- dev 和体验/生产至少分离配置与数据，部署审批、SDK 版本和权限在账户可用后核验。凭据不进仓库。
- 不使用伪登录、不使用“前端本地存储”代替远程业务数据。模拟时页面明确标示，正式环境无法连接时显示错误而非回落到模拟成功。

## 2. 页面与状态来源

| 角色 | 一级页面 | 关键二级页 | 数据来源 |
|---|---|---|---|
| 车员 | 我的车 | 车次详情、排表、数量、预览、认领订单、取消/转位 | 车次读模型 + 服务端认领 |
| 车员 | 账单 | 卡款、补款、合并付款、凭证、核款结果 | 本人有效账单 |
| 车员 | 仓库 | 到货明细、囤货期限、发货申请、补邮、物流 | 本人的小卡与发货单 |
| 双方 | 我的 | 角色切换、昵称、个人设置 | 用户记录 |
| 车主 | 工作台 | 待锁车、待核款、待发货、消息 | 实时服务端待办聚合 |
| 车主 | 车次 | 新建/复制、调价、管理排表、订单、锁车、截车/减套 | 本人车次 |
| 车主 | 履约 | 到货登记、囤货明细、物流和发货单 | 本人车次关联小卡 |

同一用户可既是车主又是车员；切换角色只是页面切换，资源权限由服务端逐项计算。车员从分享链接进入指定车次，不做公共找车入口。各级状态由后端统一返回，避免详情显示三套成车而管理页仍只显示一套的旧缺陷。每次回前台、操作成功、重进页面刷新；详情可在前台按开发环境测出的适当间隔轮询，退出时停止，不将读模型作为写入依据。

## 3. 数据结构（逻辑模型，数据库实施时映射）

字段中的 UID 是服务端内部标识，不是昵称。金额均为整数分；日期保存服务端 UTC 时间戳，界面按北京时间展示。

| 集合/对象 | 主要字段 | 关键约束 |
|---|---|---|
| users | uid, appId, openId, nickname, avatarFileId, timestamps | appId+openId 唯一；昵称可变 |
| groups/templates | ownerId, templateId, members[{memberId,name,order}], rateTemplates | 成员稳定 ID；跨车复制需逐一匹配 |
| cars | carId, ownerId, title, coverFileId, membersPriceSnapshot[], setPriceCents, rules, closeAt, lifecycle, revision | 发布后价格、成员、挤位和退车规则冻结 |
| carState | carId, revision, sets[{setId,number,state,formedAt,lockedAt,groups[]}], closed | 单车并发热点；单次操作版本递增；稳定套号；保留部分取消状态 |
| orderGroups | id, userId, carId, setId, memberIds[], originalClaimAt, state, sourceId | 同一有效团员 同套一组；合并、挤位、转位保留来源 |
| orderItems/cards | cardId, groupId, carId, setId, memberId, ownerId, holderId, arrivalState, arrivalAt, originalDeadline, shipId, state | 同套同成员唯一有效站位；每张独立追踪；发货互斥 |
| bills | billId, payerId, ownerId, carId, kind, itemRefs[], amountCents, state, createdAt, originalSnapshot | 锁车卡款唯一键 setId+groupId；合并后原账单保留 |
| paymentSubmissions | submissionId, ownerId, payerId, billIds[], originalAmounts, proofFileId, submittedAt, reviewState, reviewAt, reviewerId | 一笔有效账单不能出现在两个待核款提交；保留原凭证 |
| ownerRules | ownerId, storageDays, storageMode, regionFees, packingFees[] | 规则版本；新旧订单适用范围符合 PRD |
| addresses | addressId, uid, receiver, telephone, address | 仅本人可查看和修改；发货单独立保存地址快照 |
| shipments | shipId, ownerId, payerId, cardIds[], addressSnapshot, feeLines[], status, tracking, revision | 同卡不得重复进入有效发货单；修改保留历史 |
| transfers | transferId, fromUid, toUid, cardIds[], ownerId, state | 成车后才可转位；接位者确认、车主审核，款项私下处理 |
| files | fileId, ownerUid, purpose, bindingType, bindingId, status, createdAt | 仅上传者/有权关联对象读取；上传后持久关联 |
| events | eventId, type, actorId, targetId, revision, delta, reason, createdAt | 稳定事件 ID，审计及通知源，不记真实资金流水 |
| commandReceipts | scope, commandId, requestDigest, result, status | 唯一；重复请求返回原回执，不重复落库 |
| notifications | receiverId, objectRef, type, readAt, actionableState | 普通消息与待办区分；读消息不消除待办 |

写入真相来源为 carState 与原始订单明细，列表摘要和可见排表是读模型，不允许两者独立编辑。先采用每车事务中单个 carState 文档的方案降低跨套挤位复杂度，写入受数据库事务及文档容量约束；后续按实际容量测量决定是否在同一事务内拆成 set 文档。禁止超限时静默截断。事件不能无限累积在 carState，应独立归档。正式后端必须保证 carState、orderGroups/orderItems、账单等关联记录事务一致。

## 4. 云函数接口草案

客户端可以发送资源 ID、数量、版本号、命令 ID、用户选择；不得提供可被信任的 actorId、ownerId、服务端时间或是否已发货。身份、时间和实际状态由平台上下文及数据库确认。

| 操作 | 核心输入 | 校验/输出 |
|---|---|---|
| auth.bootstrap | 昵称（首次按需） | 取得可信微信身份、创建或读取内部用户；拒绝伪身份 |
| cars.publish / clone | 草稿、模板、套价、倍率、套数、截止、规则 | 金额尾差校验；新车固定快照 |
| cars.get / listMine | carId/分页 | 分享访问或本人关联，过滤私密字段 |
| claims.preview | carId, quantities, commandId | 不写入；返回拆组、成功失败、排位变化、被挤组合、金额、revision、digest |
| claims.confirm | carId, quantities, commandId, revision, digest | 事务中重新计算；确认可排入部分；若版本过期提示重新预览 |
| orders.cancel | carId, groupId, reason, commandId | 校验退车规则/所有权/小卡发货状态；释放或冻结站位、记录取消、关联账单状态人工处理 |
| sets.lock | carId, setIds, commandId | 车主权限、只锁成车；快照并生成卡款账单 |
| sets.reduce / cutoff | carId, setIds/任务键 | 默认未成车优先后按成车时间晚到早；允许手选；锁车/发货校验；截车幂等 |
| bills.createExtra | carId, scope, allocation | 车主创建独立补款，不改已发布价格 |
| payments.submit | billIds, proofFileId, commandId | 本人、同车主、有效且未被提交；保存原金额快照 |
| payments.review | submissionId, decision, note | 仅车主确认或驳回；不计算实际少付多付、退款 |
| cards.markArrived | cardIds / 按套成员数量 | 仅车主，防重复与超额；按单张记录到货 |
| shipments.create | cardIds, addressId, feeChoice | 已到货、未占用，同车主；遗漏提醒，自动生成补邮或待确定费用 |
| shipments.setFee / edit / cancel | shipId, feeLines, change | 仅车主；未发货可变更；私下协商，保留历史 |
| shipments.dispatch | shipId, tracking | 仅车主；状态校验，后续只允许纠错单号 |
| transfers.start / accept / review | cardIds, recipient, decision | 角色、成车和履约状态校验，不执行转位款交易 |
| files.begin / finalize / resolve | purpose, targetId, uploadToken / fileId | 授权上传、检查类型与大小、写入文件关联；读取按业务权限 |
| jobs.cutoff / reminders | 受保护的任务 ID | 仅定时触发器/服务端专用身份；幂等处理 |
| notifications.list / read | 游标/消息ID | 仅本人消息，待办状态独立 |

错误采用稳定业务码，例如 STALE_PREVIEW、NO_VALID_GROUP、FORBIDDEN、CAR_CLOSED、NOT_FORMED、IMAGE_UPLOAD_FAILED、ALREADY_SHIPPED；前端映射到清楚的中文提示。不得将原始云报错、付款图片链接、真实地址、身份令牌写入日志。

## 5. 关键算法与一致性

### 5.1 排位引擎
1. 数量从0开始；按成员顺序逐层拆组，如11255→125/15。
2. 新组优先补本人已有未成车套的完整空位，再按套号从前向后找完整空位。
3. 全部不适配且多带可挤时，仅挤一个原组合；新增至少一个无人认领站位，必须承接原组合全部成员，不能碰其他人的占位。
4. 被挤完整组合优先在其他未成车套寻找完整空位；无则取消，不重复挤他人。
5. 每组在前组计算结果上继续，填满即成车；不允许挤或继续认领成车、锁车、部分取消和已取消套。
6. 部分成功明确提示数量及金额，用户确认成功部分。
7. 预览完全无副作用。提交中使用 revision 与 digest，服务器重算并事务写入；状态变化返回 STALE_PREVIEW。前端不得擅自同意变化后的挤位对象。
8. 命令回执和事件同事务保存，重试返回原结果，失败不更改任何持久对象。禁止用客户端时间确定认领顺序。

### 5.2 锁车、取消与款项
- 每套状态由数据库计算，列表和待办统计复用同一逻辑。
- 锁车时保存最终有效卡明细、生成对应卡款账单（唯一键），禁止重复生成；尚未锁车不产生待付卡款。
- 团员取消仅遵循已确认的退车规则；其他情况提示联系车主。不设置取消审批。
- 车主取消认领前检查实际发货状态。未成车释放位置，成车/锁车后标部分取消且禁止重开。若存在实际付款、合并待核款等异常，保留原账单与凭证，车主私下沟通后手动更新状态，不自动退款。
- 已成车但尚未锁车时发生部分取消，现有原型保守暂停该套自动锁车；剩余有效订单如何生成账单需在正式接入核款前验证/确认，不能因一笔取消改动其他团员价格或悄悄补出站位。
- 截车只取消仍处于未成车的套，已取消不可重开；减少套数保留稳定原编号。

### 5.3 到货与仓库
每张卡独立追踪到货。车主可选择各卡独立期限或同车主同车员当前未发货已到货卡的最后到货时间为统一基准。最晚到货卡已寄出后，剩余卡按其最新到货时间重算；申请发货前必须提示仍有可寄未选的卡。只记录卡是否到货，不收集卡况纠纷。未到货不计时。规则调整、转位的原始历史保留。
  
### 5.4 补邮及发货
车主可预设非偏远/偏远地区邮费和打包材料费用。地址归类不能仅依靠不可靠的前端猜测；需车主设置或人工确认。车员发货申请直接创建有效发货单，无单独申请审批；自动计费时直接待补邮，需人工计费时填写费用后才生成账单。车主只核款。取消、加卡、改地址等私下沟通，车主在未发货时修改订单，重新校验小卡占用及保留原凭证。物流单录入后不允许取消对应已发货小卡。

## 6. 身份、数据安全与图片稳定性

- 从微信可信调用上下文获取身份并核验 AppID、环境。不得让客户端指定其他 UID 模拟身份。
- 读取车次公开字段不等于可看所有订单；所有私密字段仅有权的人访问。车主读取自身车次订单；车员只读取本人的账单/付款记录与收件信息。
- 所有数据库业务写入走云函数；客户端直接业务集合写入默认拒绝。开发模式与 PG 模式权限机制差异必须在真实环境验证，为所有云函数设置适用的鉴权控制。
- 不将一时可展示的本地图片路径保存为正式字段。上传→校验文件类型/大小→云存储→拿稳定 fileID→保存业务关联→重新加载详情时按权限解析显示。失败有错误提示、可重试；刷新和换机应可读取。
- 卡面按车次可见范围展示。收款码、付款凭证、地址不得公开；图片读取权限应使用服务端授权后的短期可用地址或受控读取方式，禁止以全公开文件规则解决图片加载故障。正式展示收款信息和凭证之前先核实微信类目、平台规则与主体准入；如不允许，按正规平台规则调整方案，不绕过审核。
- 先以没有真实隐私信息的测试图片验证两账号文件授权、刷新与失败场景。
- 分享只含车次访问参数，不打包私密账单或地址。订阅消息仅在用户授权及可用模板范围内接入；第一版先确保站内提醒。
- 不接／不代收资金、不实现自动退款。云资源实际套餐、用量与扩容费用在用户账户创建前核查，不承诺免费或保证通过审核。

## 7. 开发迭代与验收门槛

| 阶段 | 开发范围 | 退出条件 |
|---|---|---|
| A：真实环境 | AppID、微信开发者工具、云环境、登录、权限、图片上传 | 两个真实微信测试号互相隔离，图片退出重进可读；非法读取失败 |
| B：开车与排位 | 发布、模板、调价、详情、分享、认领、锁车、取消和截车 | 同一车次跨账号同步，过期预览拒绝；53项需求用例中的排位及相关项通过 |
| C：卡款核款 | 锁车生成账单、付款凭证、合并付款、车主核款、补款 | 账单与套数一致、未锁车不可付款、重复提交不产生重复账单 |
| D：到货和合邮 | 单卡到货、期限、提醒、发货、邮费、包材、核款、物流 | 同卡不重复发货，期限重算，遗漏提醒，取消与修改一致 |
| E：其他核心 | 转位、站内消息、分享图、导出、体验版 | 两角色真实端到端及异常回归，权限测试与平台要求通过后再发布 |

不以页面按钮数量作为完成指标；以真实服务端状态、账号隔离、跨设备同步、异常场景覆盖为验收标准。测试分为纯函数、云函数事务/权限、真实微信双账号端到端三层。现有 PRD V1.6 53项用例为最低验收清单，不宣称全量通过。

## 8. 已开始的开发

配套源码包 CardLink_core_0.1.zip 内含 JS 纯业务模块及自动化测试。已实现整数分定价、拆组、排位、单人挤位、顺延、锁车生成账单草稿、取消权限和截车的基础领域算法；9组本地 Node.js 测试全部通过。未实现云端数据库原子提交、微信页面、真实账号、图片和实际支付凭证或履约接入。作为下一阶段云函数的核心逻辑，不等于可发布小程序。

实施选择：暂定倍率4位小数、单车100套/单成员单次100张本地输入守卫、按成员顺序处理相同金额余数，属于技术默认而非已确认产品限制，需按真实市场场景及云资源测量调整。

在真实开发前用户需要确认是否已有微信小程序账户；如没有，指导注册，再从后台取得 AppID 并配置开发者工具。AppID 可用于开发配置；不要发送账号密码、AppSecret、云密钥或验证码。开通需付费资源或正式发布之前由用户确认。

## 9. 技术参考（2026-12-20 核对）

- CloudBase 云函数调用：https://docs.cloudbase.net/cloud-function/how-use
- CloudBase 文档型数据库（环境差异）：https://docs.cloudbase.net/database/introduce
- CloudBase 服务端事务：https://docs.cloudbase.net/database/transaction
- CloudBase 云函数访问控制：https://docs.cloudbase.net/cloud-function/security-rules
- CloudBase 云存储及环境模式差异：https://docs.cloudbase.net/storage/introduce
- 微信开发者平台入口：https://developers.weixin.qq.com/miniprogram/dev/framework/
- 微信公众平台：https://mp.weixin.qq.com/

技术参考用于确定设计方向；实际 SDK 版本、授权规则、服务类目和相关平台审核尚需在真实账号与环境中验证。
