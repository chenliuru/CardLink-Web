import { rpc, cardlinkApi } from '../../services/cardlink';
import config from '../../config/index';
const stageText={open:'拼车中',locked:'已锁车',purchased:'已采购',cancelled:'已取消'};
function claimsAt(claims,sn,index){return claims.find(x=>x.set_no===sn&&(x.main_index===index||(Array.isArray(x.bring)&&x.bring.includes(index))));}
function normalizeCar(raw){
  if(!Array.isArray(raw.sets)) return {...raw,setRecords:Array.from({length:Number(raw.sets)||0},(_,i)=>({id:`${raw.id}:set:${i+1}`,number:i+1,state:raw.stage==='locked'?'LOCKED':'OPEN'}))};
  const members=(raw.members||[]).map(member=>({...member,price:member.price??(Number(member.priceCents||0)/100).toFixed(2)}));
  const stage=raw.closed?'cancelled':raw.sets.some(set=>set.state==='LOCKED')?'locked':'open';
  return {...raw,members,sets:raw.sets.length,setRecords:raw.sets,stage};
}
function slotsFor(set,members,claims){
  const groups=set.groups||[]; const occupied=new Map();
  groups.forEach(group=>(group.memberIds||[]).forEach(memberId=>occupied.set(memberId,{nickname:group.userId,groupId:group.id,userId:group.userId})));
  return members.map((member,index)=>({member,index,claim:occupied.get(member.id)||claimsAt(claims,set.number,index)}));
}
Page({
  data:{loading:true,group:null,sets:[],quantities:{},preview:null,previewLoading:false,commitLoading:false},
  async onLoad(options){
    const app=getApp();
    if(app.globalData.readyPromise) await app.globalData.readyPromise;
    try{
      if(options.invitation){
        const joined=await rpc('join',{invitation:decodeURIComponent(options.invitation)});
        this.id=joined.id;
      }else this.id=options.id;
      await this.load();
    }catch(err){
      this.setData({loading:false});
      wx.showToast({title:err.message||'邀请链接无效',icon:'none'});
    }
  },
  async onPullDownRefresh(){await this.load();wx.stopPullDownRefresh();},
  async load(){
    try{
      const raw= config.useNativeCloudFunction ? await cardlinkApi.getCar(this.id) : await rpc('detail',{id:this.id});
      const group=normalizeCar(raw);
      const sets=group.setRecords.map((set,offset)=>{const sn=set.number||offset+1;return {id:set.id,sn,state:set.state,slots:slotsFor(set,group.members,group.claims||[])};});
      const quantities={};
      group.members.forEach(member=>{quantities[member.id]=0;});
      this.setData({loading:false,group:{...group,stage:stageText[group.stage]||group.stage},sets,quantities,preview:null});
    }catch(err){this.setData({loading:false});wx.showToast({title:err.message,icon:'none'});}
  },
  async lockSet(e){
    const setId=e.currentTarget.dataset.setId;
    const result=await new Promise(resolve=>wx.showModal({title:'确认锁车',content:'锁车后该套不能再认领，确定继续吗？',success:resolve}));
    if(!result.confirm) return;
    try{await cardlinkApi.lockSets({carId:this.id,setIds:[setId]});wx.showToast({title:'已锁车',icon:'success'});await this.load();}
    catch(err){wx.showToast({title:err.message||'锁车失败',icon:'none'});}
  },
  async cutoff(){
    const result=await new Promise(resolve=>wx.showModal({title:'结束认领',content:'未成团的套将被取消，已成团套保留。确定继续吗？',success:resolve}));
    if(!result.confirm) return;
    try{await cardlinkApi.cutoff({carId:this.id});wx.showToast({title:'已结束认领',icon:'success'});await this.load();}
    catch(err){wx.showToast({title:err.message||'操作失败',icon:'none'});}
  },
  onQuantityInput(e){
    const id=e.currentTarget.dataset.id;
    const value=Math.max(0,Math.min(100,Number(e.detail.value)||0));
    this.setData({[`quantities.${id}`]:value,preview:null});
  },
  changeQuantity(e){
    const id=e.currentTarget.dataset.id;
    const delta=Number(e.currentTarget.dataset.delta);
    const value=Math.max(0,Math.min(100,Number(this.data.quantities[id]||0)+delta));
    this.setData({[`quantities.${id}`]:value,preview:null});
  },
  async previewClaim(){
    if(!this.data.group||this.data.group.stage!=='拼车中') return wx.showToast({title:'当前车次不能认领',icon:'none'});
    if(!Object.values(this.data.quantities).some(value=>Number(value)>0)) return wx.showToast({title:'请先选择数量',icon:'none'});
    this.setData({previewLoading:true});
    try{
      const preview=await cardlinkApi.claimPreview({carId:this.id,quantities:this.data.quantities});
      this.setData({preview:{...preview,amountYuan:(Number(preview.priceCents||0)/100).toFixed(2)},previewLoading:false});
    }catch(err){this.setData({previewLoading:false});wx.showToast({title:err.message||'预览失败',icon:'none'});}
  },
  async confirmClaim(){
    const preview=this.data.preview;
    if(!preview) return this.previewClaim();
    this.setData({commitLoading:true});
    try{
      await cardlinkApi.claimConfirm({carId:this.id,quantities:this.data.quantities,revision:preview.revision,digest:preview.digest});
      wx.showToast({title:'认领成功',icon:'success'});
      await this.load();
    }catch(err){wx.showToast({title:err.message||'认领失败，请重新预览',icon:'none'});}
    finally{this.setData({commitLoading:false});}
  },
  onShareAppMessage(){
    const invitation=this.data.group?.invitation;
    const query=invitation?'invitation='+encodeURIComponent(invitation):'id='+encodeURIComponent(this.id);
    return {title:this.data.group?.title||'CardLink 拼车',path:'/pages/group-detail/index?'+query};
  }
});
