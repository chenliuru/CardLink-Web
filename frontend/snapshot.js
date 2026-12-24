'use strict';
// Only allowlisted public-facing fields are painted; no user names, identifiers,
// screenshots, payment information, invite tokens or URLs enter the image model.
const CardLinkSnapshot=(()=>{
 const labels={board:'当前排表图',vacancy:'缺位招募图',formed:'成车图'};
 const stateLabels={open:'拼车中',formed:'已成车',locked:'已锁车',cancelled:'已取消',partial_cancelled:'部分取消'};
 const chunks=(a,n)=>Array.from({length:Math.ceil(a.length/n)},(_,i)=>a.slice(i*n,(i+1)*n));
 function build(car,kind){
  if(!car?.is_owner||!Object.hasOwn(labels,kind))throw Error('仅车主可生成分享图');
  if(!Array.isArray(car.members)||!car.members.length||!Array.isArray(car.sets)||!Array.isArray(car.claims))throw Error('排表数据不完整，请刷新');
  const captured=Date.parse(car.server_now),cutoff=Date.parse(car.cutoff);
  if(!Number.isFinite(captured)||!Number.isFinite(cutoff))throw Error('车次时间未加载，请刷新');
  const closed=captured>=cutoff||Number(car.set_count)===0;
  const members=car.members.map(m=>({name:String(m.name),price:Number(m.price_cents)}));
  const occupied=new Map();
  for(const c of car.claims)if(c.status==='ACTIVE'){
   if(!occupied.has(c.set_no))occupied.set(c.set_no,new Set());
   for(const m of c.member_ids)occupied.get(c.set_no).add(m);
  }
  const rows=car.sets.map(s=>{
   if(!Object.hasOwn(stateLabels,s.state))throw Error('排表状态未识别，请刷新');
   const accepting=!closed&&(s.state==='open'||s.state==='locked'&&s.accept_vacancies===true);
   const cells=members.map(m=>occupied.get(s.no)?.has(m.name)?'已认领':accepting?'可认领':s.state==='cancelled'||s.state==='partial_cancelled'?'已取消':closed?'已停止':'已封存');
   return {no:s.no,state:stateLabels[s.state]+(s.state==='locked'&&accepting?'·开放':''),cells};
  });
  if(kind==='formed'){
   // Early locking may leave vacancies. Only fully claimed sets qualify.
   const full=Number(car.set_count)===0?[]:car.sets.filter(s=>
    (s.state==='formed'||s.state==='locked')&&members.every(m=>occupied.get(s.no)?.has(m.name))
   ).map(s=>({no:s.no,locked:s.state==='locked'}));
   return {title:String(car.title),kind,captured,cutoff,total:full.length,
    locked:full.filter(s=>s.locked).length,size:members.length,pages:chunks(full,10).map(rows=>({rows}))};
  }
  // Preserve the original member indices so sparse pages keep the right prices.
  const vacancy=kind==='vacancy';
  const columns=members.map((_,i)=>i).filter(i=>!vacancy||rows.some(r=>r.cells[i]==='可认领'));
  const pages=[];
  let count=0;
  for(const part of chunks(columns,4)){
   const visible=rows.filter(r=>!vacancy||part.some(i=>r.cells[i]==='可认领'));
   const batches=chunks(visible,10);
   if(!vacancy&&!batches.length)batches.push([]);
   for(const batch of batches){
    const indices=part.filter(i=>!vacancy||batch.some(r=>r.cells[i]==='可认领'));
    const pageRows=batch.map(r=>({no:r.no,state:r.state,cells:indices.map(i=>r.cells[i])}));
    const pageCount=pageRows.reduce((n,r)=>n+r.cells.filter(c=>c==='可认领').length,0);
    pages.push({members:indices.map(i=>members[i]),rows:pageRows,count:pageCount});
    count+=pageCount;
   }
  }
  return {title:String(car.title),kind,captured,cutoff,closed,count,pages};
 }
 function formedSummary(model){
  return '成车 '+model.total+' 套  ·  待锁车 '+(model.total-model.locked)+' 套  ·  已锁车 '+model.locked+' 套';
 }
 function paint(canvas,model,index){
  const page=model.pages[index];
  if(!page)throw Error('图片页码无效');
  const formed=model.kind==='formed';
  const width=1280, left=48, col0=224, cw=(width-left*2-col0)/(formed?2:page.members.length),rowH=72;
  let ctx=canvas.getContext('2d');if(!ctx)throw Error('当前浏览器不支持生成图片');
  const colors={'已认领':['#e9e5fa','#514591'],'可认领':['#d9f5e7','#125c42'],'已取消':['#eeeef1','#565665'],'已封存':['#eeeef1','#565665'],'已停止':['#eeeef1','#565665']};
  function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  const fontFamily='"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", "Heiti SC", "Droid Sans Fallback", sans-serif';
  function font(size,bold){return (bold?'700 ':'400 ')+size+'px '+fontFamily;}
  function line(value,x,y,size,color='#27233f',bold=false){ctx.font=font(size,bold);ctx.textBaseline='top';ctx.fillStyle=color;ctx.fillText(value,x,y);}
  function wrap(value,w,size,lines,bold=false){
   ctx.font=font(size,bold);
   const groups=[];let s='';
   for(const char of Array.from(value)){if(s&&ctx.measureText(s+char).width>w){groups.push(s);s=char;}else s+=char;}
   if(s)groups.push(s);
   if(groups.length>lines){groups.length=lines;let last=groups[lines-1];while(last&&ctx.measureText(last+'…').width>w)last=Array.from(last).slice(0,-1).join('');groups[lines-1]=last+'…';}
   return groups;
  }
  const titleLines=wrap(model.title,width-2*left,48,3,true);
  const memberLines=formed?[]:page.members.map(m=>wrap(m.name,cw-20,26,4,true));
  const summaryY=83+Math.max(1,titleLines.length)*53+18;
  const top=summaryY+50;
  const headerH=38+Math.max(1,...memberLines.map(a=>a.length))*31+8;
  canvas.width=width;canvas.height=top+headerH+Math.max(1,page.rows.length)*rowH+124;
  ctx=canvas.getContext('2d');
  function fit(lines,x,y,size,color='#27233f',bold=false){lines.forEach((g,i)=>line(g,x,y+i*(size+5),size,color,bold));}
  const stamp=t=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(t);
  rect(0,0,canvas.width,canvas.height,'#f5f3fa');
  rect(0,0,width,12,'#694ae1');line('CardLink  /  '+labels[model.kind],left,36,28,'#694ae1',true);
  fit(titleLines,left,83,48,'#27233f',true);
  const summary=model.kind==='vacancy'?'本页空位 '+page.count+' 张  ·  ':'';
  const progress=formed?formedSummary(model):summary+(model.closed?'已停止认领':'全车可认领空位 '+model.count+' 张');
  line(progress+'  ·  '+(index+1)+' / '+model.pages.length+' 页',left,summaryY,28,'#514591',true);
  rect(left,top,width-left*2,headerH,'#e4dff4');line(formed?'原套号':'套位 / 状态',left+12,top+24,26,'#403b60',true);
  if(formed){
   line('有效认领 / 全部卡位',left+col0+12,top+24,26,'#403b60',true);
   line('锁车进度',left+col0+cw+12,top+24,26,'#403b60',true);
  }else page.members.forEach((m,i)=>{
   const x=left+col0+i*cw;
   fit(memberLines[i],x+10,top+10,26,'#403b60',true);
   line('¥'+(m.price/100).toFixed(2),x+10,top+headerH-29,22,'#514591');
  });
  if(!page.rows.length)line('暂无排表记录',left+12,top+headerH+20,30,'#565665');
  page.rows.forEach((r,i)=>{
   const y=top+headerH+i*rowH;
   rect(left,y,width-left*2,rowH-3,i%2?'#f0edf7':'#ffffff');
   if(formed){
    line('第'+r.no+'套',left+12,y+22,26,'#27233f',true);
    line(model.size+' / '+model.size+' 位',left+col0+12,y+22,26,'#27233f',true);
    rect(left+col0+cw+3,y+5,cw-6,rowH-14,r.locked?'#d9f5e7':'#fff1d8');
    line(r.locked?'已锁车':'待锁车',left+col0+cw+13,y+22,26,r.locked?'#125c42':'#79450b',true);
    return;
   }
   line('第'+r.no+'套',left+12,y+7,26,'#27233f',true);line(r.state,left+12,y+39,20,'#565665');
   r.cells.forEach((value,j)=>{
    const x=left+col0+j*cw,[bg,fg]=colors[value];
    rect(x+3,y+5,cw-6,rowH-14,bg);line(value,x+13,y+22,26,fg,true);
   });
  });
  const y=canvas.height-110;
  line('快照时间（北京时间） '+stamp(model.captured),left,y,25,'#514591',true);
  line(formed?'仅统计已满员的套位，提前锁车但未满员的不计入。图片非实时，以最新排表为准。':
   '截车 '+stamp(model.cutoff)+' · 图片非实时，实际认领以车次最新排表为准',left,y+39,24,'#565665');
  return canvas;
 }
 return {build,paint,labels,formedSummary};
})();
async function snapshotDialog(carId){
 const account=me,page=root.firstElementChild,role=preferredRole();
 if(role!=='owner')throw Error('请切换到车主身份');
 const car=await b2Rpc('detail',{id:carId});
 if(account!==me||page!==root.firstElementChild||preferredRole()!==role)return;
 if(!car?.is_owner||car.id!==carId)throw Error('仅车主可生成分享图');
 const picker=select('snapshot-type',Object.entries(CardLinkSnapshot.labels),'board');
 const indexPicker=select('snapshot-page',[['0','第 1 页']]);
 const img=el('img',{class:'snapshot-preview',alt:'当前分享图片预览'});
 const status=el('p',{role:'status',class:'snapshot-status'});
 const download=el('a',{class:'snapshot-download',download:'CardLink_排表.png'},'保存当前图片');
 const preview=el('div',{class:'snapshot-image-wrap'},img);
 const pageFields=field('预览页码',indexPicker);
 const hint=el('p',{class:'claim-dialog-desc'},'微信内无法下载时，可长按预览图片保存。多页请逐页保存。');
 const canvas=document.createElement('canvas');let model;
 const previous=document.activeElement;
 const close=el('button',{type:'button',class:'quiet',onClick:()=>dialog.close()},'关闭');
 const dialog=el('dialog',{class:'claim-dialog snapshot-dialog','aria-labelledby':'snapshot-title'},
  el('div',{class:'claim-dialog-body'},el('h2',{id:'snapshot-title'},'生成分享图'),
   el('p',{class:'claim-dialog-desc'},'图片不含车员昵称或付款资料。分享链接请从车次顶部单独复制。'),
   ...field('图片类型',picker),...pageFields,status,preview,hint,
   el('div',{class:'claim-dialog-actions'},close,download)));
 function draw(){
  download.removeAttribute('href');img.removeAttribute('src');status.textContent='';
  download.removeAttribute('download');
  for(const node of [preview,hint,download,...pageFields])node.hidden=!model.pages.length;
  if(!model.pages.length){
   status.textContent=model.kind==='formed'?'暂无已满员的套位。提前锁车但未满员的套位不计入成车。':
    model.closed?'已停止认领，当前没有可认领空位。':'当前没有可认领空位。';
   return;
  }
  try{
   if(account!==me||page!==root.firstElementChild||preferredRole()!==role)throw Error('身份或页面已变化，请重新打开');
   const i=Number(indexPicker.value);
   const data=CardLinkSnapshot.paint(canvas,model,i).toDataURL('image/png');
   if(!data.startsWith('data:image/png;base64,'))throw Error('图片生成失败，请重试');
   img.src=data;download.href=data;download.download='CardLink_'+CardLinkSnapshot.labels[model.kind]+'_'+(i+1)+'.png';
   const summary=model.kind==='formed'?CardLinkSnapshot.formedSummary(model):
    model.kind==='vacancy'?'本页空位 '+model.pages[i].count+' 张 · 全车空位 '+model.count+' 张':
    model.closed?'已停止认领':'可认领空位 '+model.count+' 张';
   status.textContent='共 '+model.pages.length+' 页 · '+summary;
  }catch(e){status.textContent=e.message||'图片生成失败，请重试';}
 }
 function update(){
  model=CardLinkSnapshot.build(car,picker.value);
  indexPicker.replaceChildren(...model.pages.map((_,i)=>el('option',{value:i},'第 '+(i+1)+' / '+model.pages.length+' 页')));
  draw();
 }
 picker.addEventListener('change',update);indexPicker.addEventListener('change',draw);
 download.addEventListener('click',e=>{if(account!==me||page!==root.firstElementChild||preferredRole()!==role||!download.hasAttribute('href'))e.preventDefault();});
 dialog.addEventListener('close',()=>{dialog.remove();if(previous?.isConnected)previous.focus();});
 document.body.append(dialog);
 try{update();dialog.showModal();}catch(e){dialog.remove();throw e;}
}
