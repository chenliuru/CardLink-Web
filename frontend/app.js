'use strict';
const root=document.getElementById('app'), notice=document.getElementById('notice'), logout=document.getElementById('logout');
let auth,db,flow,working=false,countdown;
function el(tag,props={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='onClick')n.addEventListener('click',v);else if(k==='onSubmit')n.addEventListener('submit',v);else if(k==='class')n.className=v;else if(v!==false&&v!=null)n.setAttribute(k,v===true?'':String(v));}for(const child of children.flat(Infinity)){if(child!=null)n.append(child instanceof Node?child:document.createTextNode(String(child)));}return n;}
function button(label,fn,cls=''){return el('button',{type:'button',class:cls,onClick:()=>run(fn)},label);}
function field(label,input){return [el('label',{for:input.id},label),input];}
function panel(...items){clearInterval(countdown);root.replaceChildren(el('section',{class:'panel'},...items));}
function tell(message=''){notice.textContent=message;}
async function run(fn){if(working)return;working=true;tell();try{await fn();}catch(err){tell(err?.message||'操作失败，请重试');}finally{working=false;}}
function login(){
 logout.hidden=true;const email=el('input',{id:'email',type:'email',autocomplete:'email',placeholder:'name@example.com',maxlength:150}),otp=el('input',{id:'otp',type:'text',inputmode:'numeric',autocomplete:'one-time-code',maxlength:6,placeholder:'6 位验证码'}),consent=el('input',{type:'checkbox',id:'consent'});
 const send=button('获取验证码',async()=>{await flow.send(email.value,consent.checked);updateSend();tell('验证码已提交发送，请检查收件箱及垃圾邮件。');});
 const updateSend=()=>{const sec=flow.remaining();send.disabled=sec>0;send.textContent=sec?sec+' 秒后重发':'获取验证码';};
 const form=el('form',{onSubmit:event=>{event.preventDefault();run(async()=>{await flow.verify(email.value,otp.value,consent.checked);otp.value='';await start();});}},...field('邮箱',email),el('label',{for:'otp'},'验证码'),el('div',{class:'row'},otp,send),el('label',{class:'consent',for:'consent'},consent,'同意使用邮箱由腾讯云 CloudBase 完成登录验证。邮箱不向其他车员公开。'),el('button',{type:'submit',class:'primary'},'登录 / 注册'));
 panel(el('h1',{},'欢迎使用 CardLink'),el('p',{},'通过邮箱登录你的独立内测账号。'),form);
 updateSend();countdown=setInterval(updateSend,1000);
}
async function rpc(action,params={}){if(!['me','profile'].includes(action))throw Error('此阶段未开放业务操作');const res=await db.rpc('cl_beta',{p_action:action,p:params});if(res.error)throw Error(res.error.message||'身份服务暂不可用');return res.data;}
async function start(){
 const result=await auth.getSession();if(result.error)throw Error('无法读取登录状态');const session=result.data?.session;if(!session){login();return;}
 logout.hidden=false;let me;
 try{me=await rpc('me');}catch(err){const waiting=String(err.message).includes('内测资格');const uid=session.user?.id||session.user?.uid||'';panel(el('h1',{},waiting?'等待内测开通':'身份服务暂不可用'),el('p',{},waiting?'邮箱已登录。请向管理员提供账号编号，开通内测资格后重试。':'登录已建立，但身份服务没有返回正常结果。'),uid?el('div',{class:'status'},'账号编号：'+uid):null,button('重新检查',start,'primary'));return;}
 if(!me?.uid)throw Error('身份服务没有返回账号编号');
 if(!me.nickname){const nick=el('input',{id:'nick',maxlength:32,placeholder:'你的拼车群昵称'});panel(el('h1',{},'设置昵称'),...field('公开昵称',nick),button('保存',async()=>{const value=nick.value.trim();if(!value)throw Error('请输入昵称');await rpc('profile',{nickname:value});await start();},'primary'));return;}
 panel(el('h1',{},'你好，'+me.nickname),el('p',{},'邮箱身份与云端个人资料已连接。'),el('div',{class:'status'},'当前阶段：登录与身份验证。认领及账单功能尚未开放。'),button('重新读取个人资料',start,'primary'));
}
logout.addEventListener('click',()=>run(async()=>{const res=await auth.signOut();if(res?.error)throw Error('退出失败，请重试');flow.clear();login();}));
(async()=>{try{const cfg=window.CARDLINK_CONFIG;if(!cfg?.enabled||!cfg.publishableKey)throw Error('尚未配置内测云环境');if(!window.cloudbase)throw Error('无法加载云端登录组件');const app=window.cloudbase.init({env:cfg.env,region:cfg.region,accessKey:cfg.publishableKey});auth=typeof app.auth==='function'&&typeof app.auth.signInWithOtp!=='function'?app.auth():app.auth;db=app.rdb();flow=CardLinkAuthFlow.createFlow(auth);await start();}catch(err){panel(el('h1',{},'暂时无法连接'),el('p',{},err.message),button('重新连接',()=>location.reload(),'primary'));}})();
