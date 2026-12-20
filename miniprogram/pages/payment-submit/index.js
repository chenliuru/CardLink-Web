import { cardlinkApi } from '../../services/cardlink';
Page({
  data:{loading:true,billIds:[],bills:[],expectedAmountCents:0,expectedAmountYuan:'0.00',actualAmount:'',method:'WECHAT',localPath:'',proofName:'',submitting:false},
  async onLoad(options){
    this.billIds=decodeURIComponent(options.billIds||'').split(',').filter(Boolean);
    try{const bills=await cardlinkApi.listBills();const selected=(bills||[]).filter(bill=>this.billIds.includes(bill.id)).map(bill=>{const amountCents=bill.amountCents!==undefined?Number(bill.amountCents):Math.round(Number(bill.fee||0)*100);return {...bill,kind:String(bill.kind||'EXTRA').toUpperCase(),status:String(bill.status||'').toUpperCase(),amountCents,amountYuan:(amountCents/100).toFixed(2)};});const expectedAmountCents=selected.reduce((sum,bill)=>sum+Number(bill.amountCents||0),0);this.setData({loading:false,billIds:this.billIds,bills:selected,expectedAmountCents,expectedAmountYuan:(expectedAmountCents/100).toFixed(2)});}catch(err){this.setData({loading:false});wx.showToast({title:err.message||'账单加载失败',icon:'none'});}
  },
  onAmountInput(e){this.setData({actualAmount:e.detail.value});},
  onMethodChange(e){this.setData({method:e.detail.value});},
  chooseProof(){wx.chooseMedia({count:1,mediaType:['image'],sourceType:['album','camera'],success:result=>{const file=result.tempFiles?.[0];if(file)this.setData({localPath:file.tempFilePath,proofName:'已选择图片',proofSize:file.size||0});}});},
  async submit(){
    if(!this.data.billIds.length)return wx.showToast({title:'没有可提交的账单',icon:'none'});
    const actualAmountCents=Math.round(Number(this.data.actualAmount)*100);
    if(!Number.isSafeInteger(actualAmountCents)||actualAmountCents<=0)return wx.showToast({title:'请输入实际付款金额',icon:'none'});
    if(!this.data.localPath)return wx.showToast({title:'请上传付款凭证',icon:'none'});
    this.setData({submitting:true});
    try{const proofFileId=await cardlinkApi.uploadProof(this.data.localPath,{purpose:'PAYMENT_PROOF',mimeType:'image/jpeg',sizeBytes:this.data.proofSize||0});await cardlinkApi.submitPayment({billIds:this.data.billIds,method:this.data.method,actualAmountCents,proofFileId});wx.showToast({title:'已提交待核款',icon:'success'});setTimeout(()=>wx.navigateBack(),500);}
    catch(err){wx.showToast({title:err.message||'提交失败',icon:'none'});}finally{this.setData({submitting:false});}
  }
});
