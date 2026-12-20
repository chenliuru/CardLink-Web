import { cardlinkApi } from '../../services/cardlink';
const statusText={UNPAID:'待付款',PENDING_REVIEW:'待核款',PAID:'已付款',REJECTED:'核款未通过',CANCELLED:'已取消'};
Page({
  data:{loading:true,bills:[],selectedIds:[],selectedAmountCents:0,selectedAmountYuan:'0.00'},
  async onLoad(){const app=getApp();if(app.globalData.readyPromise)await app.globalData.readyPromise;await this.load();},
  async onPullDownRefresh(){await this.load();wx.stopPullDownRefresh();},
  async load(){try{const bills=await cardlinkApi.listBills();this.setData({loading:false,bills:(bills||[]).map(bill=>{const amountCents=bill.amountCents!==undefined?Number(bill.amountCents):Math.round(Number(bill.fee||0)*100);const status=String(bill.status||'').toUpperCase();return {...bill,kind:String(bill.kind||'EXTRA').toUpperCase(),status,amountCents,canPay:bill.canPay??(!bill.is_owner&&['UNPAID','REJECTED'].includes(status)),statusText:statusText[status]||status,amountYuan:(amountCents/100).toFixed(2),selected:false};})});}catch(err){this.setData({loading:false});wx.showToast({title:err.message||'账单加载失败',icon:'none'});}},
  toggleBill(e){
    const id=e.currentTarget.dataset.id;const selected=new Set(this.data.selectedIds);if(selected.has(id))selected.delete(id);else selected.add(id);
    const selectedIds=[...selected];const selectedAmountCents=this.data.bills.filter(bill=>selected.has(bill.id)).reduce((sum,bill)=>sum+Number(bill.amountCents||0),0);
    this.setData({selectedIds,selectedAmountCents,selectedAmountYuan:(selectedAmountCents/100).toFixed(2),bills:this.data.bills.map(bill=>({...bill,selected:selected.has(bill.id)}))});
  },
  submitSelected(){if(!this.data.selectedIds.length)return wx.showToast({title:'请选择待付款账单',icon:'none'});wx.navigateTo({url:'/pages/payment-submit/index?billIds='+encodeURIComponent(this.data.selectedIds.join(','))});},
  openReview(){wx.navigateTo({url:'/pages/payment-review/index'});}
});
