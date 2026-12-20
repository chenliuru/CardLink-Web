// 公开配置。AppSecret、CloudBase 服务端 API Key 和自定义登录私钥绝不能放在这里。
module.exports = {
  enabled: false,
  env: 'redundant-crayfish-d5cmyf12f507e',
  // PG CloudBase environments do not provide a default environment.
  // Keep the full environment ID explicit for wx.cloud.init.
  nativeEnv: 'redundant-crayfish-d5cmyf12f507e',
  ticketUrl: '',
  betaInvite: '',
  // V1.6 uses the deployed ordinary Cloud Function contract.
  useNativeCloudFunction: true,
  functionName: 'cardlink-api'
};
