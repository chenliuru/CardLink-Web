import { ensureLogin } from './libs/login';
import config from './config/index';

App({
  globalData: { user: null, authReady: false, authError: null, readyPromise: null },
  onLaunch(){
    if(config.useNativeCloudFunction&&wx.cloud){
      const options={traceUser:true};
      // PG CloudBase requires the full environment ID explicitly.
      if(config.nativeEnv) options.env=config.nativeEnv;
      wx.cloud.init(options);
    }
    this.globalData.readyPromise=this.initialize();
  },
  async initialize(){
    try{
      this.globalData.user=await ensureLogin();
      this.globalData.authReady=true;
    }catch(err){
      this.globalData.authError=err;
      this.globalData.authReady=false;
      console.error('[cardlink] login failed',err);
    }
  }
});
