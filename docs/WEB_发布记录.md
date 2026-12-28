# CardLink Web 版本和提交

2026-12-28 **E1.10.6 E1.10.5 迁移兼容修复**。以合并后的 main `248ebcc` 为基线。修复 E1.10.5 预演及正式增量与 E1.10.4 提交结果核对保护之间的兼容问题，规范化动态函数定义换行，并让命令回执替换只处理仍在外层的旧查找逻辑。未改变排位规则、金额计算、历史记录或前端业务。E1.10.5 专项测试和完整 `npm test` 均通过，完整回归为 177/177。已将 18 个静态文件上传并校验到腾讯云环境 `redundant-crayfish-d5cmyf12f507e` 的原 `/web-c2/`，CloudBase CLI 返回 `verified=true`。本次未重复执行数据库迁移，手机双账号、数据库预演和权限回滚核对仍待完成。

2026-12-27 **E1.10.5 认领与挤位排位修复**。基线 main `720a257`；修复合法挤位候选排序、跨套完整补位、多层排位模拟与确认一致性，排表同名账号编号，不再显示各认领编号。需先预演并安装 E1.10.5 数据库函数，再发布原 /web-c2/ 静态网页。无历史数据回填。测试覆盖 48 份固定种子模拟排表、专项边界与完整回归；线上双账号同时提交及手机验收仍待完成。详见 [排位规则与验收](WEB_E1.10.5_认领与挤位.md)。

2026-12-26 **E1.10.4 邮箱验证码异常诊断**。基线 main `90e9381`，E1.10.3 已部署至 `cardlink-web-c24-057`。内测反馈持续无法发送邮箱验证码；云端邮箱认证仍启用，资源用量未达套餐上限，未确认实际发码失败原因。本次仅更新静态前端：显示安全错误类型及错误码、请求期间防重复、成功或失败后一分钟重发间隔、当前标签页刷新保留间隔。未更改准入、邮箱认证配置、数据库或 SDK 版本，未绕过人机验证。专项测试覆盖 SDK 错误、无回执、网络异常、重发间隔、刷新及登录界面；真实邮箱发码仍待用户验证。完整回归与部署结果见本版 PR。

2026-12-26 **E1.10.3 提交结果核对**。以 main `09ac36c` (E1.10.2) 为基线。开车、上车及单笔/批量补款的未知回执保留原请求及提交内容；核对不生成新的命令编号，已确认写入后的读取异常仅刷新。上车未知结果时阻止修改及 Escape 关闭；明确退出到排表时清空未确认数量，刷新失败则暂禁选位。离开核对页前提示先查已有记录。仅四个 JS 和 HTML 版本更新，保留 E1.10.1 CSS；无数据库迁移。专项 DOM 和命令复用测试覆盖网络超时、无回执、后续读取失败及离开路径。未进行真实用户数据或移动设备验收，跨刷新不持久化原请求。完整回归及部署结果见本版 PR 和发布验收。

2026-12-26 **E1.10.2 未提交信息保护**。以 main `55a999c` (E1.10.1) 为基线。保护开车表单、发布预览及上车选位，覆盖主导航、身份、消息、账户、找功能、车次返回及关联入口。页脚 E1.10.2，受影响 JS 标记 e1-10-2-20261226；保留 E1.10.1 CSS。无数据库迁移。PR #38 已合并，main 为 `09ac36c`，已发布至原 /web-c2/；托管版本 cardlink-web-c24-056，部署 ID 2621433886，回退版本 cardlink-web-c24-055。发布后访问根路径确认页脚 E1.10.2。

2026-12-26 **E1.10.1 色彩与视觉层次优化**。基线 main 1cba5b64，回退版本 cardlink-web-c24-055。仅调整 CSS 色彩、表面及选中反馈，保留业务脚本、页面结构及数据库。页脚 E1.10.1，CSS 标记 e1-10-1-20261226，实际发布结果以云端部署为准。

2026-12-26 **E1.10.0 全流程体验重构**。基线 E1.9.0；只调整静态网页、测试和文档，无数据库迁移。页脚 E1.10.0，静态资源 e1-10-0-20261226。已合并 PR #35 并发布至原 /web-c2/，托管版本 cardlink-web-c24-055，用户确认整体动线体验改善。见 [全流程体验重构](WEB_E1.10_全流程体验重构.md)。

2026-12-26 **E1.9.0 工作台、导航与拼车用语**。只更新静态资源，无数据库迁移。基线 main E1.8.3；版本页脚 E1.9.0，改动脚本及样式标记 e1-9-0-20261226。尚未部署，需评审 PR 和手机内测。见 [设计与验收](WEB_E1.9_导航与用语.md)。

2026-12-25 **E1.8.3 开团、认领与凭证反馈**。仅静态网页，回退至 cardlink-web-c24-053。核对页脚 E1.8.3 以及 app.js、billing.js、shipping.js 的 e1-8-3-20261225 标记。158/158 与集成和浏览器回归通过。合并和部署结果见本版 PR。

2026-12-25 **E1.8.2 车主主页收款信息**。原站 052 为静态回退版本。新增 cl_web_e182 只读接口，不改表和既有记录。本地 npm test 154/154 通过，云端执行与网页发布结果见本次 PR。核对页脚 E1.8.2 和 app.js、billing.js、profile.js、style.css 的 e1-8-2-20261225 标记。

2026-12-25 **E1.8.1 车主主页**。原站 051 为回退版本。本次仅更新静态网页，核对页脚 E1.8.1 及 app.js、profile.js、style.css 的 e1-8-1-20261225 标记。无数据库变更。部署结果见本次 PR。

2026-12-24 **E1.8 网页内测** 见[个人中心与地址簿](WEB_E1.8_个人中心.md)。本地 150 项测试、数据库预演和三组浏览器场景通过。以 #29 的 main 为基线。仅新增模拟地址簿私有表和本人接口。目标服务 cardlink-web-c24 的 /web-c2/，原静态版本 050。云端结果见本次 PR。

2026-12-24 E1.7.4 封闭内测修复。登录页和车主、车员账户菜单可查看内测与隐私说明。修复昵称“空位”在按成员排表被同时统计为已认领和空位的问题，页面、认领预览和导出统一区分昵称与状态。基于 [#28](https://github.com/chenliuru/CardLink-Web/pull/28)，仅更新原 /web-c2/ 静态资源，回退版本 049，无数据库迁移。检查页脚、app.js、navigation.js、export-data.js、style.css 的 e1-7-4-20261224 版本。托管结果见对应 PR。

本地 npm test 149/149 及集成回归通过。tests/e17-browser.py 验证隐私入口、手动复制邀请、另一模拟账号打开及认领后刷新、两张排表工作表读回。tests/e166-browser.py --self 验证切换身份、自购、锁车出账及模拟核款，默认场景验证三会话转位、改价重确认、撤回和驳回。未读取线上用户数据。详见[验收清单](WEB_需求与验收追踪.md#当前内测顺序)。

2026-12-24 E1.7.3 移除「生成分享图」，保留实时排表、邀请链接和 Excel。只更新原 `/web-c2/` 的静态文件，无数据库变更。上一版为 [048](https://github.com/chenliuru/CardLink-Web/pull/27#issuecomment-8031338316)，本版发布结果见对应 PR。[变更与验收](WEB_E1.7_分享图.md)

2026-12-24 E1.7.2 成车图按原套号展示满员套及锁车进度，合并 [#26](https://github.com/chenliuru/CardLink-Web/pull/26) 的缺位分页一起发布。仅更新原 `/web-c2/`，无需数据库变更。托管版本与逐文件核验见成车图 PR 发布记录。[测试和回退](WEB_E1.7_分享图.md)

2026-12-24 E1.7.1 缺位图按实际开放的成员和套位分页，空结果暂停下载，当前排表仍保留全部成员。静态更新，无需执行 SQL。发布结果以对应 PR 为准，上一版为 E1.7 `cardlink-web-c24-047`。[测试和回退](WEB_E1.7_分享图.md)

2026-12-24 E1.7 已发布至原 `/web-c2/`，main `056c309`，托管版本 `cardlink-web-c24-047`，静态资源 18/18，未改数据库。[PR #25 发布记录](https://github.com/chenliuru/CardLink-Web/pull/25#issuecomment-8026333081)

2026-12-24，E1.6.8 车员端「我的车次」增加「我创建的」分组，替代需要二次查找的首页按钮。从车主车次页切换到车员时优先展示自己的全部车次，未截车的排在前面。未参与的车次也可进入排表，已截车或已取消的仅供查看。保留「我参与的」和「找功能」入口。使用已有列表和认领接口，无数据库变更。用 `npm test` 和 `python tests/e166-browser.py --self` 验证多车次、身份切换、认领及模拟核款，部署记录见对应 PR。

2026-12-24，E1.6.7 在车员首页和找功能中加入「认领自己的车次」。只显示该账号创建且未取消的车次，允许在未认领前以车员身份打开排表。已截车或没有空位时显示原因。车员端保留原认领、取消限制及模拟付款流程，车主端保留原管理功能，不改变费用、角色授权或后台接口。与 E1.6.6 一起发布原 `/web-c2/`。只需更新网页，实际版本见对应 PR。

- `npm test` 包括两个回滚脚本及首页入口、搜索与角色隔离测试。使用与 E1.6.6 相同的本地浏览器环境，运行 `python tests/e166-browser.py --self` 复验同账号切换、首次认领、刷新、自动归入参与列表、锁车、模拟上传凭证和核款。
- 云端只需将 `backend/cardlink-web-e167-smoke.sql` 整段执行一次进行回滚验收，无需安装数据增量。测试只使用临时账号及模拟数据，不创建真实登录身份。

2026-12-24，E1.6.6 修复转位明细误标取消、历史付款状态、关联账单合并核款入口及改价后旧页面问题。基于 E1.6.5，只更新静态页，无需数据迁移。云端回滚验收和发布结果见对应 PR。[三方验收](WEB_E1.6_转位管理.md)

2026-12-24，E1.6.4 和 E1.6.5 合并为一次发布。补款分摊与双方确认、已到货小卡和期限提醒随转位更新。先执行 E1.6.5 预演和正式增量，再部署主分支静态文件。发布结果以对应 GitHub PR 为准。[说明与验收](WEB_E1.6_转位管理.md)

2026-12-24，E1.6.3 转位提醒。首页待办数量和站内消息按身份区分，消息打开申请成功后才读。先预演并安装 E1.6.3 消息增量，再从主分支发布原 `/web-c2/`。已通过 [PR #19](https://github.com/chenliuru/CardLink-Web/pull/19) 和 [PR #20](https://github.com/chenliuru/CardLink-Web/pull/20) 发布，主分支 989a771a，托管版本 cardlink-web-c24-043。[说明与验收](WEB_E1.6_转位管理.md)

2026-12-23，E1.6 转位试用版已从 [PR #16](https://github.com/chenliuru/CardLink-Web/pull/16) 的合并提交 [bc905421](https://github.com/chenliuru/CardLink-Web/commit/bc90542181da5b4f26d6d461618efa3a52fe8088) 发布至原 /web-c2/，托管版本 cardlink-web-c24-040。E1.6a/b 两段数据库预演与迁移、权限及 17 个文件部署核对通过，139 项自动测试及集成回归通过。用户已开始内测。E1.6.1 邀请链接展示及复制修复已从 [PR #17](https://github.com/chenliuru/CardLink-Web/pull/17) 发布（57845880，托管版本 cardlink-web-c24-041，2026-12-23 22:59），17 个静态文件上传成功，线上版本及资源核验通过。E1.6.2 审核按钮对比度修复已从 [PR #18](https://github.com/chenliuru/CardLink-Web/pull/18) 发布（5a200dc8，托管版本 cardlink-web-c24-042），仅前端，无数据库迁移。详见 [转位管理](WEB_E1.6_转位管理.md)。

2026-12-23，E1.5 Excel 导出中心和业务页快捷导出已从 [PR #14](https://github.com/chenliuru/CardLink-Web/pull/14) 的合并提交 [a9574648](https://github.com/chenliuru/CardLink-Web/commit/a957464878e9937ee6227f41a653c4c6cf52377f) 发布至原 `/web-c2/`。托管版本 `cardlink-web-c24-039`，上一版为 E1.3 `cardlink-web-c24-038`。只读接口预演、安装、权限和函数正文核对通过。136 项测试及集成回归通过。原网址已显示 E1.5，三个导出脚本的版本参数正确。双账号、手机和 Excel/WPS 验收待完成。[开发与验收](WEB_E1.5_Excel导出.md)

E1.3 多张收款码支持车主批量添加、命名、单张更换或移除，以及车员按名称切换。需先预演、升级收款设置及接口，再更新原 `/web-c2/`。上一版 E1.2.1 已从 [PR #12](https://github.com/chenliuru/CardLink-Web/pull/12) 发布至 `cardlink-web-c24-037`。仅使用模拟图片、地址和付款。[说明与验收](WEB_C2_开发记录.md#e13-多张收款码)

E1.2.1 取消双端「待私下处理」提醒、筛选和操作，保留原凭证、取消历史和同单抵扣。仅更新原 `/web-c2/` 静态前端，无数据库变更。上一版 E1.2 已从 [PR #11](https://github.com/chenliuru/CardLink-Web/pull/11) 发布至 `cardlink-web-c24-036`。继续使用模拟地址和模拟付款。[说明与验收](WEB_C2_开发记录.md#e121-简化账单和发货单)

E1.2 新增车主待收款跟进和批量催款。按车员合并站内提醒，账单有变动时重新核对，保留手动提醒历史。先预演并更新数据库，再发布至原 `/web-c2/`。上一版 E1.1 已从 [PR #10](https://github.com/chenliuru/CardLink-Web/pull/10) 发布至 `cardlink-web-c24-035`。继续使用模拟地址和模拟付款。[说明与验收](WEB_C2_开发记录.md#e12-批量催款与未付款跟进)

E1.1 批量补款支持按订单选人、分摊、逐人调整和同名费用复核，修复补款凭证驳回后无法重交的问题。先预演并更新数据库，再将静态包发布至原 `/web-c2/`。上一版 E1.0.2 已从 [PR #9](https://github.com/chenliuru/CardLink-Web/pull/9) 发布至 `cardlink-web-c24-034`。沿用模拟地址和模拟付款。[说明与验收](WEB_C2_开发记录.md#e11-批量补款)

E1.0.2 将车主收款信息入口移至车次顶部，按发布时间为重名车次编号，简化核款、补邮和发货单的标题与摘要。仅更新原 `/web-c2/` 的静态前端，上一版为 `cardlink-web-c24-033`。继续使用模拟地址和模拟付款。[说明与验收](WEB_C2_开发记录.md#e102-收款入口和车次名称)

E1.0.1 精简订单、核款和发货单筛选，保留逐卡详情、搜索、金额汇总和待办跳转。仅变更前端，数据库沿用 E1.0。2026-12-23 已从 [PR #7 合并提交 f54fe87](https://github.com/chenliuru/CardLink-Web/commit/f54fe87cb1b315a54c34bc9867999f5b9a605a34) 发布至原 `/web-c2/`，托管版本 `cardlink-web-c24-033`，上一版 `cardlink-web-c24-032`。116 项测试及集成回归通过，原网址刷新后登录页显示 E1.0.1，订单、核款和发货脚本版本正确。登录后双真机验收待完成。[说明与验收](WEB_C2_开发记录.md#e101-精简状态筛选)

D3.4 / E1.0 在 D3.3 基础上修复同名认领归属、补上截车通知与排表检查，新增「订单管理」和「我的小卡」。先预演、再更新数据库，最后从已核对的 main 打包到原 `/web-c2/`。只用模拟付款和模拟地址。[更新说明](WEB_C2_开发记录.md#d34--e10-订单与小卡)

D3.3 减少闲置消息查询、卡面重复加载、排表切换和发货单读取请求。只需更新静态网页，保留模拟付款和模拟地址。原内测托管版本为 `cardlink-web-c24-031`，旧页面需重新加载才能生效。[更新说明](WEB_C2_开发记录.md#d33-网页资源优化)

D3.2 移除囤货延期申请与审批，保留原有效期限和提醒。发货和更正单号支持本地识别快递公司。数据库需按 D3、D3.1、D3.2 顺序升级。[更新说明](WEB_C2_开发记录.md#d32-简化囤货与快递公司识别)

D3 基于 D2.7.1（原托管版本 `cardlink-web-c24-027`），沿用 `/web-c2/`。新增逐卡囤货延期、审批和历史，按身份发送站内消息，D3.1 改为在业务事务内预排到期和逾期提醒，按服务器时间显示。数据库增量及发布步骤见 [开发记录](WEB_C2_开发记录.md#d3-囤货延期与站内提醒)。

早期开发分支的完整提交链已保留。下表从 B1、B2、C1 和 C2 开发分支的原有提交开始。之后的 19 个提交按 2026-12-22 的发布包和补发包还原，Git 提交时间为补录时间。D1.4.1 的发布包另含原分支没有的修订，D2.7.1-release 只补充历史提醒迁移及测试。各版源码、测试和增量脚本随对应提交保存。此后再统一修订旧测试、同步工具和交接说明。

| 版本 | 内容 | GitHub 提交 |
| --- | --- | --- |
| B1 | 网页身份和建车 | [`6d638541`](https://github.com/chenliuru/CardLink-Web/commit/6d638541d5de0867b8f54c2d83acccba2f82b248) |
| B2 | 认领与排位 | [`7ff2b1ea`](https://github.com/chenliuru/CardLink-Web/commit/7ff2b1ea3be30cc2933311ab31bd6319657bb3a9) |
| C1 | 锁车与账单 | [`fa3a8872`](https://github.com/chenliuru/CardLink-Web/commit/fa3a8872496fa5ebebd026e1ccfca6dbf943ea6b) |
| C2 至 D1.4.1 | 付款凭证及履约开发基线 | [`19a3c6c8`](https://github.com/chenliuru/CardLink-Web/commit/19a3c6c84681b90dfd22f84af15705c0608ca8d5) |
| D1.4.1 | 补齐采购凭证、进度与登录恢复 | [`ff8974cb`](https://github.com/chenliuru/CardLink-Web/commit/ff8974cb2da8606c330db3bbe68a6768f5028998) |
| D1.4.2 | 撤回全部到货时恢复逐张登记 | [`f8b180af`](https://github.com/chenliuru/CardLink-Web/commit/f8b180af7f47a638ff276a6b826841e21c094e4f) |
| D1.4.3 | 隐藏撤回进度 | [`b84362ad`](https://github.com/chenliuru/CardLink-Web/commit/b84362adb3ff51818e91d1b1e94bb1ef21483261) |
| D2 | 囤货与跨车次合邮 | [`9a91d2b4`](https://github.com/chenliuru/CardLink-Web/commit/9a91d2b4c68c1fd835e7d551bcec7545602b1fb8) |
| D2.1 | 打包前追加与补差 | [`8dbc4a0e`](https://github.com/chenliuru/CardLink-Web/commit/8dbc4a0e5a7ab084a396bc4422bc11135e41e083) |
| D2.1.1 | 支持追加此前漏选的小卡 | [`1d4dc829`](https://github.com/chenliuru/CardLink-Web/commit/1d4dc829baffde69089601a3ee24b8924d7de28f) |
| D2.2 | 移除小卡、恢复囤货与计费 | [`c9979ce9`](https://github.com/chenliuru/CardLink-Web/commit/c9979ce9a54cd3ef174f1402d9c96becada16091) |
| D2.3 | 自选包材与模拟付款 | [`ad8adfca`](https://github.com/chenliuru/CardLink-Web/commit/ad8adfca681b887b1d879bf20aadc0a29fae2b85) |
| D2.3.1 | 上传付款凭证 | [`d024958c`](https://github.com/chenliuru/CardLink-Web/commit/d024958ce252c8ec1c4ca15f73f28af2882d4422) |
| D2.3.2 | 待核款凭证撤回与更换 | [`67453b16`](https://github.com/chenliuru/CardLink-Web/commit/67453b169b8f05de0bf63d29ea41868172b51a3a) |
| D2.3.3 | 只显示未读消息 | [`1bcf389e`](https://github.com/chenliuru/CardLink-Web/commit/1bcf389eee35684cb068cbc5289b84fd58c4f304) |
| D2.3.4 | 全部已读 | [`11b474a5`](https://github.com/chenliuru/CardLink-Web/commit/11b474a516389adaffd710a7ac44629b19c55267) |
| D2.3.5 | 消息直达单据 | [`243d5d94`](https://github.com/chenliuru/CardLink-Web/commit/243d5d94c0c752101e9ed95c3f8e45e7f0840cc7) |
| D2.4 | 重排导航与搜索 | [`b4c8cec1`](https://github.com/chenliuru/CardLink-Web/commit/b4c8cec1e53565a5176f5552995ad5a52866e96a) |
| D2.5 | 双身份工作区与消息隔离 | [`d16af281`](https://github.com/chenliuru/CardLink-Web/commit/d16af2812e8604fed1ed4099ac709c59905ba28a) |
| D2.6 | 首页待办和本人参与的自建车次 | [`636d1415`](https://github.com/chenliuru/CardLink-Web/commit/636d141546a2f7f8d7d19f49f3c00d3de5a57156) |
| D2.7 | 确认收货、完成记录 | [`516d7c68`](https://github.com/chenliuru/CardLink-Web/commit/516d7c68f472e5c2dc78c985f7333266576a1acb) |
| D2.7.1 | 车主收货提醒与单据跳转 | [`fdc76d03`](https://github.com/chenliuru/CardLink-Web/commit/fdc76d0354631249c6a2a21776a4c792e1da956a) |
| D2.7.1-release | 单笔历史提醒补发和回归测试 | [`6b254fed`](https://github.com/chenliuru/CardLink-Web/commit/6b254fedb130072595c0de195c0d490e0b9b36ae) |

## 发布核验

- D2.7.1 线上包含确认收货、车主提醒、已完成发货单跳转与按身份已读。单笔历史补发已经执行并核对，普通升级不需要重复执行。
- 还原时不提交数据库导出、真实账号、订单明细、截图、服务端密钥或构建包。保留原分支的历史文档，并移除新版本开发记录中的具体账号和金额。
- 本次合并在 Node.js 24 运行完整测试。隔离测试包括旧版流程、PGlite、jsdom、身份隔离、重复请求与历史补发。手机双账号端到端验收仍待完成。
- 后续按 [开发约定](../AGENTS.md) 同步并核对远端提交。新增版本应补充业务变更、测试范围、所需的数据库迁移及部署记录。

