'use strict';
const exportTypes=()=>CardLinkExport.keys(preferredRole());
async function exportRpc(action,p){
 const r=await db.rpc('cl_web_e15',{p_action:action,p});
 if(r.error)throw Error(r.error.message||'导出服务暂不可用，请重试。');
 return r.data;
}
function saveExport(sheets){
 const count=sheets.reduce((n,s)=>n+s.rows.length,0);
 if(!count){tell('当前范围没有可导出的记录，请调整筛选条件。');return;}
 const bytes=CardLinkXlsx.build(sheets);
 const file=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 const url=URL.createObjectURL(file),a=el('a',{href:url,download:'CardLink_'+sheets[0].name+'_'+new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).replaceAll('-','')+'.xlsx'});
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);tell('已生成 Excel（'+count+' 条记录），请在下载中查看。');
}
async function exportSnapshot(view,selected,options={}){
 const account=me;
 if(!account||preferredRole()!==view)throw Error('身份已变化，请重新打开导出。');
 tell('正在读取导出数据，请稍候…');
 const data=await exportRpc('snapshot',{view,...(options.carId?{carId:options.carId}:{})});
 if(account!==me||preferredRole()!==view)throw Error('登录身份已变化，已取消导出。');
 if(options.scope?.orderCards&&selected.includes('summary')){
  // Summary is for the complete people/car pairs indicated by the filtered order rows;
  // it is intentionally not an allocation of whole-parcel or extra charges to single cards.
  const ids=new Set(options.scope.orderCards.map(o=>o.id));
  const pairs=new Set(data.orders.filter(o=>ids.has(o.id)).map(o=>o.person_ref+'|'+o.car_id));
  const ps=new Set(data.parcels.filter(p=>p.items.some(i=>pairs.has(p.person_ref+'|'+i.car_id))).map(p=>p.id));
  const scoped={...data,orders:data.orders.filter(o=>pairs.has(o.person_ref+'|'+o.car_id)),bills:data.bills.filter(b=>pairs.has(b.person_ref+'|'+b.car_id)||ps.has(b.parcel_id)),parcels:data.parcels.filter(p=>ps.has(p.id))};
  const detail=CardLinkExport.sheets(data,view,selected.filter(k=>k!=='summary'),options);
  return saveExport([...detail,...CardLinkExport.sheets(scoped,view,['summary'],{history:options.history})]);
 }
 saveExport(CardLinkExport.sheets(data,view,selected,options));
}
function exportQuick(view,types,options){
 return button('导出 Excel',async()=>{
  const account=me,settings=options();
  const chosen=el('div',{class:'export-choices'},types.map(k=>el('label',{class:'consent'},el('input',{type:'checkbox',value:k,checked:true}),CardLinkExport.labels[k])));
  if(!await askDialog({title:'导出当前筛选结果',message:types.includes('summary')?'明细按当前筛选；车员汇总按筛选涉及的车员与车次完整汇总，跨车合邮保留整包。':'按当前筛选范围导出最新记录，不包含图片。',summary:chosen,confirmLabel:'导出 Excel',validate:()=>chosen.querySelector('input:checked')?'':'请至少选择一张表'}))return;
  if(account!==me)return;
  await exportSnapshot(view,[...chosen.querySelectorAll('input:checked')].map(x=>x.value),settings);
 },'quiet export-button');
}
async function exportPage(view=preferredRole()){
 const account=me,cars=await exportRpc('cars',{view});
 if(account!==me||preferredRole()!==view)return;
 if(!Array.isArray(cars))throw Error('车次读取失败，请重试');
 setPageMode('app');route();setMainArea('export',view);
 const names=carTitles(cars),car=select('export-car',[['','全部车次'],...cars.map(c=>[c.id,names.get(c.id)])]);
 const types=CardLinkExport.keys(view),choices=el('div',{class:'export-choices'},types.map(k=>el('label',{class:'consent'},el('input',{type:'checkbox',value:k,checked:true}),CardLinkExport.labels[k])));
 const history=select('export-history',[['active','仅有效记录'],['all','包含已取消及历史记录']]);
 const count=el('p',{class:'bill-meta','aria-live':'polite'}),selected=()=>[...choices.querySelectorAll('input:checked')].map(x=>x.value);
 const download=button('生成 Excel',()=>exportSnapshot(view,selected(),{carId:car.value||null,history:history.value==='all'}),'primary');
 const update=()=>{count.textContent='已选择 '+selected().length+' 个工作表 · 不包含图片';download.disabled=!selected().length;};
 choices.addEventListener('change',update);
 const pick=all=>{for(const input of choices.querySelectorAll('input'))input.checked=all;update();};
 update();
 panel(button('‹ 返回',()=>home(view),'quiet'),el('h1',{},'数据导出'),el('div',{class:'export-settings'},...field('车次范围',car),...field('记录范围',history)),
  el('div',{class:'car-line'},el('h2',{},'工作表'),el('div',{class:'export-actions'},button('全选',()=>pick(true),'quiet'),button('清空',()=>pick(false),'quiet'))),
  choices,count,el('p',{class:'fine-print'},'跨车次合邮按完整包裹导出，不拆分邮费。仅使用模拟收件信息及模拟付款。'),download);
}
