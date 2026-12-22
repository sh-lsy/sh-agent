<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import LiveModelRunner from './LiveModelRunner.vue';
import type {
  ResidentDailyRoutineItem,
  ResidentMemoryHit,
  TownDialogue,
  TownInjectedEvent,
  TownLocation,
  TownLocationId,
  TownLocationKind,
} from '@apps/types.js';

// ============================================================================
// 与 learning/05-applications/src/cyber-town 对齐的世界数据、记忆与对话规则
// ============================================================================

const DEFAULT_EMBEDDING_DIMENSIONS = 128;
const DEFAULT_REFLECTION_INTERVAL = 2;
const DEFAULT_MAX_RECENT_DIALOGUES = 12;
const REFLECTION_IMPORTANCE = 0.85;
const SEED_SPACING_MS = 12 * 60 * 60 * 1000;
const RECENCY_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;
const TICK_MS = 2 * 60 * 60 * 1000;
const BASE_TIME = 1_760_000_000_000;
const MEMORY_ALPHA = 0.65;
const MEMORY_MIN_SCORE = 0.05;
const DEFAULT_TOP_K = 3;

const RAIN_RE = /雨/;
const DISRUPTIVE_RE = /雨|停电|关闭|闭馆|取消|故障|施工|暂停/;
const ATTRACTION_RE = /品鉴|品尝|活动|市集|分享|开业|促销|演出|展览/;

interface TownLocationEx extends TownLocation {
  id: TownLocationId;
  name: string;
  kind: TownLocationKind;
  capacity: number;
  openHours: string;
  adjacent: TownLocationId[];
  x: number;
  y: number;
}

const LOCATIONS: TownLocationEx[] = [
  {
    id: 'plaza',
    name: '中央广场',
    description: '小镇的中心广场，连接着咖啡馆、图书馆、公园、工作室与市集。',
    kind: 'outdoor',
    capacity: 40,
    openHours: '全天',
    adjacent: ['cafe', 'library', 'park', 'office', 'market'],
    x: 50,
    y: 50,
  },
  {
    id: 'cafe',
    name: '晨光咖啡馆',
    description: '飘着手冲香气的小店，适合聊天、速写与整理思路。',
    kind: 'commercial',
    capacity: 20,
    openHours: '07:00-22:00',
    adjacent: ['plaza', 'office', 'market'],
    x: 26,
    y: 34,
  },
  {
    id: 'library',
    name: '静思图书馆',
    description: '靠窗有长桌与安静阅览区，是查资料和写笔记的好去处。',
    kind: 'public',
    capacity: 30,
    openHours: '09:00-21:00',
    adjacent: ['plaza', 'office', 'park'],
    x: 74,
    y: 30,
  },
  {
    id: 'park',
    name: '河畔公园',
    description: '沿河步道与树荫长椅，适合晨跑、散步和找灵感。',
    kind: 'outdoor',
    capacity: 50,
    openHours: '全天',
    adjacent: ['plaza', 'library', 'market'],
    x: 22,
    y: 72,
  },
  {
    id: 'office',
    name: '创客工作室',
    description: '带大白板和长桌的共享空间，架构评审与数据分析都在这里进行。',
    kind: 'commercial',
    capacity: 16,
    openHours: '08:00-22:00',
    adjacent: ['plaza', 'cafe', 'library'],
    x: 76,
    y: 70,
  },
  {
    id: 'market',
    name: '街角市集',
    description: '摊位错落的露天市集，能买到新鲜水果、烘焙点心和小玩意。',
    kind: 'outdoor',
    capacity: 35,
    openHours: '07:00-20:00',
    adjacent: ['plaza', 'cafe', 'park'],
    x: 52,
    y: 84,
  },
];

const LOCATION_MAP = new Map<TownLocationId, TownLocationEx>(
  LOCATIONS.map((location) => [location.id, location])
);

const LOCATION_ICONS: Record<TownLocationId, string> = {
  plaza: '🏛️',
  cafe: '☕',
  library: '📚',
  park: '🌳',
  office: '💻',
  market: '🧺',
  gym: '🏋️',
  home: '🏠',
  school: '🏫',
  restaurant: '🍜',
};

const LOCATION_KIND_LABEL: Record<TownLocationKind, string> = {
  outdoor: '户外',
  commercial: '商业',
  public: '公共',
  residential: '居住',
};

interface TownResidentProfile {
  id: string;
  name: string;
  age: number;
  occupation: string;
  traits: string[];
  bigFive: {
    openness: number;
    conscientiousness: number;
    extraversion: number;
    agreeableness: number;
    neuroticism: number;
  };
  hobbies: string[];
  values: string[];
  speakingStyle: string;
  workplaceLocationId: TownLocationId;
  dailyRoutine: ResidentDailyRoutineItem[];
  seedMemories: string[];
}

const RESIDENTS: TownResidentProfile[] = [
  {
    id: 'lin-shen',
    name: '林深',
    age: 34,
    occupation: '系统架构师',
    traits: ['理性', '克制', '条理清晰', '慢热'],
    bigFive: {
      openness: 0.62,
      conscientiousness: 0.9,
      extraversion: 0.32,
      agreeableness: 0.58,
      neuroticism: 0.25,
    },
    hobbies: ['架构设计', '手冲咖啡', '围棋', '夜跑'],
    values: ['可靠性', '长期主义', '清晰边界'],
    speakingStyle: '理性克制，先给结论再列依据，常用“先……再……”',
    workplaceLocationId: 'office',
    dailyRoutine: [
      { time: '08:00', locationId: 'cafe', activity: '买一杯手冲，梳理当天任务' },
      { time: '10:00', locationId: 'office', activity: '主持架构评审' },
      { time: '12:00', locationId: 'cafe', activity: '简餐并读技术文章' },
      { time: '14:00', locationId: 'library', activity: '核对接口文档与边界条件' },
      { time: '16:00', locationId: 'office', activity: '写代码并做单元验证' },
      { time: '18:00', locationId: 'plaza', activity: '下班后散步放空' },
      { time: '20:00', locationId: 'office', activity: '复盘当天设计取舍' },
    ],
    seedMemories: [
      '我习惯把复杂系统拆成小模块，写清边界再动手实现。',
      '晨光咖啡馆的手冲耶加雪菲酸质明亮，适合在架构评审前整理思路。',
      '静思图书馆靠窗的位置最安静，我常在那里核对技术文档。',
      '我相信可靠的系统来自清晰的接口约定和可重复的验证。',
    ],
  },
  {
    id: 'su-wan',
    name: '苏晚',
    age: 29,
    occupation: '晨光咖啡馆主理人',
    traits: ['热情', '细致', '善于倾听', '爱操心'],
    bigFive: {
      openness: 0.78,
      conscientiousness: 0.72,
      extraversion: 0.86,
      agreeableness: 0.9,
      neuroticism: 0.4,
    },
    hobbies: ['手冲咖啡', '烘焙', '插花', '逛市集'],
    values: ['真诚待人', '用心做好一杯咖啡', '社区温度'],
    speakingStyle: '热情细致，语气亲切，爱用“呀”“呢”和关心的反问',
    workplaceLocationId: 'cafe',
    dailyRoutine: [
      { time: '08:00', locationId: 'cafe', activity: '开门烘焙并磨好第一壶豆子' },
      { time: '10:00', locationId: 'cafe', activity: '招呼客人，推荐今日手冲' },
      { time: '12:00', locationId: 'market', activity: '去市集挑选新鲜水果' },
      { time: '14:00', locationId: 'cafe', activity: '在窗边测试新品配方' },
      { time: '16:00', locationId: 'plaza', activity: '去广场给熟客送试饮' },
      { time: '18:00', locationId: 'cafe', activity: '准备傍晚的甜点与咖啡' },
      { time: '20:00', locationId: 'plaza', activity: '收店后去广场散步' },
    ],
    seedMemories: [
      '我每天早上都会先磨好第一壶豆子，让晨光咖啡馆飘满香气。',
      '街角市集的阿婆每周三会送来新鲜水果，我总爱挑最甜的那一篮。',
      '给客人推荐手冲前，我会先问清对方喜欢偏酸还是偏醇的口味。',
      '中央广场傍晚很热闹，我收店后喜欢去那里看看大家。',
    ],
  },
  {
    id: 'zhou-ming',
    name: '周明',
    age: 27,
    occupation: '独立产品设计师',
    traits: ['好奇', '跳脱', '爱观察', '点子多'],
    bigFive: {
      openness: 0.93,
      conscientiousness: 0.5,
      extraversion: 0.74,
      agreeableness: 0.68,
      neuroticism: 0.35,
    },
    hobbies: ['速写', '城市漫步', '摄影', '尝鲜'],
    values: ['好玩', '以人为本', '保持好奇'],
    speakingStyle: '跳脱好奇，爱用比喻和感叹，常把观察变成设计灵感',
    workplaceLocationId: 'office',
    dailyRoutine: [
      { time: '08:00', locationId: 'park', activity: '晨跑并观察公园里的人和植物' },
      { time: '10:00', locationId: 'cafe', activity: '在窗边速写，记录设计灵感' },
      { time: '12:00', locationId: 'park', activity: '在河畔长椅野餐' },
      { time: '14:00', locationId: 'plaza', activity: '观察广场上的人群与摊位' },
      { time: '16:00', locationId: 'cafe', activity: '和邻座聊产品点子' },
      { time: '18:00', locationId: 'market', activity: '逛市集找包装与配色灵感' },
      { time: '20:00', locationId: 'plaza', activity: '看广场夜景，随手拍照' },
    ],
    seedMemories: [
      '我喜欢坐在咖啡馆窗边速写，看路人走路的样子就能冒出三个点子。',
      '河畔公园的风声和树影是最好的配色参考，我常去那里散步找灵感。',
      '中央广场来来往往的人流，是观察大家真实需求的最佳样本。',
      '每次尝鲜新口味，我都忍不住想给它设计一套包装和故事。',
    ],
  },
  {
    id: 'chen-che',
    name: '陈澈',
    age: 31,
    occupation: '数据研究员',
    traits: ['严谨', '爱观察', '耐心', '慢热'],
    bigFive: {
      openness: 0.7,
      conscientiousness: 0.88,
      extraversion: 0.38,
      agreeableness: 0.62,
      neuroticism: 0.3,
    },
    hobbies: ['阅读', '做笔记', '统计建模', '散步'],
    values: ['证据', '严谨', '可复现'],
    speakingStyle: '严谨温和，习惯先描述观察到的事实，再补一句推论',
    workplaceLocationId: 'library',
    dailyRoutine: [
      { time: '08:00', locationId: 'library', activity: '晨读并整理观察笔记' },
      { time: '10:00', locationId: 'office', activity: '清洗数据并跑统计模型' },
      { time: '12:00', locationId: 'park', activity: '沿河散步，让大脑休息' },
      { time: '14:00', locationId: 'library', activity: '查阅文献并核对结论' },
      { time: '16:00', locationId: 'office', activity: '梳理白板上的变量关系' },
      { time: '18:00', locationId: 'park', activity: '傍晚慢跑并记录异常数据点' },
      { time: '20:00', locationId: 'library', activity: '整理当天的数据笔记' },
    ],
    seedMemories: [
      '我习惯把每天的观察记成条目，标注时间、地点和可能的解释。',
      '静思图书馆的长桌很适合整理数据笔记，光线稳定也不容易分心。',
      '创客工作室的白板够大，适合把变量之间的关系画出来。',
      '河畔公园午后的散步能让我重新审视那些反常的数据点。',
    ],
  },
];

const PRESET_TOWN_EVENTS: Array<Omit<TownInjectedEvent, 'tick' | 'createdAt'>> = [
  {
    id: 'preset-rain-plaza',
    title: '中央广场突然下起大雨',
    description: '午后乌云压到广场上空，豆大的雨点说来就来，露天活动纷纷暂停。',
    scope: 'global',
    locationId: 'plaza',
    impact: '户外地点暂不适合久留，居民倾向改去咖啡馆、图书馆或工作室避雨。',
  },
  {
    id: 'preset-cafe-pour-over',
    title: '晨光咖啡馆举办手冲新品品鉴会',
    description: '苏晚准备了三支不同产区的新豆子，邀请小镇居民到咖啡馆免费品鉴。',
    scope: 'location',
    locationId: 'cafe',
    impact: '咖啡馆人气上升，居民聊起手冲新品的风味与包装。',
  },
  {
    id: 'preset-library-outage',
    title: '图书馆临时停电一小时',
    description: '静思图书馆所在街区线路检修，阅览区照明与插座暂时无法使用。',
    scope: 'location',
    locationId: 'library',
    impact: '图书馆阅览暂停，居民转向咖啡馆或工作室继续手头的事。',
  },
];

const RESIDENT_INDEX = new Map(RESIDENTS.map((profile, index) => [profile.id, index]));
const RESIDENT_ORDER = RESIDENTS.map((profile) => profile.id);

// 六地点邻接虚线（无向去重）
const MAP_EDGES: Array<{ from: TownLocationEx; to: TownLocationEx; id: string }> = [];
for (const from of LOCATIONS) {
  for (const neighborId of from.adjacent) {
    if (from.id.localeCompare(neighborId) < 0) {
      const to = LOCATION_MAP.get(neighborId);
      if (to) MAP_EDGES.push({ from, to, id: `${from.id}-${neighborId}` });
    }
  }
}

const RESIDENT_OFFSETS = [
  { dx: -4.2, dy: 5.2 },
  { dx: 4.2, dy: 5.2 },
  { dx: -4.2, dy: 8.8 },
  { dx: 4.2, dy: 8.8 },
] as const;

const EVENT_LINES: Record<string, Record<'rain' | 'coffee' | 'outage', string[]>> = {
  'lin-shen': {
    rain: [
      '广场那边突然下起大雨了，先避雨，再按原计划调整路线。',
      '雨来得急，户外安排先放一放，去室内把要做的事做完更稳妥。',
    ],
    coffee: [
      '咖啡馆有手冲新品品鉴会，先把手头评审收尾，再去尝一杯。',
      '手冲品鉴会是个交流的好机会，正好看看大家对风味的偏好。',
    ],
    outage: [
      '图书馆临时停电，阅览室光线不够，先换到工作室继续看文档。',
      '停电一小时而已，先把资料备份好，再转去有插座的地方。',
    ],
  },
  'su-wan': {
    rain: [
      '广场下大雨啦！大家快进来坐坐，我给你们倒杯热咖啡暖暖身子。',
      '下雨天最适合待在咖啡馆了，窗边位置我给你们留着呢。',
    ],
    coffee: [
      '晨光咖啡馆的手冲新品品鉴会开始啦，快来尝尝新到的豆子呀！',
      '这次的品鉴会我准备了三支不同产区的豆子，你一定得帮我尝尝看。',
    ],
    outage: [
      '图书馆停电啦？那来咖啡馆坐坐吧，窗边光线好，我刚烘好一炉点心呢。',
      '停电一小时怪不方便的，要不要来我这儿歇歇，喝杯热的手冲？',
    ],
  },
  'zhou-ming': {
    rain: [
      '哇，广场居然下大雨了！正好，躲在屋檐下看雨说不定能画出新灵感。',
      '这雨下得太突然了，像有人把天空的图层一下调暗了。',
    ],
    coffee: [
      '听说咖啡馆有手冲品鉴会，我得去凑个热闹，说不定能尝出新的包装灵感！',
      '手冲新品品鉴会？这种尝鲜的机会怎么能少了我。',
    ],
    outage: [
      '图书馆停电一小时，正好趁机出来透透气，换个地方找灵感。',
      '停电就当给大脑放个假，说不定在窗边发呆能想到好点子。',
    ],
  },
  'chen-che': {
    rain: [
      '我记一笔：广场突降大雨。户外活动得改期，先到室内避雨更稳妥。',
      '观察到降雨来得很快，广场那边应该积了不少水，绕开比较好。',
    ],
    coffee: [
      '咖啡馆办手冲品鉴会，正好可以观察一下大家对新风味的偏好差异。',
      '手冲品鉴会挺值得去的，我有点好奇不同豆子的风味评分会怎么分布。',
    ],
    outage: [
      '图书馆临时停电，阅览室光线不够，我先把笔记整理完再换个地方。',
      '停电一小时，正好记下来：重要资料平时要多留一份离线备份。',
    ],
  },
};

const GENERIC_EVENT_LINES: Record<string, (title: string) => string> = {
  'lin-shen': (title) => `听说「${title}」，先确认影响范围，再决定下一步。`,
  'su-wan': (title) => `听说了吗，「${title}」，大家最近都在聊这件事呢。`,
  'zhou-ming': (title) => `听说了吗，「${title}」！这种新鲜事我最感兴趣了。`,
  'chen-che': (title) => `我注意到「${title}」，先记录下来，回头再核对具体情况。`,
};

const MEMORY_LINE_TEMPLATES: Record<string, string[]> = {
  'lin-shen': [
    '我记得：{hint}——这次也先按这个思路把边界理清。',
    '之前的经验是：{hint}——所以先确认关键约束再动手。',
  ],
  'su-wan': [
    '突然想起：{hint}——今天也想把这份用心带给大家呀。',
    '我一直记着：{hint}——所以总想让店里多一点温度呢。',
  ],
  'zhou-ming': [
    '想起一个好玩的观察：{hint}——说不定今天能从这里找到新点子！',
    '脑子里冒出之前记下的：{hint}——好像又能用上了！',
  ],
  'chen-che': [
    '记录里写着：{hint}——所以我想再核对一下。',
    '我记得之前的笔记：{hint}——今天也许还能验证它。',
  ],
};

const LOCATION_LINE_TEMPLATES: Record<string, string[]> = {
  'lin-shen': [
    '在{location}先把今天最重要的三件事排个序，再逐项推进。',
    '{location}挺适合整理思路，关键是把取舍理由写清楚。',
  ],
  'su-wan': [
    '{location}今天人气不错呢，有什么需要帮忙的尽管说呀。',
    '在{location}遇到熟人真开心，要不要坐下喝杯热的？',
  ],
  'zhou-ming': [
    '{location}总能看到有意思的细节，我正打算四处看看！',
    '在{location}发呆也能冒出点子，你要不要一起来找灵感？',
  ],
  'chen-che': [
    '{location}的观察条件不错，我先把看到的情况记下来。',
    '在{location}正好可以核对一下今天的数据和笔记。',
  ],
};

const REPLY_PREFIX: Record<string, string[]> = {
  'lin-shen': ['你说得有道理，', '顺着你的话补充一点，'],
  'su-wan': ['没错呀，', '我也这么觉得，'],
  'zhou-ming': ['哈哈，这个角度有意思！', '没错没错！'],
  'chen-che': ['听到你这么说，我也补充一点：', '我同意你的观察，'],
};

const REFLECTION_INSIGHTS: Record<string, string> = {
  'lin-shen': '把变化拆成可验证的小步骤，比临时推翻整套计划更可靠',
  'su-wan': '用心倾听客人的需要，一杯咖啡也能拉近人与人的距离',
  'zhou-ming': '新鲜的体验和日常观察，往往就是下一个灵感的起点',
  'chen-che': '先记录观察到的事实，再慢慢寻找数据背后的解释',
};

function formatTickTime(tick: number): string {
  const safeTick = Number.isFinite(tick) ? Math.floor(tick) : 0;
  const hour = (((8 + safeTick * 2) % 24) + 24) % 24;
  return `${String(hour).padStart(2, '0')}:00`;
}

function clockMs(tick: number): number {
  return BASE_TIME + tick * TICK_MS;
}

function locationName(id: TownLocationId): string {
  return LOCATION_MAP.get(id)?.name ?? id;
}

function routineAt(
  profile: TownResidentProfile,
  tick: number
): ResidentDailyRoutineItem | undefined {
  const routine = profile.dailyRoutine;
  if (routine.length === 0) return undefined;
  const time = formatTickTime(tick);
  const sorted = [...routine].sort((left, right) => left.time.localeCompare(right.time));
  const exact = sorted.find((item) => item.time === time);
  if (exact) return exact;
  if (time < sorted[0]!.time) return sorted[sorted.length - 1]!;
  let chosen = sorted[0]!;
  for (const item of sorted) {
    if (item.time <= time) chosen = item;
    else break;
  }
  return chosen;
}

function shorten(text: string, max = 26): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function toHint(content: string): string {
  const insightIndex = content.indexOf('意识到，');
  const cropped = insightIndex >= 0 ? content.slice(insightIndex + '意识到，'.length) : content;
  const cleaned = cropped
    .replace(/【[^】]*】/g, '')
    .replace(/^我/, '')
    .replace(/[。！？!?，,；;…\s]+$/u, '')
    .trim();
  return shorten(cleaned || content, 26);
}

function describeInjectedEvent(event: TownInjectedEvent): string {
  const impact = event.impact ? `（影响：${event.impact}）` : '';
  return `【突发事件】${event.title}：${event.description}${impact}`;
}

type EventCategory = 'rain' | 'coffee' | 'outage' | 'generic';

function classifyEvent(event: { title: string; description: string; impact?: string }): EventCategory {
  const text = `${event.title} ${event.description} ${event.impact ?? ''}`;
  if (RAIN_RE.test(text)) return 'rain';
  if (/咖啡|手冲/.test(text)) return 'coffee';
  if (/停电/.test(text)) return 'outage';
  return 'generic';
}

// ---------------------------------------------------------------------------
// 纯 TS 哈希嵌入器与混合检索评分（与 @infra/memory/embedder + vector-memory 一致）
// ---------------------------------------------------------------------------

const CJK_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const LATIN_WORD_RE = /[a-z0-9]+(?:[-_'][a-z0-9]+)*/g;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function cjkBigrams(run: string): string[] {
  if (run.length <= 2) return [run];
  const terms: string[] = [];
  for (let i = 0; i < run.length - 1; i += 1) terms.push(run.slice(i, i + 2));
  return terms;
}

function extractSearchTerms(text: string): string[] {
  const lower = text.toLowerCase();
  const seen = new Set<string>();
  const terms: string[] = [];
  const push = (term: string) => {
    if (!term || seen.has(term)) return;
    seen.add(term);
    terms.push(term);
  };
  for (const match of lower.matchAll(LATIN_WORD_RE)) push(match[0]);
  for (const match of lower.matchAll(CJK_RUN_RE)) {
    for (const term of cjkBigrams(match[0])) push(term);
  }
  return terms;
}

function scoreKeywordMatch(query: string, haystack: string): number {
  const terms = extractSearchTerms(query);
  const lower = haystack.toLowerCase();
  if (terms.length === 0) return 0;
  let matched = 0;
  for (const term of terms) {
    if (lower.includes(term)) matched += 1;
  }
  let score = matched / terms.length;
  const phrase = query.trim().toLowerCase();
  if (phrase.length > 0 && lower.includes(phrase)) score = 1;
  return clamp01(score);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, similarity));
}

function hashString(text: string, seed: number): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function embedText(text: string, dimensions = DEFAULT_EMBEDDING_DIMENSIONS): number[] {
  const lower = text.toLowerCase();
  const weights = new Map<string, number>();
  const add = (feature: string, weight: number) => {
    weights.set(feature, (weights.get(feature) ?? 0) + weight);
  };
  for (const term of extractSearchTerms(lower)) add(`term:${term}`, 1);
  for (const match of lower.matchAll(CJK_RUN_RE)) {
    for (const char of match[0]) add(`char:${char}`, 0.25);
  }
  for (const match of lower.matchAll(LATIN_WORD_RE)) {
    const word = match[0];
    if (word.length < 4) continue;
    for (let i = 0; i < word.length - 2; i += 1) {
      add(`gram:${word.slice(i, i + 3)}`, 0.15);
    }
  }
  const vector = new Array<number>(dimensions).fill(0);
  for (const [feature, weight] of weights.entries()) {
    const index = hashString(feature, 0x9e3779b1) % dimensions;
    const sign = (hashString(feature, 0x85ebca6b) & 1) === 0 ? 1 : -1;
    vector[index] = (vector[index] ?? 0) + sign * weight;
  }
  let normSquared = 0;
  for (const value of vector) normSquared += value * value;
  if (normSquared === 0) return vector;
  const norm = Math.sqrt(normSquared);
  for (let i = 0; i < vector.length; i += 1) vector[i] = (vector[i] ?? 0) / norm;
  return vector;
}

// ---------------------------------------------------------------------------
// 小镇运行时：居民状态、独立记忆库、事件注入、Tick 推进与离线对话
// ---------------------------------------------------------------------------

type MemoryKind = 'episodic' | 'semantic' | 'procedural' | 'working';

interface MemoryRecord {
  id: string;
  content: string;
  kind: MemoryKind;
  tags: string[];
  importance: number;
  createdAt: number;
  lastAccessedAt: number;
  accessCount: number;
  vector: number[];
}

interface ScoredMemory {
  record: MemoryRecord;
  score: number;
  vectorScore: number;
  keywordScore: number;
  recencyScore: number;
}

interface ResidentStateView {
  residentId: string;
  name: string;
  locationId: TownLocationId;
  activity: string;
  mood: string;
  energy: number;
  hunger: number;
  currentGoal: string;
  lastSpokeAtTick?: number;
  updatedAtTick: number;
  memoryHits: ResidentMemoryHit[];
}

interface ResidentRuntime {
  profile: TownResidentProfile;
  memories: MemoryRecord[];
  state: ResidentStateView;
  lastHits: ResidentMemoryHit[];
}

interface SpeechBubble {
  content: string;
  tick: number;
  timeLabel: string;
  listenerName: string;
  locationId: TownLocationId;
}

interface DialogueRecord extends TownDialogue {
  taskId: string;
  targetAgent: string;
  taskState: 'completed';
}

interface ReflectionEntry {
  tick: number;
  timeLabel: string;
  content: string;
  importance: number;
  memoryId: string;
}

interface TownSummaryView {
  tick: number;
  timeLabel: string;
  dialogueCount: number;
  activeResidentIds: string[];
  highlight: string;
  highlights: string[];
  injectedEventIds: string[];
}

interface TownRuntime {
  tick: number;
  timeLabel: string;
  residents: ResidentRuntime[];
  injectedEvents: TownInjectedEvent[];
  dialogues: DialogueRecord[];
  speech: Record<string, SpeechBubble>;
  reflections: Record<string, ReflectionEntry[]>;
  knownBy: Record<string, string[]>;
  processedBy: Record<string, string[]>;
  seq: number;
  lastSummary?: TownSummaryView;
}

interface MemoryInput {
  content: string;
  kind: MemoryKind;
  tags: string[];
  importance: number;
  createdAt?: number;
}

interface DialoguePayload {
  tick: number;
  timeLabel: string;
  round: number;
  locationId: TownLocationId;
  locationName: string;
  partnerId: string;
  partnerName: string;
  partnerLastLine?: string;
  events?: Array<{ id: string; title: string; description: string; impact?: string }>;
  memoryHits?: Array<{ content: string; score: number; kind?: string }>;
}

function addMemory(runtime: TownRuntime, resident: ResidentRuntime, input: MemoryInput): MemoryRecord {
  runtime.seq += 1;
  const createdAt = input.createdAt ?? clockMs(runtime.tick);
  const record: MemoryRecord = {
    id: `memory-${resident.profile.id}-${String(runtime.seq).padStart(4, '0')}`,
    content: input.content,
    kind: input.kind,
    tags: [...input.tags],
    importance: clamp01(input.importance),
    createdAt,
    lastAccessedAt: createdAt,
    accessCount: 0,
    vector: embedText(input.content, DEFAULT_EMBEDDING_DIMENSIONS),
  };
  resident.memories.push(record);
  return record;
}

function searchMemories(
  resident: ResidentRuntime,
  query: string,
  topK: number,
  now: number
): ScoredMemory[] {
  const limit = Math.max(0, Math.floor(topK));
  if (limit === 0 || resident.memories.length === 0) return [];
  const queryVector = embedText(query, DEFAULT_EMBEDDING_DIMENSIONS);
  const scored: ScoredMemory[] = [];
  for (const record of resident.memories) {
    const vectorScore = clamp01(cosineSimilarity(queryVector, record.vector));
    const haystack =
      record.tags.length > 0 ? `${record.content}\n${record.tags.join(' ')}` : record.content;
    const keywordScore = scoreKeywordMatch(query, haystack);
    const recencyScore = Math.pow(
      0.5,
      Math.max(0, now - record.lastAccessedAt) / RECENCY_HALF_LIFE_MS
    );
    const relevance = MEMORY_ALPHA * vectorScore + (1 - MEMORY_ALPHA) * keywordScore;
    const importanceFactor = 0.8 + 0.2 * clamp01(record.importance);
    const recencyFactor = 0.8 + 0.2 * recencyScore;
    const score = clamp01(relevance * importanceFactor * recencyFactor);
    if (score < MEMORY_MIN_SCORE) continue;
    scored.push({ record, score, vectorScore, keywordScore, recencyScore });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.record.createdAt - a.record.createdAt ||
      a.record.id.localeCompare(b.record.id)
  );
  const hits = scored.slice(0, limit);
  for (const hit of hits) {
    hit.record.lastAccessedAt = now;
    hit.record.accessCount += 1;
  }
  return hits;
}

function scoredToHit(scored: ScoredMemory): ResidentMemoryHit {
  return {
    id: scored.record.id,
    content: scored.record.content,
    score: scored.score,
    kind: scored.record.kind,
    importance: scored.record.importance,
    tags: [...scored.record.tags],
    timestamp: scored.record.createdAt,
  };
}

function knownEvents(runtime: TownRuntime, resident: ResidentRuntime): TownInjectedEvent[] {
  return runtime.injectedEvents.filter((event) =>
    (runtime.knownBy[event.id] ?? []).includes(resident.profile.id)
  );
}

function relevantEvents(runtime: TownRuntime, resident: ResidentRuntime): TownInjectedEvent[] {
  const currentLocation = resident.state.locationId;
  return knownEvents(runtime, resident)
    .filter((event) => {
      if (event.targetResidentIds?.length) {
        return event.targetResidentIds.includes(resident.profile.id);
      }
      if (event.scope === 'global') return true;
      return event.locationId === currentLocation;
    })
    .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
    .slice(0, 2);
}

function isIndoor(id: TownLocationId): boolean {
  return LOCATION_MAP.get(id)?.kind !== 'outdoor';
}

function isPerceivable(
  resident: ResidentRuntime,
  event: TownInjectedEvent,
  locationId: TownLocationId
): boolean {
  if (event.targetResidentIds?.length) {
    return event.targetResidentIds.includes(resident.profile.id);
  }
  if (event.scope === 'global') return true;
  if (event.scope === 'resident') return false;
  return event.locationId === locationId;
}

function findSafeLocation(from: TownLocationId, blocked: TownLocationId): TownLocationId {
  const candidates = (LOCATION_MAP.get(from)?.adjacent ?? []).filter(
    (id) => id !== blocked && isIndoor(id)
  );
  if (candidates.length > 0) return candidates[0]!;
  const fallback = LOCATIONS.find(
    (location) => location.id !== blocked && location.kind !== 'outdoor'
  );
  return fallback?.id ?? from;
}

function writeEventMemory(
  runtime: TownRuntime,
  resident: ResidentRuntime,
  event: TownInjectedEvent
): MemoryRecord | undefined {
  const known = runtime.knownBy[event.id] ?? [];
  if (known.includes(resident.profile.id)) return undefined;
  known.push(resident.profile.id);
  runtime.knownBy[event.id] = known;
  return addMemory(runtime, resident, {
    content: describeInjectedEvent(event),
    kind: 'episodic',
    tags: ['event', 'injected', ...(event.locationId ? [event.locationId] : [])],
    importance: 0.8,
  });
}

function findAffectedResidents(
  runtime: TownRuntime,
  event: TownInjectedEvent
): ResidentRuntime[] {
  if (event.targetResidentIds && event.targetResidentIds.length > 0) {
    return runtime.residents.filter((resident) =>
      event.targetResidentIds!.includes(resident.profile.id)
    );
  }
  if (event.scope === 'global') return [...runtime.residents];
  if (event.scope === 'resident') return [];
  if (!event.locationId) return [];
  const atLocation = runtime.residents.filter(
    (resident) => resident.state.locationId === event.locationId
  );
  if (atLocation.length > 0) return atLocation;
  return runtime.residents.filter((resident) =>
    resident.profile.dailyRoutine.some((item) => item.locationId === event.locationId)
  );
}

function injectEvent(runtime: TownRuntime, input: Omit<TownInjectedEvent, 'tick' | 'createdAt'>): TownInjectedEvent {
  const payload: TownInjectedEvent = {
    ...input,
    tick: runtime.tick,
    createdAt: clockMs(runtime.tick) + runtime.injectedEvents.length * 1000,
    scope: input.scope ?? (input.locationId ? 'location' : 'global'),
  };
  runtime.injectedEvents.push(payload);
  for (const resident of findAffectedResidents(runtime, payload)) {
    resident.state.currentGoal = `关注「${payload.title}」`;
    writeEventMemory(runtime, resident, payload);
  }
  return payload;
}

function decideMove(
  runtime: TownRuntime,
  resident: ResidentRuntime,
  routine: ResidentDailyRoutineItem
): { target: TownLocationId; activity: string } {
  let target = routine.locationId;
  let activity = routine.activity;
  const known = knownEvents(runtime, resident);
  for (const event of known) {
    const text = `${event.title} ${event.description} ${event.impact ?? ''}`;
    if (!DISRUPTIVE_RE.test(text)) continue;
    const isRain = RAIN_RE.test(text);
    const blocksTarget =
      event.locationId === target ||
      (isRain && event.scope === 'global' && !isIndoor(target));
    if (!blocksTarget) continue;
    const safe = findSafeLocation(resident.state.locationId, event.locationId ?? target);
    target = safe;
    activity = isRain
      ? `因「${event.title}」调整行程，改往室内避雨`
      : `因「${event.title}」调整行程，改往其他地点`;
    break;
  }
  if (target === routine.locationId) {
    for (const event of known) {
      const text = `${event.title} ${event.description} ${event.impact ?? ''}`;
      if (!ATTRACTION_RE.test(text) || DISRUPTIVE_RE.test(text)) continue;
      const openness = resident.profile.bigFive.openness;
      if (openness < 0.75 || !event.locationId || event.locationId === target) continue;
      target = event.locationId;
      activity = `参加「${event.title}」`;
      break;
    }
  }
  return { target, activity };
}

function buildMemoryQuery(
  resident: ResidentRuntime,
  coLocated: ResidentRuntime[],
  relevant: TownInjectedEvent[],
  locName: string
): string {
  return [
    `地点：${locName}`,
    `正在做：${resident.state.activity}`,
    coLocated.length > 0 ? `同行的人：${coLocated.map((item) => item.profile.name).join('、')}` : '',
    ...relevant.map((event) => `突发事件：${event.title} ${event.description}`),
    '回忆相关的小镇经历',
  ]
    .filter(Boolean)
    .join(' ');
}

function buildOfflineLine(profile: TownResidentProfile, payload: DialoguePayload): string {
  const profileIndex = RESIDENT_INDEX.get(profile.id) ?? 0;
  const seed = Math.abs(profileIndex + payload.tick + payload.round + payload.locationId.length);
  let body: string;
  const firstEvent = payload.events?.[0];
  if (firstEvent) {
    const category = classifyEvent(firstEvent);
    const lines = category === 'generic' ? undefined : EVENT_LINES[profile.id]?.[category];
    if (lines && lines.length > 0) {
      body = lines[seed % lines.length]!;
    } else {
      body =
        GENERIC_EVENT_LINES[profile.id]?.(firstEvent.title) ??
        `听说「${firstEvent.title}」，大家最近都在聊这件事。`;
    }
  } else if (payload.memoryHits && payload.memoryHits.length > 0) {
    const templates = MEMORY_LINE_TEMPLATES[profile.id] ?? ['我想起：{hint}——也许今天用得上。'];
    const template = templates[seed % templates.length]!;
    const preferredHit =
      payload.memoryHits.find(
        (hit) =>
          !hit.content.startsWith('【反思】') && !hit.content.startsWith('【突发事件】')
      ) ?? payload.memoryHits[0]!;
    body = template.replace('{hint}', toHint(preferredHit.content));
  } else {
    const templates = LOCATION_LINE_TEMPLATES[profile.id] ?? [
      '在{location}随便走走，看看今天会发生什么。',
    ];
    const template = templates[seed % templates.length]!;
    body = template.replace('{location}', payload.locationName);
  }
  if (payload.round > 1 && payload.partnerLastLine) {
    const prefixes = REPLY_PREFIX[profile.id] ?? ['我听到了，'];
    const prefix = prefixes[(profileIndex + payload.tick) % prefixes.length]!;
    body = `${prefix}${body}`;
  }
  return body;
}

function buildReflectionContent(
  runtime: TownRuntime,
  resident: ResidentRuntime,
  timeLabel: string,
  tickDialogues: DialogueRecord[],
  perceived: TownInjectedEvent[],
  hits: ScoredMemory[]
): string {
  const parts: string[] = [];
  const ownLine = [...tickDialogues]
    .reverse()
    .find(
      (item) =>
        item.speakerId === resident.profile.id || item.listenerId === resident.profile.id
    );
  if (ownLine) {
    const partnerName =
      ownLine.speakerId === resident.profile.id ? ownLine.listenerName : ownLine.speakerName;
    parts.push(`和${partnerName}聊到「${shorten(ownLine.content, 22)}」`);
  }
  const event = perceived[0] ?? relevantEvents(runtime, resident)[0];
  if (event) parts.push(`经历了「${event.title}」`);
  const topHit = hits[0];
  if (topHit) {
    parts.push(`回想起「${shorten(topHit.record.content.replace(/【[^】]*】/g, ''), 22)}」`);
  }
  if (parts.length === 0) {
    parts.push(`在${locationName(resident.state.locationId)}${resident.state.activity}`);
  }
  const insight =
    REFLECTION_INSIGHTS[resident.profile.id] ?? '保持观察和记录，能让自己更了解身边的人和事';
  return (
    `【反思】${resident.profile.name}在${timeLabel}回顾最近的小镇经历：` +
    `${parts.join('；')}。${resident.profile.name}意识到，${insight}。`
  );
}

function createTownRuntime(): TownRuntime {
  const runtime: TownRuntime = {
    tick: 0,
    timeLabel: formatTickTime(0),
    residents: [],
    injectedEvents: [],
    dialogues: [],
    speech: {},
    reflections: {},
    knownBy: {},
    processedBy: {},
    seq: 0,
  };

  for (const profile of RESIDENTS) {
    const initialRoutine = routineAt(profile, 0) ?? profile.dailyRoutine[0];
    const initialLocation = initialRoutine?.locationId ?? 'plaza';
    const initialActivity = initialRoutine?.activity ?? '在小镇里散步';
    const resident: ResidentRuntime = {
      profile,
      memories: [],
      lastHits: [],
      state: {
        residentId: profile.id,
        name: profile.name,
        locationId: initialLocation,
        activity: initialActivity,
        mood: '平和',
        energy: 0.8,
        hunger: 0.25,
        currentGoal: initialActivity,
        updatedAtTick: 0,
        memoryHits: [],
      },
    };
    runtime.residents.push(resident);
    runtime.reflections[profile.id] = [];
    runtime.processedBy[profile.id] = [];
    profile.seedMemories.forEach((content, index) => {
      const ageMs = (profile.seedMemories.length - index) * SEED_SPACING_MS;
      addMemory(runtime, resident, {
        content,
        kind: 'semantic',
        tags: ['seed', profile.id, profile.occupation ?? 'resident'],
        importance: 0.6,
        createdAt: BASE_TIME - ageMs,
      });
    });
  }
  return runtime;
}

function stepTick(runtime: TownRuntime) {
  runtime.tick += 1;
  const currentTick = runtime.tick;
  const timeLabel = formatTickTime(currentTick);
  runtime.timeLabel = timeLabel;
  runtime.speech = {};

  // ① 作息 / 突发事件驱动的移动
  const movedResidentIds = new Set<string>();
  const moveHighlights: string[] = [];
  for (const resident of runtime.residents) {
    const routine = routineAt(resident.profile, currentTick);
    const decision = routine
      ? decideMove(runtime, resident, routine)
      : { target: resident.state.locationId, activity: resident.state.activity };
    const from = resident.state.locationId;
    const to = decision.target;
    resident.state.activity = decision.activity;
    resident.state.currentGoal = decision.activity;
    resident.state.updatedAtTick = currentTick;
    if (to === from) continue;
    resident.state.locationId = to;
    movedResidentIds.add(resident.profile.id);
    moveHighlights.push(
      `${resident.profile.name}从${locationName(from)}前往${locationName(to)}`
    );
  }

  // ② 感知地点、同处居民与未处理事件；③ 每人 Top-3 记忆检索
  const processedThisTick = new Set<string>();
  const perceivedByResident = new Map<string, TownInjectedEvent[]>();
  const hitsByResident = new Map<string, ScoredMemory[]>();
  for (const resident of runtime.residents) {
    const processed = new Set(runtime.processedBy[resident.profile.id] ?? []);
    const perceived: TownInjectedEvent[] = [];
    for (const event of runtime.injectedEvents) {
      if (processed.has(event.id)) continue;
      if (!isPerceivable(resident, event, resident.state.locationId)) continue;
      processed.add(event.id);
      processedThisTick.add(event.id);
      perceived.push(event);
      writeEventMemory(runtime, resident, event);
    }
    runtime.processedBy[resident.profile.id] = [...processed];
    perceivedByResident.set(resident.profile.id, perceived);

    const coLocated = runtime.residents.filter(
      (other) => other !== resident && other.state.locationId === resident.state.locationId
    );
    const relevant = relevantEvents(runtime, resident);
    const locName = locationName(resident.state.locationId);
    const query = buildMemoryQuery(resident, coLocated, relevant, locName);
    const hits = searchMemories(resident, query, DEFAULT_TOP_K, clockMs(currentTick));
    const hitViews = hits.map(scoredToHit);
    resident.lastHits = hitViews;
    resident.state.memoryHits = hitViews;
    hitsByResident.set(resident.profile.id, hits);
  }

  // ④ 同地点居民经 A2A 技能 town-dialogue 委派 2 轮对话
  const groups = new Map<TownLocationId, ResidentRuntime[]>();
  for (const resident of runtime.residents) {
    const group = groups.get(resident.state.locationId) ?? [];
    group.push(resident);
    groups.set(resident.state.locationId, group);
  }
  const tickDialogues: DialogueRecord[] = [];
  for (const [locationId, group] of groups) {
    if (group.length < 2) continue;
    const locName = locationName(locationId);
    const initiator = group[currentTick % group.length]!;
    const responder = group[(currentTick + 1) % group.length]!;
    let lastLine: string | undefined;
    for (let round = 1; round <= 2; round += 1) {
      const speaker = round === 1 ? initiator : responder;
      const listener = round === 1 ? responder : initiator;
      const relevant = relevantEvents(runtime, speaker);
      const payload: DialoguePayload = {
        tick: currentTick,
        timeLabel,
        round,
        locationId,
        locationName: locName,
        partnerId: listener.profile.id,
        partnerName: listener.profile.name,
        ...(lastLine ? { partnerLastLine: lastLine } : {}),
        ...(relevant.length > 0
          ? {
              events: relevant.map((event) => ({
                id: event.id,
                title: event.title,
                description: event.description,
                ...(event.impact ? { impact: event.impact } : {}),
              })),
            }
          : {}),
        ...(speaker.lastHits.length > 0
          ? {
              memoryHits: speaker.lastHits.map((hit) => ({
                content: hit.content,
                score: hit.score,
                ...(hit.kind ? { kind: hit.kind } : {}),
              })),
            }
          : {}),
      };
      const content = buildOfflineLine(speaker.profile, payload);
      const dialogue: DialogueRecord = {
        id: `town-dialogue-${currentTick}-${locationId}-${round}-${speaker.profile.id}`,
        taskId: `a2a-${currentTick}-${locationId}-${round}-${speaker.profile.id}`,
        targetAgent: speaker.profile.name,
        taskState: 'completed',
        tick: currentTick,
        speakerId: speaker.profile.id,
        speakerName: speaker.profile.name,
        listenerId: listener.profile.id,
        listenerName: listener.profile.name,
        locationId,
        content: content.trim(),
        tone: speaker.profile.traits[0] ?? '平和',
        timestamp: clockMs(currentTick),
      };
      runtime.dialogues.push(dialogue);
      tickDialogues.push(dialogue);
      runtime.speech[speaker.profile.id] = {
        content: dialogue.content,
        tick: currentTick,
        timeLabel,
        listenerName: listener.profile.name,
        locationId,
      };
      lastLine = dialogue.content;
      speaker.state.lastSpokeAtTick = currentTick;

      addMemory(runtime, speaker, {
        content: `我在${locName}对${listener.profile.name}说：${dialogue.content}`,
        kind: 'episodic',
        tags: ['dialogue', locationId, listener.profile.id],
        importance: 0.6,
      });
      addMemory(runtime, listener, {
        content: `${speaker.profile.name}在${locName}对我说：${dialogue.content}`,
        kind: 'episodic',
        tags: ['dialogue', locationId, speaker.profile.id],
        importance: 0.6,
      });
    }
  }

  // ⑤ 每 2 Tick 写入 importance 0.85 的 semantic 反思记忆
  const reflectedResidentIds = new Set<string>();
  if (currentTick % DEFAULT_REFLECTION_INTERVAL === 0) {
    for (const resident of runtime.residents) {
      const content = buildReflectionContent(
        runtime,
        resident,
        timeLabel,
        tickDialogues,
        perceivedByResident.get(resident.profile.id) ?? [],
        hitsByResident.get(resident.profile.id) ?? []
      );
      const record = addMemory(runtime, resident, {
        content,
        kind: 'semantic',
        tags: ['reflection', 'semantic', resident.profile.id],
        importance: REFLECTION_IMPORTANCE,
      });
      resident.state.mood = '若有所思';
      reflectedResidentIds.add(resident.profile.id);
      const entries = runtime.reflections[resident.profile.id] ?? [];
      entries.push({
        tick: currentTick,
        timeLabel,
        content,
        importance: record.importance,
        memoryId: record.id,
      });
      runtime.reflections[resident.profile.id] = entries;
    }
  }

  // ⑥ 汇总 Tick 摘要（最近对话由模板渲染时截取 maxRecentDialogues = 12）
  const highlights: string[] = [];
  for (const eventId of processedThisTick) {
    const event = runtime.injectedEvents.find((item) => item.id === eventId);
    if (event) highlights.push(`突发事件：${event.title}`);
  }
  highlights.push(...moveHighlights);
  for (const dialogue of tickDialogues) {
    highlights.push(
      `在${locationName(dialogue.locationId)}，${dialogue.speakerName}对${dialogue.listenerName}说：${shorten(
        dialogue.content,
        28
      )}`
    );
  }
  if (reflectedResidentIds.size > 0) {
    highlights.push(`周期性反思：${reflectedResidentIds.size} 位居民写下了新的语义记忆`);
  }
  const activeSet = new Set<string>(movedResidentIds);
  for (const dialogue of tickDialogues) {
    activeSet.add(dialogue.speakerId);
    if (dialogue.listenerId) activeSet.add(dialogue.listenerId);
  }
  for (const [residentId, perceived] of perceivedByResident) {
    if (perceived.length > 0) activeSet.add(residentId);
  }
  for (const residentId of reflectedResidentIds) activeSet.add(residentId);
  if (activeSet.size === 0) {
    for (const resident of runtime.residents) activeSet.add(resident.profile.id);
  }
  const activeResidentIds = runtime.residents
    .map((resident) => resident.profile.id)
    .filter((id) => activeSet.has(id));
  const relevantEventIds = new Set<string>();
  for (const resident of runtime.residents) {
    for (const event of relevantEvents(runtime, resident)) relevantEventIds.add(event.id);
  }
  const injectedEventIds = [
    ...new Set([
      ...processedThisTick,
      ...runtime.injectedEvents
        .filter((event) => event.tick === currentTick)
        .map((event) => event.id),
      ...relevantEventIds,
    ]),
  ];
  runtime.lastSummary = {
    tick: currentTick,
    timeLabel,
    dialogueCount: tickDialogues.length,
    activeResidentIds,
    highlight: highlights[0] ?? `${timeLabel} 小镇安静而有序地运转着。`,
    highlights,
    injectedEventIds,
  };
}

// ============================================================================
// 交互状态
// ============================================================================

const town = ref<TownRuntime>(createTownRuntime());
const selectedResidentId = ref<string>('lin-shen');
const playing = ref(false);
const mapResetKey = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

const selectedResident = computed<ResidentRuntime>(
  () =>
    town.value.residents.find((resident) => resident.profile.id === selectedResidentId.value) ??
    town.value.residents[0]!
);
const selectedHits = computed<ResidentMemoryHit[]>(
  () => selectedResident.value.state.memoryHits ?? []
);
const selectedDialogues = computed<DialogueRecord[]>(() =>
  town.value.dialogues
    .filter(
      (dialogue) =>
        dialogue.speakerId === selectedResident.value.profile.id ||
        dialogue.listenerId === selectedResident.value.profile.id
    )
    .slice(-8)
    .reverse()
);
const selectedReflections = computed<ReflectionEntry[]>(() =>
  [...(town.value.reflections[selectedResident.value.profile.id] ?? [])].reverse().slice(0, 3)
);
const recentDialogues = computed<DialogueRecord[]>(() =>
  town.value.dialogues.slice(-DEFAULT_MAX_RECENT_DIALOGUES)
);
const injectedIds = computed(() => new Set(town.value.injectedEvents.map((event) => event.id)));
const eventLocations = computed(
  () =>
    new Set(
      town.value.injectedEvents
        .map((event) => event.locationId)
        .filter((id): id is TownLocationId => Boolean(id))
    )
);
const residentsByLocation = computed<Record<string, ResidentRuntime[]>>(() => {
  const grouped: Record<string, ResidentRuntime[]> = {};
  for (const location of LOCATIONS) grouped[location.id] = [];
  for (const resident of town.value.residents) {
    const list = grouped[resident.state.locationId] ?? [];
    list.push(resident);
    grouped[resident.state.locationId] = list;
  }
  return grouped;
});
const nextReflectionTick = computed(() => {
  const tick = town.value.tick;
  return tick % DEFAULT_REFLECTION_INTERVAL === 0 ? tick + DEFAULT_REFLECTION_INTERVAL : tick + (DEFAULT_REFLECTION_INTERVAL - (tick % DEFAULT_REFLECTION_INTERVAL));
});
const selectedResidentDialoguesLatestTick = computed(() => {
  const latest = selectedDialogues.value[0];
  return latest ? latest.tick : 0;
});

const dayPhase = computed(() => {
  const hour = Number.parseInt(town.value.timeLabel.slice(0, 2), 10) || 8;
  if (hour >= 6 && hour < 10) return { id: 'morning', label: '晨曦微光', icon: '🌅' };
  if (hour >= 10 && hour < 17) return { id: 'day', label: '晴昼活跃', icon: '☀️' };
  if (hour >= 17 && hour < 20) return { id: 'sunset', label: '暮色霓虹', icon: '🌇' };
  return { id: 'night', label: '赛博深夜', icon: '🌙' };
});

const isRaining = computed(() => injectedIds.value.has('preset-rain-plaza'));

function residentCoords(resident: ResidentRuntime): { x: number; y: number } {
  const location = LOCATION_MAP.get(resident.state.locationId);
  const index = RESIDENT_ORDER.indexOf(resident.profile.id);
  const offset = RESIDENT_OFFSETS[Math.max(0, index) % RESIDENT_OFFSETS.length]!;
  return {
    x: (location?.x ?? 50) + offset.dx,
    y: Math.min(93.5, Math.max(6.5, (location?.y ?? 50) + offset.dy)),
  };
}

const activeA2AArcs = computed(() => {
  const currentTick = town.value.tick;
  if (currentTick <= 0) return [];
  const latestDialogues = town.value.dialogues.filter((d) => d.tick === currentTick);
  const seen = new Set<string>();
  const arcs: Array<{ id: string; path: string; cx: number; cy: number }> = [];
  for (const d of latestDialogues) {
    if (!d.listenerId) continue;
    const key = [d.speakerId, d.listenerId].sort().join('--');
    if (seen.has(key)) continue;
    seen.add(key);
    const a = town.value.residents.find((r) => r.profile.id === d.speakerId);
    const b = town.value.residents.find((r) => r.profile.id === d.listenerId);
    if (!a || !b) continue;
    const pa = residentCoords(a);
    const pb = residentCoords(b);
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2 - 7;
    arcs.push({
      id: `${currentTick}-${key}`,
      path: `M ${pa.x} ${pa.y} Q ${mx} ${my} ${pb.x} ${pb.y}`,
      cx: mx,
      cy: (pa.y + pb.y) / 2 - 3.5,
    });
  }
  return arcs;
});

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function selectResident(id: string) {
  selectedResidentId.value = id;
}

function selectFirstAtLocation(locationId: TownLocationId) {
  const first = residentsByLocation.value[locationId]?.[0];
  if (first) selectResident(first.profile.id);
}

function residentStyle(resident: ResidentRuntime): Record<string, string> {
  const location = LOCATION_MAP.get(resident.state.locationId);
  const index = RESIDENT_ORDER.indexOf(resident.profile.id);
  const offset = RESIDENT_OFFSETS[Math.max(0, index) % RESIDENT_OFFSETS.length]!;
  const x = (location?.x ?? 50) + offset.dx;
  const y = Math.min(93.5, Math.max(6.5, (location?.y ?? 50) + offset.dy));
  return { left: `${x}%`, top: `${y}%` };
}

function residentColorClass(id: string): string {
  if (id === 'su-wan') return 'res-su';
  if (id === 'zhou-ming') return 'res-zhou';
  if (id === 'chen-che') return 'res-chen';
  return 'res-lin';
}

function isReflectionHit(hit: ResidentMemoryHit): boolean {
  return hit.kind === 'semantic' && (hit.importance ?? 0) >= REFLECTION_IMPORTANCE;
}

function runStep() {
  stepTick(town.value);
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  playing.value = true;
  timer = setInterval(() => {
    runStep();
  }, 1750);
}

function resetTown() {
  stop();
  town.value = createTownRuntime();
  selectedResidentId.value = 'lin-shen';
  mapResetKey.value += 1;
}

function injectPreset(event: Omit<TownInjectedEvent, 'tick' | 'createdAt'>) {
  if (injectedIds.value.has(event.id)) return;
  injectEvent(town.value, event);
}

function injectAllPresets() {
  for (const event of PRESET_TOWN_EVENTS) {
    if (!injectedIds.value.has(event.id)) injectEvent(town.value, event);
  }
}

function formatScore(score: number): string {
  return score.toFixed(3);
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="ct-wrap sh-no-print">
    <div class="ct-head">
      <div class="ct-head-main">
        <div class="ct-title">赛博小镇双模实验台（CyberTownLab）</div>
        <div class="ct-sub">
          6 地点坐标 / 邻接、4 位居民人设、作息与种子记忆、3 个预设事件均严格对齐 world.ts；每位居民独立
          VectorMemoryStore（{{ DEFAULT_EMBEDDING_DIMENSIONS }} 维哈希嵌入）· 每
          {{ DEFAULT_REFLECTION_INTERVAL }} Tick 写入 importance {{ REFLECTION_IMPORTANCE }} 的 semantic 反思记忆
        </div>
      </div>
      <div class="ct-clock">
        <div class="ct-clock-main">
          <span class="ct-clock-time">{{ town.timeLabel }}</span>
          <span class="ct-clock-tick">Tick {{ town.tick }}</span>
        </div>
        <div class="ct-clock-sub">formatTickTime(tick) · 08:00 起每 Tick +2 小时</div>
      </div>
    </div>

    <!-- 本地真实大模型 A2A 对话直连舱 -->
    <LiveModelRunner
      paradigm="apps_town"
      title="真实引擎直连（VectorMemory + A2ARouter + 本地 .env 大模型实时对话）"
      hint="点击后由本地 VitePress 服务端运行 createCyberTown(mode='live')：注入当前已选突发事件并推进 2 个 Tick，由你本地 .env 真实大模型生成 4 位居民之间的 A2A 对话。"
      :payload="{ ticks: 2, injectedEventIds: Array.from(injectedIds) }"
    />

    <!-- 顶部时钟与事件控制条 -->
    <div class="ct-toolbar">
      <div class="ct-clock-actions">
        <button type="button" class="ct-btn primary sh-focusable" @click="runStep">单步 Tick</button>
        <button type="button" class="ct-btn sh-focusable" @click="togglePlay">
          {{ playing ? '暂停' : '自动播放' }}
        </button>
        <button type="button" class="ct-btn sh-focusable" @click="resetTown">重置</button>
        <button type="button" class="ct-btn accent sh-focusable" @click="injectAllPresets">
          一键注入 3 个预设事件
        </button>
      </div>

      <div class="ct-events">
        <button
          v-for="event in PRESET_TOWN_EVENTS"
          :key="event.id"
          type="button"
          class="ct-event-btn sh-focusable"
          :class="{ injected: injectedIds.has(event.id) }"
          :disabled="injectedIds.has(event.id)"
          :title="`${event.description} ${event.impact ?? ''}`"
          @click="injectPreset(event)"
        >
          <span class="ct-event-top">
            <span class="ct-event-title">{{ event.title }}</span>
            <span class="ct-event-tag">
              {{ injectedIds.has(event.id) ? '已注入' : event.scope }}
            </span>
          </span>
          <span class="ct-event-meta">
            {{ event.id }} · {{ event.locationId ? locationName(event.locationId) : '全局' }}
            <template v-if="injectedIds.has(event.id)">
              · Tick {{ town.injectedEvents.find((item) => item.id === event.id)?.tick ?? 0 }}
            </template>
          </span>
        </button>
      </div>
    </div>

    <div class="ct-main">
      <!-- 左侧 2D 小镇全息战术沙盘 -->
      <div class="ct-map-area">
        <div
          :key="mapResetKey"
          class="ct-map"
          :class="[`phase-${dayPhase.id}`, { raining: isRaining }]"
        >
          <!-- 顶部全息 HUD 浮层 -->
          <div class="ct-map-hud">
            <span class="ct-hud-pill">
              <span class="ct-hud-dot" :class="{ live: playing }" />
              {{ dayPhase.icon }} {{ dayPhase.label }} · {{ town.timeLabel }}
            </span>
            <span v-if="activeA2AArcs.length > 0" class="ct-hud-pill a2a">
              ⚡ A2A 通信链路 ×{{ activeA2AArcs.length }}
            </span>
            <span v-if="isRaining" class="ct-hud-pill alert">
              🌧️ 广场强降雨预警
            </span>
          </div>

          <!-- 降雨动态特效层 -->
          <div v-if="isRaining" class="ct-rain-overlay" aria-hidden="true" />

          <svg class="ct-map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="ctRiverGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.15" />
                <stop offset="50%" stop-color="#38bdf8" stop-opacity="0.55" />
                <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.15" />
              </linearGradient>
              <linearGradient id="ctA2aArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#38bdf8" />
                <stop offset="50%" stop-color="#e879f9" />
                <stop offset="100%" stop-color="#34d399" />
              </linearGradient>
            </defs>
            <path
              d="M -2 80 C 18 72 32 84 48 76 C 64 68 82 80 102 70"
              class="ct-river-glow"
            />
            <path
              d="M -2 80 C 18 72 32 84 48 76 C 64 68 82 80 102 70"
              class="ct-river"
            />
            <line
              v-for="edge in MAP_EDGES"
              :key="edge.id"
              :x1="edge.from.x"
              :y1="edge.from.y"
              :x2="edge.to.x"
              :y2="edge.to.y"
              class="ct-edge"
              :class="{
                hot:
                  eventLocations.has(edge.from.id) ||
                  eventLocations.has(edge.to.id),
              }"
            />
            <!-- 突发事件脉冲波纹 -->
            <circle
              v-for="loc in LOCATIONS.filter((l) => eventLocations.has(l.id))"
              :key="`pulse-${loc.id}`"
              :cx="loc.x"
              :cy="loc.y"
              r="11"
              class="ct-event-pulse"
            />
            <!-- A2A 实时对话发光脉冲弧线 -->
            <g v-for="arc in activeA2AArcs" :key="arc.id">
              <path :d="arc.path" class="ct-a2a-arc-glow" />
              <path :d="arc.path" class="ct-a2a-arc" />
              <circle :cx="arc.cx" :cy="arc.cy" r="1.4" class="ct-a2a-spark" />
            </g>
          </svg>

          <button
            v-for="loc in LOCATIONS"
            :key="loc.id"
            type="button"
            class="ct-loc-card sh-focusable"
            :class="[
              `kind-${loc.kind}`,
              {
                hot: eventLocations.has(loc.id),
              },
            ]"
            :style="{ left: `${loc.x}%`, top: `${loc.y}%` }"
            :title="`${loc.name} · ${LOCATION_KIND_LABEL[loc.kind]} · 容量 ${loc.capacity} · ${loc.openHours} · ${loc.description}`"
            @click="selectFirstAtLocation(loc.id)"
          >
            <span class="ct-loc-icon">{{ LOCATION_ICONS[loc.id] }}</span>
            <span class="ct-loc-name">{{ loc.name }}</span>
            <span class="ct-loc-meta">({{ loc.x }}, {{ loc.y }})</span>
            <span v-if="(residentsByLocation[loc.id]?.length ?? 0) > 0" class="ct-loc-count">
              {{ residentsByLocation[loc.id]?.length }}
            </span>
          </button>

          <div
            v-for="resident in town.residents"
            :key="resident.profile.id"
            class="ct-resident-anchor"
            :style="residentStyle(resident)"
          >
            <div
              v-if="town.speech[resident.profile.id] && selectedResidentId === resident.profile.id"
              class="ct-bubble"
              :class="residentColorClass(resident.profile.id)"
            >
              <div class="ct-bubble-text">
                “{{ town.speech[resident.profile.id]?.content }}”
              </div>
              <div class="ct-bubble-meta">
                对 {{ town.speech[resident.profile.id]?.listenerName }} ·
                {{ town.speech[resident.profile.id]?.timeLabel }}
              </div>
            </div>
            <span
              v-else-if="town.speech[resident.profile.id]"
              class="ct-bubble-ping"
              title="点击查看最新 A2A 对话"
            >
              💬
            </span>
            <button
              type="button"
              class="ct-resident-dot sh-focusable"
              :class="[
                residentColorClass(resident.profile.id),
                {
                  selected: selectedResidentId === resident.profile.id,
                  speaking: Boolean(town.speech[resident.profile.id]),
                },
              ]"
              :aria-label="`查看居民 ${resident.profile.name}`"
              :title="`${resident.profile.name} · ${locationName(resident.state.locationId)} · ${resident.state.activity}`"
              @click="selectResident(resident.profile.id)"
            >
              {{ resident.profile.name.slice(0, 1) }}
            </button>
            <div
              class="ct-resident-label"
              :class="{ selected: selectedResidentId === resident.profile.id }"
            >
              {{ resident.profile.name }}
            </div>
          </div>
        </div>

        <div class="ct-map-legend">
          <span><i class="ct-dot outdoor" /> 户外地点</span>
          <span><i class="ct-dot commercial" /> 商业地点</span>
          <span><i class="ct-dot public" /> 公共地点</span>
          <span>虚线 = world.ts 邻接路径 · 点击居民圆点查看右侧面板</span>
        </div>

        <div class="ct-summary">
          <div class="ct-summary-head">
            <span class="ct-summary-title">Tick {{ town.tick }} 摘要</span>
            <span v-if="town.lastSummary" class="ct-summary-meta">
              对话 {{ town.lastSummary.dialogueCount }} 句 · 活跃
              {{ town.lastSummary.activeResidentIds.length }} 人 · 最近保留
              {{ Math.min(town.dialogues.length, DEFAULT_MAX_RECENT_DIALOGUES) }}/{{
                DEFAULT_MAX_RECENT_DIALOGUES
              }}
            </span>
          </div>
          <div v-if="!town.lastSummary" class="ct-summary-empty">
            尚未推进社会时钟。点击「单步 Tick」：居民将按作息表移动、执行 Top-3
            向量记忆检索，并在同地点触发 A2A 对话；每 2 Tick 写入一次语义反思。
          </div>
          <template v-else>
            <div class="ct-summary-highlight">{{ town.lastSummary.highlight }}</div>
            <ul v-if="town.lastSummary.highlights.length > 0" class="ct-summary-list">
              <li v-for="(line, index) in town.lastSummary.highlights" :key="index">
                {{ line }}
              </li>
            </ul>
          </template>
        </div>
      </div>

      <!-- 右侧居民实时面板 -->
      <div class="ct-panel">
        <div class="ct-res-tabs">
          <button
            v-for="resident in town.residents"
            :key="resident.profile.id"
            type="button"
            class="ct-res-tab sh-focusable"
            :class="[
              residentColorClass(resident.profile.id),
              { active: selectedResidentId === resident.profile.id },
            ]"
            @click="selectResident(resident.profile.id)"
          >
            <span class="ct-tab-avatar">{{ resident.profile.name.slice(0, 1) }}</span>
            <span class="ct-tab-name">{{ resident.profile.name }}</span>
          </button>
        </div>

        <div class="ct-panel-card">
          <div class="ct-profile-head">
            <span
              class="ct-profile-avatar"
              :class="residentColorClass(selectedResident.profile.id)"
            >
              {{ selectedResident.profile.name.slice(0, 1) }}
            </span>
            <div class="ct-profile-main">
              <div class="ct-profile-name">
                {{ selectedResident.profile.name }}
                <span class="ct-profile-age">{{ selectedResident.profile.age }} 岁</span>
              </div>
              <div class="ct-profile-occ">{{ selectedResident.profile.occupation }}</div>
            </div>
            <span v-if="selectedResident.profile.id" class="ct-agent-card-tag">
              A2A Card 1.0
            </span>
          </div>
          <div class="ct-profile-traits">
            <span v-for="trait in selectedResident.profile.traits" :key="trait">{{ trait }}</span>
          </div>
          <div class="ct-profile-quote">“{{ selectedResident.profile.speakingStyle }}”</div>

          <div class="ct-status-grid">
            <div class="ct-status-item">
              <span>当前位置</span>
              <strong>{{ locationName(selectedResident.state.locationId) }}</strong>
            </div>
            <div class="ct-status-item">
              <span>正在做</span>
              <strong>{{ selectedResident.state.activity }}</strong>
            </div>
            <div class="ct-status-item">
              <span>当前目标</span>
              <strong>{{ selectedResident.state.currentGoal }}</strong>
            </div>
            <div class="ct-status-item">
              <span>情绪 / 状态</span>
              <strong>{{ selectedResident.state.mood }} · 精力 {{ selectedResident.state.energy }} · 饥饿 {{ selectedResident.state.hunger }}</strong>
            </div>
            <div class="ct-status-item">
              <span>上次发言</span>
              <strong>
                {{
                  selectedResident.state.lastSpokeAtTick !== undefined
                    ? `Tick ${selectedResident.state.lastSpokeAtTick}`
                    : '尚未发言'
                }}
              </strong>
            </div>
            <div class="ct-status-item">
              <span>更新时间</span>
              <strong>Tick {{ selectedResident.state.updatedAtTick }}</strong>
            </div>
          </div>
          <div class="ct-agent-skills">
            <code>town-dialogue</code>
            <code>{{ selectedResident.profile.occupation }}经验分享</code>
            <span>openness {{ selectedResident.profile.bigFive.openness }}</span>
            <span>记忆 {{ selectedResident.memories.length }} 条</span>
          </div>
        </div>

        <div class="ct-panel-card">
          <div class="ct-panel-head">
            <div>
              <div class="ct-panel-title">VectorMemory Top-3 检索命中</div>
              <div class="ct-panel-sub">
                score = [0.65·vector + 0.35·keyword] × (0.8 + 0.2·importance) × (0.8 + 0.2·recency)
              </div>
            </div>
            <span class="ct-panel-chip">Tick {{ town.tick }}</span>
          </div>

          <div v-if="selectedHits.length === 0" class="ct-placeholder">
            点击「单步 Tick」后触发本 Tick 检索；命中结果会展示归一化得分条、kind 与 importance。
          </div>
          <div v-else class="ct-hits">
            <div
              v-for="(hit, index) in selectedHits"
              :key="hit.id"
              class="ct-hit"
              :class="{ reflection: isReflectionHit(hit) }"
            >
              <div class="ct-hit-top">
                <span class="ct-hit-rank">#{{ index + 1 }}</span>
                <span class="ct-hit-kind" :class="hit.kind ?? 'semantic'">
                  {{ hit.kind ?? 'semantic' }}
                </span>
                <span class="ct-hit-importance">importance {{ (hit.importance ?? 0).toFixed(2) }}</span>
                <span v-if="isReflectionHit(hit)" class="ct-hit-reflection">反思记忆</span>
                <span class="ct-hit-score">{{ formatScore(hit.score) }}</span>
              </div>
              <div class="ct-hit-track">
                <div class="ct-hit-fill" :style="{ width: `${Math.min(100, hit.score * 100)}%` }" />
              </div>
              <div class="ct-hit-content">{{ hit.content }}</div>
            </div>
          </div>
        </div>

        <div class="ct-panel-card">
          <div class="ct-panel-head">
            <div>
              <div class="ct-panel-title">A2A 对话日志</div>
              <div class="ct-panel-sub">
                skillId = town-dialogue · 说话者/倾听者双向写入 episodic 记忆（importance 0.6）
              </div>
            </div>
            <span class="ct-panel-chip">{{ selectedDialogues.length }} 条</span>
          </div>

          <div v-if="selectedDialogues.length === 0" class="ct-placeholder">
            {{ selectedResident.profile.name }} 尚未参与同地点对话。推进到同地点有 ≥2 位居民的 Tick，即可看到 A2A
            委派与台词。
          </div>
          <div v-else class="ct-dialogues">
            <div
              v-for="dialogue in selectedDialogues"
              :key="dialogue.id"
              class="ct-dialogue"
              :class="{
                latest:
                  dialogue.tick === town.tick &&
                  dialogue.tick === selectedResidentDialoguesLatestTick,
              }"
            >
              <div class="ct-dialogue-top">
                <span class="ct-dialogue-time">Tick {{ dialogue.tick }} · {{ formatTickTime(dialogue.tick) }}</span>
                <span class="ct-dialogue-loc">{{ locationName(dialogue.locationId) }}</span>
                <span class="ct-task-state">{{ dialogue.taskState }}</span>
              </div>
              <div class="ct-dialogue-route">
                <strong>{{ dialogue.speakerName }}</strong>
                <span class="ct-route-arrow">→</span>
                <span>{{ dialogue.listenerName }}</span>
                <span class="ct-dialogue-tone">{{ dialogue.tone }}</span>
              </div>
              <div class="ct-dialogue-content">{{ dialogue.content }}</div>
              <div class="ct-dialogue-task">
                <code>{{ dialogue.taskId }}</code>
                <span>targetAgent: {{ dialogue.targetAgent }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="ct-panel-card">
          <div class="ct-panel-head">
            <div>
              <div class="ct-panel-title">反思记忆标记</div>
              <div class="ct-panel-sub">
                每 {{ DEFAULT_REFLECTION_INTERVAL }} Tick 写入 semantic 反思记忆 · importance
                {{ REFLECTION_IMPORTANCE }} · 下一次 Tick {{ nextReflectionTick }}（{{
                  formatTickTime(nextReflectionTick)
                }}）
              </div>
            </div>
            <span class="ct-panel-chip recover">
              {{ town.tick > 0 && town.tick % DEFAULT_REFLECTION_INTERVAL === 0 ? '本 Tick 已反思' : '等待反思' }}
            </span>
          </div>

          <div v-if="selectedReflections.length === 0" class="ct-placeholder">
            {{ selectedResident.profile.name }} 还没有反思记忆。推进到 Tick 2（12:00）或任意偶数 Tick 后，这里会出现带
            importance 0.85 的 semantic 反思卡片。
          </div>
          <div v-else class="ct-reflections">
            <div
              v-for="reflection in selectedReflections"
              :key="reflection.memoryId"
              class="ct-reflection"
            >
              <div class="ct-reflection-top">
                <span class="ct-reflection-badge">【反思】</span>
                <span class="ct-reflection-tick">
                  Tick {{ reflection.tick }} · {{ reflection.timeLabel }}
                </span>
                <span class="ct-reflection-importance">
                  semantic · importance {{ reflection.importance.toFixed(2) }}
                </span>
              </div>
              <div class="ct-reflection-content">{{ reflection.content }}</div>
            </div>
          </div>
        </div>

        <div class="ct-panel-card ct-panel-compact">
          <div class="ct-panel-title">最近对话快照</div>
          <div class="ct-panel-sub">
            recentDialogues 仅保留最近 {{ DEFAULT_MAX_RECENT_DIALOGUES }} 条（当前
            {{ recentDialogues.length }} 条）
          </div>
          <div v-if="recentDialogues.length === 0" class="ct-placeholder">
            暂无对话快照；同地点有两位居民时自动经 A2A Router 委派 2 轮对话。
          </div>
          <ul v-else class="ct-recent-list">
            <li v-for="dialogue in recentDialogues.slice(-4).reverse()" :key="dialogue.id">
              <span class="ct-recent-meta">
                T{{ dialogue.tick }} · {{ locationName(dialogue.locationId) }} ·
                {{ dialogue.speakerName }} → {{ dialogue.listenerName }}
              </span>
              <span class="ct-recent-text">{{ dialogue.content }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ct-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
  min-width: 0;
}
.ct-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.ct-head-main {
  flex: 1 1 340px;
  min-width: 0;
}
.ct-title {
  font-size: 15.5px;
  font-weight: 700;
  line-height: 1.4;
}
.ct-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.ct-clock {
  padding: 9px 14px;
  border-radius: var(--sh-radius);
  border: 1px solid rgba(56, 189, 248, 0.42);
  background: linear-gradient(145deg, #071326 0%, #0d2140 100%);
  box-shadow:
    inset 0 1px 0 rgba(125, 211, 252, 0.16),
    0 6px 18px rgba(2, 6, 23, 0.28);
  min-width: 0;
}
.ct-clock-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.ct-clock-time {
  font-family: var(--vp-font-family-mono);
  font-size: 24px;
  font-weight: 800;
  color: #38bdf8;
  text-shadow: 0 0 14px rgba(56, 189, 248, 0.55);
  line-height: 1.1;
}
.ct-clock-tick {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: #e0f2fe;
  border: 1px solid rgba(56, 189, 248, 0.4);
  border-radius: 99px;
  padding: 1px 8px;
  background: rgba(14, 165, 233, 0.2);
}
.ct-clock-sub {
  margin-top: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: #94a3b8;
}
.ct-toolbar {
  padding: 10px 11px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  display: grid;
  gap: 8px;
  margin-bottom: 12px;
}
.ct-clock-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ct-btn {
  padding: 6px 11px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 12px;
  line-height: 1.4;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.ct-btn:hover {
  border-color: var(--sh-border-strong);
}
.ct-btn.primary {
  border-color: #38bdf8;
  background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%);
  color: #ffffff;
  font-weight: 700;
  box-shadow: 0 3px 12px rgba(37, 99, 235, 0.32);
}
.ct-btn.primary:hover {
  filter: brightness(1.08);
  transform: translateY(-1px);
}
.ct-btn.accent {
  border-color: var(--sh-final);
  background: var(--sh-final-bg);
  color: var(--sh-final);
  font-weight: 700;
}
.ct-events {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 6px;
}
.ct-event-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.ct-event-btn:hover:not(:disabled) {
  border-color: var(--sh-final);
  background: var(--sh-final-bg);
}
.ct-event-btn.injected {
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
  cursor: default;
}
.ct-event-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
}
.ct-event-title {
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.4;
}
.ct-event-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  padding: 0 5px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.ct-event-btn.injected .ct-event-tag {
  border-color: var(--sh-observe);
  color: var(--sh-observe);
}
.ct-event-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.ct-main {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(300px, 0.9fr);
  gap: 12px;
  align-items: start;
}
.ct-map-area {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.ct-map {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  min-height: 410px;
  border-radius: var(--sh-radius-lg);
  border: 1px solid rgba(56, 189, 248, 0.34);
  background:
    radial-gradient(circle at 22% 72%, rgba(52, 211, 153, 0.16), transparent 44%),
    radial-gradient(circle at 75% 28%, rgba(56, 189, 248, 0.2), transparent 48%),
    radial-gradient(circle at 50% 50%, rgba(168, 85, 247, 0.12), transparent 56%),
    linear-gradient(rgba(56, 189, 248, 0.06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(56, 189, 248, 0.06) 1px, transparent 1px),
    linear-gradient(155deg, #061022 0%, #0b1933 52%, #071225 100%);
  background-size: auto, auto, auto, 24px 24px, 24px 24px, auto;
  box-shadow:
    inset 0 0 42px rgba(14, 165, 233, 0.12),
    0 12px 30px rgba(2, 6, 23, 0.35);
  overflow: hidden;
  transition: background 0.8s ease, border-color 0.4s ease;
}
.ct-map.phase-morning {
  background:
    radial-gradient(circle at 18% 15%, rgba(251, 191, 36, 0.22), transparent 45%),
    radial-gradient(circle at 78% 35%, rgba(56, 189, 248, 0.2), transparent 48%),
    linear-gradient(rgba(56, 189, 248, 0.06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(56, 189, 248, 0.06) 1px, transparent 1px),
    linear-gradient(155deg, #09152b 0%, #0f2342 52%, #09172e 100%);
  background-size: auto, auto, 24px 24px, 24px 24px, auto;
}
.ct-map.phase-sunset {
  background:
    radial-gradient(circle at 82% 18%, rgba(249, 115, 22, 0.24), transparent 46%),
    radial-gradient(circle at 28% 72%, rgba(168, 85, 247, 0.24), transparent 48%),
    linear-gradient(rgba(192, 132, 252, 0.06) 1px, transparent 1px),
    linear-gradient(90deg, rgba(192, 132, 252, 0.06) 1px, transparent 1px),
    linear-gradient(155deg, #130f2b 0%, #1c163a 52%, #0d1229 100%);
  background-size: auto, auto, 24px 24px, 24px 24px, auto;
}
.ct-map.phase-night {
  background:
    radial-gradient(circle at 50% 45%, rgba(168, 85, 247, 0.18), transparent 52%),
    radial-gradient(circle at 24% 75%, rgba(14, 165, 233, 0.14), transparent 42%),
    linear-gradient(rgba(56, 189, 248, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(56, 189, 248, 0.05) 1px, transparent 1px),
    linear-gradient(155deg, #040814 0%, #081124 52%, #040916 100%);
  background-size: auto, auto, 24px 24px, 24px 24px, auto;
}
.ct-map.raining {
  border-color: rgba(244, 63, 94, 0.55);
}
.ct-map-hud {
  position: absolute;
  top: 10px;
  left: 10px;
  right: 10px;
  z-index: 15;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  pointer-events: none;
}
.ct-hud-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(7, 17, 34, 0.78);
  border: 1px solid rgba(56, 189, 248, 0.38);
  backdrop-filter: blur(8px);
  color: #e0f2fe;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
}
.ct-hud-pill.a2a {
  border-color: rgba(232, 121, 249, 0.55);
  color: #f5d0fe;
}
.ct-hud-pill.alert {
  border-color: rgba(251, 113, 133, 0.65);
  background: rgba(136, 19, 55, 0.72);
  color: #ffe4e6;
}
.ct-hud-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #38bdf8;
  box-shadow: 0 0 8px #38bdf8;
}
.ct-hud-dot.live {
  background: #34d399;
  box-shadow: 0 0 10px #34d399;
  animation: ct-hud-blink 1.2s ease-in-out infinite;
}
.ct-rain-overlay {
  position: absolute;
  inset: -40px;
  z-index: 12;
  pointer-events: none;
  background-image: repeating-linear-gradient(
    -75deg,
    transparent 0px,
    transparent 16px,
    rgba(125, 211, 252, 0.22) 16px,
    rgba(125, 211, 252, 0.22) 17.5px
  );
  background-size: 48px 48px;
  animation: ct-rain-fall 0.65s linear infinite;
  opacity: 0.7;
}
.ct-map-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.ct-river-glow {
  fill: none;
  stroke: #0ea5e9;
  stroke-width: 10;
  stroke-linecap: round;
  opacity: 0.14;
  vector-effect: non-scaling-stroke;
}
.ct-river {
  fill: none;
  stroke: url(#ctRiverGrad);
  stroke-width: 3;
  stroke-linecap: round;
  stroke-dasharray: 8 6;
  vector-effect: non-scaling-stroke;
  animation: ct-dash-flow 3.2s linear infinite;
}
.ct-edge {
  stroke: rgba(125, 211, 252, 0.28);
  stroke-width: 1.5;
  stroke-dasharray: 4 5;
  vector-effect: non-scaling-stroke;
  animation: ct-dash-flow 5.5s linear infinite;
  transition: stroke 0.2s var(--sh-ease);
}
.ct-edge.hot {
  stroke: rgba(251, 191, 36, 0.78);
  stroke-width: 2.2;
}
.ct-event-pulse {
  fill: rgba(244, 63, 94, 0.14);
  stroke: rgba(251, 113, 133, 0.72);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
  animation: ct-ring-pulse 1.8s ease-out infinite;
}
.ct-a2a-arc-glow {
  fill: none;
  stroke: rgba(232, 121, 249, 0.35);
  stroke-width: 5;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}
.ct-a2a-arc {
  fill: none;
  stroke: url(#ctA2aArcGrad);
  stroke-width: 2.2;
  stroke-dasharray: 4 4;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
  animation: ct-dash-flow 1.1s linear infinite;
}
.ct-a2a-spark {
  fill: #f0abfc;
  animation: ct-hud-blink 0.9s ease-in-out infinite;
}
.ct-loc-card {
  position: absolute;
  transform: translate(-50%, -50%);
  width: clamp(74px, 16%, 104px);
  padding: 6px 6px 5px;
  border-radius: 11px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(11, 23, 44, 0.82);
  backdrop-filter: blur(8px);
  color: #f1f5f9;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  cursor: pointer;
  z-index: 2;
  box-shadow:
    0 6px 18px rgba(2, 6, 23, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  transition:
    transform 0.2s var(--sh-ease),
    border-color 0.2s var(--sh-ease),
    box-shadow 0.2s var(--sh-ease);
}
.ct-loc-card:hover {
  transform: translate(-50%, -52%) scale(1.04);
  border-color: rgba(56, 189, 248, 0.72);
  box-shadow: 0 0 18px rgba(56, 189, 248, 0.28);
}
.ct-loc-card.kind-outdoor {
  border-top: 2.5px solid #34d399;
}
.ct-loc-card.kind-commercial {
  border-top: 2.5px solid #fbbf24;
}
.ct-loc-card.kind-public {
  border-top: 2.5px solid #38bdf8;
}
.ct-loc-card.hot {
  border-color: #fb7185;
  box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.28), 0 0 20px rgba(244, 63, 94, 0.38);
}
.ct-loc-icon {
  font-size: 15px;
  line-height: 1.1;
  filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.35));
}
.ct-loc-name {
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.25;
  color: #f8fafc;
  text-align: center;
  word-break: keep-all;
}
.ct-loc-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 8.5px;
  line-height: 1.2;
  color: #94a3b8;
  white-space: nowrap;
}
.ct-loc-count {
  position: absolute;
  top: -7px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  border-radius: 99px;
  display: grid;
  place-items: center;
  padding: 0 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 800;
  background: linear-gradient(135deg, #38bdf8, #818cf8);
  color: #041022;
  border: 1.5px solid #09172e;
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.65);
}
.ct-resident-anchor {
  position: absolute;
  width: 0;
  height: 0;
  z-index: 5;
  transition:
    left 0.72s cubic-bezier(0.22, 1, 0.36, 1),
    top 0.72s cubic-bezier(0.22, 1, 0.36, 1);
}
.ct-resident-dot {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate(-50%, -50%);
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 2px solid #38bdf8;
  background: linear-gradient(145deg, rgba(14, 165, 233, 0.92), rgba(29, 78, 216, 0.92));
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 800;
  display: grid;
  place-items: center;
  cursor: pointer;
  z-index: 6;
  padding: 0;
  box-shadow:
    0 4px 12px rgba(0, 0, 0, 0.45),
    0 0 12px rgba(56, 189, 248, 0.45);
  transition:
    transform 0.2s var(--sh-ease),
    box-shadow 0.2s var(--sh-ease);
}
.ct-resident-dot:hover {
  transform: translate(-50%, -50%) scale(1.14);
}
.ct-resident-dot.selected {
  box-shadow:
    0 0 0 3px #09172e,
    0 0 0 5px #ffffff,
    0 0 18px rgba(56, 189, 248, 0.85);
  z-index: 8;
}
.ct-resident-dot.speaking {
  animation: ct-speak-pop 0.55s var(--sh-ease);
}
.ct-resident-dot.res-lin {
  border-color: #7dd3fc;
  background: linear-gradient(145deg, #0284c7, #2563eb);
  color: #ffffff;
}
.ct-resident-dot.res-su {
  border-color: #fda4af;
  background: linear-gradient(145deg, #e11d48, #db2777);
  color: #ffffff;
}
.ct-resident-dot.res-zhou {
  border-color: #fde047;
  background: linear-gradient(145deg, #d97706, #ea580c);
  color: #ffffff;
}
.ct-resident-dot.res-chen {
  border-color: #6ee7b7;
  background: linear-gradient(145deg, #059669, #0d9488);
  color: #ffffff;
}
.ct-resident-label {
  position: absolute;
  left: 0;
  top: 19px;
  transform: translateX(-50%);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.25;
  padding: 1px 6px;
  border-radius: 99px;
  background: rgba(7, 17, 34, 0.86);
  border: 1px solid rgba(148, 163, 184, 0.35);
  color: #e2e8f0;
  white-space: nowrap;
  pointer-events: none;
  z-index: 6;
}
.ct-resident-label.selected {
  border-color: #38bdf8;
  background: rgba(14, 165, 233, 0.25);
  color: #e0f2fe;
}
.ct-bubble {
  position: absolute;
  left: 0;
  bottom: 28px;
  transform: translateX(-50%);
  width: max-content;
  max-width: 195px;
  z-index: 24;
  pointer-events: none;
  padding: 7px 10px;
  border-radius: 12px;
  border: 1px solid rgba(56, 189, 248, 0.65);
  background: rgba(9, 20, 40, 0.94);
  backdrop-filter: blur(10px);
  box-shadow:
    0 10px 26px rgba(2, 6, 23, 0.65),
    0 0 16px rgba(56, 189, 248, 0.22);
}
.ct-bubble.res-lin {
  border-color: #38bdf8;
}
.ct-bubble-ping {
  position: absolute;
  left: 12px;
  bottom: 13px;
  font-size: 11px;
  line-height: 1;
  pointer-events: none;
  z-index: 10;
  filter: drop-shadow(0 0 6px rgba(232, 121, 249, 0.85));
}
.ct-bubble.res-su {
  border-color: #fb7185;
}
.ct-bubble.res-zhou {
  border-color: #fbbf24;
}
.ct-bubble.res-chen {
  border-color: #34d399;
}
.ct-bubble-text {
  font-size: 10.5px;
  line-height: 1.48;
  color: #f8fafc;
  word-break: break-word;
}
.ct-bubble-meta {
  margin-top: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 8.5px;
  line-height: 1.3;
  color: #93c5fd;
}
@keyframes ct-dash-flow {
  to {
    stroke-dashoffset: -40;
  }
}
@keyframes ct-rain-fall {
  from {
    transform: translateY(-24px);
  }
  to {
    transform: translateY(24px);
  }
}
@keyframes ct-ring-pulse {
  0% {
    opacity: 0.85;
  }
  100% {
    opacity: 0.15;
  }
}
@keyframes ct-hud-blink {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}
.ct-map-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 10px;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}
.ct-map-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.ct-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.ct-dot.outdoor {
  background: var(--sh-observe);
}
.ct-dot.commercial {
  background: var(--sh-final);
}
.ct-dot.public {
  background: var(--sh-action);
}
.ct-summary {
  padding: 9px 10px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.ct-summary-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px 8px;
  margin-bottom: 4px;
}
.ct-summary-title {
  font-size: 12px;
  font-weight: 700;
}
.ct-summary-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.ct-summary-empty {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}
.ct-summary-highlight {
  padding: 6px 8px;
  border-radius: var(--sh-radius-sm);
  border-left: 3px solid var(--sh-action);
  background: var(--sh-surface);
  font-size: 11.5px;
  line-height: 1.5;
  word-break: break-word;
}
.ct-summary-list {
  margin: 5px 0 0;
  padding-left: 17px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  max-height: 118px;
  overflow-y: auto;
  word-break: break-word;
}
.ct-panel {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.ct-res-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.ct-res-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 5px 4px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.ct-res-tab:hover {
  border-color: var(--sh-border-strong);
}
.ct-res-tab .ct-tab-avatar {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  font-size: 10px;
  border: 1px solid currentColor;
  background: var(--vp-c-bg-soft);
}
.ct-res-tab.active {
  border-color: currentColor;
  background: var(--sh-surface-2);
}
.ct-res-tab.res-lin {
  color: var(--sh-action);
}
.ct-res-tab.res-su {
  color: var(--sh-danger);
}
.ct-res-tab.res-zhou {
  color: var(--sh-final);
}
.ct-res-tab.res-chen {
  color: var(--sh-observe);
}
.ct-res-tab.active.res-lin {
  background: var(--sh-action-bg);
}
.ct-res-tab.active.res-su {
  background: var(--sh-danger-bg);
}
.ct-res-tab.active.res-zhou {
  background: var(--sh-final-bg);
}
.ct-res-tab.active.res-chen {
  background: var(--sh-observe-bg);
}
.ct-panel-card {
  padding: 10px 11px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.ct-panel-compact {
  padding: 8px 10px;
}
.ct-panel-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px;
  margin-bottom: 7px;
}
.ct-panel-title {
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.4;
}
.ct-panel-sub {
  margin-top: 2px;
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.ct-panel-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.ct-panel-chip.recover {
  border-color: var(--sh-thought);
  color: var(--sh-thought);
  background: var(--sh-thought-bg);
}
.ct-profile-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ct-profile-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  border: 2px solid var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-size: 15px;
  font-weight: 800;
}
.ct-profile-avatar.res-su {
  border-color: var(--sh-danger);
  background: var(--sh-danger-bg);
  color: var(--sh-danger);
}
.ct-profile-avatar.res-zhou {
  border-color: var(--sh-final);
  background: var(--sh-final-bg);
  color: var(--sh-final);
}
.ct-profile-avatar.res-chen {
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
  color: var(--sh-observe);
}
.ct-profile-main {
  flex: 1 1 auto;
  min-width: 0;
}
.ct-profile-name {
  font-size: 14px;
  font-weight: 800;
  line-height: 1.35;
}
.ct-profile-age {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  margin-left: 4px;
}
.ct-profile-occ {
  font-size: 11px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
}
.ct-agent-card-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 99px;
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  background: var(--sh-action-bg);
  white-space: nowrap;
}
.ct-profile-traits {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 7px;
}
.ct-profile-traits span {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.ct-profile-quote {
  margin-top: 5px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.ct-status-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 5px;
  margin-top: 8px;
}
.ct-status-item {
  padding: 5px 6px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ct-status-item span {
  font-size: 9.5px;
  color: var(--vp-c-text-2);
}
.ct-status-item strong {
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.45;
  word-break: break-word;
}
.ct-agent-skills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin-top: 7px;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-2);
}
.ct-agent-skills code {
  padding: 0 4px;
  border-radius: 3px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-family: inherit;
}
.ct-placeholder {
  padding: 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-border-strong);
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}
.ct-hits {
  display: grid;
  gap: 7px;
}
.ct-hit {
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.ct-hit.reflection {
  border-color: var(--sh-thought);
  background: var(--sh-thought-bg);
}
.ct-hit-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-size: 10px;
  line-height: 1.4;
}
.ct-hit-rank {
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.ct-hit-kind {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 99px;
  border: 1px solid transparent;
}
.ct-hit-kind.semantic {
  color: var(--sh-thought);
  background: var(--sh-thought-bg);
  border-color: var(--sh-thought);
}
.ct-hit-kind.episodic {
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
}
.ct-hit-kind.procedural {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.ct-hit-kind.working {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.ct-hit-importance {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  color: var(--vp-c-text-2);
}
.ct-hit-reflection {
  font-size: 9px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 99px;
  background: var(--sh-thought-bg);
  border: 1px solid var(--sh-thought);
  color: var(--sh-thought);
  white-space: nowrap;
}
.ct-hit-score {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  font-weight: 800;
  color: var(--sh-observe);
}
.ct-hit-track {
  height: 6px;
  border-radius: 99px;
  background: var(--sh-surface-3);
  border: 1px solid var(--sh-border);
  overflow: hidden;
  margin: 4px 0;
}
.ct-hit-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--sh-observe);
  transition: width 0.3s var(--sh-ease);
}
.ct-hit.reflection .ct-hit-fill {
  background: var(--sh-thought);
}
.ct-hit-content {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.ct-dialogues {
  display: grid;
  gap: 6px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}
.ct-dialogue {
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.ct-dialogue.latest {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.ct-dialogue-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
}
.ct-dialogue-loc {
  color: var(--vp-c-text-1);
}
.ct-task-state {
  margin-left: auto;
  color: var(--sh-observe);
  border: 1px solid var(--sh-observe);
  background: var(--sh-observe-bg);
  border-radius: 99px;
  padding: 0 5px;
  font-weight: 700;
}
.ct-dialogue-route {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 3px;
  font-size: 10.5px;
  line-height: 1.4;
}
.ct-route-arrow {
  color: var(--sh-action);
  font-weight: 700;
}
.ct-dialogue-tone {
  margin-left: auto;
  font-size: 9px;
  color: var(--vp-c-text-2);
  border: 1px solid var(--sh-border);
  border-radius: 99px;
  padding: 0 5px;
}
.ct-dialogue-content {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.ct-dialogue-task {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 7px;
  margin-top: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  line-height: 1.35;
  color: var(--vp-c-text-2);
}
.ct-dialogue-task code {
  overflow-wrap: anywhere;
  color: var(--vp-c-text-2);
  font-family: inherit;
}
.ct-reflections {
  display: grid;
  gap: 6px;
}
.ct-reflection {
  padding: 7px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-thought);
  background: var(--sh-thought-bg);
  min-width: 0;
}
.ct-reflection-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
}
.ct-reflection-badge {
  color: var(--sh-thought);
  font-weight: 700;
}
.ct-reflection-importance {
  margin-left: auto;
  color: var(--sh-thought);
}
.ct-reflection-content {
  margin-top: 3px;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--vp-c-text-1);
  word-break: break-word;
  max-height: 96px;
  overflow-y: auto;
}
.ct-recent-list {
  margin: 6px 0 0;
  padding-left: 16px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  max-height: 130px;
  overflow-y: auto;
}
.ct-recent-list li + li {
  margin-top: 4px;
}
.ct-recent-meta {
  display: block;
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  color: var(--sh-action);
}
.ct-recent-text {
  display: block;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
@keyframes ct-speak-pop {
  0% {
    transform: translate(-50%, -50%) scale(1);
  }
  45% {
    transform: translate(-50%, -50%) scale(1.22);
  }
  100% {
    transform: translate(-50%, -50%) scale(1);
  }
}
@media (max-width: 900px) {
  .ct-main {
    grid-template-columns: minmax(0, 1fr);
  }
  .ct-dialogues {
    max-height: 260px;
  }
}
@media (max-width: 640px) {
  .ct-wrap {
    padding: 12px;
  }
  .ct-map {
    min-height: 340px;
  }
  .ct-bubble {
    max-width: 116px;
    padding: 4px 6px;
  }
  .ct-bubble-text {
    font-size: 9.5px;
  }
  .ct-loc-card {
    width: clamp(62px, 16%, 86px);
    padding: 3px 4px;
  }
  .ct-loc-name {
    font-size: 9.5px;
  }
  .ct-loc-meta {
    font-size: 7.5px;
  }
  .ct-resident-dot {
    width: 25px;
    height: 25px;
    font-size: 11px;
  }
}
</style>
