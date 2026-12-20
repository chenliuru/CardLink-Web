import cloudbase from '@cloudbase/js-sdk';
import adapter from '@cloudbase/adapter-wx_mp';
import config from '../config/index';

// 独立 CloudBase 环境必须使用微信小程序适配器，不能把 wx.cloud 当作同一套服务。
cloudbase.useAdapters(adapter);
const app = cloudbase.init({ env: config.env });
export const auth = app.auth();
export const db = app.rdb();
export default app;
