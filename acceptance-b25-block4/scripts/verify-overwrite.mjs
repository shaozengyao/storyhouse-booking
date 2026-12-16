const API = 'http://127.0.0.1:3000/api';
async function req(method, path, { token, body } = {}) {
  const r = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { status: r.status, body: j };
}
const login = async (p) => (await req('POST', '/auth/login', { body: { phone: p, code: '123456' } })).body?.data?.accessToken;
const manager = await login('13800000000');
const opsApprove = await login('13800000008'); // user_account 8
const opsTakeDown = await login('13800000005'); // user_account 5
const name = `覆写验证${String(Date.now()).slice(-6)}`;
const c = await req('POST', '/store/themes?shopId=1', {
  token: manager,
  body: {
    name, type: 'SCRIPT', durationMin: 120, minPlayers: 4, maxPlayers: 8,
    pricePackage: 128800, priceSeat: 16800,
    description: '用于验证下线是否覆盖原审核人留痕的临时主题，简介满足二十字以上。',
    coverUrl: 'https://e.com/c.jpg', aiDeclaration: true,
  },
});
const themeId = c.body?.data?.themeId;
const sub = await req('POST', `/store/themes/${themeId}/submit-review`, { token: manager });
const list = await req('GET', `/ops/themes/reviews?keyword=${encodeURIComponent(name)}`, { token: opsTakeDown });
const reviewId = list.body?.data?.list?.[0]?.reviewId;
const approve = await req('POST', `/ops/themes/reviews/${reviewId}/decide`, { token: opsApprove, body: { decision: 'APPROVE' } });
const detail1 = await req('GET', `/ops/themes/reviews/${reviewId}`, { token: opsTakeDown });
const down = await req('POST', `/ops/themes/${themeId}/take-down`, { token: opsTakeDown, body: { reason: '验证下线留痕覆盖行为' } });
const detail2 = await req('GET', `/ops/themes/reviews/${reviewId}`, { token: opsTakeDown });
console.log(JSON.stringify({
  themeId, reviewId,
  create: c.status, submit: sub.status, approve: approve.status, takeDown: down.status,
  reviewerAfterApprove: detail1.body?.data?.reviewerUserId,
  reviewerAfterTakeDown: detail2.body?.data?.reviewerUserId,
  reviewerNameAfterTakeDown: detail2.body?.data?.reviewerName,
}, null, 2));
