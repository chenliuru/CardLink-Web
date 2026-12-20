# CardLink 微信小程序登录云函数（未部署）

这是微信小程序接入独立 CloudBase 环境的基础函数。它只接受 `wx.login()` 返回的一次性 `code`，由服务端调用微信 `code2Session`，再用现有 CloudBase 自定义登录私钥创建 ticket。

部署前必须在云函数环境变量中配置：

- `WX_APPID`
- `WX_APPSECRET`
- `CARDLINK_ENV`
- `CLOUDBASE_APIKEY`
- `CARDLINK_CUSTOM_LOGIN_JSON`

所有秘密只进入云函数环境变量，不放入小程序源码、仓库或聊天。当前函数没有部署，也没有修改现有 `cardlink-auth` 函数。部署前还需要配置 HTTP 网关或改为受控的 CloudBase 函数调用，并在微信公众平台配置合法 request 域名。
