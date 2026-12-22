/**
 * 第五部分：综合实战项目 —— 共享类型契约（纯类型模块）。
 *
 * 设计纪律（与 01 ~ 04 保持一致）：
 * 1. 本文件零运行时依赖：所有 import 均为 type-only，
 *    VitePress 前端 Vue 组件（TravelLab / ResearchLab / TownLab 等）可以直接 import 类型，
 *    不会把 Node / OpenAI / Zod 运行时拖进浏览器 bundle；
 * 2. 事件契约以超集 AppEvent 向上兼容 @infra/types.js 的 InfraEvent，
 *    终端 CLI 与前端组件消费同一份事件方言；
 * 3. 三个综合项目共享同一套旅行/研究/小镇领域模型，方便后续批次与前端组件按同一口径对账。
 */
import type {
  AgentEventBase,
  CompleteFn,
  ExecutableTool,
  TokenUsageSummary,
  ToolRunResult,
} from '@framework/types.js';
import type { InfraEvent } from '@infra/types.js';

export type {
  AgentEventBase,
  CompleteFn,
  ExecutableTool,
  InfraEvent,
  TokenUsageSummary,
  ToolRunResult,
};

// ==============================================================================
// 1. 旅行助手（Travel Assistant）
// ==============================================================================

/** 运行模式：offline 使用内置确定性数据；live 允许天气/LLM 走真实外部服务 */
export type TravelMode = 'offline' | 'live';

/** 用户偏好标签：与景点 tags、前端筛选芯片共用同一套词表 */
export type TravelPreference =
  | 'history'
  | 'culture'
  | 'nature'
  | 'food'
  | 'family'
  | 'relaxation'
  | 'nightlife'
  | 'shopping'
  | 'photography'
  | 'anime'
  | 'art'
  | 'science';

export type HotelTier = 'budget' | 'standard' | 'premium';

export interface TravelRequest {
  city: string;
  days: number;
  /** 总预算（元，含住宿、门票、餐饮与市内交通估算） */
  budget: number;
  preferences: TravelPreference[];
  /** 出行人数，默认 1；影响门票与餐饮/交通估算 */
  travelers?: number;
  /** 行程松紧：relaxed / balanced 默认每天 2 个景点，packed 每天 3 个 */
  pace?: 'relaxed' | 'balanced' | 'packed';
  /** 指定酒店档次；不传时由规划器按偏好决定（默认 standard） */
  hotelTier?: HotelTier;
  /** 可选出发日期（YYYY-MM-DD），仅作展示与提示 */
  startDate?: string;
  mode?: TravelMode;
  notes?: string;
}

export interface WeatherDay {
  /** ISO 日期（YYYY-MM-DD） */
  date: string;
  /** 中文天气描述，如「小雨」「多云」 */
  condition: string;
  /** WMO 天气代码（Open-Meteo 标准） */
  weatherCode?: number;
  minTempC: number;
  maxTempC: number;
  /** 降水概率（0 ~ 100） */
  precipitationProbability?: number;
  /** 是否雨天：规划器会优先安排 indoor 景点 */
  isRainy: boolean;
  source?: 'open-meteo' | 'fallback';
}

export interface PoiItem {
  id: string;
  city: string;
  name: string;
  /** 景点品类，如 museum / park / street / temple */
  category: string;
  /** 是否室内景点（雨天适配的关键属性） */
  indoor: boolean;
  /** 门票估算（元） */
  ticketPrice: number;
  /** 建议游玩时长（分钟） */
  recommendedDurationMinutes: number;
  tags: TravelPreference[];
  description: string;
  rating: number;
  lat?: number;
  lon?: number;
}

export interface HotelOption {
  id: string;
  city: string;
  name: string;
  tier: HotelTier;
  /** 每晚价格（元） */
  pricePerNight: number;
  /** 评分（0 ~ 5） */
  rating: number;
  distanceToCenterKm: number;
  description?: string;
  tags?: string[];
}

export type DayTimeSlot = 'morning' | 'afternoon' | 'evening';

export interface DayActivity {
  timeSlot: DayTimeSlot;
  poiId: string;
  name: string;
  indoor: boolean;
  durationMinutes: number;
  ticketPrice: number;
  tags: TravelPreference[];
  /** 为什么选它：偏好命中 / 雨天室内备选 / 城市热门 */
  reason?: string;
}

export interface DayPlan {
  day: number;
  date?: string;
  weather?: WeatherDay;
  activities: DayActivity[];
  /** 当日门票 + 餐饮 + 市内交通估算（不含住宿） */
  estimatedCost?: number;
  /** 雨天提醒：与 weather_adaptation 评分维度对账 */
  rainTip?: string;
  summary?: string;
}

export interface TravelCostBreakdown {
  hotel: number;
  tickets: number;
  meals: number;
  localTransport: number;
}

export interface TravelItinerary {
  city: string;
  days: number;
  hotel?: HotelOption;
  dailyPlans: DayPlan[];
  /** 总花费估算（元） */
  totalCost: number;
  costBreakdown?: TravelCostBreakdown;
  highlights?: string[];
  tips?: string[];
  notes?: string[];
  weatherSource?: 'open-meteo' | 'fallback';
  weatherNote?: string;
  /** live 模式且注入 complete 时，LLM 审校后的点评与建议 */
  llmReview?: string;
  llmSuggestions?: string[];
  /** 修订次数：0 表示初稿，1 表示经过一次降本/优化修订 */
  revision?: number;
}

export type TravelRewardDimension =
  | 'budget_compliance'
  | 'days_coverage'
  | 'preference_match'
  | 'weather_adaptation';

export interface TravelRewardBreakdown {
  dimension: TravelRewardDimension;
  label: string;
  weight: number;
  /** 单项归一化得分（0 ~ 1） */
  score: number;
  reason: string;
}

export interface TravelEvalResult {
  /** 加权总分（0 ~ 1） */
  totalScore: number;
  passed: boolean;
  budgetCompliant: boolean;
  breakdowns: TravelRewardBreakdown[];
  summary: string;
}

export type TravelNodeName =
  | 'gather_context'
  | 'draft_itinerary'
  | 'evaluate_itinerary'
  | 'revise_itinerary';

export interface TravelPlanResult {
  itinerary: TravelItinerary;
  evaluation: TravelEvalResult;
  revisions: number;
}

/** 旅行助手事件：节点流转、天气、行程、评估、修订与点评 */
export type TravelEvent = AgentEventBase &
  (
    | {
        type: 'travel_node';
        node: TravelNodeName;
        step?: number;
        message?: string;
      }
    | {
        type: 'travel_weather';
        city: string;
        source: 'open-meteo' | 'fallback';
        days: WeatherDay[];
        note?: string;
      }
    | {
        type: 'travel_itinerary';
        itinerary: TravelItinerary;
        stage: 'draft' | 'revised';
      }
    | {
        type: 'travel_eval';
        evaluation: TravelEvalResult;
      }
    | {
        type: 'travel_revision';
        revision: number;
        reason: string;
        changes: string[];
      }
    | {
        type: 'travel_note';
        content: string;
        source?: 'planner' | 'llm' | 'weather';
      }
  );

// ==============================================================================
// 2. 自动化深度研究智能体（Deep Research）
// ==============================================================================

export type ResearchStage =
  | 'decompose'
  | 'search'
  | 'read'
  | 'extract'
  | 'verify'
  | 'synthesize'
  | 'complete';

export interface ResearchRequest {
  topic: string;
  depth?: 'quick' | 'standard' | 'deep';
  maxSubTopics?: number;
  maxSources?: number;
  language?: string;
  questions?: string[];
  notes?: string;
  mode?: 'offline' | 'live';
}

export type ResearchSubTopicStatus =
  | 'pending'
  | 'searching'
  | 'reading'
  | 'done'
  | 'failed';

export interface ResearchSubTopic {
  id: string;
  title: string;
  question: string;
  keywords?: string[];
  status?: ResearchSubTopicStatus;
  sourceIds?: string[];
  summary?: string;
}

export interface ResearchSource {
  id: string;
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
  publishedAt?: string;
  fetchedAt?: string;
  /** 来源可信度（0 ~ 1） */
  credibility?: number;
  usedInSubTopics?: string[];
}

export type ResearchNoteKind = 'fact' | 'quote' | 'insight' | 'question' | 'counterpoint';

export interface ResearchNoteItem {
  id: string;
  subTopicId?: string;
  sourceId?: string;
  content: string;
  quote?: string;
  kind?: ResearchNoteKind;
  tags?: string[];
  createdAt?: number;
}

export type ClaimStatus = 'supported' | 'partially_supported' | 'contradicted' | 'unverified';

export interface ClaimVerification {
  id?: string;
  claim: string;
  status: ClaimStatus;
  /** 置信度（0 ~ 1） */
  confidence: number;
  supportingSourceIds: string[];
  contradictingSourceIds?: string[];
  evidence?: string[];
  note?: string;
}

export interface ResearchVerificationReport {
  totalClaims: number;
  supportedClaims: number;
  contradictedClaims: number;
  unverifiedClaims: number;
  /** 交叉验证综合置信度（0 ~ 1） */
  overallConfidence: number;
  claims: ClaimVerification[];
  summary?: string;
}

export interface ResearchReportSection {
  id?: string;
  title: string;
  content: string;
  subTopicId?: string;
  sourceIds?: string[];
}

export interface ResearchReport {
  topic: string;
  title: string;
  executiveSummary: string;
  sections: ResearchReportSection[];
  /** 完整 Markdown 正文 */
  markdown: string;
  sources: ResearchSource[];
  verification: ResearchVerificationReport;
  generatedAt?: string;
  wordCount?: number;
}

/** 深度研究事件：阶段推进、大纲、来源、笔记、交叉验证与最终报告 */
export type ResearchEvent = AgentEventBase &
  (
    | {
        type: 'research_stage';
        stage: ResearchStage;
        detail?: string;
        progress?: number;
      }
    | {
        type: 'research_subtopics';
        subtopics: ResearchSubTopic[];
      }
    | {
        type: 'research_source';
        source: ResearchSource;
      }
    | {
        type: 'research_note';
        note: ResearchNoteItem;
      }
    | {
        type: 'research_claim_verification';
        verification: ClaimVerification;
      }
    | {
        type: 'research_verification_report';
        report: ResearchVerificationReport;
      }
    | {
        type: 'research_report';
        report: ResearchReport;
      }
  );

// ==============================================================================
// 3. 赛博小镇（Cyber Town 多智能体社交模拟）
// ==============================================================================

export type TownLocationId =
  | 'plaza'
  | 'cafe'
  | 'library'
  | 'park'
  | 'gym'
  | 'home'
  | 'market'
  | 'office'
  | 'school'
  | 'restaurant';

export type TownLocationKind = 'public' | 'commercial' | 'residential' | 'outdoor';

export interface TownLocation {
  id: TownLocationId;
  name: string;
  description?: string;
  kind?: TownLocationKind;
  capacity?: number;
  openHours?: string;
  adjacent?: TownLocationId[];
  /** 小镇地图坐标（0 ~ 100），供前端可视化 */
  x?: number;
  y?: number;
}

export interface BigFiveTraits {
  openness: number;
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

export interface ResidentDailyRoutineItem {
  time: string;
  locationId: TownLocationId;
  activity: string;
}

export interface ResidentProfile {
  id: string;
  name: string;
  age?: number;
  occupation?: string;
  /** 人设关键词，如「热心」「毒舌」「慢热」 */
  traits: string[];
  bigFive?: BigFiveTraits;
  hobbies?: string[];
  values?: string[];
  speakingStyle?: string;
  homeLocationId?: TownLocationId;
  workplaceLocationId?: TownLocationId;
  dailyRoutine?: ResidentDailyRoutineItem[];
}

export interface ResidentMemoryHit {
  id: string;
  content: string;
  score: number;
  kind?: 'episodic' | 'semantic' | 'procedural' | 'working';
  importance?: number;
  tags?: string[];
  timestamp?: number;
}

export interface ResidentState {
  residentId: string;
  name?: string;
  locationId: TownLocationId;
  activity: string;
  mood?: string;
  /** 精力 / 饥饿等状态（0 ~ 1） */
  energy?: number;
  hunger?: number;
  currentGoal?: string;
  lastSpokeAtTick?: number;
  updatedAtTick?: number;
  memoryHits?: ResidentMemoryHit[];
}

export interface TownInjectedEvent {
  id: string;
  tick?: number;
  title: string;
  description: string;
  scope?: 'global' | 'location' | 'resident';
  locationId?: TownLocationId;
  targetResidentIds?: string[];
  impact?: string;
  createdAt?: number;
}

export interface TownDialogue {
  id: string;
  tick: number;
  speakerId: string;
  speakerName?: string;
  listenerId?: string;
  listenerName?: string;
  locationId: TownLocationId;
  content: string;
  tone?: string;
  timestamp?: number;
}

export interface TownTickSummary {
  tick: number;
  timeLabel?: string;
  dialogueCount: number;
  activeResidentIds?: string[];
  highlight: string;
  highlights?: string[];
  injectedEventIds?: string[];
}

export interface TownSnapshot {
  tick: number;
  timeLabel?: string;
  locations: TownLocation[];
  residents: ResidentState[];
  recentDialogues: TownDialogue[];
  injectedEvents?: TownInjectedEvent[];
  lastSummary?: TownTickSummary;
  generatedAt?: number;
}

/** 赛博小镇事件：tick 推进、对话、移动、事件注入、记忆命中与快照 */
export type TownEvent = AgentEventBase &
  (
    | {
        type: 'town_tick';
        tick: number;
        summary: TownTickSummary;
      }
    | {
        type: 'town_dialogue';
        dialogue: TownDialogue;
      }
    | {
        type: 'town_move';
        residentId: string;
        from: TownLocationId;
        to: TownLocationId;
        tick: number;
      }
    | {
        type: 'town_event_injected';
        payload: TownInjectedEvent;
      }
    | {
        type: 'town_memory_hit';
        residentId: string;
        hits: ResidentMemoryHit[];
      }
    | {
        type: 'town_snapshot';
        snapshot: TownSnapshot;
      }
  );

// ==============================================================================
// 4. 第五章事件超集（向上兼容 InfraEvent）
// ==============================================================================

/** 第五章事件超集：涵盖 01 ~ 04 全部事件 + 旅行 / 深度研究 / 赛博小镇事件 */
export type AppEvent = InfraEvent | TravelEvent | ResearchEvent | TownEvent;

// ==============================================================================
// 5. Starter 模板（毕业设计 / 快速起步脚手架）
// ==============================================================================

export interface StarterConfig {
  id?: string;
  name: string;
  description?: string;
  category?: string;
  mode?: 'offline' | 'live';
  model?: string;
  systemPrompt?: string;
  /** 需要注册的工具名列表 */
  tools?: string[];
  /** 模板参数（例如城市、天数、预算等） */
  params?: Record<string, unknown>;
}

export interface StarterResult {
  starterId?: string;
  name?: string;
  ok: boolean;
  output: string;
  events?: AppEvent[];
  data?: Record<string, unknown>;
  usage?: TokenUsageSummary;
  durationMs?: number;
  error?: string;
}
