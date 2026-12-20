(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CardLinkCars=api;})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
function units(value,decimals,max,label){const s=String(value).trim();if(!new RegExp('^\\d+(?:\\.\\d{1,'+decimals+'})?$').test(s))throw Error(label+'格式无效');const [a,b='']=s.split('.');const x=Number(a)*10**decimals+Number(b.padEnd(decimals,'0'));if(!Number.isSafeInteger(x)||x>max)throw Error(label+'超出范围');return x;}
function money(cents){return '¥'+(cents/100).toFixed(2);}
function calculate(total,members,mode){
 if(!Number.isInteger(total)||total<1||total>10000000)throw Error('请输入有效套价');
 if(!Array.isArray(members)||members.length<1||members.length>30)throw Error('成员数须在1至30之间');
 const names=new Set();members=members.map(m=>{const name=String(m.name||'').trim();if(!name||name.length>32||names.has(name.toLowerCase()))throw Error('成员名称不能为空或重复');names.add(name.toLowerCase());return {...m,name};});
 if(mode==='manual'){if(members.some(m=>!Number.isSafeInteger(m.price_cents)||m.price_cents<0)||members.reduce((s,m)=>s+m.price_cents,0)!==total)throw Error('成员价格合计必须等于套价');return members.map(({name,price_cents})=>({name,price_cents}));}
 if(mode!=='rate')throw Error('价格模式无效');
 const denominator=members.length*10000;
 if(members.some(m=>!Number.isInteger(m.rate_units)||m.rate_units<0||m.rate_units>300000)||members.reduce((s,m)=>s+m.rate_units,0)!==denominator)throw Error('倍率之和必须等于成员人数');
 const rows=members.map((m,i)=>{const numerator=total*m.rate_units;return {...m,i,price_cents:Math.floor(numerator/denominator),rem:numerator%denominator};});
 const remainder=total-rows.reduce((s,m)=>s+m.price_cents,0);
 rows.slice().sort((a,b)=>b.rem-a.rem||a.i-b.i).slice(0,remainder).forEach(m=>m.price_cents++);
 return rows.map(({name,rate_units,price_cents})=>({name,rate_units,price_cents}));
}
function inviteLink(url,invite){const u=new URL(url);u.search='';u.hash='';u.searchParams.set('invite',invite);return u.href;}
return {units,money,calculate,inviteLink};
});
