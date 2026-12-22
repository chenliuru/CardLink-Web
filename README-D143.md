# CardLink D1.4.3 采购进度显示

[打开内测站](https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=d1-4-3-20261222)

已发布至原内测站，版本 cardlink-web-c24-012。基于 D1.4.2 做网页显示调整，不需要执行 SQL。网页部署包为 cardlink-d143-static.zip。backend 目录仅用于保留历史版本及本地测试。

车主和车员只看到已完成的有效节点和当前阶段。同阶段优先显示服务端指定的当前记录，其余阶段取最新有效记录。撤回项的时间、备注与截图入口随节点隐藏。撤回后仍可重新登记，历史数据保留。所有进度均撤回时显示“暂无采购进度”。

在 Node.js 下执行 npm ci --ignore-scripts 和 npm test 可运行隔离测试。已通过 19 项检查、数据库回归与双角色模拟界面测试。线上核实了部署状态、登录页、脚本和样式版本，未用真实账号进入车次测试。
