import type {
  ResidentProfile,
  TownInjectedEvent,
  TownLocation,
} from '../types.js';

/**
 * 小镇居民画像：在共享 ResidentProfile 契约上补充初始种子记忆。
 * seedMemories 只属于小镇初始化数据，不改动 types.ts 的公共契约。
 */
export interface TownResidentProfile extends ResidentProfile {
  seedMemories: string[];
}

/**
 * 赛博小镇地图：6 个地点与邻接关系。
 * x / y 统一落在 10 ~ 90 之间，前端 2D 地图可以直接按百分比定位，
 * 不需要再做一次坐标归一化。
 */
export const TOWN_LOCATIONS: TownLocation[] = [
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

/**
 * 4 位性格、作息与说话风格都不同的居民。
 * 作息覆盖 08:00 ~ 20:00（每 2 小时一个时段），相邻时段尽量分配到不同地点，
 * 这样小镇时钟一推进就能自然出现移动、相遇与对话。
 */
export const TOWN_RESIDENTS: TownResidentProfile[] = [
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

/**
 * CLI 与前端可一键注入的 3 个预设突发事件。
 * id 固定，方便前端做“已注入”去重；tick 与 createdAt 由引擎按当前时钟补齐。
 */
export const PRESET_TOWN_EVENTS: Omit<TownInjectedEvent, 'tick' | 'createdAt'>[] = [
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

/**
 * 小镇时钟：tick 0 对应 08:00，每推进 1 个 tick 走 2 小时，跨过 24 点后回到 00:00。
 * 返回值固定为 HH:00，前端时钟与后端作息表共用同一口径。
 */
export function formatTickTime(tick: number): string {
  const safeTick = Number.isFinite(tick) ? Math.floor(tick) : 0;
  const hour = (((8 + safeTick * 2) % 24) + 24) % 24;
  return `${String(hour).padStart(2, '0')}:00`;
}
