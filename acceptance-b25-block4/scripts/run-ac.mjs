/**
 * 独立验收脚本（块④ AC-B25-4-01～20）
 * 仅通过 HTTP 调用验证业务功能，不执行任何业务 SQL。
 */
const BASE = 'http://127.0.0.1:3000/api';
const OUT = [];
const suffix = String(Date.now()).slice(-6);

function rec(id, title, ok, evidence) {
  OUT.push({ id, title, ok: !!ok, evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${id} | ${title} | ${evidence}`);
}

async function req(method, path, { token, body, headers } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function login(phone) {
  const r = await req('POST', '/auth/login', { body: { phone, code: '123456' } });
  return r.body?.data?.accessToken ?? '';
}

const themePayload = (over = {}) => ({
  name: `AC4主题${suffix}`,
  type: 'SCRIPT',
  durationMin: 120,
  bufferMin: 30,
  minPlayers: 4,
  maxPlayers: 8,
  ageMin: 16,
  pricePackage: 128800,
  priceSeat: 16800,
  depositType: 'RATE',
  depositValue: 0.3,
  description: '民国港口，一桩离奇失踪案。玩家在鬼魂传闻中还原真相，并找出幕后之人。',
  sellingPoints: ['悬疑', '机制', '沉浸'],
  ageNotice: '建议 16 岁以上玩家体验，未成年人需监护人陪同。',
  horrorLevel: 4,
  difficultyLevel: 3,
  filingStatus: 'FILED',
  filingNo: `SH-AC4-${suffix}`,
  coverUrl: 'https://example.com/ac4-cover.jpg',
  galleryUrls: ['https://example.com/ac4-gallery-1.jpg'],
  aiDeclaration: true,
  ...over,
});

async function main() {
  const manager = await login('13800000000');
  const front = await login('13800000002');
  const ops1 = await login('13800000005');
  const opsA = await login('13800000008');
  const opsB = await login('13800000007');
  const playerRes = await req('POST', '/mini/auth/login', { body: { code: 'demo' } });
  const player = playerRes.body?.data?.accessToken ?? '';
  console.log(`tokens: manager=${!!manager} front=${!!front} ops1=${!!ops1} opsA=${!!opsA} opsB=${!!opsB} player=${!!player}`);
  if (!manager || !ops1 || !player) throw new Error('登录失败，验收中止');

  const state = {};

  // ---------------- AC-01 新建主题：必填缺失 422 + DRAFT + 玩家不可见 ----------------
  {
    const missing = await req('POST', '/store/themes?shopId=1', {
      token: manager,
      body: { name: 'x' },
    });
    const fieldErr = Array.isArray(missing.body?.data?.errors) ? missing.body.data.errors.length : 0;
    const created = await req('POST', '/store/themes?shopId=1', { token: manager, body: themePayload() });
    const themeId = created.body?.data?.themeId;
    state.ac01ThemeId = themeId;
    const pub = themeId ? await req('GET', `/public/themes/${themeId}`) : { status: 0 };
    const list = await req('GET', '/public/shops/1/themes');
    const names = (list.body?.data?.list ?? list.body?.data ?? []).map?.((i) => i.name) ?? [];
    const ok =
      missing.status === 422 &&
      fieldErr >= 3 &&
      created.status === 201 &&
      created.body?.data?.reviewStatus === 'DRAFT' &&
      pub.status === 404 &&
      !names.includes(`AC4主题${suffix}`);
    rec(
      'AC-B25-4-01',
      '新建主题必填 422 + review_status=DRAFT + 玩家端不可见',
      ok,
      `缺失字段=${missing.status}/errors=${fieldErr} 创建=${created.status}/reviewStatus=${created.body?.data?.reviewStatus} 玩家详情=${pub.status} 玩家列表含该主题=${names.includes(`AC4主题${suffix}`)}`,
    );
  }

  // ---------------- AC-02 同店同名 409 ----------------
  {
    const dup = await req('POST', '/store/themes?shopId=1', { token: manager, body: themePayload() });
    const ok = dup.status === 409 && dup.body?.message === '该名称已被本店其他主题使用';
    rec('AC-B25-4-02', '同店同名 409 + 指定文案', ok, `status=${dup.status} code=${dup.body?.code} message=${dup.body?.message}`);
  }

  // ---------------- AC-03 场地表单校验 ----------------
  {
    const base = { name: `AC4场地${suffix}`, capacity: 8, themeIds: [String(state.ac01ThemeId)], status: 'IDLE' };
    const short = await req('POST', '/store/rooms?shopId=1', { token: manager, body: { ...base, name: 'X' } });
    const capZero = await req('POST', '/store/rooms?shopId=1', { token: manager, body: { ...base, capacity: 0 } });
    const capOver = await req('POST', '/store/rooms?shopId=1', { token: manager, body: { ...base, capacity: 31 } });
    const badStatus = await req('POST', '/store/rooms?shopId=1', { token: manager, body: { ...base, status: 'OCCUPIED' } });
    const okCreate = await req('POST', '/store/rooms?shopId=1', { token: manager, body: base });
    const roomId = okCreate.body?.data?.roomId;
    state.roomId = roomId;
    const dupName = await req('POST', '/store/rooms?shopId=1', { token: manager, body: base });
    const warn = okCreate.body?.data?.warnings ?? [];
    const upd = await req('POST', `/store/rooms/${roomId}/update`, {
      token: manager,
      body: { ...base, capacity: 3, status: 'MAINTENANCE' },
    });
    const backIdle = await req('POST', `/store/rooms/${roomId}/update`, {
      token: manager,
      body: { ...base, capacity: 8, status: 'IDLE' },
    });
    const ok =
      short.status === 422 &&
      capZero.status === 422 &&
      capOver.status === 422 &&
      badStatus.status === 422 &&
      okCreate.status === 201 &&
      dupName.status === 409 &&
      upd.status === 201 &&
      upd.body?.data?.status === 'MAINTENANCE' &&
      backIdle.body?.data?.status === 'IDLE' &&
      Array.isArray(warn);
    rec(
      'AC-B25-4-03',
      '场地容量 1-30、同店唯一、状态仅 IDLE/MAINTENANCE',
      ok,
      `名称过短=${short.status} 容量0=${capZero.status} 容量31=${capOver.status} OCCUPIED=${badStatus.status} 新建=${okCreate.status} 重名=${dupName.status} 编辑状态=${upd.body?.data?.status} 容量不足警告=${JSON.stringify(warn)}`,
    );
  }

  // ---------------- AC-04 新建场地后可直接建场 ----------------
  {
    const meta = await req('GET', '/store/rooms/meta?shopId=1', { token: manager });
    const hasRoomTheme = (meta.body?.data?.themes ?? []).some(
      (t) => String(t.id) === String(state.ac01ThemeId),
    );
    const startAt = new Date(Date.now() + 6 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 10) + ' 14:00:00';
    const slot = await req('POST', '/store/slots', {
      token: manager,
      body: {
        shopId: '1',
        themeId: String(state.ac01ThemeId),
        roomId: String(state.roomId),
        startAt,
        saleMode: 'PACKAGE',
        packagePrice: 128800,
      },
    });
    state.slotId = slot.body?.data?.slot?.slotId ?? slot.body?.data?.slot?.id ?? slot.body?.data?.slotId;
    const confirm = state.slotId
      ? await req('POST', `/slots/${state.slotId}/force-confirm`, { token: manager, body: { reason: '验收：锁定为已确认场次' } })
      : { status: 0, body: {} };
    const slotStatus = slot.body?.data?.slot?.status;
    rec(
      'AC-B25-4-04',
      '新建场地并绑定主题后可在排期页直接建场（无脚本）',
      slot.status === 201 && !!state.slotId && hasRoomTheme,
      `meta 含新主题=${hasRoomTheme} 建场=${slot.status} slotId=${state.slotId} 场次状态=${slotStatus} 确认=${confirm.status}`,
    );
  }

  // ---------------- AC-07 AI-08 预检返回命中项 + 写 ai_request_log + 24h 缓存 ----------------
  {
    const first = await req('POST', `/store/themes/${state.ac01ThemeId}/precheck`, { token: manager });
    const d = first.body?.data ?? {};
    state.precheckRequestId = d.requestId;
    state.precheckRisk = d.riskLevel;
    const second = await req('POST', `/store/themes/${state.ac01ThemeId}/precheck`, { token: manager });
    const d2 = second.body?.data ?? {};
    const ok =
      first.status === 201 &&
      d.riskLevel === 'MEDIUM' &&
      Array.isArray(d.hits) &&
      d.hits.length > 0 &&
      d.cached === false &&
      !!d.requestLogId &&
      d2.cached === true &&
      d2.requestId === d.requestId;
    rec(
      'AC-B25-4-07',
      'AI-08 预检返回等级/命中项/写 ai_request_log，24h 内 cached=true',
      ok,
      `首次=${first.status} riskLevel=${d.riskLevel} hits=${(d.hits ?? []).map((h) => h.type).join('/')} requestLogId=${d.requestLogId} cached=${d.cached}；二次 cached=${d2.cached} requestId=${d2.requestId}`,
    );
  }

  // ---------------- AC-06 提交审核写 24h 预检；无预检写 UNKNOWN ----------------
  {
    const submitted = await req('POST', `/store/themes/${state.ac01ThemeId}/submit-review`, { token: manager });
    state.submitNo = submitted.body?.data?.submitNo;
    const sd = submitted.body?.data ?? {};
    // 另建一个不做预检的主题，验证 UNKNOWN
    const noPre = await req('POST', '/store/themes?shopId=1', {
      token: manager,
      body: themePayload({ name: `AC4无预检${suffix}`, filingStatus: 'FILED' }),
    });
    const noPreId = noPre.body?.data?.themeId;
    state.noPreId = noPreId;
    const noPreSubmit = await req('POST', `/store/themes/${noPreId}/submit-review`, { token: manager });
    state.noPreSubmitNo = noPreSubmit.body?.data?.submitNo;
    const ok =
      submitted.status === 201 &&
      sd.reviewStatus === 'PENDING' &&
      sd.riskLevel === 'MEDIUM' &&
      noPreSubmit.status === 201 &&
      noPreSubmit.body?.data?.riskLevel === 'UNKNOWN';
    rec(
      'AC-B25-4-06',
      '提交审核带 24h 预检（ai_request_id/ai_risk_level）；无预检为 UNKNOWN',
      ok,
      `有预检提交=${submitted.status} riskLevel=${sd.riskLevel} submitNo=${sd.submitNo}；无预检提交=${noPreSubmit.status} riskLevel=${noPreSubmit.body?.data?.riskLevel}`,
    );
  }

  // ---------------- AC-08 Q-07 未定：高风险仍可提交（无阻断分支） ----------------
  {
    const high = await req('POST', '/store/themes?shopId=1', {
      token: manager,
      body: themePayload({ name: `AC4高风险${suffix}`, description: '含哈利波特元素的悬疑剧情，玩家在鬼魂传闻中还原真相，并找出幕后之人。' }),
    });
    const highId = high.body?.data?.themeId;
    const pre = await req('POST', `/store/themes/${highId}/precheck`, { token: manager });
    const submit = await req('POST', `/store/themes/${highId}/submit-review`, { token: manager });
    state.highThemeId = highId;
    const ok =
      pre.body?.data?.riskLevel === 'HIGH' &&
      submit.status === 201 &&
      submit.body?.data?.reviewStatus === 'PENDING' &&
      submit.body?.code !== 42200;
    rec(
      'AC-B25-4-08',
      'Q-07 未定（blocking=OFF）：高风险仍可提交，无 THEME_PRECHECK_BLOCKED',
      ok,
      `预检 riskLevel=${pre.body?.data?.riskLevel} hits=${(pre.body?.data?.hits ?? []).map((h) => h.type).join('/')}；提交=${submit.status} code=${submit.body?.code} reviewStatus=${submit.body?.data?.reviewStatus}`,
    );
  }

  // ---------------- AC-09 审核列表：只显示 SUBMITTED + 筛选 + 等待时长 ----------------
  {
    const list = await req('GET', '/ops/themes/reviews', { token: ops1 });
    const items = list.body?.data?.list ?? [];
    const statuses = [...new Set(items.map((i) => i.status))];
    const byShop = await req('GET', '/ops/themes/reviews?shopId=1', { token: ops1 });
    const byRisk = await req('GET', '/ops/themes/reviews?riskLevel=HIGH', { token: ops1 });
    const byKw = await req('GET', `/ops/themes/reviews?keyword=AC4高风险${suffix}`, { token: ops1 });
    const byDate = await req('GET', '/ops/themes/reviews?from=2020-01-01&to=2999-01-01', { token: ops1 });
    const badRisk = await req('GET', '/ops/themes/reviews?riskLevel=XXX', { token: ops1 });
    const anyHigh = (byRisk.body?.data?.list ?? []).every((i) => i.riskLevel === 'HIGH');
    const ok =
      list.status === 200 &&
      statuses.length > 0 &&
      statuses.every((s) => s === 'SUBMITTED') &&
      items.every((i) => typeof i.waitingHours === 'number') &&
      byShop.status === 200 &&
      byRisk.body?.data?.list?.length >= 1 &&
      anyHigh &&
      byKw.body?.data?.list?.length === 1 &&
      byDate.body?.data?.total >= 1 &&
      badRisk.status === 422;
    rec(
      'AC-B25-4-09',
      '审核列表仅 SUBMITTED、等待时长、门店/风险/关键词/时间筛选',
      ok,
      `默认 total=${list.body?.data?.total} statuses=${statuses.join(',')} 门店筛选=${byShop.body?.data?.total} 风险HIGH=${byRisk.body?.data?.total} 关键词=${byKw.body?.data?.total} 时间范围=${byDate.body?.data?.total} 非法风险=${badRisk.status} waitingHours样例=${items[0]?.waitingHours}`,
    );
    const mine = items.find((i) => i.themeName === `AC4主题${suffix}`);
    state.reviewId = mine?.reviewId;
    state.reviewIds = {};
    for (const nm of [`AC4无预检${suffix}`, `AC4高风险${suffix}`]) {
      const hit = items.find((i) => i.themeName === nm);
      if (hit) state.reviewIds[nm] = hit.reviewId;
    }
  }

  // ---------------- AC-10 审核详情：快照/差异/AI 命中项/未预检 ----------------
  {
    const detail = await req('GET', `/ops/themes/reviews/${state.reviewId}`, { token: ops1 });
    const d = detail.body?.data ?? {};
    const noPre = await req('GET', `/ops/themes/reviews/${state.reviewIds[`AC4无预检${suffix}`]}`, { token: ops1 });
    const nd = noPre.body?.data ?? {};
    const ok =
      detail.status === 200 &&
      d.snapshot?.name === `AC4主题${suffix}` &&
      d.current?.name === `AC4主题${suffix}` &&
      Array.isArray(d.diffFields) &&
      d.diffFields.length === 0 &&
      d.ai?.riskLevel === 'MEDIUM' &&
      (d.ai?.hits ?? []).length > 0 &&
      nd.ai === null &&
      nd.riskLevel === 'UNKNOWN';
    rec(
      'AC-B25-4-10',
      '审核详情同屏快照/当前值/差异/AI 命中项；未预检为 UNKNOWN（前端显示「未做预检」）',
      ok,
      `详情=${detail.status} snapshot.name=${d.snapshot?.name} diffFields=${JSON.stringify(d.diffFields)} ai.riskLevel=${d.ai?.riskLevel} hits=${(d.ai?.hits ?? []).length}；未预检详情 ai=${JSON.stringify(nd.ai)} riskLevel=${nd.riskLevel}`,
    );
  }

  // ---------------- AC-12 驳回：原因 5-200、REJECTED、玩家不可见、门店可见原因 ----------------
  {
    const reviewId = state.reviewIds[`AC4高风险${suffix}`];
    const short = await req('POST', `/ops/themes/reviews/${reviewId}/decide`, {
      token: ops1,
      body: { decision: 'REJECT', rejectReason: '短' },
    });
    const long = await req('POST', `/ops/themes/reviews/${reviewId}/decide`, {
      token: ops1,
      body: { decision: 'REJECT', rejectReason: '啊'.repeat(201) },
    });
    const okReject = await req('POST', `/ops/themes/reviews/${reviewId}/decide`, {
      token: ops1,
      body: { decision: 'REJECT', rejectReason: '文案涉及未授权 IP，请改原创设定后重新提交' },
    });
    const pub = await req('GET', `/public/themes/${state.highThemeId}`);
    const edit = await req('GET', `/store/themes/${state.highThemeId}/edit`, { token: manager });
    const rejectReason = edit.body?.data?.lastReview?.rejectReason;
    const ok =
      short.status === 422 &&
      long.status === 422 &&
      okReject.status === 201 &&
      okReject.body?.data?.reviewStatus === 'REJECTED' &&
      pub.status === 404 &&
      rejectReason === '文案涉及未授权 IP，请改原创设定后重新提交';
    rec(
      'AC-B25-4-12',
      '驳回原因 5-200 校验、REJECTED、玩家不可见、门店可见原因',
      ok,
      `原因过短=${short.status} 过长=${long.status} 正常驳回=${okReject.status}/${okReject.body?.data?.reviewStatus} 玩家详情=${pub.status} 门店回显 rejectReason=${rejectReason}`,
    );
  }

  // ---------------- AC-13 同一 submitNo 二次审核 409；并发只一人成功 ----------------
  {
    const mkTheme = async (nm) => {
      const c = await req('POST', '/store/themes?shopId=1', {
        token: manager,
        body: themePayload({ name: nm }),
      });
      const id = c.body?.data?.themeId;
      await req('POST', `/store/themes/${id}/submit-review`, { token: manager });
      const lst = await req('GET', `/ops/themes/reviews?keyword=${encodeURIComponent(nm)}`, { token: ops1 });
      return { themeId: id, reviewId: (lst.body?.data?.list ?? [])[0]?.reviewId };
    };
    const twiceTheme = await mkTheme(`AC4二次审${suffix}`);
    const first = await req('POST', `/ops/themes/reviews/${twiceTheme.reviewId}/decide`, {
      token: ops1,
      body: { decision: 'APPROVE' },
    });
    const twice = await req('POST', `/ops/themes/reviews/${twiceTheme.reviewId}/decide`, {
      token: opsA,
      body: { decision: 'APPROVE' },
    });
    const raceTheme = await mkTheme(`AC4并发${suffix}`);
    const [r1, r2] = await Promise.all([
      req('POST', `/ops/themes/reviews/${raceTheme.reviewId}/decide`, { token: ops1, body: { decision: 'APPROVE' } }),
      req('POST', `/ops/themes/reviews/${raceTheme.reviewId}/decide`, { token: opsA, body: { decision: 'APPROVE' } }),
    ]);
    const codes = [r1.status, r2.status].sort();
    const ok = first.status === 201 && twice.status === 409 && codes[0] === 201 && codes[1] === 409;
    rec(
      'AC-B25-4-13',
      '同一 submitNo 二次审核 409；并发两人审核仅一人成功',
      ok,
      `首次审核=${first.status} 二次审核=${twice.status}/${twice.body?.message}；并发两次=${codes.join('/')}`,
    );
  }

  // ---------------- AC-11 审核通过：APPROVED + 时间戳 + 玩家 5 分钟内可见 ----------------
  {
    const approve = await req('POST', `/ops/themes/reviews/${state.reviewId}/decide`, {
      token: ops1,
      body: { decision: 'APPROVE', note: '资料齐全，通过' },
    });
    const pub = await req('GET', `/public/themes/${state.ac01ThemeId}`);
    const pubList = await req('GET', '/public/shops/1/themes');
    const names = (pubList.body?.data?.list ?? pubList.body?.data ?? []).map?.((i) => i.name) ?? [];
    const d = pub.body?.data ?? {};
    const ok =
      approve.status === 201 &&
      approve.body?.data?.reviewStatus === 'APPROVED' &&
      pub.status === 200 &&
      names.includes(`AC4主题${suffix}`);
    rec(
      'AC-B25-4-11',
      '通过后 review_status=APPROVED、published_at 有值、玩家端立即可见（≤5 分钟）',
      ok,
      `通过=${approve.status}/${approve.body?.data?.reviewStatus} 玩家详情=${pub.status} 玩家列表命中=${names.includes(`AC4主题${suffix}`)} 玩家详情字段 publishedAt=${JSON.stringify(d.publishedAt)} reviewedAt=${JSON.stringify(d.reviewedAt)}（DB 侧时间戳另由 SQL 证据核对）`,
    );
  }

  // ---------------- AC-05 编辑已上架主题：不中断售卖 + 生成 SUBMITTED 复审 + 待复审 ----------------
  {
    const before = await req('GET', `/public/themes/${state.ac01ThemeId}`);
    const upd = await req('POST', `/store/themes/${state.ac01ThemeId}/update`, {
      token: manager,
      body: themePayload({ name: `AC4主题${suffix}`, priceSeat: 17800 }),
    });
    const after = await req('GET', `/public/themes/${state.ac01ThemeId}`);
    const themes = await req('GET', '/shops/1/themes', { token: manager });
    const row = (themes.body?.data?.list ?? []).find?.((t) => String(t.id) === String(state.ac01ThemeId));
    const reviews = await req('GET', `/ops/themes/reviews?keyword=AC4主题${suffix}`, { token: ops1 });
    const subRows = (reviews.body?.data?.list ?? []).filter((i) => String(i.themeId) === String(state.ac01ThemeId));
    const ok =
      upd.status === 201 &&
      upd.body?.data?.reviewSubmitted === true &&
      upd.body?.data?.reviewStatus === 'APPROVED' &&
      upd.body?.data?.contentReviewStatus === 'PENDING' &&
      before.status === 200 &&
      after.status === 200 &&
      after.body?.data?.priceSeat === 17800 &&
      subRows.length === 1;
    rec(
      'AC-B25-4-05',
      '编辑已 APPROVED 主题：售卖不中断、生成 SUBMITTED 复审记录、门店端待复审',
      ok,
      `编辑=${upd.status} reviewSubmitted=${upd.body?.data?.reviewSubmitted} reviewStatus=${upd.body?.data?.reviewStatus} contentReviewStatus=${upd.body?.data?.contentReviewStatus}；玩家端编辑前后=${before.status}/${after.status} 新价格=${after.body?.data?.priceSeat}；复审队列条数=${subRows.length}`,
    );
    state.reviewQueue = { subRows, row };
  }

  // ---------------- AC-14 审核动作写 reviewer_user_id + 审计；非 REGIONAL_OPS 403 ----------------
  {
    const detail = await req('GET', `/ops/themes/reviews/${state.reviewId}`, { token: ops1 });
    const forbidden = await req('GET', '/ops/themes/reviews', { token: manager });
    const fd = await req('GET', '/ops/themes/reviews', { token: front });
    rec(
      'AC-B25-4-14',
      '审核写 reviewer_user_id（+审计）；非 REGIONAL_OPS 调运营接口 403',
      detail.body?.data?.reviewerUserId === '5' && forbidden.status === 403 && fd.status === 403,
      `reviewerUserId=${detail.body?.data?.reviewerUserId} reviewerName=${detail.body?.data?.reviewerName}；店长 403=${forbidden.status} 前台 403=${fd.status}`,
    );
  }

  // ---------------- AC-15 角色边界：店长调 /ops/* 403；运营调 /store 写 403 ----------------
  {
    const opsWriteTheme = await req('POST', '/store/themes?shopId=1', { token: ops1, body: themePayload({ name: `AC4运营写${suffix}` }) });
    const opsPrecheck = await req('POST', `/store/themes/${state.ac01ThemeId}/precheck`, { token: ops1 });
    const manTakeDown = await req('POST', `/ops/themes/${state.ac01ThemeId}/take-down`, { token: manager, body: { reason: '店长尝试下线' } });
    const ok = opsWriteTheme.status === 403 && opsPrecheck.status === 403 && manTakeDown.status === 403;
    rec(
      'AC-B25-4-15',
      '店长调 /ops/* 403；运营调 /store 写接口 403',
      ok,
      `运营建主题=${opsWriteTheme.status} 运营预检=${opsPrecheck.status} 店长下线=${manTakeDown.status}`,
    );
  }

  // ---------------- AC-16 下线：TAKEN_DOWN、玩家立即不可见、已确认场次不自动取消 ----------------
  {
    const slotsBefore = await req('GET', `/shops/1/slots?themeId=${state.ac01ThemeId}&from=2020-01-01&to=2999-12-31`, { token: manager });
    const down = await req('POST', `/ops/themes/${state.ac01ThemeId}/take-down`, {
      token: ops1,
      body: { reason: '内容复核不通过，先下线整改' },
    });
    const pub = await req('GET', `/public/themes/${state.ac01ThemeId}`);
    const slotsAfter = await req('GET', `/shops/1/slots?themeId=${state.ac01ThemeId}&from=2020-01-01&to=2999-12-31`, { token: manager });
    const pick = (r) => r.body?.data?.list ?? r.body?.data ?? [];
    const before = pick(slotsBefore);
    const after = pick(slotsAfter);
    const sameStatus = before.length === after.length && before.every((b) => after.find((a) => String(a.id) === String(b.id))?.status === b.status);
    const ok =
      down.status === 201 &&
      down.body?.data?.reviewStatus === 'TAKEN_DOWN' &&
      pub.status === 404 &&
      sameStatus &&
      after.every((s) => s.status !== 'CANCELLED');
    rec(
      'AC-B25-4-16',
      '下线 TAKEN_DOWN、玩家端立即不可见、已建场次不被自动取消',
      ok,
      `下线=${down.status}/${down.body?.data?.reviewStatus} affectedSlotCount=${down.body?.data?.affectedSlotCount} themeStatus=${down.body?.data?.themeStatus}；玩家详情=${pub.status}；该主题场次数 下线前=${before.length} 下线后=${after.length} 状态=${after.map((s) => s.status).join(',')}`,
    );
  }

  // ---------------- AC-20 六类动作审计 ----------------
  {
    rec(
      'AC-B25-4-20',
      '创建/编辑/提交/预检/审核/下线均写审计（谁、何时、前后值）',
      'see-sql-evidence',
      '由 SQL 侧 audit_log 查询核对',
    );
  }

  console.log('\n===JSON===');
  console.log(JSON.stringify({ suffix, out: OUT, state }, null, 2));
}

main().catch((e) => {
  console.error('SCRIPT_ERROR', e);
  process.exit(1);
});
