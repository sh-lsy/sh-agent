import { resolveModel } from '@fundamentals/llm-client.js';
import { createA2ARouter } from '@infra/a2a/a2a-router.js';
import { createHashEmbedder } from '@infra/memory/embedder.js';
import { createVectorMemoryStore } from '@infra/memory/vector-memory.js';
import type {
  A2AAgentCard,
  A2AAgentHandler,
  AddMemoryInput,
  MemoryRecord,
  ScoredMemory,
  VectorMemoryStore,
} from '@infra/types.js';
import type {
  AppEvent,
  CompleteFn,
  ResidentDailyRoutineItem,
  ResidentMemoryHit,
  ResidentState,
  TownDialogue,
  TownEvent,
  TownInjectedEvent,
  TownLocationId,
  TownSnapshot,
  TownTickSummary,
} from '../types.js';
import {
  TOWN_LOCATIONS,
  TOWN_RESIDENTS,
  formatTickTime,
  type TownResidentProfile,
} from './world.js';

const DEFAULT_EMBEDDING_DIMENSIONS = 128;
const DEFAULT_REFLECTION_INTERVAL = 2;
const DEFAULT_MAX_RECENT_DIALOGUES = 12;
const REFLECTION_IMPORTANCE = 0.85;
const SEED_SPACING_MS = 12 * 60 * 60 * 1000;

const RAIN_RE = /雨/;
const DISRUPTIVE_RE = /雨|停电|关闭|闭馆|取消|故障|施工|暂停/;
const ATTRACTION_RE = /品鉴|品尝|活动|市集|分享|开业|促销|演出|展览/;

const locationMap = new Map(TOWN_LOCATIONS.map((location) => [location.id, location]));

const RESIDENT_INDEX = new Map(TOWN_RESIDENTS.map((profile, index) => [profile.id, index]));

type EventCategory = 'rain' | 'coffee' | 'outage' | 'generic';

/** 离线对话台词：按居民 × 事件类型分桶，保证同一事件下每个人说话都贴自己的语气 */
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

interface DialogueTaskPayload {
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

interface ResidentRuntime {
  profile: TownResidentProfile;
  memory: VectorMemoryStore;
  state: ResidentState;
  lastHits: ResidentMemoryHit[];
}

export interface CyberTownOptions {
  /** offline：确定性模板零费用；live：有 complete 时调用模型并在异常时回退离线模板 */
  mode?: 'offline' | 'live';
  /** live 模式使用的模型调用函数 */
  complete?: CompleteFn;
  /** live 模式请求的模型名，默认通过 resolveModel('fast') 解析 */
  model?: string;
  /** 每位居民独立记忆库的向量维度，默认 128 */
  embeddingDimensions?: number;
  /** 每隔多少个 Tick 触发一次反思，默认 2 */
  reflectionInterval?: number;
  /** 快照保留的最近对话条数，默认 12 */
  maxRecentDialogues?: number;
}

export interface CyberTownEngine {
  injectEvent(event: Omit<TownInjectedEvent, 'tick' | 'createdAt'>): TownEvent;
  stepTick(): AsyncGenerator<AppEvent, TownTickSummary>;
  runTicks(count: number): AsyncGenerator<AppEvent, TownSnapshot>;
  getSnapshot(): TownSnapshot;
  getResidentMemories(residentId: string, query?: string): Promise<ResidentMemoryHit[]>;
  getA2ACards(): A2AAgentCard[];
}

// ==============================================================================
// 纯函数辅助：作息、文本格式化、离线对话生成
// ==============================================================================

function shorten(text: string, max = 26): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function toHint(content: string): string {
  // 反思记忆只取洞察句，避免把“某某在几点回顾……”的元叙述当成对话内容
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

function classifyEvent(event: { title: string; description: string; impact?: string }): EventCategory {
  const text = `${event.title} ${event.description} ${event.impact ?? ''}`;
  if (RAIN_RE.test(text)) return 'rain';
  if (/咖啡|手冲/.test(text)) return 'coffee';
  if (/停电/.test(text)) return 'outage';
  return 'generic';
}

function routineAt(profile: TownResidentProfile, tick: number): ResidentDailyRoutineItem | undefined {
  const routine = profile.dailyRoutine ?? [];
  if (routine.length === 0) return undefined;
  const time = formatTickTime(tick);
  const sorted = [...routine].sort((left, right) => left.time.localeCompare(right.time));
  const exact = sorted.find((item) => item.time === time);
  if (exact) return exact;
  // 作息表之外的时间（如 00:00）沿用当天最后一项，保证居民始终有明确去处
  if (time < sorted[0]!.time) return sorted[sorted.length - 1]!;
  let chosen = sorted[0]!;
  for (const item of sorted) {
    if (item.time <= time) chosen = item;
    else break;
  }
  return chosen;
}

function buildOfflineLine(profile: TownResidentProfile, payload: DialogueTaskPayload): string {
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
    // 优先引用种子记忆或过往对话；反思记忆只在没有其他命中时兜底
    const preferredHit =
      payload.memoryHits.find(
        (hit) => !hit.content.startsWith('【反思】') && !hit.content.startsWith('【突发事件】')
      ) ?? payload.memoryHits[0]!;
    body = template.replace('{hint}', toHint(preferredHit.content));
  } else {
    const templates = LOCATION_LINE_TEMPLATES[profile.id] ?? ['在{location}随便走走，看看今天会发生什么。'];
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

function parseDialoguePayload(input: string): DialogueTaskPayload | undefined {
  try {
    const parsed: unknown = JSON.parse(input);
    if (!parsed || typeof parsed !== 'object') return undefined;
    const raw = parsed as Partial<DialogueTaskPayload>;
    if (typeof raw.locationId !== 'string' || typeof raw.partnerName !== 'string') return undefined;
    const location = locationMap.get(raw.locationId);
    return {
      tick: typeof raw.tick === 'number' ? raw.tick : 0,
      timeLabel: typeof raw.timeLabel === 'string' ? raw.timeLabel : formatTickTime(0),
      round: typeof raw.round === 'number' ? raw.round : 1,
      locationId: raw.locationId,
      locationName: typeof raw.locationName === 'string' ? raw.locationName : (location?.name ?? raw.locationId),
      partnerId: typeof raw.partnerId === 'string' ? raw.partnerId : '',
      partnerName: raw.partnerName,
      ...(typeof raw.partnerLastLine === 'string' ? { partnerLastLine: raw.partnerLastLine } : {}),
      ...(Array.isArray(raw.events) ? { events: raw.events as DialogueTaskPayload['events'] } : {}),
      ...(Array.isArray(raw.memoryHits) ? { memoryHits: raw.memoryHits as DialogueTaskPayload['memoryHits'] } : {}),
    };
  } catch {
    return undefined;
  }
}

function createResidentCard(profile: TownResidentProfile): A2AAgentCard {
  const occupation = profile.occupation ?? '小镇居民';
  const hobbies = profile.hobbies ?? [];
  return {
    protocolVersion: '1.0',
    name: profile.name,
    description: `${profile.name}，${occupation}，性格${profile.traits.join('、')}。`,
    url: `https://cyber-town.local/a2a/residents/${profile.id}`,
    capabilities: { streaming: false, pushNotifications: false },
    skills: [
      {
        id: 'town-dialogue',
        name: '小镇日常对话',
        description: `以「${profile.speakingStyle ?? '自然亲切'}」的风格参与同地点居民的日常对话`,
        tags: ['dialogue', 'chat', 'town', '对话'],
        examples: ['今天小镇上有什么新鲜事？', '一起聊聊刚发生的突发事件吧。'],
      },
      {
        id: 'resident-expertise',
        name: `${occupation}经验分享`,
        description: `结合${hobbies.join('、') || '日常观察'}分享${occupation}视角`,
        tags: [occupation, ...hobbies].slice(0, 4),
      },
    ],
  };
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

// ==============================================================================
// 小镇引擎
// ==============================================================================

export function createCyberTown(options: CyberTownOptions = {}): CyberTownEngine {
  const mode = options.mode ?? 'offline';
  const complete = options.complete;
  const model = options.model ?? resolveModel('fast');
  const embeddingDimensions = Math.max(
    1,
    Math.floor(options.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS)
  );
  const reflectionInterval = Math.max(
    1,
    Math.floor(options.reflectionInterval ?? DEFAULT_REFLECTION_INTERVAL)
  );
  const maxRecentDialogues = Math.max(
    1,
    Math.floor(options.maxRecentDialogues ?? DEFAULT_MAX_RECENT_DIALOGUES)
  );

  const router = createA2ARouter();
  const residents = new Map<string, ResidentRuntime>();
  const residentOrder: ResidentRuntime[] = [];
  const injectedEvents: TownInjectedEvent[] = [];
  const knownBy = new Map<string, Set<string>>();
  const processedBy = new Map<string, Set<string>>();
  const dialogues: TownDialogue[] = [];
  const pendingWrites = new Set<Promise<unknown>>();

  let tick = 0;
  let lastSummary: TownTickSummary | undefined;

  const track = <T>(promise: Promise<T>): Promise<T> => {
    pendingWrites.add(promise);
    const cleanup = () => {
      pendingWrites.delete(promise);
    };
    promise.then(cleanup, cleanup);
    return promise;
  };

  const flushWrites = async (): Promise<void> => {
    while (pendingWrites.size > 0) {
      await Promise.allSettled([...pendingWrites]);
    }
  };

  const addMemory = (resident: ResidentRuntime, input: AddMemoryInput): Promise<MemoryRecord> =>
    track(resident.memory.add(input));

  const isIndoor = (id: TownLocationId): boolean => locationMap.get(id)?.kind !== 'outdoor';

  const findSafeLocation = (from: TownLocationId, blocked: TownLocationId): TownLocationId => {
    const candidates = (locationMap.get(from)?.adjacent ?? []).filter(
      (id) => id !== blocked && isIndoor(id)
    );
    if (candidates.length > 0) return candidates[0]!;
    const fallback = TOWN_LOCATIONS.find((location) => location.id !== blocked && location.kind !== 'outdoor');
    return fallback?.id ?? from;
  };

  const getKnownEvents = (resident: ResidentRuntime): TownInjectedEvent[] =>
    injectedEvents.filter((event) => knownBy.get(event.id)?.has(resident.profile.id));

  const getRelevantEvents = (resident: ResidentRuntime): TownInjectedEvent[] => {
    const currentLocation = resident.state.locationId;
    return getKnownEvents(resident)
      .filter((event) => {
        if (event.targetResidentIds?.length) return event.targetResidentIds.includes(resident.profile.id);
        if (event.scope === 'global') return true;
        return event.locationId === currentLocation;
      })
      .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
      .slice(0, 2);
  };

  const isPerceivable = (
    resident: ResidentRuntime,
    event: TownInjectedEvent,
    locationId: TownLocationId
  ): boolean => {
    if (event.targetResidentIds?.length) return event.targetResidentIds.includes(resident.profile.id);
    if (event.scope === 'global') return true;
    if (event.scope === 'resident') return false;
    return event.locationId === locationId;
  };

  const writeEventMemory = (
    resident: ResidentRuntime,
    event: TownInjectedEvent
  ): Promise<MemoryRecord> | undefined => {
    const known = knownBy.get(event.id) ?? new Set<string>();
    if (known.has(resident.profile.id)) return undefined;
    known.add(resident.profile.id);
    knownBy.set(event.id, known);
    return addMemory(resident, {
      content: describeInjectedEvent(event),
      kind: 'episodic',
      tags: ['event', 'injected', ...(event.locationId ? [event.locationId] : [])],
      importance: 0.8,
      metadata: {
        eventId: event.id,
        tick: event.tick,
        locationId: event.locationId,
        source: 'injected_event',
      },
    });
  };

  const findAffectedResidents = (event: TownInjectedEvent): ResidentRuntime[] => {
    if (event.targetResidentIds && event.targetResidentIds.length > 0) {
      return event.targetResidentIds
        .map((id) => residents.get(id))
        .filter((resident): resident is ResidentRuntime => resident !== undefined);
    }
    if (event.scope === 'global') return [...residentOrder];
    if (event.scope === 'resident') return [];
    if (!event.locationId) return [];
    const atLocation = residentOrder.filter((resident) => resident.state.locationId === event.locationId);
    if (atLocation.length > 0) return atLocation;
    // 此刻无人身处该地时，通知作息会经过该地的居民，避免突发事件成为无人知晓的孤岛
    return residentOrder.filter((resident) =>
      (resident.profile.dailyRoutine ?? []).some((item) => item.locationId === event.locationId)
    );
  };

  const generateResidentLine = async (
    profile: TownResidentProfile,
    payload: DialogueTaskPayload
  ): Promise<string> => {
    if (mode === 'live' && complete) {
      try {
        const systemPrompt =
          `你是「${profile.name}」，${profile.occupation ?? '小镇居民'}。` +
          `性格：${profile.traits.join('、')}。说话风格：${profile.speakingStyle ?? '自然亲切'}。` +
          `你正在${payload.locationName}和${payload.partnerName}聊天。` +
          '请只用一句自然的中文台词回应，20~60 字，不要旁白、不要引号。';
        const contextLines = [
          `时间：${payload.timeLabel}，地点：${payload.locationName}，对话轮次：第 ${payload.round} 轮。`,
          payload.events && payload.events.length > 0
            ? `当前突发事件：${payload.events.map((event) => `${event.title}（${event.description}）`).join('；')}`
            : '',
          payload.memoryHits && payload.memoryHits.length > 0
            ? `你想起的相关记忆：${payload.memoryHits.map((hit) => hit.content).join('；')}`
            : '',
          payload.partnerLastLine
            ? `对方刚刚说：「${payload.partnerLastLine}」`
            : `请主动和${payload.partnerName}搭话。`,
        ].filter(Boolean);
        const response = await complete({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: contextLines.join('\n') },
          ],
        });
        const content = response.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim().length > 0) return content.trim();
      } catch {
        // 外部模型异常不应打断社会时钟：下面统一回退到离线确定性模板
      }
    }
    return buildOfflineLine(profile, payload);
  };

  const createDialogueHandler = (
    profile: TownResidentProfile
  ): A2AAgentHandler => async (input) => {
    const payload = parseDialoguePayload(input);
    const line = payload
      ? await generateResidentLine(profile, payload)
      : `我是${profile.name}，${profile.speakingStyle ?? '很高兴和大家聊天'}。`;
    return { output: line };
  };

  // ① 初始化：每位居民独立向量记忆库 + 种子记忆 + A2A Agent Card
  const baseNow = Date.now();
  for (const profile of TOWN_RESIDENTS) {
    const memory = createVectorMemoryStore(createHashEmbedder(embeddingDimensions));
    const initialRoutine = routineAt(profile, 0) ?? profile.dailyRoutine?.[0];
    const initialLocation = initialRoutine?.locationId ?? 'plaza';
    const initialActivity = initialRoutine?.activity ?? '在小镇里散步';
    const state: ResidentState = {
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
    };
    const runtime: ResidentRuntime = { profile, memory, state, lastHits: [] };
    residents.set(profile.id, runtime);
    residentOrder.push(runtime);

    profile.seedMemories.forEach((content, index) => {
      const ageMs = (profile.seedMemories.length - index) * SEED_SPACING_MS;
      void addMemory(runtime, {
        content,
        kind: 'semantic',
        tags: ['seed', profile.id, profile.occupation ?? 'resident'],
        importance: 0.6,
        createdAt: baseNow - ageMs,
        metadata: { seed: true, residentId: profile.id },
      });
    });

    router.registerAgent(createResidentCard(profile), createDialogueHandler(profile));
  }

  const decideMove = (
    resident: ResidentRuntime,
    routine: ResidentDailyRoutineItem
  ): { target: TownLocationId; activity: string } => {
    let target = routine.locationId;
    let activity = routine.activity;
    const knownEvents = getKnownEvents(resident);

    for (const event of knownEvents) {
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
      for (const event of knownEvents) {
        const text = `${event.title} ${event.description} ${event.impact ?? ''}`;
        if (!ATTRACTION_RE.test(text) || DISRUPTIVE_RE.test(text)) continue;
        const openness = resident.profile.bigFive?.openness ?? 0.5;
        if (openness < 0.75 || !event.locationId || event.locationId === target) continue;
        target = event.locationId;
        activity = `参加「${event.title}」`;
        break;
      }
    }
    return { target, activity };
  };

  const buildMemoryQuery = (
    resident: ResidentRuntime,
    coLocated: ResidentRuntime[],
    relevantEvents: TownInjectedEvent[],
    locationName: string
  ): string => {
    const parts = [
      `地点：${locationName}`,
      `正在做：${resident.state.activity}`,
      coLocated.length > 0 ? `同行的人：${coLocated.map((item) => item.profile.name).join('、')}` : '',
      ...relevantEvents.map((event) => `突发事件：${event.title} ${event.description}`),
      '回忆相关的小镇经历',
    ].filter(Boolean);
    return parts.join(' ');
  };

  const buildReflectionContent = (
    resident: ResidentRuntime,
    tickDialogues: TownDialogue[],
    perceived: TownInjectedEvent[],
    hits: ResidentMemoryHit[]
  ): string => {
    const parts: string[] = [];
    const ownLine = [...tickDialogues]
      .reverse()
      .find((item) => item.speakerId === resident.profile.id || item.listenerId === resident.profile.id);
    if (ownLine) {
      const partnerName =
        ownLine.speakerId === resident.profile.id ? ownLine.listenerName : ownLine.speakerName;
      parts.push(`和${partnerName}聊到「${shorten(ownLine.content, 22)}」`);
    }
    const event = perceived[0] ?? getRelevantEvents(resident)[0];
    if (event) parts.push(`经历了「${event.title}」`);
    const topHit = hits[0];
    if (topHit) {
      parts.push(`回想起「${shorten(topHit.content.replace(/【[^】]*】/g, ''), 22)}」`);
    }
    if (parts.length === 0) {
      const locationName = locationMap.get(resident.state.locationId)?.name ?? resident.state.locationId;
      parts.push(`在${locationName}${resident.state.activity}`);
    }
    const insight =
      REFLECTION_INSIGHTS[resident.profile.id] ?? '保持观察和记录，能让自己更了解身边的人和事';
    return (
      `【反思】${resident.profile.name}在${formatTickTime(tick)}回顾最近的小镇经历：` +
      `${parts.join('；')}。${resident.profile.name}意识到，${insight}。`
    );
  };

  function injectEvent(event: Omit<TownInjectedEvent, 'tick' | 'createdAt'>): TownEvent {
    const payload: TownInjectedEvent = {
      ...event,
      tick,
      createdAt: Date.now(),
      ...(event.scope === undefined
        ? { scope: event.locationId ? ('location' as const) : ('global' as const) }
        : {}),
    };
    injectedEvents.push(payload);
    for (const resident of findAffectedResidents(payload)) {
      resident.state.currentGoal = `关注「${payload.title}」`;
      void writeEventMemory(resident, payload);
    }
    return { type: 'town_event_injected', payload };
  }

  async function* stepTick(): AsyncGenerator<AppEvent, TownTickSummary> {
    await flushWrites();
    tick += 1;
    const currentTick = tick;
    const timeLabel = formatTickTime(currentTick);

    // ① 作息 / 突发事件驱动的移动
    const movedResidentIds = new Set<string>();
    const moveHighlights: string[] = [];
    for (const resident of residentOrder) {
      const routine = routineAt(resident.profile, currentTick);
      const decision = routine
        ? decideMove(resident, routine)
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
        `${resident.profile.name}从${locationMap.get(from)?.name ?? from}前往${locationMap.get(to)?.name ?? to}`
      );
      yield { type: 'town_move', residentId: resident.profile.id, from, to, tick: currentTick };
    }

    // ② 感知当前地点、同处一地居民与未处理事件；③ Top-3 记忆检索
    const processedThisTick = new Set<string>();
    const perceivedByResident = new Map<string, TownInjectedEvent[]>();
    const hitsByResident = new Map<string, ResidentMemoryHit[]>();
    for (const resident of residentOrder) {
      const processed = processedBy.get(resident.profile.id) ?? new Set<string>();
      processedBy.set(resident.profile.id, processed);
      const perceived: TownInjectedEvent[] = [];
      for (const event of injectedEvents) {
        if (processed.has(event.id)) continue;
        if (!isPerceivable(resident, event, resident.state.locationId)) continue;
        processed.add(event.id);
        processedThisTick.add(event.id);
        perceived.push(event);
        // 新到场居民第一次感知事件时补写记忆，保证后续检索和对话能想起它
        await writeEventMemory(resident, event);
      }
      perceivedByResident.set(resident.profile.id, perceived);

      const coLocated = residentOrder.filter(
        (other) => other !== resident && other.state.locationId === resident.state.locationId
      );
      const relevantEvents = getRelevantEvents(resident);
      const locationName = locationMap.get(resident.state.locationId)?.name ?? resident.state.locationId;
      const query = buildMemoryQuery(resident, coLocated, relevantEvents, locationName);
      const hits = await resident.memory.search(query, { topK: 3, now: Date.now() });
      const hitViews = hits.map(scoredToHit);
      resident.lastHits = hitViews;
      resident.state.memoryHits = hitViews;
      hitsByResident.set(resident.profile.id, hitViews);
      yield { type: 'town_memory_hit', residentId: resident.profile.id, hits: hitViews };
    }

    // ④ 同地点居民通过 A2A 任务委派完成 1~2 轮自然对话
    const groups = new Map<TownLocationId, ResidentRuntime[]>();
    for (const resident of residentOrder) {
      const group = groups.get(resident.state.locationId) ?? [];
      group.push(resident);
      groups.set(resident.state.locationId, group);
    }
    const tickDialogues: TownDialogue[] = [];
    for (const [locationId, group] of groups) {
      if (group.length < 2) continue;
      const locationName = locationMap.get(locationId)?.name ?? locationId;
      const initiator = group[currentTick % group.length]!;
      const responder = group[(currentTick + 1) % group.length]!;
      let lastLine: string | undefined;

      for (let round = 1; round <= 2; round += 1) {
        const speaker = round === 1 ? initiator : responder;
        const listener = round === 1 ? responder : initiator;
        const relevantEvents = getRelevantEvents(speaker);
        const payload: DialogueTaskPayload = {
          tick: currentTick,
          timeLabel,
          round,
          locationId,
          locationName,
          partnerId: listener.profile.id,
          partnerName: listener.profile.name,
          ...(lastLine ? { partnerLastLine: lastLine } : {}),
          ...(relevantEvents.length > 0
            ? {
                events: relevantEvents.map((event) => ({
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

        const task = await router.delegate(speaker.profile.name, JSON.stringify(payload), {
          skillId: 'town-dialogue',
        });
        yield {
          type: 'a2a_task',
          taskId: task.id,
          targetAgent: task.targetAgent,
          state: task.state,
          summary: `居民 ${speaker.profile.name} 的对话任务${task.state === 'completed' ? '已完成' : '失败'}`,
        };

        let content = task.state === 'completed' ? (task.artifacts[0]?.content ?? '') : '';
        if (!content.trim()) {
          content = buildOfflineLine(speaker.profile, payload);
        }
        const dialogue: TownDialogue = {
          id: `town-dialogue-${globalThis.crypto.randomUUID()}`,
          tick: currentTick,
          speakerId: speaker.profile.id,
          speakerName: speaker.profile.name,
          listenerId: listener.profile.id,
          listenerName: listener.profile.name,
          locationId,
          content: content.trim(),
          tone: speaker.profile.traits[0] ?? '平和',
          timestamp: Date.now(),
        };
        dialogues.push(dialogue);
        tickDialogues.push(dialogue);
        lastLine = dialogue.content;
        speaker.state.lastSpokeAtTick = currentTick;

        // 对话双向写入：说话者与倾听者各自形成一条第一人称情景记忆
        await Promise.all([
          addMemory(speaker, {
            content: `我在${locationName}对${listener.profile.name}说：${dialogue.content}`,
            kind: 'episodic',
            tags: ['dialogue', locationId, listener.profile.id],
            importance: 0.6,
            metadata: {
              tick: currentTick,
              dialogueId: dialogue.id,
              role: 'speaker',
              partnerId: listener.profile.id,
            },
          }),
          addMemory(listener, {
            content: `${speaker.profile.name}在${locationName}对我说：${dialogue.content}`,
            kind: 'episodic',
            tags: ['dialogue', locationId, speaker.profile.id],
            importance: 0.6,
            metadata: {
              tick: currentTick,
              dialogueId: dialogue.id,
              role: 'listener',
              partnerId: speaker.profile.id,
            },
          }),
        ]);
        yield { type: 'town_dialogue', dialogue };
      }
    }

    // ⑤ 周期性反思：提炼一条高重要度语义记忆，跨 Tick 沉淀经验
    const reflectedResidentIds = new Set<string>();
    if (currentTick % reflectionInterval === 0) {
      for (const resident of residentOrder) {
        const content = buildReflectionContent(
          resident,
          tickDialogues,
          perceivedByResident.get(resident.profile.id) ?? [],
          hitsByResident.get(resident.profile.id) ?? []
        );
        const record = await addMemory(resident, {
          content,
          kind: 'semantic',
          tags: ['reflection', 'semantic', resident.profile.id],
          importance: REFLECTION_IMPORTANCE,
          metadata: { tick: currentTick, reflection: true },
        });
        resident.state.mood = '若有所思';
        reflectedResidentIds.add(resident.profile.id);
        yield {
          type: 'memory_save',
          recordId: record.id,
          kind: 'semantic',
          contentPreview: shorten(content, 48),
        };
      }
    }

    // ⑥ 汇总与快照
    const highlights: string[] = [];
    for (const eventId of processedThisTick) {
      const event = injectedEvents.find((item) => item.id === eventId);
      if (event) highlights.push(`突发事件：${event.title}`);
    }
    highlights.push(...moveHighlights);
    for (const dialogue of tickDialogues) {
      const locationName = locationMap.get(dialogue.locationId)?.name ?? dialogue.locationId;
      highlights.push(
        `在${locationName}，${dialogue.speakerName}对${dialogue.listenerName}说：${shorten(dialogue.content, 28)}`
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
      for (const resident of residentOrder) activeSet.add(resident.profile.id);
    }
    const activeResidentIds = residentOrder
      .map((resident) => resident.profile.id)
      .filter((id) => activeSet.has(id));

    const relevantEventIds = new Set<string>();
    for (const resident of residentOrder) {
      for (const event of getRelevantEvents(resident)) relevantEventIds.add(event.id);
    }
    const injectedEventIds = [
      ...new Set([
        ...processedThisTick,
        ...injectedEvents.filter((event) => event.tick === currentTick).map((event) => event.id),
        ...relevantEventIds,
      ]),
    ];

    const summary: TownTickSummary = {
      tick: currentTick,
      timeLabel,
      dialogueCount: tickDialogues.length,
      activeResidentIds,
      highlight: highlights[0] ?? `${timeLabel} 小镇安静而有序地运转着。`,
      highlights,
      injectedEventIds,
    };
    lastSummary = summary;
    yield { type: 'town_tick', tick: currentTick, summary };
    const snapshot = getSnapshot();
    yield { type: 'town_snapshot', snapshot };
    return summary;
  }

  function getSnapshot(): TownSnapshot {
    const summaryClone: TownTickSummary | undefined = lastSummary
      ? {
          ...lastSummary,
          ...(lastSummary.activeResidentIds
            ? { activeResidentIds: [...lastSummary.activeResidentIds] }
            : {}),
          ...(lastSummary.highlights ? { highlights: [...lastSummary.highlights] } : {}),
          ...(lastSummary.injectedEventIds
            ? { injectedEventIds: [...lastSummary.injectedEventIds] }
            : {}),
        }
      : undefined;
    return {
      tick,
      timeLabel: formatTickTime(tick),
      locations: TOWN_LOCATIONS.map((location) => ({
        ...location,
        ...(location.adjacent ? { adjacent: [...location.adjacent] } : {}),
      })),
      residents: residentOrder.map((resident) => ({
        ...resident.state,
        ...(resident.state.memoryHits
          ? {
              memoryHits: resident.state.memoryHits.map((hit) => ({
                ...hit,
                ...(hit.tags ? { tags: [...hit.tags] } : {}),
              })),
            }
          : {}),
      })),
      recentDialogues: dialogues.slice(-maxRecentDialogues).map((dialogue) => ({ ...dialogue })),
      injectedEvents: injectedEvents.map((event) => ({ ...event })),
      ...(summaryClone ? { lastSummary: summaryClone } : {}),
      generatedAt: Date.now(),
    };
  }

  async function getResidentMemories(
    residentId: string,
    query?: string
  ): Promise<ResidentMemoryHit[]> {
    await flushWrites();
    const resident = residents.get(residentId);
    if (!resident) return [];
    if (query !== undefined && query.trim().length > 0) {
      const hits = await resident.memory.search(query, { topK: 5, now: Date.now() });
      return hits.map(scoredToHit);
    }
    return resident.memory
      .list()
      .slice()
      .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
      .map((record) => ({
        id: record.id,
        content: record.content,
        score: record.importance,
        kind: record.kind,
        importance: record.importance,
        tags: [...record.tags],
        timestamp: record.createdAt,
      }));
  }

  async function* runTicks(count: number): AsyncGenerator<AppEvent, TownSnapshot> {
    const total = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    for (let index = 0; index < total; index += 1) {
      yield* stepTick();
    }
    return getSnapshot();
  }

  return {
    injectEvent,
    stepTick,
    runTicks,
    getSnapshot,
    getResidentMemories,
    getA2ACards: () => router.discover(),
  };
}
