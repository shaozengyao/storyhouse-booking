/** P1-1 修复回归：软删读取过滤 + 重复保存不产生重复有效行（运行时账号 sh_app） */
const API = 'http://127.0.0.1:3000/api';
const suffix = String(Date.now()).slice(-6);
const out = [];
const rec = (id, ok, ev) => { out.push({ id, ok, ev }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${id} | ${ev}`); };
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
const ops = await login('13800000005');
const themeName = `回归主题${suffix}`;
const payload = (over = {}) => ({
  name: themeName, type: 'SCRIPT', durationMin: 120, bufferMin: 30, minPlayers: 4, maxPlayers: 8,
  ageMin: 16, pricePackage: 128800, priceSeat: 16800, depositType: 'RATE', depositValue: 0.3,
  description: '软删回归用主题：二十字以上简介，用于验证封面替换后只读到有效素材。',
  sellingPoints: ['悬疑'], ageNotice: '建议 16 岁以上。', horrorLevel: 3, difficultyLevel: 3,
  filingStatus: 'FILED', filingNo: `SH-RG-${suffix}`,
  coverUrl: 'https://example.com/cover-A.jpg', galleryUrls: ['https://example.com/gallery-A1.jpg'],
  aiDeclaration: true, ...over,
});

// R1 建主题（封面 A + 图集 A1）
const created = await req('POST', '/store/themes?shopId=1', { token: manager, body: payload() });
const themeId = created.body?.data?.themeId;
const edit1 = await req('GET', `/store/themes/${themeId}/edit`, { token: manager });

// R2 三次保存替换封面/图集
const saves = [];
saves.push(await req('POST', `/store/themes/${themeId}/update`, { token: manager, body: payload({ coverUrl: 'https://example.com/cover-B.jpg', galleryUrls: [] }) }));
saves.push(await req('POST', `/store/themes/${themeId}/update`, { token: manager, body: payload({ coverUrl: 'https://example.com/cover-B.jpg', galleryUrls: [] }) }));
saves.push(await req('POST', `/store/themes/${themeId}/update`, { token: manager, body: payload({ coverUrl: 'https://example.com/cover-C.jpg', galleryUrls: ['https://example.com/gallery-C1.jpg'] }) }));
const edit2 = await req('GET', `/store/themes/${themeId}/edit`, { token: manager });
const storeList = await req('GET', '/shops/1/themes', { token: manager });
const listRow = ((storeList.body?.data?.list ?? storeList.body?.data) || []).find((t) => String(t.id) === String(themeId));
rec(
  'R1/R2 主题重复保存：封面/图集只读到最后一次有效值',
  created.status === 201 && saves.every((s) => s.status === 201) &&
    edit1.body?.data?.coverUrl === 'https://example.com/cover-A.jpg' &&
    edit2.body?.data?.coverUrl === 'https://example.com/cover-C.jpg' &&
    JSON.stringify(edit2.body?.data?.galleryUrls) === JSON.stringify(['https://example.com/gallery-C1.jpg']) &&
    listRow?.coverUrl === 'https://example.com/cover-C.jpg',
  `创建=${created.status} 三次保存=${saves.map((s) => s.status).join('/')} 首次封面=${edit1.body?.data?.coverUrl} 最终封面=${edit2.body?.data?.coverUrl} 最终图集=${JSON.stringify(edit2.body?.data?.galleryUrls)} 门店列表封面=${listRow?.coverUrl}`,
);

// R3 玩家端（需 APPROVED）：只返回有效素材
await req('POST', `/store/themes/${themeId}/precheck`, { token: manager });
await req('POST', `/store/themes/${themeId}/submit-review`, { token: manager });
const lst = await req('GET', `/ops/themes/reviews?keyword=${encodeURIComponent(themeName)}`, { token: ops });
const reviewId = lst.body?.data?.list?.[0]?.reviewId;
const approve = await req('POST', `/ops/themes/reviews/${reviewId}/decide`, { token: ops, body: { decision: 'APPROVE' } });
const pub = await req('GET', `/public/themes/${themeId}`);
const assets = pub.body?.data?.assets ?? [];
const covers = assets.filter((a) => (a.assetType ?? a.asset_type) === 'COVER');
rec(
  'R3 玩家端主题详情只返回有效素材',
  approve.status === 201 && pub.status === 200 && covers.length === 1 && covers[0].url === 'https://example.com/cover-C.jpg' && assets.length === 2,
  `审核=${approve.status} 玩家详情=${pub.status} 素材=${JSON.stringify(assets)}`,
);

// R4 场地：绑定主题替换 + 列表过滤 + 建场校验
const t2 = await req('POST', '/store/themes?shopId=1', { token: manager, body: payload({ name: `回归主题B${suffix}` }) });
const t2Id = t2.body?.data?.themeId;
await req('POST', `/store/themes/${t2Id}/precheck`, { token: manager });
await req('POST', `/store/themes/${t2Id}/submit-review`, { token: manager });
const lst2 = await req('GET', `/ops/themes/reviews?keyword=${encodeURIComponent(`回归主题B${suffix}`)}`, { token: ops });
await req('POST', `/ops/themes/reviews/${lst2.body?.data?.list?.[0]?.reviewId}/decide`, { token: ops, body: { decision: 'APPROVE' } });

const roomBody = (themeIds, over = {}) => ({ name: `回归厅${suffix}`, capacity: 8, themeIds, status: 'IDLE', ...over });
const room = await req('POST', '/store/rooms?shopId=1', { token: manager, body: roomBody([String(themeId)]) });
const roomId = room.body?.data?.roomId;
const rooms1 = await req('GET', '/shops/1/rooms', { token: manager });
const row1 = (rooms1.body?.data ?? []).find((r) => String(r.id) === String(roomId));
const upd = await req('POST', `/store/rooms/${roomId}/update`, { token: manager, body: roomBody([String(t2Id)]) });
const rooms2 = await req('GET', '/shops/1/rooms', { token: manager });
const row2 = (rooms2.body?.data ?? []).find((r) => String(r.id) === String(roomId));
const startAt = new Date(Date.now() + 11 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 10) + ' 16:00:00';
const slotOld = await req('POST', '/store/slots', { token: manager, body: { shopId: '1', themeId: String(themeId), roomId: String(roomId), startAt, saleMode: 'PACKAGE', packagePrice: 128800 } });
const slotNew = await req('POST', '/store/slots', { token: manager, body: { shopId: '1', themeId: String(t2Id), roomId: String(roomId), startAt, saleMode: 'PACKAGE', packagePrice: 128800 } });
rec(
  'R4 场地主题替换：列表只显示有效绑定，旧主题不可再建场',
  room.status === 201 && upd.status === 201 &&
    JSON.stringify(row1?.themeIds) === JSON.stringify([String(themeId)]) &&
    JSON.stringify(row2?.themeIds) === JSON.stringify([String(t2Id)]) &&
    slotOld.status === 422 && slotNew.status === 201,
  `建场地=${room.status} 初始绑定=${JSON.stringify(row1?.themeIds)} 改绑=${upd.status} 改绑后=${JSON.stringify(row2?.themeIds)} 旧主题建场=${slotOld.status}/${slotOld.body?.message} 新主题建场=${slotNew.status}`,
);

// R5 重复保存场地（同主题、反复改容量）不应产生重复有效行
for (const cap of [6, 7, 8]) {
  await req('POST', `/store/rooms/${roomId}/update`, { token: manager, body: roomBody([String(t2Id)], { capacity: cap }) });
}
const rooms3 = await req('GET', '/shops/1/rooms', { token: manager });
const row3 = (rooms3.body?.data ?? []).find((r) => String(r.id) === String(roomId));
rec(
  'R5 场地重复保存：绑定关系不重复、容量以最后一次为准',
  row3?.capacity === 8 && JSON.stringify(row3?.themeIds) === JSON.stringify([String(t2Id)]),
  `最终容量=${row3?.capacity} 绑定=${JSON.stringify(row3?.themeIds)}`,
);

console.log(JSON.stringify({ themeId, themeB: t2Id, roomId, suffix }));
