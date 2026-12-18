/* eslint-disable no-console */
import 'dotenv/config';
import { hash } from 'bcryptjs';
import mysql from 'mysql2/promise';
import { assertDemoSeedEnvironment, assertNoRealData } from './seed-guard';

/**
 * 最小种子数据（可重复执行）：
 * - 门店/账号/主题/场地/人员/检查模板为基础配置，固定 ID 幂等写入；
 * - 演示内容包（3 主题 / 12 标签 / 18 角色 / 28 服装 / 15 素材 / 49 场排期 / 7 加购）固定 ID 覆盖，
 *   图片统一走公开媒体路由 `${ASSET_BASE}/...`（单份托管，前端不复制）；
 * - 演示场次统一打 note='__seed__' 标记，重跑时先清理再生成，避免污染真实数据。
 */

const SEED_MARK = '__seed__';
const ASSET_BASE = (process.env.ASSET_BASE ?? 'http://localhost:3000/api/media/sh-demo').replace(
  /\/+$/,
  '',
);

/** 演示图片 URL：数据库只存绝对 URL，换域名不换路径（目录结构对齐 demo-assets/manifest.json） */
function mediaUrl(path: string): string {
  return `${ASSET_BASE}/${path}`;
}

interface DemoTheme {
  id: number;
  name: string;
  type: 'SCRIPT' | 'ESCAPE' | 'NPC_HALL';
  duration: number;
  buffer: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  seatPrice: number;
  packagePrice: number;
  horrorLevel: number;
  difficultyLevel: number;
  filingNo: string;
  sellingPoints: string;
  tags: string[];
  ageNotice: string;
  description: string;
}

/** 主题内容包（规格 §2–§4）：description 固定四段，前端按 pre-line 渲染 */
const DEMO_THEMES: DemoTheme[] = [
  {
    id: 1,
    name: '雾港谜案',
    type: 'SCRIPT',
    duration: 120,
    buffer: 30,
    minPlayers: 4,
    maxPlayers: 8,
    ageMin: 16,
    seatPrice: 16800,
    packagePrice: 128800,
    horrorLevel: 4,
    difficultyLevel: 3,
    filingNo: '沪演备字〔2026〕第 0417 号',
    sellingPoints: '雾夜封港，一桩失踪案|两小时翻一桩旧案|三方对质，人人有秘密',
    tags: ['悬疑', '阵营', '机制', '民国'],
    ageNotice:
      '本主题含悬疑推理、惊悚与突发惊吓桥段，场景会关灯并出现枪声，B2 货舱为密闭空间；建议 16 岁以上玩家体验，未成年人需监护人陪同，胆小者慎入。',
    description: [
      '1936 年深秋，雾港连续七夜不散。三年前，载着二十七人的「永宁号」在同一片水域沉没，官方结论只有四个字：触礁，无人生还。今夜封港，港务局夜班稽查周慕云离奇失踪，桌上只留下一张写着「第八舱」的旧舱单。一封匿名电报，把港务、警署、报社与码头帮会的人同时叫到茶楼。船期表、验货单、口供与半页被撕走的账本，都在等一个解释；谁签的字，谁改的船期，也要有人认。你们要在两小时内拼出那晚的航线、找出失踪者，更要决定：这份真相，究竟该交给谁。',
      '【世界观】1936 年的雾港是租界、帮会与洋行三方角力的缝隙：白天归海关，夜里归顺水堂。永宁号沉没后，码头规矩变成“不问货、不认人、不留档”。今晚封港，所有规矩第一次失效；茶楼、货栈、电报房与 B2 货舱，是你们仅有的四个战场。',
      [
        '【看点】',
        '· 本场任务：在两小时内拼出那晚的航线，并决定这份真相交给谁',
        '· 港务、警署、报社三方各有账要算，口供会互相打脸',
        '· 三年前与今晚双时间轴，线索必须跨场对读',
        '· 6 个角色可裁，4 人也能开场；7–8 人增开协查位',
        '· 实景货舱 + 茶楼双场景，雾机与船笛现场触发',
      ].join('\n'),
      [
        '【注意事项】',
        '· 建议提前 30 分钟到店换装，迟到 15 分钟谢幕',
        '· 场地有雾机与低温区，呼吸道敏感、怕冷请提前告知',
        '· 全程禁止录像与剧透，手机入场封存',
        '· 服装尺码 S–XXL，旗袍建议自备浅色打底',
        '· 孕妇、心脏病及 16 岁以下不建议体验',
      ].join('\n'),
    ].join('\n\n'),
  },
  {
    id: 2,
    name: '民国夜行',
    type: 'ESCAPE',
    duration: 90,
    buffer: 20,
    minPlayers: 2,
    maxPlayers: 6,
    ageMin: 12,
    seatPrice: 12800,
    packagePrice: 68800,
    horrorLevel: 2,
    difficultyLevel: 2,
    filingNo: '沪演备字〔2026〕第 0418 号',
    sellingPoints: '午夜弄堂，多一扇门|九十分钟，七种人生|微惊悚，不吓人',
    tags: ['民国', '解谜', '沉浸', '微惊悚'],
    ageNotice:
      '含微惊悚、黑暗与密闭空间桥段，建议 12 岁以上玩家体验；有单人任务需短暂离队，胆小者慎入；12 岁以下需成人陪同。',
    description: [
      '1934 年冬至，霞飞路 129 弄 7 号。每到午夜十二点，弄堂尽头会多出一扇不在图纸上的门。有人说门后是四年前的火灾，有人说是回不去的家。今晚，六封没有署名的「夜行请柬」把你们召到这里：洋行打字员、钟表匠、报童、舞女、账房先生和二房东。请柬只有一句话——“找到第七个人，钟声停下之前离开。”背面用铅笔写着一个地址，和你们各自最不愿提起的名字。九十分钟后，弄堂会恢复原样；留下的人，会被写进下一张请柬。',
      '【世界观】1934 年的霞飞路，霓虹、留声机与火灾后的废墟挤在同一条弄堂。7 号的门牌换过三次，住户名册却始终少一页。午夜钟声是这里唯一的秩序；钟响之后，多出来的门只对“被请来的人”打开。',
      [
        '【看点】',
        '· 本场任务：在钟声停下前找到第七个人，并决定要不要推开那扇门',
        '· 一条弄堂 6 个空间，90 分钟单线解谜',
        '· 时间循环设定，钟声会重置部分线索',
        '· 微惊悚氛围，无真人惊吓与追逐',
        '· 6 个身份各带秘密，2 人也能开场',
      ].join('\n'),
      [
        '【注意事项】',
        '· 需穿平底鞋，场内有窄道、台阶与低矮门洞',
        '· 建议提前 20 分钟到店，迟到 10 分钟不可入场',
        '· 孕妇、心脏病、幽闭恐惧者不建议体验',
        '· 禁止使用闪光灯与录像，线索卡不可带走',
      ].join('\n'),
    ].join('\n\n'),
  },
  {
    id: 3,
    name: '星尘旅馆',
    type: 'NPC_HALL',
    duration: 60,
    buffer: 15,
    minPlayers: 2,
    maxPlayers: 10,
    ageMin: 6,
    seatPrice: 9800,
    packagePrice: 96000,
    horrorLevel: 0,
    difficultyLevel: 1,
    filingNo: '沪演备字〔2026〕第 0419 号',
    sellingPoints: '午夜旅馆，换一段记忆|六岁也能玩的互动剧|每段记忆都有人保管',
    tags: ['亲子', '奇幻', '互动', '治愈'],
    ageNotice:
      '适合 6 岁以上亲子体验；剧情含牵手等轻度身体接触；12 岁以下需成人陪同，现场有猫偶道具，过敏请提前告知。',
    description: [
      '只在午夜出现的星尘旅馆，门口没有招牌，前台掌柜记不住任何人的名字。每位旅客入住时都要交出一段记忆作为房费：可以是第一次看海，也可以是某个人的笑脸。掌柜说，记忆不会消失，只会换一个人保管。今晚，旅馆只余六间房，六位客人带着各自的心事而来——迟到的邮差、失眠的钢琴师、抱猫的女孩、找人的老兵、写不完信的作家，还有总在打扫的房客。六十分钟里，你们可以和演员一起找回那段被抵押的记忆；钟声敲响时，旅馆会消失，而你带走的东西，可能比一段记忆更重。',
      '【世界观】星尘旅馆只在午夜出现，天亮前消失。这里不收钱，只收记忆：一段记忆换一晚房，交出后你会记得事情发生过，却想不起细节。掌柜说，旅馆靠这些记忆维持灯火；灯灭之前，记忆还可以被换回来。',
      [
        '【看点】',
        '· 本场任务：用一段记忆换一晚房，并在天亮前决定要不要换回来',
        '· 演员 NPC 全程在场，观众就是住客',
        '· 记忆交换机制，选择会影响结局',
        '· 亲子友好，无惊吓、无黑暗场景',
        '· 60 分钟轻量体验，适合初次尝试',
      ].join('\n'),
      [
        '【注意事项】',
        '· 12 岁以下需成人陪同，1 名成人最多带 2 名儿童',
        '· 剧情含牵手等轻度互动，可现场拒绝',
        '· 现场有猫偶与羽毛道具，过敏请提前告知',
        '· 可拍照留念，禁用闪光灯与录像',
        '· 建议提前 15 分钟到店，迟到可中途加入',
      ].join('\n'),
    ].join('\n\n'),
  },
];

interface DemoCharacter {
  id: number;
  themeId: number;
  name: string;
  gender: 'MALE' | 'FEMALE';
  archetype: string;
  difficulty: number;
  fitTags: string;
  emotionalLine: 'NONE' | 'LIGHT' | 'HEAVY';
  isCrossGender: number;
  intimacyLevel: number;
  summary: string;
  bio: string;
  sortNo: number;
}

/** 18 个角色（规格 §2.6 / §3.6 / §4.6），ID 固定，portrait 走媒体路由 */
const DEMO_CHARACTERS: DemoCharacter[] = [
  { id: 101, themeId: 1, name: '沈砚', gender: 'MALE', archetype: '港务稽查', difficulty: 4, fitTags: '推理|机制|口才', emotionalLine: 'NONE', isCrossGender: 1, intimacyLevel: 1, sortNo: 0,
    summary: '冷面稽查，手里握着一份不该存在的舱单。',
    bio: '港务局稽查科最年轻的负责人，做事一板一眼，对码头上每个人都保持距离。三年前永宁号沉没当夜由他值班，签过一份“无异常”记录；如今他比谁都想知道第八舱装了什么。与林望是旧识，却不愿再提那桩案子。' },
  { id: 102, themeId: 1, name: '林望', gender: 'FEMALE', archetype: '报社记者', difficulty: 3, fitTags: '推理|情感|表达', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 1,
    summary: '追着失踪案跑了半年，只为换一个头版。',
    bio: '《申江日报》社会版记者，胆子大、嘴更快，习惯用提问逼人露出破绽。她追失踪案半年，掌握周慕云最后一通电话的记录，却删掉了其中一句。对沈砚既信任又防备。' },
  { id: 103, themeId: 1, name: '阿蘅', gender: 'FEMALE', archetype: '码头歌女', difficulty: 5, fitTags: '情感|沉浸|演绎', emotionalLine: 'HEAVY', isCrossGender: 1, intimacyLevel: 2, sortNo: 2,
    summary: '夜夜在雾里唱同一支歌，等一个不会来的人。',
    bio: '雾港码头茶楼的驻场歌女，知道所有船期与所有秘密。她等的人是永宁号上的三副，也是唯一记得那首歌第四段的人。情绪起伏大，适合愿意投入情感的玩家。与顾长庚有过一次不欢而散的问话。' },
  { id: 104, themeId: 1, name: '陆九', gender: 'MALE', archetype: '装卸工头', difficulty: 3, fitTags: '机制|阵营|应变', emotionalLine: 'LIGHT', isCrossGender: 1, intimacyLevel: 1, sortNo: 3,
    summary: '码头每一箱货，都要经他的手。',
    bio: '顺水堂最能服众的装卸工头，码头每一箱货都要经他的手。妹妹在永宁号上失踪，他清楚那晚谁改过装货单，也知道帮会收了谁的钱。与沈砚互相提防，与顾长庚做过一笔交易。' },
  { id: 105, themeId: 1, name: '白露', gender: 'FEMALE', archetype: '电报房报务员', difficulty: 4, fitTags: '推理|细节|记忆', emotionalLine: 'NONE', isCrossGender: 0, intimacyLevel: 1, sortNo: 4,
    summary: '全码头只有她，读过所有密电。',
    bio: '电报房夜班报务员，记性极好，能凭指法认出是谁发的报。她删过一封发给巡捕房的电报，理由是“发报人已经死了”。与林望交换过情报，也被顾长庚问过话。' },
  { id: 106, themeId: 1, name: '顾长庚', gender: 'MALE', archetype: '巡捕房探长', difficulty: 4, fitTags: '推理|审问|压场', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 5,
    summary: '三年前签字结案的人，回来了。',
    bio: '巡捕房探长，永宁号案的结案人。当年他压下了一份验尸报告，如今带着上级的复查令重回雾港。与沈砚是上下级，与林望交换过情报，与陆九有一笔不能见光的交易。' },
  { id: 111, themeId: 2, name: '苏曼卿', gender: 'FEMALE', archetype: '洋行打字员', difficulty: 3, fitTags: '解谜|细节|协作', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 0,
    summary: '她打的每封信，都少一个句号。',
    bio: '洋行打字员，白天替人写信，夜里替人誊抄“夜行请柬”。她认出请柬上的字迹与失踪的姐姐一模一样，却不敢告诉任何人。与程墨共用过一间账房，也是第一个收到请柬的人。' },
  { id: 112, themeId: 2, name: '陆伯', gender: 'MALE', archetype: '钟表匠', difficulty: 4, fitTags: '解谜|机关|耐心', emotionalLine: 'NONE', isCrossGender: 0, intimacyLevel: 0, sortNo: 1,
    summary: '弄堂里所有的钟，都由他调过。',
    bio: '在弄堂口修了四十年钟，所有钟都由他调过。火灾那晚他停过一次钟，从此 7 号的钟总慢四分钟。他知道多出来的门何时出现，却从不进去。与白婶做了四十年邻居，钥匙的事只跟她说过。' },
  { id: 113, themeId: 2, name: '阿宝', gender: 'MALE', archetype: '报童', difficulty: 2, fitTags: '解谜|机灵|跑动', emotionalLine: 'NONE', isCrossGender: 1, intimacyLevel: 0, sortNo: 2,
    summary: '他卖的不是报，是别人不敢说的话。',
    bio: '十五岁报童，熟悉每条弄堂的暗门。火灾当晚他送过一份“号外”，头版是空的。他把那份报纸藏在报袋最底层，谁问都说丢了。白婶常给他留一碗热汤，他也替她跑腿。' },
  { id: 114, themeId: 2, name: '顾雪', gender: 'FEMALE', archetype: '百乐门舞女', difficulty: 4, fitTags: '情感|演绎|氛围', emotionalLine: 'HEAVY', isCrossGender: 0, intimacyLevel: 2, sortNo: 3,
    summary: '她记得每个客人的鞋，却记不清自己的名字。',
    bio: '百乐门舞女，火灾中失去了妹妹。她保留着 7 号门的钥匙，却从不敢在午夜打开。她记得每个客人的鞋，却记不清自己的名字。与白婶情同母女。' },
  { id: 115, themeId: 2, name: '程墨', gender: 'MALE', archetype: '账房先生', difficulty: 3, fitTags: '解谜|算账|记忆', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 4,
    summary: '他替整条弄堂记着账，也记着谁欠谁。',
    bio: '7 号二房东的账房，火灾赔偿金的经手人。账本上有一页被撕掉，页码却还在。他替整条弄堂记着账，也记着谁欠谁。与苏曼卿共享一间办公室。' },
  { id: 116, themeId: 2, name: '白婶', gender: 'FEMALE', archetype: '二房东', difficulty: 3, fitTags: '情感|氛围|观察', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 5,
    summary: '她守着一栋楼，和一场没人认领的火。',
    bio: '7 号二房东，火灾后拒绝搬走。她每晚多摆一副碗筷，说“住客还没退房”。她把顾雪当女儿，也把阿宝当自家孩子。她知道门后是谁，却选择不说。' },
  { id: 121, themeId: 3, name: '阿远', gender: 'MALE', archetype: '迟到的邮差', difficulty: 2, fitTags: '互动|温情|表达', emotionalLine: 'LIGHT', isCrossGender: 1, intimacyLevel: 1, sortNo: 0,
    summary: '他送的信，总是晚一天到。',
    bio: '总是晚一天送达的邮差，背包里有一封写给“星尘旅馆”的信，收件人是二十年前的自己。他记得旅馆的位置，却记不起自己为何来。与素姨约好，每年把信交到她手里。' },
  { id: 122, themeId: 3, name: '叶知秋', gender: 'FEMALE', archetype: '失眠的钢琴师', difficulty: 3, fitTags: '互动|音乐|情感', emotionalLine: 'HEAVY', isCrossGender: 0, intimacyLevel: 1, sortNo: 1,
    summary: '她弹的曲子，只有旅馆听得见。',
    bio: '失眠的钢琴师，三年前在旅馆弄丢了一段旋律。她愿意用睡眠换回它，却发现每次弹起，旅馆的灯会暗一盏。与团团是忘年交。' },
  { id: 123, themeId: 3, name: '团团', gender: 'FEMALE', archetype: '抱猫的女孩', difficulty: 1, fitTags: '亲子|互动|观察', emotionalLine: 'NONE', isCrossGender: 0, intimacyLevel: 0, sortNo: 2,
    summary: '她的猫，只在午夜说话。',
    bio: '跟着奶奶来住店的小女孩，猫是她唯一的朋友。她知道旅馆哪扇门不能开，也知道掌柜其实记得每个人的名字。适合 8–12 岁玩家或亲子组合。叶知秋教她弹过一首曲子。' },
  { id: 124, themeId: 3, name: '石叔', gender: 'MALE', archetype: '找人的老兵', difficulty: 3, fitTags: '互动|情感|沉浸', emotionalLine: 'HEAVY', isCrossGender: 0, intimacyLevel: 1, sortNo: 3,
    summary: '他找的人，住在一间不存在的房。',
    bio: '老兵，每年冬至来住一次 307。他说妻子还在等他回去吃面，可 307 早已没有房号。他与素姨一样，是旅馆住得最久的人。' },
  { id: 125, themeId: 3, name: '林见', gender: 'MALE', archetype: '写不完信的作家', difficulty: 3, fitTags: '互动|表达|幽默', emotionalLine: 'LIGHT', isCrossGender: 1, intimacyLevel: 1, sortNo: 4,
    summary: '他的信，永远停在第一行。',
    bio: '写不完信的作家，卡在一句开头三年。他记得旅馆的房费，却忘了自己写过什么。他替每位客人代笔，唯独写不出自己的那一封。素姨替他收着退回来的稿子。' },
  { id: 126, themeId: 3, name: '素姨', gender: 'FEMALE', archetype: '总在打扫的房客', difficulty: 2, fitTags: '互动|细节|温情', emotionalLine: 'LIGHT', isCrossGender: 0, intimacyLevel: 1, sortNo: 5,
    summary: '她住了很久，久到忘了退房。',
    bio: '长住房客，每天打扫同一间空房。她记得每位客人的名字，除了自己的。她与石叔共用一层楼，也替掌柜保管备用钥匙。' },
];

interface DemoCostume {
  id: number;
  themeId: number;
  characterId: number;
  name: string;
  sizes: string;
  rentable: number;
  priceDelta: number;
  sortNo: number;
}

/** 28 套服装（规格 §2.7 / §3.7 / §4.7），image_url 走媒体路由 */
const DEMO_COSTUMES: DemoCostume[] = [
  { id: 201, themeId: 1, characterId: 101, name: '墨绿暗纹长衫', sizes: 'M / L / XL', rentable: 1, priceDelta: 0, sortNo: 0 },
  { id: 202, themeId: 1, characterId: 101, name: '港务稽查制服', sizes: 'M / L', rentable: 1, priceDelta: 2000, sortNo: 1 },
  { id: 203, themeId: 1, characterId: 102, name: '米灰西装三件套', sizes: 'S / M', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 204, themeId: 1, characterId: 102, name: '暗红风衣 + 相机', sizes: 'M / L', rentable: 1, priceDelta: 3000, sortNo: 1 },
  { id: 205, themeId: 1, characterId: 103, name: '月白绣兰旗袍', sizes: 'S / M / L', rentable: 1, priceDelta: 3000, sortNo: 0 },
  { id: 206, themeId: 1, characterId: 103, name: '墨蓝丝绒披肩', sizes: 'S / M', rentable: 1, priceDelta: 2000, sortNo: 1 },
  { id: 207, themeId: 1, characterId: 104, name: '粗布短打 + 麻绳腰带', sizes: 'L / XL', rentable: 1, priceDelta: 0, sortNo: 0 },
  { id: 208, themeId: 1, characterId: 104, name: '旧呢短外套', sizes: 'M / L', rentable: 1, priceDelta: 1000, sortNo: 1 },
  { id: 209, themeId: 1, characterId: 105, name: '深蓝报务员制服', sizes: 'S / M', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 210, themeId: 1, characterId: 105, name: '米白针织开衫', sizes: 'S / M', rentable: 1, priceDelta: 1000, sortNo: 1 },
  { id: 211, themeId: 1, characterId: 106, name: '藏青警署制服 + 呢大衣', sizes: 'L / XL', rentable: 1, priceDelta: 2000, sortNo: 0 },
  { id: 212, themeId: 1, characterId: 106, name: '深灰长衫', sizes: 'M / L', rentable: 1, priceDelta: 0, sortNo: 1 },
  { id: 221, themeId: 2, characterId: 111, name: '藏青学生裙 + 白衬衫', sizes: 'S / M', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 222, themeId: 2, characterId: 111, name: '墨绿旗袍', sizes: 'S / M', rentable: 1, priceDelta: 2000, sortNo: 1 },
  { id: 223, themeId: 2, characterId: 112, name: '灰布长衫 + 围裙 + 寸镜', sizes: 'L / XL', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 224, themeId: 2, characterId: 112, name: '旧毛背心', sizes: 'M / L', rentable: 1, priceDelta: 1000, sortNo: 1 },
  { id: 225, themeId: 2, characterId: 113, name: '报童帽 + 短外套 + 报袋', sizes: 'S / M', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 226, themeId: 2, characterId: 114, name: '酒红丝绒舞裙 + 手套', sizes: 'S / M', rentable: 1, priceDelta: 3000, sortNo: 0 },
  { id: 227, themeId: 2, characterId: 114, name: '黑纱披肩', sizes: 'S / M', rentable: 1, priceDelta: 2000, sortNo: 1 },
  { id: 228, themeId: 2, characterId: 115, name: '深灰长衫 + 袖套', sizes: 'M / L', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 229, themeId: 2, characterId: 116, name: '暗花棉旗袍 + 毛线披肩', sizes: 'M / L', rentable: 1, priceDelta: 2000, sortNo: 0 },
  { id: 230, themeId: 2, characterId: 116, name: '素色家居罩衫', sizes: 'M / L', rentable: 0, priceDelta: 0, sortNo: 1 },
  { id: 241, themeId: 3, characterId: 121, name: '墨绿邮差制服 + 邮包', sizes: 'M / L', rentable: 1, priceDelta: 0, sortNo: 0 },
  { id: 242, themeId: 3, characterId: 122, name: '深蓝丝质睡袍 + 披肩', sizes: 'S / M', rentable: 1, priceDelta: 2000, sortNo: 0 },
  { id: 243, themeId: 3, characterId: 123, name: '奶黄背带裙 + 针织开衫', sizes: 'XS / S', rentable: 1, priceDelta: 0, sortNo: 0 },
  { id: 244, themeId: 3, characterId: 124, name: '旧军呢大衣 + 围巾 + 旧皮箱', sizes: 'L / XL', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 245, themeId: 3, characterId: 125, name: '米色针织衫 + 睡裤 + 眼镜', sizes: 'M / L', rentable: 0, priceDelta: 0, sortNo: 0 },
  { id: 246, themeId: 3, characterId: 126, name: '灰蓝家居旗袍 + 围裙 + 钥匙串', sizes: 'M / L', rentable: 0, priceDelta: 0, sortNo: 0 },
];


function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocal(date: Date): string {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
}

function at(offsetDays: number, hour: number, minute: number): string {
  const base = new Date(Date.now() + 8 * 3600 * 1000);
  base.setUTCDate(base.getUTCDate() + offsetDays);
  base.setUTCHours(hour, minute, 0, 0);
  return toLocal(new Date(base.getTime() - 8 * 3600 * 1000));
}

function addMinutes(local: string, minutes: number): string {
  const date = new Date(`${local.replace(' ', 'T')}+08:00`);
  return toLocal(new Date(date.getTime() + minutes * 60000));
}

function calcDeposit(total: number, seats: number, rate: number, minPerPerson: number): number {
  return Math.min(total, Math.max(Math.ceil((total * rate) / 100) * 100, minPerPerson * seats));
}

async function main(): Promise<void> {
  assertDemoSeedEnvironment();

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USERNAME ?? 'storyhouse',
    password: process.env.DB_PASSWORD ?? 'storyhouse',
    database: process.env.DB_DATABASE ?? 'storyhouse',
    timezone: '+08:00',
    multipleStatements: true,
    // MySQL 8 默认 caching_sha2_password：首次连接需取服务端公钥，否则报
    // PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED；与 DatabaseModule 的运行时连接保持一致
    allowPublicKeyRetrieval: true,
  });

  const [seedCheck] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT
       (SELECT COUNT(*) FROM booking_order
         WHERE LEFT(COALESCE(remark, ''), 8) <> ?) AS realOrders,
       (SELECT COUNT(*) FROM user_account
         WHERE account_type = 'PLAYER' AND phone NOT LIKE '139000%') AS realPlayers`,
    [SEED_MARK],
  );
  assertNoRealData({
    realOrders: Number(seedCheck[0]?.realOrders ?? 0),
    realPlayers: Number(seedCheck[0]?.realPlayers ?? 0),
  });

  console.log('→ 写入基础配置（存在即跳过，不覆盖真实行）');
  await connection.query(
    `INSERT IGNORE INTO shop (id, name, city, address, phone, business_open_time, business_close_time)
     VALUES (1, '星栖剧场·静安店', '上海', '上海市静安区愚园路 88 号 3F', '021-55660088', '10:00:00', '23:30:00')`,
  );
  await connection.query(
    `INSERT IGNORE INTO shop_rule_config (shop_id) VALUES (1)`,
  );

  await connection.query(
    `INSERT IGNORE INTO user_account (id, phone, nickname, account_type) VALUES
       (1, '13800000000', '演示店长', 'STAFF'),
       (2, '13800000002', '前台小周', 'STAFF'),
       (3, '13800000003', 'DM阿杰', 'STAFF'),
       (4, '13800000004', 'NPC小雨', 'STAFF'),
       (5, '13800000005', '区域运营·林', 'STAFF'),
       (6, '13800000006', 'DM苏芮', 'STAFF')`,
  );
  // 演示玩家账号统一为 13900000001：已存在则复用，不写死自增 ID
  await connection.query(
    `INSERT IGNORE INTO user_account (phone, nickname, account_type)
     VALUES ('13900000001', '玩家小满', 'PLAYER')`,
  );
  const [playerRows] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1`,
  );
  const playerUserId = Number(playerRows[0]?.id);
  await connection.query(
    `INSERT IGNORE INTO shop_member (shop_id, user_id, role_code) VALUES
       (1, 1, 'SHOP_MANAGER'),
       (1, 2, 'FRONT_DESK'),
       (1, 3, 'DM'),
       (1, 4, 'NPC'),
       (1, 5, 'REGIONAL_OPS'),
       (1, 6, 'DM')`,
  );

  console.log('→ 写入演示主题内容包（3 主题 / 12 标签 / 18 角色 / 28 服装 / 15 素材）');
  for (const theme of DEMO_THEMES) {
    // published_at 首跑写「当前时间前 7 天」，重跑用 COALESCE 保持不变（幂等、不漂移）
    await connection.query(
      `INSERT INTO theme
         (id, shop_id, name, type, duration_min, buffer_min, min_players, max_players, age_min,
          horror_level, difficulty_level, price_package, price_seat, deposit_type, deposit_value,
          min_deposit_per_person, description, age_notice, selling_points, filing_status, filing_no,
          content_review_status, status, review_status, reviewed_at, published_at, ai_enabled)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RATE', 0.3000, 5000, ?, ?, ?, 'FILED', ?,
               'PASSED', 'ACTIVE', 'APPROVED', NOW(), DATE_SUB(NOW(), INTERVAL 7 DAY), 1)
       ON DUPLICATE KEY UPDATE
         shop_id = VALUES(shop_id), name = VALUES(name), type = VALUES(type),
         duration_min = VALUES(duration_min), buffer_min = VALUES(buffer_min),
         min_players = VALUES(min_players), max_players = VALUES(max_players),
         age_min = VALUES(age_min), horror_level = VALUES(horror_level),
         difficulty_level = VALUES(difficulty_level), price_package = VALUES(price_package),
         price_seat = VALUES(price_seat), deposit_type = VALUES(deposit_type),
         deposit_value = VALUES(deposit_value), min_deposit_per_person = VALUES(min_deposit_per_person),
         description = VALUES(description), age_notice = VALUES(age_notice),
         selling_points = VALUES(selling_points), filing_status = VALUES(filing_status),
         filing_no = VALUES(filing_no), content_review_status = VALUES(content_review_status),
         status = VALUES(status), review_status = VALUES(review_status),
         reviewed_at = VALUES(reviewed_at),
         published_at = COALESCE(published_at, VALUES(published_at)),
         ai_enabled = VALUES(ai_enabled)`,
      [
        theme.id,
        theme.name,
        theme.type,
        theme.duration,
        theme.buffer,
        theme.minPlayers,
        theme.maxPlayers,
        theme.ageMin,
        theme.horrorLevel,
        theme.difficultyLevel,
        theme.packagePrice,
        theme.seatPrice,
        theme.description,
        theme.ageNotice,
        theme.sellingPoints,
        theme.filingNo,
      ],
    );
  }

  // 标签整组覆盖：先清同主题旧标签，避免残留「古风/沉浸」等历史值
  await connection.query(`DELETE FROM theme_tag WHERE theme_id IN (1, 2, 3)`);
  for (const theme of DEMO_THEMES) {
    for (const tag of theme.tags) {
      await connection.query(`INSERT INTO theme_tag (theme_id, tag) VALUES (?, ?)`, [theme.id, tag]);
    }
  }

  // 素材：先软删旧演示封面/图集（含历史 seed 的占位域名行），再按固定 ID 覆盖写入
  const assetIds = [301, 302, 303, 311, 312, 313, 314, 321, 322, 323, 324, 331, 332, 333, 334];
  await connection.query(
    `UPDATE theme_asset SET deleted_at = NOW()
      WHERE theme_id IN (1, 2, 3) AND deleted_at IS NULL
        AND id NOT IN (${assetIds.map(() => '?').join(',')})
        AND (url LIKE '%storyhouse.example%' OR url LIKE '%/api/media/sh-demo/%')`,
    assetIds,
  );

  for (const theme of DEMO_THEMES) {
    const galleryBase = 311 + (theme.id - 1) * 10;
    const assets: Array<{ id: number; type: 'COVER' | 'GALLERY'; sortNo: number; url: string }> = [
      {
        id: 300 + theme.id,
        type: 'COVER',
        sortNo: 0,
        url: mediaUrl(`themes/theme-${theme.id}/poster.webp`),
      },
    ];
    for (let index = 1; index <= 4; index += 1) {
      assets.push({
        id: galleryBase + index - 1,
        type: 'GALLERY',
        sortNo: index,
        url: mediaUrl(`themes/theme-${theme.id}/stills/still-${index}.webp`),
      });
    }

    for (const asset of assets) {
      await connection.query(
        `INSERT INTO theme_asset
           (id, theme_id, asset_type, url, sort_no, moderation_status, license_declared, ai_usable, deleted_at)
         VALUES (?, ?, ?, ?, ?, 'PASS', 1, 0, NULL)
         ON DUPLICATE KEY UPDATE
           theme_id = VALUES(theme_id), asset_type = VALUES(asset_type), url = VALUES(url),
           sort_no = VALUES(sort_no), moderation_status = VALUES(moderation_status),
           license_declared = VALUES(license_declared), ai_usable = VALUES(ai_usable),
           deleted_at = NULL`,
        [asset.id, theme.id, asset.type, asset.url, asset.sortNo],
      );
    }
  }

  console.log('→ 写入演示角色与服装（B2.6）');
  for (const character of DEMO_CHARACTERS) {
    await connection.query(
      `INSERT INTO theme_character
         (id, theme_id, shop_id, name, gender_hint, archetype, summary, bio, difficulty,
          fit_tags, is_cross_gender, emotional_line, intimacy_level, portrait_url, sort_no, status)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ONLINE')
       ON DUPLICATE KEY UPDATE
         theme_id = VALUES(theme_id), shop_id = VALUES(shop_id), name = VALUES(name),
         gender_hint = VALUES(gender_hint), archetype = VALUES(archetype), summary = VALUES(summary),
         bio = VALUES(bio), difficulty = VALUES(difficulty), fit_tags = VALUES(fit_tags),
         is_cross_gender = VALUES(is_cross_gender), emotional_line = VALUES(emotional_line),
         intimacy_level = VALUES(intimacy_level), portrait_url = VALUES(portrait_url),
         sort_no = VALUES(sort_no), status = VALUES(status)`,
      [
        character.id,
        character.themeId,
        character.name,
        character.gender,
        character.archetype,
        character.summary,
        character.bio,
        character.difficulty,
        character.fitTags,
        character.isCrossGender,
        character.emotionalLine,
        character.intimacyLevel,
        mediaUrl(`characters/${character.id}.webp`),
        character.sortNo,
      ],
    );
  }
  for (const costume of DEMO_COSTUMES) {
    await connection.query(
      `INSERT INTO theme_costume
         (id, theme_id, character_id, shop_id, name, image_url, rentable, sizes, price_delta, sort_no, status)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'ONLINE')
       ON DUPLICATE KEY UPDATE
         theme_id = VALUES(theme_id), character_id = VALUES(character_id), shop_id = VALUES(shop_id),
         name = VALUES(name), image_url = VALUES(image_url), rentable = VALUES(rentable),
         sizes = VALUES(sizes), price_delta = VALUES(price_delta), sort_no = VALUES(sort_no),
         status = VALUES(status)`,
      [
        costume.id,
        costume.themeId,
        costume.characterId,
        costume.name,
        mediaUrl(`costumes/${costume.id}.webp`),
        costume.rentable,
        costume.sizes,
        costume.priceDelta,
        costume.sortNo,
      ],
    );
  }

  await connection.query(
    `INSERT IGNORE INTO theme_role_requirement (theme_id, role_type, role_count, difficulty) VALUES
       (1, 'DM', 1, 'A'), (1, 'NPC', 2, 'B'),
       (2, 'DM', 1, 'B'), (2, 'NPC', 1, 'C'),
       (3, 'DM', 1, 'B'), (3, 'NPC', 2, 'B')`,
  );

  // B2.7-1：加购资源位与 7 个 SKU（固定 ID 幂等，线上开关保持 0=到店加购）
  // 资源上限口径与 addon-plan.ts 一致：化妆位 2 间 × 2 人 = 4，摄影位 1 机位 × 5 单 = 5。
  console.log('→ 写入演示加购资源与 SKU（B2.7-1）');
  await connection.query(
    `INSERT INTO addon_resource (id, shop_id, resource_type, name, capacity, status, sort_no)
     VALUES
       (1, 1, 'MAKEUP_CHAIR', '化妆间 A', 1, 'ACTIVE', 0),
       (2, 1, 'MAKEUP_CHAIR', '化妆间 B', 1, 'ACTIVE', 1),
       (3, 1, 'PHOTOGRAPHER', '摄影区 A', 1, 'ACTIVE', 0),
       (4, 1, 'FITTING_ROOM', '换装间 A', 1, 'ACTIVE', 0)
     ON DUPLICATE KEY UPDATE
       resource_type = VALUES(resource_type), name = VALUES(name), capacity = VALUES(capacity),
       status = VALUES(status), sort_no = VALUES(sort_no)`,
  );
  await connection.query(
    `INSERT INTO addon_sku
       (id, shop_id, theme_id, sku_type, name, subtitle, price, deposit_amount, duration_min,
        buffer_min, capacity_per_slot, resource_type, refund_rule_code, lead_minutes, sizes,
        photos_included, status, sort_no)
     VALUES
       (1, 1, NULL, 'MAKEUP_LIGHT', '精妆', '30 分钟完成底妆与发型', 5800, 0, 30, 20, 2,
        'MAKEUP_CHAIR', 'R_24H', 45, NULL, 0, 'ONLINE', 1),
       (2, 1, NULL, 'MAKEUP_FULL', '主题全妆', '按角色设定定妆 45 分钟', 10900, 0, 45, 20, 2,
        'MAKEUP_CHAIR', 'R_24H', 65, NULL, 0, 'ONLINE', 2),
       (3, 1, NULL, 'PHOTO_SHOOT', '开场跟拍', '开场 30 分钟，含 10 张精修', 19900, 0, 30, 20, 3,
        'PHOTOGRAPHER', 'R_48H', 0, NULL, 10, 'ONLINE', 3),
       (4, 1, NULL, 'COSTUME_RENTAL', '主题服装租赁', '取件至次日 12:00，含清洁', 8800, 20000, 60, 20, 6,
        NULL, 'R_RENTAL', 0, '["S","M","L","XL"]', 0, 'ONLINE', 4),
       (5, 1, 1, 'PHOTO_RETOUCH', '胶片精修 5 张', '跟拍加购，交付后不退', 6900, 0, 0, 0, 10,
        NULL, 'R_AFTER_DELIVERY', 0, NULL, 5, 'ONLINE', 5),
       (6, 1, 2, 'PHOTO_RETOUCH', '夜拍加片 10 张', '民国夜行专属，7 个工作日交付', 4900, 0, 0, 0, 10,
        NULL, 'R_AFTER_DELIVERY', 0, NULL, 10, 'ONLINE', 6),
       (7, 1, 3, 'COSTUME_RENTAL', '儿童主题换装', '含服装与配饰，XS–M', 6800, 10000, 60, 20, 4,
        NULL, 'R_RENTAL', 0, '["XS","S","M"]', 0, 'ONLINE', 7)
     ON DUPLICATE KEY UPDATE
       theme_id = VALUES(theme_id), sku_type = VALUES(sku_type), name = VALUES(name),
       subtitle = VALUES(subtitle), price = VALUES(price), deposit_amount = VALUES(deposit_amount),
       duration_min = VALUES(duration_min), buffer_min = VALUES(buffer_min),
       capacity_per_slot = VALUES(capacity_per_slot), resource_type = VALUES(resource_type),
       refund_rule_code = VALUES(refund_rule_code), lead_minutes = VALUES(lead_minutes),
       sizes = VALUES(sizes), photos_included = VALUES(photos_included),
       status = VALUES(status), sort_no = VALUES(sort_no)`,
  );
  // 加购统一「到店加购」：线上开关保持 0（b27-addon 断言 buyMode=ONSITE）
  await connection.query(
    `UPDATE shop_rule_config SET addon_online_enabled = 0 WHERE shop_id = 1`,
  );

  await connection.query(
    `INSERT IGNORE INTO checklist_template (id, shop_id, name, type, status) VALUES
       (1, 1, '开场检查标准清单', 'OPEN', 'ACTIVE'),
       (2, 1, '复位检查清单', 'RESET', 'ACTIVE')`,
  );  await connection.query(
    `INSERT IGNORE INTO checklist_template_item (template_id, item_key, label, group_name, required, sort_no) VALUES
       (1, 'CK-01', '消防通道与安全出口畅通', '场地与安全', 1, 10),
       (1, 'CK-02', '应急照明与疏散指示可用', '场地与安全', 0, 20),
       (1, 'CK-03', '地面、台阶、布景无松动或锐角', '场地与安全', 1, 30),
       (1, 'CK-04', '监控与录音设备正常', '场地与安全', 0, 40),
       (1, 'CK-05', '道具数量与清单一致', '道具与服装', 0, 50),
       (1, 'CK-06', '服装与妆造按角色配齐', '道具与服装', 0, 60),
       (1, 'CK-07', '灯光与音效按场次脚本', '设备', 1, 70),
       (1, 'CK-08', '对讲/呼叫器电量与频道', '设备', 0, 80),
       (1, 'CK-09', '空调/新风/温湿度正常', '设备', 0, 90),
       (1, 'CK-10', 'DM 到岗并确认流程', '人员', 1, 100),
       (1, 'CK-11', 'NPC/场控到岗并确认角色', '人员', 0, 110),
       (1, 'CK-12', '名单核对；安全须知与适龄提示已告知', '玩家接待', 1, 120),
       (2, 'prop_back', '道具全部归位', '场地复位', 1, 10),
       (2, 'room_restore', '场地布景复原', '场地复位', 1, 20),
       (2, 'trash_clean', '垃圾清理', '场地复位', 0, 30),
       (2, 'room_air', '房间通风与消杀', '场地复位', 1, 40)`,
  );
  // 旧版 9 项模板升级为 12 项（仅当仍是旧条目时替换，家长自定义模板不覆盖）
  const [legacyItems] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT item_key FROM checklist_template_item WHERE template_id = 1`,
  );
  const legacyKeys = legacyItems.map((item) => String(item.item_key));
  if (legacyKeys.includes('room_light')) {
    await connection.query(
      `DELETE FROM checklist_template_item WHERE template_id = 1 AND item_key IN (
         'room_light','room_exit','room_monitor','prop_count','costume_ready',
         'dm_ready','npc_ready','player_list','age_notice')`,
    );
  }

  await connection.query(
    `INSERT IGNORE INTO room (id, shop_id, name, capacity, buffer_min, status, checklist_template_id, note) VALUES
       (1, 1, 'A厅·雾港', 8, 30, 'IDLE', 1, '主推剧本杀场地'),
       (2, 1, 'B厅·民国', 6, 20, 'IDLE', 1, '剧情密室场地'),
       (3, 1, 'C厅·星尘', 10, 15, 'IDLE', 1, 'NPC 互动馆场地')`,
  );
  await connection.query(
    `INSERT IGNORE INTO room_theme (room_id, theme_id) VALUES (1, 1), (2, 2), (3, 3)`,
  );

  await connection.query(
    `INSERT IGNORE INTO staff (id, user_id, home_shop_id, name, phone, employment_type, per_show_fee, status, note) VALUES
       (1, 3, 1, '阿杰', '13800000003', 'FULL', 30000, 'ACTIVE', 'A 级 DM，擅长悬疑本'),
       (2, 6, 1, '苏芮', '13800000006', 'PART', 25000, 'ACTIVE', 'B 级 DM / NPC'),
       (3, 4, 1, '小雨', '13800000004', 'PART', 18000, 'ACTIVE', 'NPC 演员'),
       (4, NULL, 1, '老周', NULL, 'PART', 15000, 'ACTIVE', '兼职 NPC'),
       (5, NULL, 1, '王师傅', NULL, 'FULL', 0, 'ACTIVE', '场地与道具管理员')`,
  );
  await connection.query(
    `INSERT IGNORE INTO staff_skill (staff_id, theme_id, role_type, difficulty) VALUES
       (1, 1, 'DM', 'A'), (1, 2, 'DM', 'B'),
       (2, 3, 'DM', 'B'), (2, 1, 'NPC', 'C'),
       (3, 1, 'NPC', 'B'), (3, 3, 'NPC', 'B'),
       (4, 1, 'NPC', 'C'), (4, 2, 'NPC', 'C'),
       (5, NULL, 'CONTROL', 'C')`,
  );
  await connection.query(
    `INSERT IGNORE INTO staff_shop (staff_id, shop_id) VALUES (1, 1), (2, 1), (3, 1), (4, 1), (5, 1)`,
  );

  console.log('→ 清理旧演示场次（只删 __seed__ 标记行，按 FK 顺序）');
  await connection.query(
    `DELETE n FROM notification_record n JOIN booking_order o ON o.id = n.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ci FROM checkin_record ci JOIN booking_order o ON o.id = ci.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE cc FROM checkin_code cc JOIN booking_order o ON o.id = cc.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE cl FROM order_change_log cl JOIN booking_order o ON o.id = cl.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE rr FROM refund_record rr JOIN booking_order o ON o.id = rr.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE p FROM payment_record p JOIN booking_order o ON o.id = p.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE op FROM order_participant op JOIN booking_order o ON o.id = op.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ap FROM addon_payment ap JOIN order_addon oa ON oa.id = ap.order_addon_id
      JOIN slot s ON s.id = oa.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE oa FROM order_addon oa JOIN slot s ON s.id = oa.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ac FROM addon_slot_capacity ac JOIN slot s ON s.id = ac.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE rc FROM addon_resource_capacity rc JOIN slot s ON s.id = rc.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE i FROM theme_character_intent i JOIN slot s ON s.id = i.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE r FROM order_role_card r JOIN booking_order o ON o.id = r.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE c FROM slot_character_cast c JOIN slot s ON s.id = c.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE o FROM booking_order o JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE k FROM task k JOIN slot s ON s.id = k.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ci FROM checklist_record_item ci JOIN checklist_record c ON c.id = ci.record_id
      JOIN slot s ON s.id = c.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE c FROM checklist_record c JOIN slot s ON s.id = c.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE r FROM slot_role_requirement r JOIN slot s ON s.id = r.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE sv FROM share_visit sv JOIN share_link sl ON sl.id = sv.share_link_id
      JOIN slot s ON s.id = sl.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE sl FROM share_link sl JOIN slot s ON s.id = sl.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(`DELETE FROM slot WHERE note = ?`, [SEED_MARK]);

  console.log('→ 生成演示场次（D-2 已散场 + D0–D6，共 50 场）');
  // 每周骨架（规格 §7）：主题 1/2 各 14 场，主题 3 21 场；每主题每周 1 场包场
  // D-2 19:00 民国夜行：已散场的演示场，用于道具箱「已发放角色卡」截图与联调
  interface PlannedSlot {
    offset: number;
    theme: 1 | 2 | 3;
    hour: number;
    minute: number;
    saleMode: 'MIXED' | 'PACKAGE';
    status: 'PUBLISHED' | 'LOCKED' | 'CONFIRMED' | 'DONE';
    seats: number;
  }

  const plan: PlannedSlot[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    // 雾港：14:00 / 19:00（D3 14:00 包场；D0 19:00 已成局 4/8；D5 19:00 拼场中 3/8）
    plan.push({
      offset,
      theme: 1,
      hour: 14,
      minute: 0,
      saleMode: offset === 3 ? 'PACKAGE' : 'MIXED',
      status: 'PUBLISHED',
      seats: 0,
    });
    plan.push({
      offset,
      theme: 1,
      hour: 19,
      minute: 0,
      saleMode: 'MIXED',
      status: offset === 0 ? 'CONFIRMED' : 'PUBLISHED',
      seats: offset === 0 ? 4 : offset === 5 ? 3 : 0,
    });
    // 民国：14:30 / 19:30（D4 19:30 包场；D1 19:30 LOCKED 留给 acceptance-fixes；D5 19:30 已成局 5/6）
    plan.push({
      offset,
      theme: 2,
      hour: 14,
      minute: 30,
      saleMode: 'MIXED',
      status: 'PUBLISHED',
      seats: 0,
    });
    plan.push({
      offset,
      theme: 2,
      hour: 19,
      minute: 30,
      saleMode: offset === 4 ? 'PACKAGE' : 'MIXED',
      status: offset === 1 ? 'LOCKED' : offset === 5 ? 'CONFIRMED' : 'PUBLISHED',
      seats: offset === 1 ? 1 : offset === 5 ? 5 : 0,
    });
    // 星尘：11:00 / 16:00 / 20:00（D6 20:00 包场；D2 16:00 已成局 6/10；D4 11:00 拼场中 1/10）
    plan.push({
      offset,
      theme: 3,
      hour: 11,
      minute: 0,
      saleMode: 'MIXED',
      status: 'PUBLISHED',
      seats: offset === 4 ? 1 : 0,
    });
    plan.push({
      offset,
      theme: 3,
      hour: 16,
      minute: 0,
      saleMode: 'MIXED',
      status: offset === 2 ? 'CONFIRMED' : 'PUBLISHED',
      seats: offset === 2 ? 6 : 0,
    });
    plan.push({
      offset,
      theme: 3,
      hour: 20,
      minute: 0,
      saleMode: offset === 6 ? 'PACKAGE' : 'MIXED',
      status: 'PUBLISHED',
      seats: 0,
    });
  }

  // D-2 19:00 民国夜行：已散场的演示场，放在计划末尾，避免影响依赖「首条场次是今日」的既有用例
  plan.push({ offset: -2, theme: 2, hour: 19, minute: 0, saleMode: 'MIXED', status: 'DONE', seats: 2 });

  const themes = {
    1: { duration: 120, buffer: 30, min: 4, max: 8, packagePrice: 128800, seatPrice: 16800, room: 1, roles: [['DM', 1, 'A'], ['NPC', 2, 'B']] },
    2: { duration: 90, buffer: 20, min: 2, max: 6, packagePrice: 68800, seatPrice: 12800, room: 2, roles: [['DM', 1, 'B'], ['NPC', 1, 'C']] },
    3: { duration: 60, buffer: 15, min: 2, max: 10, packagePrice: 96000, seatPrice: 9800, room: 3, roles: [['DM', 1, 'B'], ['NPC', 2, 'B']] },
  } as const;

  const createdSlots: Array<{
    id: number;
    offset: number;
    theme: 1 | 2 | 3;
    hour: number;
    minute: number;
    seats: number;
    status: string;
  }> = [];

  for (const item of plan) {
    const theme = themes[item.theme];
    const startAt = at(item.offset, item.hour, item.minute);
    const endAt = addMinutes(startAt, theme.duration);
    const groupDeadline = addMinutes(startAt, -120);

    const [result] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, deposit_type, deposit_value,
          group_deadline, sold_seats, status, source, note, mini_visible, published_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RATE', 0.3000, ?, ?, ?, 'SELF', ?, 1, ?)`,
      [
        item.theme,
        theme.room,
        startAt,
        endAt,
        theme.duration,
        theme.buffer,
        item.saleMode,
        theme.min,
        theme.max,
        theme.packagePrice,
        theme.seatPrice,
        groupDeadline,
        item.seats,
        item.status,
        SEED_MARK,
        startAt,
      ],
    );
    const slotId = result.insertId;
    createdSlots.push({
      id: slotId,
      offset: item.offset,
      theme: item.theme,
      hour: item.hour,
      minute: item.minute,
      seats: item.seats,
      status: item.status,
    });

    for (const [roleType, count, difficulty] of theme.roles) {
      await connection.query(
        `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty) VALUES (?, ?, ?, ?)`,
        [slotId, roleType, count, difficulty],
      );
    }
  }

  const participantNames = ['小满', '阿岚', '江舟', '林夏', '何田', '苏晚', '陆青', '周原'];
  const seedOrderNo = (index: number) => `SH${toLocal(new Date()).slice(0, 10).replace(/-/g, '')}${String(index).padStart(4, '0')}`;

  // 硬规则：任何 sold_seats > 0 的场次必须有订单，且订单人数之和 = sold_seats（规格 §7.3）
  const soldSlots = createdSlots.filter((slot) => slot.seats > 0);
  for (const [index, slot] of soldSlots.entries()) {
    const theme = themes[slot.theme];
    const total = theme.seatPrice * slot.seats;
    const deposit = calcDeposit(total, slot.seats, 0.3, 5000);
    const startAt = at(slot.offset, slot.hour, slot.minute);
    const paidAt = addMinutes(startAt, -180);
    const orderStatus =
      slot.status === 'CONFIRMED' ? 'CONFIRMED' : slot.status === 'DONE' ? 'COMPLETED' : 'PENDING_GROUP';
    const orderPaid = slot.status === 'DONE' ? total : deposit;

    const [order] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO booking_order
         (order_no, shop_id, slot_id, user_id, mode, seats, contact_name, contact_phone,
          total_amount, deposit_amount, paid_amount, status, channel, group_deadline, paid_at,
          idempotency_key, remark)
       VALUES (?, 1, ?, ?, 'GROUP', ?, ?, '13900000001', ?, ?, ?, ?, 'SELF', ?, ?, ?, ?)`,
      [
        seedOrderNo(9100 + index),
        slot.id,
        playerUserId,
        slot.seats,
        participantNames[0],
        total,
        deposit,
        orderPaid,
        orderStatus,
        addMinutes(startAt, -120),
        paidAt,
        `seed-slot-${index + 1}`,
        SEED_MARK,
      ],
    );
    for (let seat = 0; seat < slot.seats; seat += 1) {
      await connection.query(
        `INSERT INTO order_participant (order_id, name, phone_masked, is_lead) VALUES (?, ?, '139****0001', ?)`,
        [order.insertId, participantNames[seat % participantNames.length], seat === 0 ? 1 : 0],
      );
    }
    await connection.query(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at)
       VALUES (?, ?, ?, 'WECHAT', ?, 'SUCCESS', ?)`,
      [
        order.insertId,
        `SEEDPAY${order.insertId}`,
        orderStatus === 'COMPLETED' ? 'FULL' : 'DEPOSIT',
        orderPaid,
        paidAt,
      ],
    );
  }

  // D-2 19:00 民国夜行（已散场）：补核销、选角与角色卡，供道具箱「有卡」演示
  const finishedSlot = createdSlots.find(
    (slot) => slot.theme === 2 && slot.offset === -2 && slot.hour === 19,
  );
  if (finishedSlot) {
    const [finishedOrders] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT id, user_id AS userId, total_amount AS totalAmount
         FROM booking_order WHERE slot_id = ? ORDER BY id LIMIT 1`,
      [finishedSlot.id],
    );
    const finishedOrder = finishedOrders[0];
    const [characters] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT id, sort_no AS sortNo, portrait_url AS portraitUrl
         FROM theme_character
        WHERE theme_id = 2 AND status = 'ONLINE'
        ORDER BY sort_no, id
        LIMIT 1`,
    );
    const [characterCounts] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM theme_character WHERE theme_id = 2 AND status = 'ONLINE'`,
    );
    const character = characters[0];
    if (finishedOrder && character) {
      const checkedInAt = at(-2, 18, 52);
      await connection.query(
        `UPDATE booking_order
            SET status = 'COMPLETED', checked_in_at = ?, checked_in_by = 1,
                paid_amount = total_amount
          WHERE id = ?`,
        [checkedInAt, finishedOrder.id],
      );
      await connection.query(
        'UPDATE order_participant SET checked_in_at = ? WHERE order_id = ? AND is_lead = 1',
        [checkedInAt, finishedOrder.id],
      );
      await connection.query(
        `INSERT INTO slot_character_cast
           (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status, active_flag,
            source, assigned_by, assigned_at)
         VALUES (1, ?, 2, ?, ?, ?, 'ASSIGNED', 1, 'ONSITE', 1, ?)`,
        [finishedSlot.id, character.id, finishedOrder.id, finishedOrder.userId, at(-2, 18, 40)],
      );
      const total = Math.max(1, Number(characterCounts[0]?.cnt ?? 1));
      const index = Math.min(total, Math.max(1, Number(character.sortNo ?? 0) + 1));
      const pad = (value: number) => String(value).padStart(2, '0');
      await connection.query(
        `INSERT IGNORE INTO order_role_card
           (order_id, slot_id, shop_id, character_id, card_no, asset_url, status, issued_at)
         VALUES (?, ?, 1, ?, ?, ?, 'ISSUED', ?)`,
        [
          finishedOrder.id,
          finishedSlot.id,
          character.id,
          `${pad(index)}/${pad(total)}`,
          character.portraitUrl,
          checkedInAt,
        ],
      );
    }
  }

  // D0 19:00 已成局的雾港场次：配 DM/NPC 任务与开场检查表，供员工端/工作台演示
  const confirmedSlot = createdSlots.find(
    (slot) => slot.theme === 1 && slot.offset === 0 && slot.hour === 19,
  );
  if (confirmedSlot) {
    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at, confirm_at)
       VALUES (1, ?, 1, 'DM', '港务长', 'A', 'PER_SHOW', 30000, 'CONFIRMED', 1, ?, ?)`,
      [confirmedSlot.id, at(0, 10, 0), at(0, 10, 5)],
    );
    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at, confirm_at)
       VALUES (1, ?, 3, 'NPC', '报馆记者', 'B', 'PER_SHOW', 18000, 'CONFIRMED', 1, ?, ?)`,
      [confirmedSlot.id, at(0, 10, 1), at(0, 10, 8)],
    );
    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at)
       VALUES (1, ?, 4, 'NPC', '码头苦力', 'C', 'PER_SHOW', 15000, 'PENDING', 1, ?)`,
      [confirmedSlot.id, at(0, 10, 2)],
    );

    const [record] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO checklist_record (slot_id, room_id, type, template_id, status)
       VALUES (?, 1, 'OPEN', 1, 'DRAFT')`,
      [confirmedSlot.id],
    );
    const [items] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT item_key AS itemKey, label, group_name AS groupName, required FROM checklist_template_item WHERE template_id = 1 ORDER BY sort_no`,
    );
    for (const [index, item] of items.entries()) {
      const checked = index < 4 ? 1 : 0;
      await connection.query(
        `INSERT INTO checklist_record_item (record_id, item_key, label, group_name, required, checked, checked_by, checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.insertId,
          item.itemKey,
          item.label,
          item.groupName,
          item.required,
          checked,
          checked ? 1 : null,
          checked ? at(0, 18, 30) : null,
        ],
      );
    }
  }

  await seedPlatformOps(connection);

  const [counts] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT (SELECT COUNT(*) FROM slot) AS slots, (SELECT COUNT(*) FROM booking_order) AS orders,
            (SELECT COUNT(*) FROM task) AS tasks, (SELECT COUNT(*) FROM checklist_record) AS checklists,
            (SELECT COUNT(*) FROM ops_user) AS opsUsers`,
  );
  console.log('✓ 种子数据完成', counts[0]);
  await connection.end();
}

/**
 * B3-1 平台运营 seed（可重复执行）：
 * - 17 个 ops.* 权限码与 5 个平台角色（沿用 c5b5472 基线数据，B3-1a 补 ops.shop.read）；
 * - notify_scene 补齐代码已使用的 N-18～N-23；
 * - 平台管理员账号仅在设置 OPS_BOOTSTRAP_PASSWORD 时创建，密码不写死；
 *   已存在同手机号账号时保留原密码，避免重跑覆盖人工改密。
 */
async function seedPlatformOps(connection: mysql.Connection): Promise<void> {
  console.log('→ 写入平台运营角色/权限与通知场景字典');

  await connection.query(
    `INSERT INTO sys_permission (code, name, module, sort_no) VALUES
       ('ops.tenant.manage',      '商户开通/停用',       'ops_tenant',  300),
       ('ops.tenant.read',        '商户查看',           'ops_tenant',  310),
       ('ops.plan.manage',        '套餐与账期记录',     'ops_tenant',  320),
       ('ops.shop.inspect',       '门店巡检',           'ops_shop',    330),
       ('ops.shop.force',         '门店强制干预',       'ops_shop',    340),
       ('ops.shop.read',          '门店只读查看',       'ops_shop',    345),
       ('ops.theme.review',       '主题审核',           'ops_content', 350),
       ('ops.theme.force_offline','主题强制下架',       'ops_content', 360),
       ('ops.banner.manage',      '运营位与公告',       'ops_content', 370),
       ('ops.template.manage',    '消息模板维护',       'ops_content', 380),
       ('ops.ticket.handle',      '工单处理',           'ops_support', 390),
       ('ops.refund.force',       '强制退款/财务复核',  'ops_trade',   400),
       ('ops.reconcile.view',     '支付对账',           'ops_trade',   410),
       ('ops.order.read',         '订单只读查询',       'ops_trade',   420),
       ('ops.data.view',          '平台数据看板',       'ops_data',    430),
       ('ops.audit.view',         '全量审计查询',       'ops_system',  440),
       ('ops.user.manage',        '平台账号与角色',     'ops_system',  450)
     ON DUPLICATE KEY UPDATE name = VALUES(name), module = VALUES(module), sort_no = VALUES(sort_no)`,
  );

  await connection.query(
    `INSERT INTO ops_role (code, name, description, status) VALUES
       ('PLATFORM_ADMIN',   '平台超管',   '账号、角色、租户开通、全局配置',           'ACTIVE'),
       ('PLATFORM_OPS',     '平台运营',   '商户/门店运营、运营位、活动、指标',         'ACTIVE'),
       ('CONTENT_REVIEWER', '内容审核',   '主题备案与素材合规审核、下架',             'ACTIVE'),
       ('PLATFORM_CS',      '平台客服',   '工单、退款异常跟进、门店支持',             'ACTIVE'),
       ('PLATFORM_FINANCE', '平台财务',   '对账、退款复核、账期记录（只读为主）',     'ACTIVE')
     ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), status = VALUES(status)`,
  );

  await connection.query(
    `INSERT IGNORE INTO ops_role_permission (role_code, permission_code, access_level)
     SELECT 'PLATFORM_ADMIN', code, 'WRITE' FROM sys_permission WHERE module LIKE 'ops%'`,
  );

  await connection.query(
    `INSERT INTO ops_role_permission (role_code, permission_code, access_level) VALUES
       ('PLATFORM_OPS','ops.tenant.manage','APPROVAL'),
       ('PLATFORM_OPS','ops.tenant.read','WRITE'),
       ('PLATFORM_OPS','ops.plan.manage','WRITE'),
       ('PLATFORM_OPS','ops.shop.inspect','WRITE'),
       ('PLATFORM_OPS','ops.shop.force','APPROVAL'),
       ('PLATFORM_OPS','ops.shop.read','READ'),
       ('PLATFORM_OPS','ops.theme.review','APPROVAL'),
       ('PLATFORM_OPS','ops.theme.force_offline','APPROVAL'),
       ('PLATFORM_OPS','ops.banner.manage','WRITE'),
       ('PLATFORM_OPS','ops.template.manage','WRITE'),
       ('PLATFORM_OPS','ops.ticket.handle','READ'),
       ('PLATFORM_OPS','ops.reconcile.view','READ'),
       ('PLATFORM_OPS','ops.order.read','READ'),
       ('PLATFORM_OPS','ops.data.view','WRITE'),
       ('PLATFORM_OPS','ops.audit.view','READ'),
       ('CONTENT_REVIEWER','ops.theme.review','WRITE'),
       ('CONTENT_REVIEWER','ops.theme.force_offline','WRITE'),
       ('CONTENT_REVIEWER','ops.shop.inspect','READ'),
       ('CONTENT_REVIEWER','ops.shop.read','READ'),
       ('CONTENT_REVIEWER','ops.order.read','READ'),
       ('CONTENT_REVIEWER','ops.data.view','READ'),
       ('CONTENT_REVIEWER','ops.audit.view','READ'),
       ('PLATFORM_CS','ops.ticket.handle','WRITE'),
       ('PLATFORM_CS','ops.refund.force','APPROVAL'),
       ('PLATFORM_CS','ops.order.read','READ'),
       ('PLATFORM_CS','ops.shop.inspect','READ'),
       ('PLATFORM_CS','ops.shop.read','READ'),
       ('PLATFORM_CS','ops.tenant.read','READ'),
       ('PLATFORM_FINANCE','ops.refund.force','WRITE'),
       ('PLATFORM_FINANCE','ops.ticket.handle','WRITE'),
       ('PLATFORM_FINANCE','ops.reconcile.view','WRITE'),
       ('PLATFORM_FINANCE','ops.plan.manage','READ'),
       ('PLATFORM_FINANCE','ops.shop.read','READ'),
       ('PLATFORM_FINANCE','ops.order.read','READ'),
       ('PLATFORM_FINANCE','ops.data.view','READ'),
       ('PLATFORM_FINANCE','ops.audit.view','READ')
     ON DUPLICATE KEY UPDATE access_level = VALUES(access_level)`,
  );

  await connection.query(
    `INSERT INTO dict_item (dict_code, item_value, item_label, tag_type, sort_no) VALUES
       ('notify_scene','N-18','关注门店新场次','primary',180),
       ('notify_scene','N-19','玩家退款申请','warning',190),
       ('notify_scene','N-20','角色确认','primary',200),
       ('notify_scene','N-21','NPC 缺口补位邀请','warning',210),
       ('notify_scene','N-22','开场前缺口汇总','danger',220),
       ('notify_scene','N-23','退款结果','info',230)
     ON DUPLICATE KEY UPDATE item_label = VALUES(item_label), tag_type = VALUES(tag_type),
                             sort_no = VALUES(sort_no)`,
  );

  const phone = process.env.OPS_BOOTSTRAP_PHONE ?? '13700000000';
  const password = process.env.OPS_BOOTSTRAP_PASSWORD ?? '';
  if (!password) {
    console.log('  · 未设置 OPS_BOOTSTRAP_PASSWORD，跳过平台管理员账号创建');
    return;
  }

  const [existing] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT id FROM ops_user WHERE phone = ? LIMIT 1`,
    [phone],
  );
  if (existing.length) {
    console.log(`  · 平台管理员 ${phone} 已存在，保留原密码`);
    return;
  }

  const passwordHash = await hash(password, 10);
  await connection.query(
    `INSERT INTO ops_user (phone, name, password_hash, role_code, password_changed_at)
     VALUES (?, ?, ?, 'PLATFORM_ADMIN', NOW())`,
    [phone, process.env.OPS_BOOTSTRAP_NAME ?? '平台管理员', passwordHash],
  );
  console.log(`  · 已创建平台管理员 ${phone}（PLATFORM_ADMIN）`);
}

main().catch((error) => {
  console.error('✗ 种子数据失败', error);
  process.exit(1);
});
