#!/usr/bin/env node
/**
 * B1-5 开店数据代录：4 张标准收集表校验与受控写入。
 *
 * 用法：
 *   npm run onboarding:dry-run -- --dir deploy/onboarding/templates --shop-id 1
 *   npm run onboarding:import  -- --dir <目录> --shop-id 1 --operator 张三 --reviewer 李四
 *
 * 约束：
 *   - 只接受本目录 templates 的 4 张标准表，不解析门店原始表；
 *   - --dry-run 只校验并输出差异报告，不写库；
 *   - 正式写入要求 operator 与 reviewer 不同（双人复核），整体一个事务，失败回滚；
 *   - 每条写入记录写 audit_log（action = ONBOARDING_IMPORT）。
 *   - 不做代客下单、改价、线下收款、订单代建（B2-7 待拍板）。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import mysql from 'mysql2/promise';

const REQUIRED_HEADERS = {
  '1-shop.csv': ['name', 'city', 'address', 'phone', 'business_open_time', 'business_close_time'],
  '2-rooms.csv': ['name', 'capacity', 'status', 'theme_names'],
  '3-themes.csv': [
    'name',
    'type',
    'duration_min',
    'buffer_min',
    'min_players',
    'max_players',
    'price_package_yuan',
    'price_seat_yuan',
    'deposit_value',
    'selling_points',
  ],
  '4-staff.csv': ['name', 'phone', 'employment_type', 'skills', 'theme_names'],
};

const THEME_TYPES = ['SCRIPT', 'ESCAPE', 'NPC_HALL'];
const ROOM_STATUS = ['IDLE', 'MAINTENANCE'];
const SKILLS = ['DM', 'NPC', 'CONTROL', 'MAKEUP'];
const EMPLOYMENT_TYPES = ['FULL', 'PART'];
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_PATTERN = /^1\d{10}$|^0\d{2,3}-?\d{7,8}$/;

function parseArgs(argv) {
  const args = { dir: 'deploy/onboarding/templates', dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token.startsWith('--')) {
      args[token.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = argv[index + 1];
      index += 1;
    }
  }
  return args;
}

/** 最小 CSV 解析：支持引号包裹、双引号转义、CRLF */
function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quoted) {
      if (char === '"' && content[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim() !== ''));
}

function readSheet(dir, file) {
  const fullPath = path.join(dir, file);
  if (!fs.existsSync(fullPath)) {
    return { file, error: `缺少文件 ${file}` };
  }
  const content = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
  const [header, ...body] = parseCsv(content);
  if (!header) {
    return { file, error: `${file} 为空` };
  }
  const headers = header.map((cell) => cell.trim());
  const missing = REQUIRED_HEADERS[file].filter((name) => !headers.includes(name));
  if (missing.length) {
    return { file, error: `${file} 缺少表头：${missing.join('、')}` };
  }
  return {
    file,
    rows: body.map((cells, index) => {
      const record = { __line: index + 2 };
      headers.forEach((name, position) => {
        record[name] = (cells[position] ?? '').trim();
      });
      return record;
    }),
  };
}

function addError(errors, file, line, message) {
  errors.push(`${file}${line ? ` 第 ${line} 行` : ''}：${message}`);
}

async function loadDatabaseState(connection, shopId) {
  const [themes] = await connection.query('SELECT id, name FROM theme WHERE shop_id = ?', [shopId]);
  const [rooms] = await connection.query('SELECT id, name FROM room WHERE shop_id = ?', [shopId]);
  const [staff] = await connection.query(
    'SELECT id, name, phone FROM staff WHERE home_shop_id = ?',
    [shopId],
  );
  return {
    themeIds: new Map(themes.map((row) => [row.name, Number(row.id)])),
    roomIds: new Map(rooms.map((row) => [row.name, Number(row.id)])),
    staffPhones: new Set(staff.map((row) => row.phone).filter(Boolean)),
  };
}

function validate(sheets, state, shops) {
  const errors = [];
  const warnings = [];
  const shop = shops.rows[0];
  if (shops.rows.length !== 1) {
    addError(errors, '1-shop.csv', 0, `应且仅应有 1 行门店信息，实际 ${shops.rows.length} 行`);
  }
  if (shop) {
    for (const field of REQUIRED_HEADERS['1-shop.csv']) {
      if (!shop[field]) {
        addError(errors, '1-shop.csv', shop.__line, `${field} 必填`);
      }
    }
    if (shop.phone && !PHONE_PATTERN.test(shop.phone)) {
      addError(errors, '1-shop.csv', shop.__line, 'phone 格式不正确');
    }
    for (const field of ['business_open_time', 'business_close_time']) {
      if (shop[field] && !TIME_PATTERN.test(shop[field])) {
        addError(errors, '1-shop.csv', shop.__line, `${field} 应为 HH:mm`);
      }
    }
    if (
      shop.business_open_time &&
      shop.business_close_time &&
      shop.business_open_time >= shop.business_close_time
    ) {
      addError(errors, '1-shop.csv', shop.__line, '营业开始时间需早于结束时间');
    }
  }

  const themeNames = new Set(state.themeIds.keys());
  for (const row of sheets.themes.rows) {
    if (!row.name) {
      addError(errors, '3-themes.csv', row.__line, 'name 必填');
      continue;
    }
    if (themeNames.has(row.name)) {
      addError(errors, '3-themes.csv', row.__line, `主题重名：${row.name}`);
    }
    themeNames.add(row.name);
    if (!THEME_TYPES.includes(row.type)) {
      addError(errors, '3-themes.csv', row.__line, `type 仅支持 ${THEME_TYPES.join('/')}`);
    }
    const duration = Number(row.duration_min);
    const minPlayers = Number(row.min_players);
    const maxPlayers = Number(row.max_players);
    if (!Number.isInteger(duration) || duration <= 0) {
      addError(errors, '3-themes.csv', row.__line, 'duration_min 需为正整数');
    }
    if (!Number.isInteger(minPlayers) || !Number.isInteger(maxPlayers) || minPlayers <= 0) {
      addError(errors, '3-themes.csv', row.__line, 'min_players / max_players 需为正整数');
    } else if (minPlayers > maxPlayers) {
      addError(errors, '3-themes.csv', row.__line, 'min_players 不能大于 max_players');
    }
    if (!row.price_package_yuan || Number(row.price_package_yuan) < 0) {
      addError(errors, '3-themes.csv', row.__line, 'price_package_yuan 必填且不小于 0');
    }
    if (!row.price_seat_yuan || Number(row.price_seat_yuan) < 0) {
      addError(errors, '3-themes.csv', row.__line, 'price_seat_yuan 必填且不小于 0');
    }
    if (!row.selling_points) {
      warnings.push(`3-themes.csv 第 ${row.__line} 行：selling_points 为空，小程序主题卡会缺少卖点`);
    }
    if (Number(row.price_package_yuan) > 0 && Number(row.price_seat_yuan) > 0) {
      const perSeat = Number(row.price_package_yuan) / Math.max(1, maxPlayers);
      if (Number(row.price_seat_yuan) > perSeat * 1.5) {
        warnings.push(
          `3-themes.csv 第 ${row.__line} 行：人均价高于包场均摊 50%，请确认报价口径`,
        );
      }
    }
  }

  const roomNames = new Set(state.roomIds.keys());
  for (const row of sheets.rooms.rows) {
    if (!row.name) {
      addError(errors, '2-rooms.csv', row.__line, 'name 必填');
      continue;
    }
    if (roomNames.has(row.name)) {
      addError(errors, '2-rooms.csv', row.__line, `场地重名：${row.name}`);
    }
    roomNames.add(row.name);
    const capacity = Number(row.capacity);
    if (!Number.isInteger(capacity) || capacity <= 0) {
      addError(errors, '2-rooms.csv', row.__line, 'capacity 需为正整数');
    }
    if (row.status && !ROOM_STATUS.includes(row.status)) {
      addError(errors, '2-rooms.csv', row.__line, `status 仅支持 ${ROOM_STATUS.join('/')}`);
    }
    const mappedThemes = row.theme_names ? row.theme_names.split('|').map((item) => item.trim()) : [];
    if (!mappedThemes.length) {
      addError(errors, '2-rooms.csv', row.__line, 'theme_names 必填（多个用 | 分隔）');
    }
    for (const themeName of mappedThemes) {
      if (!themeNames.has(themeName)) {
        addError(errors, '2-rooms.csv', row.__line, `场地承载的主题不存在：${themeName}`);
      }
    }
  }

  const staffPhones = new Set(state.staffPhones);
  for (const row of sheets.staff.rows) {
    if (!row.name) {
      addError(errors, '4-staff.csv', row.__line, 'name 必填');
    }
    if (!row.phone) {
      addError(errors, '4-staff.csv', row.__line, 'phone 必填');
    } else if (!PHONE_PATTERN.test(row.phone)) {
      addError(errors, '4-staff.csv', row.__line, 'phone 格式不正确');
    } else if (staffPhones.has(row.phone)) {
      addError(errors, '4-staff.csv', row.__line, `手机号重复：${row.phone}`);
    } else {
      staffPhones.add(row.phone);
    }
    if (!EMPLOYMENT_TYPES.includes(row.employment_type)) {
      addError(errors, '4-staff.csv', row.__line, `employment_type 仅支持 ${EMPLOYMENT_TYPES.join('/')}`);
    }
    const skills = row.skills ? row.skills.split('|').map((item) => item.trim()) : [];
    if (!skills.length) {
      addError(errors, '4-staff.csv', row.__line, 'skills 必填（多个用 | 分隔）');
    }
    for (const skill of skills) {
      if (!SKILLS.includes(skill)) {
        addError(errors, '4-staff.csv', row.__line, `技能不匹配：${skill}（可选 ${SKILLS.join('/')}）`);
      }
    }
    const themeList = row.theme_names ? row.theme_names.split('|').map((item) => item.trim()) : [];
    for (const themeName of themeList) {
      if (!themeNames.has(themeName)) {
        addError(errors, '4-staff.csv', row.__line, `技能关联的主题不存在：${themeName}`);
      }
    }
  }

  // 每个主题至少一名 DM，否则开不了场（技能不匹配的第二种表现）
  const dmThemes = new Set();
  let hasGeneralDm = false;
  for (const row of sheets.staff.rows) {
    const skills = row.skills ? row.skills.split('|').map((item) => item.trim()) : [];
    if (!skills.includes('DM')) {
      continue;
    }
    const themeList = row.theme_names ? row.theme_names.split('|').map((item) => item.trim()) : [];
    if (!themeList.length) {
      hasGeneralDm = true;
    }
    themeList.forEach((themeName) => dmThemes.add(themeName));
  }
  for (const row of sheets.themes.rows) {
    if (row.name && !hasGeneralDm && !dmThemes.has(row.name)) {
      addError(errors, '4-staff.csv', 0, `主题「${row.name}」没有可排班的 DM`);
    }
  }

  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], shop };
}

async function writeAll(connection, shopId, sheets, context) {
  const { operator, reviewer } = context;
  await connection.beginTransaction();
  try {
    const shop = sheets['1-shop.csv'].rows[0];
    if (shop) {
      await connection.execute(
        `UPDATE shop SET name = ?, city = ?, address = ?, phone = ?,
                business_open_time = ?, business_close_time = ?, updated_at = NOW()
          WHERE id = ?`,
        [
          shop.name,
          shop.city,
          shop.address,
          shop.phone,
          shop.business_open_time,
          shop.business_close_time,
          shopId,
        ],
      );
      await audit(connection, shopId, 'shop', shopId, { table: '1-shop.csv', operator, reviewer });
    }

    const themeIds = new Map();
    for (const row of sheets['3-themes.csv'].rows) {
      const [result] = await connection.execute(
        `INSERT INTO theme
           (shop_id, name, type, duration_min, buffer_min, min_players, max_players,
            price_package, price_seat, deposit_type, deposit_value, selling_points, description,
            review_status, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RATE', ?, ?, ?, 'DRAFT', 'ACTIVE')`,
        [
          shopId,
          row.name,
          row.type,
          Number(row.duration_min),
          Number(row.buffer_min || 30),
          Number(row.min_players),
          Number(row.max_players),
          Math.round(Number(row.price_package_yuan) * 100),
          Math.round(Number(row.price_seat_yuan) * 100),
          Number(row.deposit_value || 0.3),
          row.selling_points || null,
          row.selling_points || row.name,
        ],
      );
      themeIds.set(row.name, Number(result.insertId));
      await audit(connection, shopId, 'theme', Number(result.insertId), {
        table: '3-themes.csv',
        name: row.name,
        operator,
        reviewer,
      });
    }

    for (const row of sheets['2-rooms.csv'].rows) {
      const [result] = await connection.execute(
        `INSERT INTO room (shop_id, name, capacity, status, note)
         VALUES (?, ?, ?, ?, ?)`,
        [shopId, row.name, Number(row.capacity), row.status || 'IDLE', `代录 ${operator}`],
      );
      const roomId = Number(result.insertId);
      await audit(connection, shopId, 'room', roomId, {
        table: '2-rooms.csv',
        name: row.name,
        operator,
        reviewer,
      });
      for (const themeName of (row.theme_names || '').split('|').map((item) => item.trim()).filter(Boolean)) {
        let themeId = themeIds.get(themeName);
        if (!themeId) {
          const [existing] = await connection.query(
            'SELECT id FROM theme WHERE shop_id = ? AND name = ? LIMIT 1',
            [shopId, themeName],
          );
          themeId = Number(existing[0]?.id ?? 0);
        }
        if (themeId) {
          await connection.execute(
            'INSERT IGNORE INTO room_theme (room_id, theme_id) VALUES (?, ?)',
            [roomId, themeId],
          );
        }
      }
    }

    for (const row of sheets['4-staff.csv'].rows) {
      const [result] = await connection.execute(
        `INSERT INTO staff (home_shop_id, name, phone, employment_type, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [shopId, row.name, row.phone, row.employment_type],
      );
      const staffId = Number(result.insertId);
      await connection.execute('INSERT IGNORE INTO staff_shop (staff_id, shop_id) VALUES (?, ?)', [
        staffId,
        shopId,
      ]);
      const themeList = (row.theme_names || '').split('|').map((item) => item.trim()).filter(Boolean);
      for (const skill of (row.skills || '').split('|').map((item) => item.trim()).filter(Boolean)) {
        if (!themeList.length) {
          await connection.execute(
            'INSERT INTO staff_skill (staff_id, theme_id, role_type) VALUES (?, NULL, ?)',
            [staffId, skill],
          );
        }
        for (const themeName of themeList) {
          let themeId = themeIds.get(themeName);
          if (!themeId) {
            const [existing] = await connection.query(
              'SELECT id FROM theme WHERE shop_id = ? AND name = ? LIMIT 1',
              [shopId, themeName],
            );
            themeId = Number(existing[0]?.id ?? 0);
          }
          if (themeId) {
            await connection.execute(
              'INSERT INTO staff_skill (staff_id, theme_id, role_type) VALUES (?, ?, ?)',
              [staffId, themeId, skill],
            );
          }
        }
      }
      await audit(connection, shopId, 'staff', staffId, {
        table: '4-staff.csv',
        name: row.name,
        operator,
        reviewer,
      });
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function audit(connection, shopId, objectType, objectId, payload) {
  await connection.execute(
    `INSERT INTO audit_log
       (shop_id, actor_role, app_source, action, object_type, object_id, reason, after_data)
     VALUES (?, 'OPS', 'OPS', 'ONBOARDING_IMPORT', ?, ?, ?, ?)`,
    [
      shopId,
      objectType,
      objectId,
      `代录导入 operator=${payload.operator} reviewer=${payload.reviewer}`,
      JSON.stringify({ ...payload, shopId }),
    ],
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const shopId = Number(args.shopId);
  if (!Number.isInteger(shopId) || shopId <= 0) {
    console.error('缺少 --shop-id（目标门店 ID）');
    process.exit(2);
  }
  if (!args.dryRun && (!args.operator || !args.reviewer)) {
    console.error('正式写入需要 --operator 与 --reviewer（双人复核）');
    process.exit(2);
  }
  if (!args.dryRun && args.operator === args.reviewer) {
    console.error('--operator 与 --reviewer 不能是同一人');
    process.exit(2);
  }

  const loaded = Object.keys(REQUIRED_HEADERS).map((file) => ({ file, ...readSheet(args.dir, file) }));
  const sheetErrors = loaded.filter((sheet) => sheet.error).map((sheet) => sheet.error);
  if (sheetErrors.length) {
    sheetErrors.forEach((message) => console.error(`✗ ${message}`));
    process.exit(1);
  }
  const sheets = {
    '1-shop.csv': loaded.find((sheet) => sheet.file === '1-shop.csv'),
    '2-rooms.csv': loaded.find((sheet) => sheet.file === '2-rooms.csv'),
    '3-themes.csv': loaded.find((sheet) => sheet.file === '3-themes.csv'),
    '4-staff.csv': loaded.find((sheet) => sheet.file === '4-staff.csv'),
  };

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USERNAME ?? 'storyhouse',
    password: process.env.DB_PASSWORD ?? 'storyhouse',
    database: process.env.DB_NAME ?? 'storyhouse',
    multipleStatements: false,
  });

  try {
    const [shopRows] = await connection.query('SELECT id, name FROM shop WHERE id = ?', [shopId]);
    if (!shopRows.length) {
      console.error(`✗ 门店 ${shopId} 不存在`);
      process.exit(1);
    }
    const state = await loadDatabaseState(connection, shopId);
    const { errors, warnings, shop } = validate(
      { themes: sheets['3-themes.csv'], rooms: sheets['2-rooms.csv'], staff: sheets['4-staff.csv'] },
      state,
      sheets['1-shop.csv'],
    );

    console.log('收集表行数：');
    for (const [file, sheet] of Object.entries(sheets)) {
      console.log(`  ${file}: ${sheet.rows.length} 行`);
    }
    console.log(`目标门店：${shopRows[0].name}（#${shopId}）`);
    if (shop) {
      console.log(`表内门店：${shop.name}`);
    }
    warnings.forEach((message) => console.log(`! ${message}`));
    errors.forEach((message) => console.error(`✗ ${message}`));

    if (errors.length) {
      console.error(`校验未通过：${errors.length} 个问题，未写入数据库`);
      process.exit(1);
    }
    if (args.dryRun) {
      console.log('DRY-RUN 通过：未写入数据库（去掉 --dry-run 并补 --operator/--reviewer 才写入）');
      return;
    }

    await writeAll(connection, shopId, sheets, {
      operator: args.operator,
      reviewer: args.reviewer,
    });
    console.log('写入完成：事务已提交，审计已记录（action=ONBOARDING_IMPORT）');
    console.log('下一步：门店端提交主题审核 → 运营端 /ops/themes/reviews 审核通过（脚本 theme-review-approve.sql 已停用）');
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error(`执行失败：${error.message}`);
  process.exit(1);
});
