import { rpc, cardlinkApi } from '../../services/cardlink';
import config from '../../config/index';

Page({
  data: { loading:true, setupRequired:false, admissionPending:false, needNickname:false, nickname:'' },
  async onLoad(){
    const app=getApp();
    if(app.globalData.readyPromise) await app.globalData.readyPromise;
    await this.loadProfile();
  },
  async loadProfile(){
    const app=getApp();
    if(!app.globalData.authReady){
      this.setData({loading:false,setupRequired:String(app.globalData.authError?.message||'').includes('配置')});
      if(!this.data.setupRequired) wx.showToast({title:'登录失败，请稍后重试',icon:'none'});
      return;
    }
    if(config.useNativeCloudFunction){
      try{
        await cardlinkApi.bootstrap();
        this.setData({loading:false,needNickname:false});
      }catch(err){
        this.setData({loading:false});
        wx.showToast({title:err.message||'登录失败，请稍后重试',icon:'none'});
      }
      return;
    }
    try{
      const me=await rpc('me');
      this.setData({loading:false,needNickname:!me.nickname,nickname:me.nickname||''});
    }catch(err){
      const message=err.message||'';
      this.setData({loading:false,admissionPending:message.includes('内测资格')});
      if(!message.includes('内测资格')) wx.showToast({title:message,icon:'none'});
    }
  },
  onNicknameInput(e){this.setData({nickname:e.detail.value});},
  async saveNickname(){
    const nickname=this.data.nickname.trim();
    if(!nickname) return wx.showToast({title:'请输入昵称',icon:'none'});
    try{await rpc('profile',{nickname});wx.redirectTo({url:'/pages/groups/index'});}catch(err){wx.showToast({title:err.message,icon:'none'});}
  },
  openGroups(){wx.navigateTo({url:'/pages/groups/index'});},
  openBills(){wx.navigateTo({url:'/pages/bills/index'});},
  reload(){this.setData({loading:true});this.loadProfile();}
});
