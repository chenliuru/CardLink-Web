'use strict';
const { createHmac, randomUUID } = require('node:crypto');
const phonePattern = /^1[3-9]\d{9}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class SafeError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new SafeError(status, message); };
function makeAuth({enabled=false, allowlist=[], secret, guard, vendor, ticket, id=randomUUID}) {
  // Deny all requests by default; a secret string cannot be guessed or supplied by a browser.
  const configured = enabled === true && typeof secret === 'string' && secret.length >= 32 &&
    allowlist.length > 0 && allowlist.every(p => phonePattern.test(p));
  const phones = new Set(allowlist);
  const hash = phone => createHmac('sha256', secret).update('cardlink-phone-v1:'+phone).digest('hex');
  return async function authenticate(body) {
    if (!configured) fail(503,'手机登录暂未开放');
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'请求格式错误');
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    if (!phonePattern.test(phone)) fail(400,'请输入中国大陆手机号');
    if (!phones.has(phone)) fail(403,'当前手机号不在内测名单');
    const phoneHash = hash(phone);
    if (body.action === 'send') {
      const challenge = id();
      if (await guard('reserve',challenge,phoneHash) !== true) fail(429,'验证码发送已暂停或达到次数上限，请稍后再试');
      // No retry after uncertain vendor outcome. Reservation is deliberately not refunded.
      if (await vendor.send(phone,challenge) !== true) fail(502,'验证码发送未确认，请稍后再试');
      if (await guard('ready',challenge,phoneHash) !== true) fail(503,'验证服务暂不可用');
      return {challenge,expiresIn:300,cooldown:60};
    }
    if (body.action === 'verify') {
      const challenge = body.challenge, code = body.code;
      if (typeof challenge !== 'string' || !uuidPattern.test(challenge) || typeof code !== 'string' || !/^\d{6}$/.test(code)) fail(400,'验证码或验证会话无效');
      if (await guard('attempt',challenge,phoneHash) !== true) fail(429,'验证码已失效或尝试次数过多');
      if (await vendor.verify(phone,challenge,code) !== true) fail(401,'验证码不正确或已失效');
      if (await guard('consume',challenge,phoneHash) !== true) fail(409,'验证码已使用或失效，请重新发送');
      // 32 characters; raw phone is never returned as an identifier.
      const customUid = 'clp_'+phoneHash.slice(0,28);
      return {ticket:await ticket(customUid)};
    }
    fail(400,'不支持的操作');
  };
}
module.exports={makeAuth,SafeError};
