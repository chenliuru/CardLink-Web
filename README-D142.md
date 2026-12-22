# CardLink D1.4.2 撤回修复

原内测站已更新，无需重复部署。当前版本为 cardlink-web-c24-011。

[打开内测站](https://redundant-crayfish-d5cmyf12f507e-1382245610.tcloudbaseapp.com/web-c2/index.html?v=d1-4-2-20261222)

车主点击“撤回最近节点”时可查看将同步撤回的张数。退回运输中时，若要重新选择所有小卡，请一并勾选需撤回的手动或历史登记。已处于运输中时，使用“重新选择到货卡片”，选中误登记的卡片并点“改为待到货”，再进入“部分到货”。仍有有效部分到货节点时，保留此前批次，可逐张补登，或撤回该节点后重新勾选。

本包是现有 D1.4.1 的增量更新。backend/cardlink-web-d1-4-2.sql 为本次脚本，其余为历史基线和测试依赖。cardlink-d142-static.zip 仅含网页静态资源。Node.js 下运行 npm ci --ignore-scripts 后执行 npm test 进行隔离测试。详见 docs/WEB_C2_开发记录.md 的 D1.4.2 部分。
