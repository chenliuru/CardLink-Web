(function(G){
'use strict';
const DAY=86400000, uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7), today=()=>new Date().toLocaleDateString('sv-SE'), day=(n=0,d=today())=>{const a=new Date(d+'T12:00:00');a.setDate(a.getDate()+Number(n));return a.toLocaleDateString('sv-SE')}, diff=(a,b=today())=>Math.round((Date.parse(a+'T00:00:00Z')-Date.parse(b+'T00:00:00Z'))/DAY);
const members=()=>[{id:'A',name:'A',type:'热位',price:55,protect:false},{id:'B',name:'B',type:'热位',price:50,protect:false},{id:'C',name:'C',type:'温位',price:35,protect:false},{id:'D',name:'D',type:'冷位',price:20,protect:false},{id:'E',name:'E',type:'冷位',price:20,protect:false},{id:'F',name:'F',type:'冷位',price:20,protect:false}];
const rules=()=>({squeeze:true,minCold:0,storage:30,start:'available',reminders:[7,3,1,0]});
function makeGroup(o){return {id:uid(),title:o.title,artist:o.artist||'六人团',members:o.members||members(),sets:Number(o.sets)||1,cost:o.cost==null?200:Number(o.cost),rules:o.rules||rules(),stage:'open',claims:[],arrivals:{},procurement:[],created:today(),color:o.color||0};}
function setClaims(g,set){return g.claims.filter(c=>c.set===Number(set));}
function slotClaim(g,set,m){return setClaims(g,set).find(c=>c.main===m||c.bring.includes(m))}
function count(g,set=null){return g.claims.filter(c=>set===null||set===c.set).reduce((a,c)=>a+1+c.bring.length,0)}
function price(g,c){return [c.main,...c.bring].reduce((a,id)=>a+Number(g.members.find(m=>m.id===id)?.price||0),0)}
function send(s,member,title,body,kind='info',key=''){if(key&&s.notices.some(n=>n.key===key))return;s.notices.unshift({id:uid(),member,title,body,kind,key,date:today(),read:false})}
function validate(g,{set,main,bring=[],person}){set=Number(set);if(g.stage!=='open')return '已锁车，不能再修改占位';if(!Number.isInteger(set)||set<1||set>g.sets)return '无效套数';if(!person)return '请选择车员';const member=g.members.find(m=>m.id===main);if(!member)return '请选择主位';if(new Set(bring).size!==bring.length||bring.includes(main))return '带位重复';if(member.protect&&person!=='车主')return '该位为车主自留位';if(bring.some(id=>!g.members.some(m=>m.id===id&&m.type==='冷位'&&!m.protect)))return '带位必须为可认领的冷位';if(person!=='车主'&&member.type==='热位'&&bring.length<g.rules.minCold)return '热位至少带'+g.rules.minCold+'个冷位';let old=slotClaim(g,set,main);if(old&&old.main!==main)return '该位已作为其他订单的带位';if(old){if(old.person===person)return '你已占据该主位，请先撤销旧认领';if(!g.rules.squeeze||member.type!=='热位'||member.protect)return '此车位不可挤';if(old.person==='车主'&&!old.allowSqueeze)return '车主已将此占位设为不可挤';if(old.paid||old.paymentId)return '该订单已收款或已提交付款凭证，需要车主处理，不可自动挤位';if(bring.length<=old.bring.length)return '带位数量必须严格超过原车员（'+old.bring.length+'张）';}
if(bring.some(m=>{const x=slotClaim(g,set,m);return x&&x!==old}))return '所选冷位已被其他订单认领';return '';}
function claim(s,g,o){const e=validate(g,o);if(e)throw Error(e);let old=slotClaim(g,o.set,o.main);if(old){g.claims=g.claims.filter(c=>c.id!==old.id);send(s,old.person,'车位被替换',g.title+' 第'+o.set+'套 '+g.members.find(m=>m.id===o.main).name+'位：新车员带'+o.bring.length+'张冷位，原绑定占位已释放。','warning');s.log.unshift({date:today(),text:g.title+'：'+o.person+' 多带'+o.bring.length+'张，替换 '+old.person+'（原带'+old.bring.length+'张）'}); }
let c={id:uid(),set:Number(o.set),main:o.main,bring:[...(o.bring||[])],person:o.person,paid:false,created:today(),shippingId:null,extension:null,allowSqueeze:o.person==='车主'&&g.rules.squeeze&&g.members.some(m=>m.id===o.main&&m.type==='热位'&&!m.protect)&&o.allowSqueeze===true};g.claims.push(c);send(s,o.person,'占位成功',g.title+' 第'+o.set+'套，认领 '+[c.main,...c.bring].map(id=>g.members.find(m=>m.id===id).name).join('、')+'。','success');return c;}
function release(s,g,c){if(g.stage!=='open'||c.paid||c.paymentId)throw Error('仅可撤销尚未提交付款凭证的开放占位');g.claims=g.claims.filter(x=>x.id!==c.id);send(s,c.person,'占位已撤销',g.title+' 的该笔认领已释放。','warning')}
function fill(s,g,allowSqueeze=false){if(g.stage!=='open')throw Error('订单已锁车');for(let i=1;i<=g.sets;i++)for(const m of g.members)if(!slotClaim(g,i,m.id)){g.claims.push({id:uid(),set:i,main:m.id,bring:[],person:'车主',paid:false,created:today(),shippingId:null,extension:null,allowSqueeze:allowSqueeze===true&&g.rules.squeeze&&m.type==='热位'&&!m.protect})}s.log.unshift({date:today(),text:g.title+'：车主扫尾并保留所有剩余空位'});}
function setOwnerSqueeze(s,g,c,allow){if(s.role!=='owner')throw Error('仅车主可设置自己的占位');if(g.stage!=='open'||!g.claims.includes(c)||c.person!=='车主')throw Error('仅可设置尚未锁车的车主占位');const m=g.members.find(m=>m.id===c.main);if(allow&&(m?.protect||m?.type!=='热位'||!g.rules.squeeze||c.paid||c.paymentId))throw Error('仅开启多带可挤的未付款非自留热位可以设为可挤');c.allowSqueeze=Boolean(allow);s.log.unshift({date:today(),text:g.title+' 第'+c.set+'套 '+m.name+'位：车主设置为'+(allow?'允许挤位':'不可挤位')});return c}
function lock(s,g){if(g.stage!=='open'||count(g)!==g.sets*g.members.length)throw Error('尚有空位，无法锁车。请补齐或扫尾。');g.stage='locked';for(const p of new Set(g.claims.map(c=>c.person)))send(s,p,'已拼齐锁车',g.title+' 已锁车，车位不再变动。','success')}
function purchase(s,g){if(g.stage!=='locked')throw Error('请先锁车');g.stage='purchased';for(const p of new Set(g.claims.map(c=>c.person)))send(s,p,'车主已登记采购',g.title+' 进入等待到货阶段。')}
function addProcurement(s,g,{sets,channel,ordered,reference='',note='',image}){
 if(s.role!=='owner'||!s.groups.includes(g))throw Error('仅车主可以登记本车采购凭证');
 if(!['locked','purchased'].includes(g.stage))throw Error('请先锁车');
 if(!Array.isArray(sets)||!sets.length||new Set(sets).size!==sets.length||sets.some(n=>!Number.isInteger(n)||n<1||n>g.sets))throw Error('请选择有效采购套次');
 channel=String(channel||'').trim();reference=String(reference||'').trim();note=String(note||'').trim();
 if(!channel||channel.length>80||reference.length>80||note.length>240)throw Error('请填写有效采购渠道与简短备注');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(ordered)||!Number.isFinite(diff(ordered))||diff(ordered)>0)throw Error('下单日期无效，不可晚于今天');
 if(!validImage(image))throw Error('请上传有效的下单记录截图');
 g.procurement??=[];if(g.procurement.some(p=>p.image===image&&p.sets.join(',')===[...sets].sort((a,b)=>a-b).join(',')))throw Error('该采购截图已经登记在这些套次');
 const record={id:uid(),sets:[...sets].sort((a,b)=>a-b),channel,ordered,reference,note,image,created:today()};
 g.procurement.unshift(record);if(g.stage==='locked')purchase(s,g);
 for(const p of new Set(g.claims.filter(c=>c.person!=='车主'&&sets.includes(c.set)).map(c=>c.person)))send(s,p,'车主已上传采购凭证',g.title+' · 第 '+sets.join('、')+' 套。可在我的订单查看来源凭证。','success');
 s.log.unshift({date:today(),text:g.title+'：已登记采购凭证（第 '+sets.join('、')+' 套）'});
 return record;
}
function procurementFor(s,g,set=null){
 const allowed=s.role==='owner'?null:new Set(g.claims.filter(c=>c.person===s.person).map(c=>c.set));
 if(set!==null&&allowed&&!allowed.has(set))return [];
 return (g.procurement||[]).filter(p=>p.sets.some(n=>(set===null||n===set)&&(!allowed||allowed.has(n))));
}
function arrival(s,g,set,arrivalDate,availableDate){if(g.stage!=='purchased')throw Error('请先登记采购');if(!arrivalDate||!availableDate||diff(availableDate,arrivalDate)<0||diff(arrivalDate)>0||diff(availableDate)>0)throw Error('请填写有效的到货日期和开放补邮日期（不晚于今天）');if(g.arrivals[set])throw Error('已经登记到货，不能重复登记');g.arrivals[set]={arrival:arrivalDate,available:availableDate};for(const c of setClaims(g,set))if(c.person!=='车主')send(s,c.person,'到货，开放补邮',g.title+' 第'+set+'套已开放补邮，截止 '+deadline(g,c)+'。','success');}
function deadline(g,c){const a=g.arrivals[c.set];if(!a)return null;const base=g.rules.start==='arrival'?a.arrival:a.available;return day((Number(g.rules.storage)||30)+(Number(c.extensionDays)||0),base)}
function allOrders(s,person=null){return s.groups.flatMap(g=>g.claims.filter(c=>c.person!=='车主'&&(!person||c.person===person)).map(c=>({g,c,due:deadline(g,c),qty:1+c.bring.length,amount:price(g,c)})))}
function pendingOrders(s,person=null){return allOrders(s,person).filter(x=>x.due&&!x.c.shippingId)}
function reminders(s){const grouped=new Map();for(const x of pendingOrders(s)){const k=[x.g.id,x.c.set,x.c.person,x.due].join('|');if(!grouped.has(k))grouped.set(k,x);}for(const [k,x] of grouped){let left=diff(x.due);const t=(x.g.rules.reminders||[]).filter(t=>left<=t&&left>=0).sort((a,b)=>a-b)[0];if(t!==undefined)send(s,x.c.person,'囤货到期提醒',x.g.title+' 第'+x.c.set+'套还有 '+left+' 天到期（'+x.due+'），请及时补邮或申请延期。',left<=3?'warning':'info','rem-'+k+'-'+t);if(left<0)send(s,x.c.person,'囤货已超期',x.g.title+' 已超期 '+(-left)+' 天，请联系车主协商，不会自动掉落。','warning','over-'+k)}}
function sampleRecipient(person){return {name:person+'（演示）',phone:'000-0000-0000',address:'演示省 演示市 演示区 示例路 1 号'}}
function normalizeRecipient(value){if(!value||typeof value!=='object')throw Error('请填写收货信息');const r={name:String(value.name||'').trim(),phone:String(value.phone||'').trim(),address:String(value.address||'').trim()};if(!r.name||!r.phone||!r.address||r.name.length>40||r.phone.length>32||r.address.length>200)throw Error('请填写完整、有效的收件人、联系方式和地址');return r}
function createBill(s,ids,person,allowOverdue=false,recipient=sampleRecipient(person)){const items=pendingOrders(s,person).filter(x=>ids.includes(x.c.id));if(!items.length||items.length!==new Set(ids).size)throw Error('请选同一车员、已到货且尚未申请发货的订单');if(s.role==='member'&&person!==s.person)throw Error('只能为本人创建补邮单');if(items.some(x=>diff(x.due)<0)&&!allowOverdue)throw Error('包含超期订单，请先联系车主处理');if(items.some(x=>!x.c.paid))throw Error('请先核对小卡款项');const dest=normalizeRecipient(recipient);const qty=items.reduce((v,x)=>v+x.qty,0), bill={id:uid(),person,ids:[...ids],qty,fee:12+Math.max(0,qty-3)*2,status:'unpaid',created:today(),recipient:dest,tracking:'',carrier:'',platform:'',shipped:''};s.bills.unshift(bill);items.forEach(x=>x.c.shippingId=bill.id);send(s,person,'待补邮','已生成合单，共 '+qty+' 张小卡，模拟邮费 ¥'+bill.fee+'。请扫码转账并提交凭证。');return bill;}
function getBill(s,id){const b=s.bills.find(x=>x.id===id);if(!b)throw Error('包裹不存在');return b}
function updateBillRecipient(s,id,recipient){const b=getBill(s,id);if(s.role!=='owner'&&b.person!==s.person)throw Error('只能修改本人包裹');if(!['unpaid','paid'].includes(b.status))throw Error('已经发货，不能修改收件信息');b.recipient=normalizeRecipient(recipient);send(s,b.person,'包裹收货信息已更新','合单包裹（'+b.qty+'张）的收件信息已更新，请在发货前确认。');return b}
// Local suggestions only: letter-prefixed formats are not carrier API validation.
const carrierNames=['顺丰速运','京东物流','圆通速递','极兔速递','德邦快递','中通快递','申通快递','韵达快递','邮政快递','EMS','其他'];
function normalizeTracking(value){return String(value||'').trim().replace(/\s+/g,'').toUpperCase()}
function guessCarrier(value){
 const n=normalizeTracking(value);
 const formats=[[/^SF\d{8,16}$/,'顺丰速运'],[/^JD\d{8,18}$/,'京东物流'],[/^YT\d{8,18}$/,'圆通速递'],[/^JT\d{8,18}$/,'极兔速递'],[/^DPK?\d{8,18}$/,'德邦快递']];
 return formats.find(([re])=>re.test(n))?.[1]||'';
}
function dispatchBill(s,id,{carrier,tracking,platform='',shipped=today()}){const b=getBill(s,id);if(s.role!=='owner')throw Error('仅车主可登记发货');if(b.status!=='paid')throw Error('必须先通过补邮凭证审核，且包裹尚未发货');normalizeRecipient(b.recipient);carrier=String(carrier||'').trim();tracking=normalizeTracking(tracking);platform=String(platform||'').trim();if(!carrier||carrier.length>40||tracking.length<4||tracking.length>80||platform.length>80)throw Error('请输入有效快递公司和快递单号');if(!/^\d{4}-\d{2}-\d{2}$/.test(shipped)||!Number.isFinite(diff(shipped))||diff(shipped)>0||diff(shipped,b.created)<0)throw Error('发货日期不得早于创建日或晚于今天');if(s.bills.some(x=>x.id!==id&&x.carrier===carrier&&x.tracking===tracking))throw Error('该快递单号已用于其他包裹');Object.assign(b,{carrier,tracking,platform,shipped,status:'sent'});send(s,b.person,'包裹已发货',carrier+' · 快递单号：'+tracking,'success');s.log.unshift({date:today(),text:b.person+' 合单包裹已登记发货 · '+carrier+' · '+tracking});return b}
function receiveBill(s,id){const b=getBill(s,id);if(s.role!=='member'||b.person!==s.person)throw Error('只能由本人确认收货');if(b.status!=='sent')throw Error('包裹尚未发货或已签收');b.status='received';b.received=today();send(s,'车主','车员已确认收货',b.person+' 的 '+b.qty+' 张小卡包裹已确认收货。','success');return b}
function approveExtension(s,g,c,approve){if(!c.extension||c.extension.status!=='pending')throw Error('没有待处理延期申请');if(c.shippingId)throw Error('订单已入包裹');if(approve)c.extensionDays=(c.extensionDays||0)+c.extension.days;c.extension.status=approve?'approved':'rejected';send(s,c.person,approve?'延期已批准':'延期未批准',g.title+(approve?' 新的囤货截止日：'+deadline(g,c):'，请尽快联系车主安排发货。'),approve?'success':'warning')}
function seed(){let s={v:1,groups:[],notices:[],bills:[],log:[],people:['小陈','小林','小周','小王','小雨'],role:'owner',person:'小林'};const g=makeGroup({title:'WM 线上签售特典',artist:'六人团 · 第01车',sets:1,cost:200,color:0});g.id='demo-open';claim(s,g,{set:1,main:'A',bring:['D'],person:'小陈'});claim(s,g,{set:1,main:'B',bring:[],person:'小周'});claim(s,g,{set:1,main:'C',bring:[],person:'小王'});s.groups.push(g);
function arrived(title,artist,offset,color){const a=makeGroup({title,artist,sets:1,color});let i=0;for(const m of a.members){a.claims.push({id:uid(),set:1,main:m.id,bring:[],person:['小林','小周','小林','小陈','小雨','小王'][i++],paid:true,created:day(-45),shippingId:null,extension:null})}a.stage='purchased';if(offset!==null)a.arrivals[1]={arrival:day(offset),available:day(offset)};s.groups.push(a);return a;}
arrived('冬日幸运卡','六人团 · 第02车',-28,1);arrived('巡演限定特典','六人团 · 第03车',-11,2);arrived('回归预售特典','六人团 · 第04车',null,3);s.notices=[];s.log=[];reminders(s);return initPayments(s);}
function initPayments(s){for(const g of s.groups||[])g.procurement??=[];s.payments??=[];s.payCodes??={wechat:null,alipay:null};for(const b of s.bills||[]){b.recipient??=null;b.carrier??='';b.platform??='';b.shipped??='';}return s}
const methodNames={wechat:'微信',alipay:'支付宝'};
function targets(s,kind){
  if(kind==='card')return allOrders(s).map(({g,c,amount,qty})=>({kind,id:c.id,person:c.person,amount:Number(amount.toFixed(2)),label:g.title+' · 第'+c.set+'套 · '+[c.main,...c.bring].map(id=>g.members.find(m=>m.id===id)?.name||id).join('、')+'位',qty,entity:c,paid:c.paid,groupId:g.id}));
  if(kind==='post')return s.bills.map(b=>({kind,id:b.id,person:b.person,amount:Number(b.fee.toFixed(2)),label:'合单包裹 · '+b.qty+'张 · '+b.created,qty:b.qty,entity:b,paid:b.status!=='unpaid'}));
  throw Error('未知款项类型');
}
function paymentStatus(s,t){if(t.paid)return 'approved';const p=(s.payments||[]).find(p=>p.id===t.entity.paymentId);return p?.status||'unpaid'}
function validImage(im){return typeof im==='string'&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(im)&&im.length<=1250000}
function setPayCode(s,method,image){initPayments(s);if(!methodNames[method])throw Error('不支持此收款方式');if(image!==null&&!validImage(image))throw Error('请上传有效的 PNG、JPG 或 WebP 图片');s.payCodes[method]=image}
function submitPayment(s,kind,ids,person,method,actual,proof,note=''){
  initPayments(s);if(!methodNames[method])throw Error('请选择微信或支付宝');
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw Error('请选择需要付款的订单');
  const items=targets(s,kind).filter(t=>ids.includes(t.id));if(items.length!==ids.length||items.some(t=>t.person!==person))throw Error('仅可提交本人同类款项');
  if(items.some(t=>t.paid||paymentStatus(s,t)==='pending'))throw Error('订单已审核通过或正在审核，请勿重复提交');
  if(kind==='post'&&items.some(t=>!t.entity.recipient))throw Error('请先在我的包裹补充收货信息');
  if(!Number.isFinite(actual)||actual<0||Math.abs(actual*100-Math.round(actual*100))>1e-6)throw Error('实际转账金额无效');
  if(!proof||(!proof.demo&&!validImage(proof.image))||(proof.image!=null&&!validImage(proof.image)))throw Error('请上传有效付款截图');
  if(!proof.demo&&!s.payCodes[method])throw Error('车主尚未配置此收款码，请先联系车主');
  if(!proof.demo&&s.payments.some(p=>p.proof?.image===proof.image&&p.status!=='rejected'))throw Error('此付款截图已提交，请勿重复使用');
  const expected=items.reduce((v,t)=>v+Math.round(t.amount*100),0)/100;
  const receipt={id:uid(),kind,ids:[...ids],person,method,expected,actual,proof:proof.image?{demo:Boolean(proof.demo),image:proof.image}:{demo:true},note:String(note).slice(0,200),status:'pending',created:today(),history:[],lines:items.map(t=>({id:t.id,label:t.label,amount:t.amount}))};
  s.payments.unshift(receipt);
  for(const t of items)t.entity.paymentId=receipt.id;
  send(s,'车主','待审核付款截图',person+' 提交了'+(kind==='card'?'小卡款':'补邮款')+'凭证（¥'+actual.toFixed(2)+'），请核实到账。','warning');
  send(s,person,'付款凭证已提交','应付 ¥'+expected.toFixed(2)+'，当前待车主审核。');
  return receipt
}
function reviewPayment(s,id,approve,reason=''){
  initPayments(s);const p=s.payments.find(p=>p.id===id);
  if(!p||p.status!=='pending')throw Error('该凭证已处理或不存在');
  const items=targets(s,p.kind).filter(t=>p.ids.includes(t.id));
  if(items.length!==p.ids.length||items.some(t=>t.paid||t.entity.paymentId!==p.id))throw Error('订单状态已变化，无法审核');
  if(approve&&Math.round(p.expected*100)!==Math.round(p.actual*100))throw Error('实付与应付金额不一致，请驳回并说明原因');
  if(!approve&&!String(reason).trim())throw Error('请输入驳回原因');
  p.status=approve?'approved':'rejected';p.reason=approve?'':String(reason).trim().slice(0,200);p.reviewed=today();p.history.push({action:p.status,date:p.reviewed,reason:p.reason});
  if(approve)for(const t of items){if(p.kind==='card')t.entity.paid=true;else t.entity.status='paid'}
  send(s,p.person,approve?'付款审核通过':'付款审核未通过',(p.kind==='card'?'小卡款':'补邮款')+(approve?'已核对到账，金额 ¥'+p.actual.toFixed(2)+(p.kind==='post'?'，等待车主发货。':'。'):'：'+p.reason+'。请重新提交凭证。'),approve?'success':'warning');
  s.log.unshift({date:today(),text:p.person+' '+(p.kind==='card'?'小卡款':'补邮款')+'审核'+(approve?'通过':'驳回')+' · ¥'+p.actual.toFixed(2)});
  return p
}
// Each owner is a distinct ledger; member identity is shared across owner ledgers.
function makeSecondLedger(){
 const s={v:1,groups:[],notices:[],bills:[],log:[],people:['小陈','小林','小周','小王','小雨'],role:'owner',person:'小林'};
 const a=makeGroup({title:'音乐节限定特典',artist:'五辑回归 · 第01车',sets:1,cost:200,color:2});s.groups.push(a);
 claim(s,a,{set:1,main:'B',bring:['E'],person:'小林'});claim(s,a,{set:1,main:'A',bring:[],person:'小雨'});
 const b=makeGroup({title:'线下快闪限定小卡',artist:'快闪活动 · 第02车',sets:1,cost:200,color:3});s.groups.push(b);
 const c=claim(s,b,{set:1,main:'C',bring:['D'],person:'小林'});c.paid=true;fill(s,b);lock(s,b);purchase(s,b);arrival(s,b,1,day(-5),day(-4));s.notices=[];s.log=[];
 return initPayments(s);
}
function initWorkspace(raw){
 if(raw?.v===2&&Array.isArray(raw.owners)&&raw.owners.length){
  raw.owners.forEach(o=>initPayments(o.data));if(!raw.owners.some(o=>o.id===raw.activeOwner))raw.activeOwner=raw.owners[0].id;return raw;
 }
 const first=raw?.v===1?initPayments(raw):seed();
 return {v:2,activeOwner:'owner-1',role:first.role||'owner',person:first.person||'小林',owners:[{id:'owner-1',name:'栗子车主',data:first},{id:'owner-2',name:'柚子车主',data:makeSecondLedger()}]};
}
function activeLedger(w,id=w.activeOwner){const entry=w.owners.find(o=>o.id===id);if(!entry)throw Error('车主不存在');w.activeOwner=id;entry.data.role=w.role;entry.data.person=w.person;return entry.data}
function ownerOverview(w,person){return w.owners.map(entry=>{
 const ledger=entry.data,orders=allOrders(ledger,person),bills=ledger.bills.filter(b=>b.person===person),pay=targets(ledger,'card').concat(targets(ledger,'post')).filter(t=>t.person===person);
 const unpaid=pay.filter(t=>['unpaid','rejected'].includes(paymentStatus(ledger,t))).reduce((n,t)=>n+t.amount,0);
 return {id:entry.id,name:entry.name,orders,bills,unpaid,arrivalCount:orders.filter(o=>o.due&&!o.c.shippingId&&o.c.paid).length,open:ledger.groups.filter(g=>g.stage==='open'),unread:ledger.notices.filter(n=>n.member===person&&!n.read).length};
})}
const M={initWorkspace,activeLedger,ownerOverview,carrierNames,guessCarrier,normalizeTracking,initPayments,methodNames,targets,paymentStatus,setPayCode,submitPayment,reviewPayment,uid,today,day,diff,members,rules,makeGroup,setClaims,slotClaim,count,price,validate,claim,release,fill,setOwnerSqueeze,lock,purchase,addProcurement,procurementFor,arrival,deadline,allOrders,pendingOrders,reminders,createBill,sampleRecipient,updateBillRecipient,dispatchBill,receiveBill,approveExtension,seed,send};G.CardModel=M;if(typeof module!=='undefined')module.exports=M;
})(typeof window!=='undefined'?window:globalThis);
