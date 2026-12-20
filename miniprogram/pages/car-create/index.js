import { cardlinkApi } from '../../services/cardlink';
function dateAfter(days){
  const date=new Date(Date.now()+days*86400000);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function rateUnits(value){
  const text=String(value||'').trim();
  if(!/^\d+(\.\d{1,4})?$/.test(text)) return null;
  const [whole,fraction='']=text.split('.');
  return Number(whole)*10000+Number(fraction.padEnd(4,'0'));
}
Page({
  data:{title:'',artist:'',totalPrice:'',setCount:'1',closeDate:dateAfter(7),squeeze:true,retreat:'NO_RETREAT',members:[{id:'m1',name:'成员 1',rate:'1',type:'普通'},{id:'m2',name:'成员 2',rate:'1',type:'普通'}],saving:false},
  onFieldInput(e){this.setData({[e.currentTarget.dataset.field]:e.detail.value});},
  onMemberInput(e){const members=this.data.members.slice();members[Number(e.currentTarget.dataset.index)][e.currentTarget.dataset.field]=e.detail.value;this.setData({members});},
  onCloseDateChange(e){this.setData({closeDate:e.detail.value});},
  toggleSqueeze(){this.setData({squeeze:!this.data.squeeze});},
  toggleRetreat(){this.setData({retreat:this.data.retreat==='NO_RETREAT'?'BEFORE_FORMED':'NO_RETREAT'});},
  addMember(){if(this.data.members.length>=12)return wx.showToast({title:'最多 12 个成员位',icon:'none'});const index=this.data.members.length+1;this.setData({members:[...this.data.members,{id:`m${index}`,name:`成员 ${index}`,rate:'1',type:'普通'}]});},
  removeMember(e){if(this.data.members.length<=2)return wx.showToast({title:'至少保留 2 个成员位',icon:'none'});const index=Number(e.currentTarget.dataset.index);this.setData({members:this.data.members.filter((_,i)=>i!==index).map((member,i)=>({...member,id:`m${i+1}`}))});},
  async submit(){
    const {title,artist,totalPrice,setCount,closeDate,members}=this.data;
    if(!title.trim())return wx.showToast({title:'请输入车次名称',icon:'none'});
    const price=Math.round(Number(totalPrice)*100);
    if(!Number.isSafeInteger(price)||price<=0)return wx.showToast({title:'请输入有效总价',icon:'none'});
    if(!Number.isInteger(Number(setCount))||Number(setCount)<1||Number(setCount)>100)return wx.showToast({title:'套数需为 1 到 100',icon:'none'});
    if(!closeDate)return wx.showToast({title:'请选择截止日期',icon:'none'});
    const ids=new Set();let units=0;
    for(const member of members){if(!member.name.trim()||ids.has(member.id))return wx.showToast({title:'成员名称不能为空',icon:'none'});ids.add(member.id);const unit=rateUnits(member.rate);if(unit===null)return wx.showToast({title:'倍率格式无效',icon:'none'});units+=unit;}
    if(units!==members.length*10000)return wx.showToast({title:'倍率总和必须等于成员位数量',icon:'none'});
    const closeAt=Date.parse(`${closeDate}T23:59:59+08:00`);this.setData({saving:true});
    try{const created=await cardlinkApi.publishCar({title:title.trim(),artist:artist.trim(),totalPriceCents:price,setCount:Number(setCount),closeAt,squeeze:this.data.squeeze,retreat:this.data.retreat,members:members.map(member=>({id:member.id,name:member.name.trim(),type:member.type||'普通',rate:member.rate,protect:false}))});wx.showToast({title:'车次已创建',icon:'success'});setTimeout(()=>wx.redirectTo({url:'/pages/group-detail/index?id='+encodeURIComponent(created.id||created.carId)}),500);}
    catch(err){wx.showToast({title:err.message||'创建失败',icon:'none'});}finally{this.setData({saving:false});}
  }
});
