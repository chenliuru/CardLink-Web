import { rpc, cardlinkApi } from '../../services/cardlink';
import config from '../../config/index';
const stageText={open:'拼车中',locked:'已锁车',purchased:'已采购',cancelled:'已取消'};
Page({
  data:{loading:true,groups:[]},
  async onLoad(){
    const app=getApp();
    if(app.globalData.readyPromise) await app.globalData.readyPromise;
    await this.load();
  },
  async onPullDownRefresh(){await this.load();wx.stopPullDownRefresh();},
  async load(){
    try{
      const groups=config.useNativeCloudFunction ? await cardlinkApi.listCars() : await rpc('list');
      this.setData({loading:false,groups:groups.map(x=>({...x,stage:stageText[x.stage]||x.stage}))});
    }catch(err){this.setData({loading:false});wx.showToast({title:err.message,icon:'none'});}
  },
  openGroup(e){wx.navigateTo({url:'/pages/group-detail/index?id='+encodeURIComponent(e.currentTarget.dataset.id)});},
  createCar(){wx.navigateTo({url:'/pages/car-create/index'});},
  openBills(){wx.navigateTo({url:'/pages/bills/index'});},
  openReview(){wx.navigateTo({url:'/pages/payment-review/index'});}
});
