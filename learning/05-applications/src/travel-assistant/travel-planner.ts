import { z } from 'zod';
import { resolveModel } from '@fundamentals/llm-client.js';
import { GRAPH_END, type CompleteFn, type ExecutableTool } from '@framework/types.js';
import { createStateGraph } from '@framework/patterns/state-graph.js';
import type {
  AppEvent,
  DayActivity,
  DayPlan,
  DayTimeSlot,
  HotelOption,
  HotelTier,
  PoiItem,
  TravelEvalResult,
  TravelItinerary,
  TravelMode,
  TravelNodeName,
  TravelPlanResult,
  TravelPreference,
  TravelRequest,
  WeatherDay,
} from '../types.js';
import { evaluateTravelItinerary } from './travel-eval.js';
import { createTravelTools, type TravelToolSet } from './travel-tools.js';

/** 每日餐饮估算（元/人）与市内交通估算（元/人），用于预算维度的统一口径 */
export const TRAVEL_MEAL_COST_PER_DAY = 80;
export const TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY = 30;

export interface TravelPlannerOptions {
  /** 运行模式，优先级：options.mode > request.mode > 'offline' */
  mode?: TravelMode;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** live 模式可注入的模型调用函数，仅用于行程点评/建议，失败自动回退确定性结果 */
  complete?: CompleteFn;
  model?: string;
  signal?: AbortSignal;
}

export interface TravelPlanCollectResult extends TravelPlanResult {
  events: AppEvent[];
}

export const travelReviewSchema = z.object({
  review: z.string().min(1),
  suggestions: z.array(z.string()).default([]),
  dayAdjustments: z
    .array(
      z.object({
        day: z.number().int().min(1),
        suggestion: z.string().min(1),
      })
    )
    .default([]),
});
export type TravelReview = z.infer<typeof travelReviewSchema>;

interface TravelToolTrace {
  callId: string;
  tool: string;
  input: Record<string, unknown>;
  output: string;
  ok: boolean;
  durationMs: number;
}

interface TravelGraphState {
  request: TravelRequest;
  mode: TravelMode;
  weather?: WeatherDay[];
  weatherSource?: 'open-meteo' | 'fallback';
  weatherNote?: string;
  pois?: PoiItem[];
  hotels?: HotelOption[];
  toolTraces?: TravelToolTrace[];
  itinerary?: TravelItinerary;
  evaluation?: TravelEvalResult;
  revisions: number;
  revisionLog?: string[];
  lastRevision?: { revision: number; reason: string; changes: string[] };
  draftNote?: string;
}

const HOTEL_TIER_RANK: Record<HotelTier, number> = {
  budget: 0,
  standard: 1,
  premium: 2,
};

const HOTEL_TIER_LABEL: Record<HotelTier, string> = {
  budget: '经济',
  standard: '标准',
  premium: '高端',
};

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getTravelers(request: TravelRequest): number {
  const travelers = Math.floor(request.travelers ?? 1);
  return Number.isFinite(travelers) && travelers > 0 ? travelers : 1;
}

function getRequestedDays(request: TravelRequest): number {
  if (!Number.isFinite(request.days) || request.days <= 0) return 0;
  return Math.floor(request.days);
}

function matchedTags(tags: TravelPreference[], preferences: TravelPreference[]): string[] {
  const wanted = new Set(preferences.map((item) => item.toLowerCase()));
  const hits: string[] = [];
  for (const tag of tags) {
    if (wanted.has(tag.toLowerCase()) && !hits.includes(tag)) hits.push(tag);
  }
  return hits;
}

function preferenceMatchCount(poi: PoiItem, preferences: TravelPreference[]): number {
  return matchedTags(poi.tags, preferences).length;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function runTracedTool(
  tool: ExecutableTool,
  input: Record<string, unknown>,
  callId: string
): Promise<TravelToolTrace> {
  const startedAt = Date.now();
  let ok = false;
  let output = '';
  try {
    const result = await tool.run(input);
    ok = result.ok;
    output = result.output;
  } catch (err: unknown) {
    ok = false;
    output = `【工具执行异常】${tool.name}：${errorMessage(err)}`;
  }
  return {
    callId,
    tool: tool.name,
    input,
    output,
    ok,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

function parseToolOutput<T>(trace: TravelToolTrace, fallback: T): T {
  try {
    return JSON.parse(trace.output) as T;
  } catch {
    return fallback;
  }
}

async function gatherContextNode(
  request: TravelRequest,
  tools: TravelToolSet
): Promise<Partial<TravelGraphState>> {
  const weatherCall = runTracedTool(
    tools.getCityWeather,
    { city: request.city, days: request.days },
    'travel-call-weather'
  );
  const attractionsCall = runTracedTool(
    tools.searchAttractions,
    { city: request.city, preferences: request.preferences ?? [] },
    'travel-call-attractions'
  );
  const hotelsCall = runTracedTool(
    tools.searchHotels,
    { city: request.city },
    'travel-call-hotels'
  );
  const traces = await Promise.all([weatherCall, attractionsCall, hotelsCall]);

  const weatherTrace = traces[0]!;
  const attractionsTrace = traces[1]!;
  const hotelsTrace = traces[2]!;

  const weatherPayload = parseToolOutput<{
    source?: string;
    days?: unknown;
    note?: unknown;
  }>(weatherTrace, {});
  const attractionsPayload = parseToolOutput<{ pois?: unknown }>(attractionsTrace, {});
  const hotelsPayload = parseToolOutput<{ hotels?: unknown }>(hotelsTrace, {});

  const weatherDays = Array.isArray(weatherPayload.days)
    ? (weatherPayload.days as WeatherDay[])
    : [];
  const pois = Array.isArray(attractionsPayload.pois)
    ? (attractionsPayload.pois as PoiItem[])
    : [];
  const hotels = Array.isArray(hotelsPayload.hotels)
    ? (hotelsPayload.hotels as HotelOption[])
    : [];

  return {
    weather: weatherDays,
    weatherSource: weatherPayload.source === 'open-meteo' ? 'open-meteo' : 'fallback',
    weatherNote: typeof weatherPayload.note === 'string' ? weatherPayload.note : undefined,
    pois,
    hotels,
    toolTraces: traces,
  };
}

function pickHotel(request: TravelRequest, hotels: HotelOption[]): HotelOption | undefined {
  if (hotels.length === 0) return undefined;
  const preferences = request.preferences ?? [];
  const preferredTier: HotelTier =
    request.hotelTier ?? (preferences.includes('relaxation') ? 'premium' : 'standard');
  const sameTier = hotels
    .filter((hotel) => hotel.tier === preferredTier)
    .sort((left, right) => {
      if (right.rating !== left.rating) return right.rating - left.rating;
      if (left.pricePerNight !== right.pricePerNight) {
        return left.pricePerNight - right.pricePerNight;
      }
      return left.id.localeCompare(right.id);
    });
  if (sameTier[0]) return sameTier[0];
  const sortedByPrice = [...hotels].sort((left, right) => {
    if (left.pricePerNight !== right.pricePerNight) {
      return left.pricePerNight - right.pricePerNight;
    }
    return right.rating - left.rating;
  });
  return sortedByPrice[0];
}

function comparePois(left: PoiItem, right: PoiItem, preferences: TravelPreference[]): number {
  const leftMatches = preferenceMatchCount(left, preferences);
  const rightMatches = preferenceMatchCount(right, preferences);
  if (rightMatches !== leftMatches) return rightMatches - leftMatches;
  if (right.rating !== left.rating) return right.rating - left.rating;
  if (left.ticketPrice !== right.ticketPrice) return left.ticketPrice - right.ticketPrice;
  return left.id.localeCompare(right.id);
}

function selectDayPois(
  pois: PoiItem[],
  usedIds: Set<string>,
  request: TravelRequest,
  rainy: boolean,
  count: number
): PoiItem[] {
  if (pois.length === 0 || count <= 0) return [];
  const preferences = request.preferences ?? [];
  const unused = pois.filter((poi) => !usedIds.has(poi.id));
  const allIndoor = pois.filter((poi) => poi.indoor);
  const unusedIndoor = allIndoor.filter((poi) => !usedIds.has(poi.id));

  let pool: PoiItem[];
  if (rainy) {
    if (unusedIndoor.length >= count) pool = unusedIndoor;
    else if (allIndoor.length > 0) pool = allIndoor;
    else pool = unused.length > 0 ? unused : pois;
  } else {
    pool = unused.length >= count ? unused : pois;
  }

  const selected: PoiItem[] = [];
  const localIds = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    let candidates = pool.filter((poi) => !localIds.has(poi.id) && !usedIds.has(poi.id));
    if (candidates.length === 0) {
      candidates = pool.filter((poi) => !localIds.has(poi.id));
    }
    if (candidates.length === 0) candidates = pool;
    if (candidates.length === 0) break;
    candidates.sort((left, right) => comparePois(left, right, preferences));
    const picked = candidates[0]!;
    selected.push(picked);
    localIds.add(picked.id);
    usedIds.add(picked.id);
  }
  return selected;
}

/** 统一计算行程总花费、分项花费与每日估算 */
function applyItineraryCost(request: TravelRequest, itinerary: TravelItinerary): TravelItinerary {
  const travelers = getTravelers(request);
  const days = getRequestedDays(request);
  const nights = Math.max(0, days - 1);
  const hotelCost = roundMoney((itinerary.hotel?.pricePerNight ?? 0) * nights);
  const ticketsPerPerson = itinerary.dailyPlans.reduce(
    (sum, day) => sum + day.activities.reduce((daySum, activity) => daySum + activity.ticketPrice, 0),
    0
  );
  const tickets = roundMoney(ticketsPerPerson * travelers);
  const meals = roundMoney(days * TRAVEL_MEAL_COST_PER_DAY * travelers);
  const localTransport = roundMoney(days * TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY * travelers);
  const totalCost = roundMoney(hotelCost + tickets + meals + localTransport);
  const dailyPlans = itinerary.dailyPlans.map((day) => ({
    ...day,
    estimatedCost: roundMoney(
      day.activities.reduce((sum, activity) => sum + activity.ticketPrice, 0) * travelers +
        (TRAVEL_MEAL_COST_PER_DAY + TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY) * travelers
    ),
  }));
  return {
    ...itinerary,
    dailyPlans,
    totalCost,
    costBreakdown: {
      hotel: hotelCost,
      tickets,
      meals,
      localTransport,
    },
  };
}

/** 离线确定性贪心 + 偏好匹配规划器（不依赖任何网络与模型） */
function draftTravelItinerary(
  request: TravelRequest,
  state: TravelGraphState
): TravelItinerary {
  const days = getRequestedDays(request);
  const weatherDays = state.weather ?? [];
  const pois = state.pois ?? [];
  const hotels = state.hotels ?? [];
  const preferences = request.preferences ?? [];
  const hotel = pickHotel(request, hotels);
  const activitiesPerDay = request.pace === 'packed' ? 3 : 2;
  const usedIds = new Set<string>();
  const timeSlots: DayTimeSlot[] = ['morning', 'afternoon', 'evening'];
  const dailyPlans: DayPlan[] = [];

  for (let index = 0; index < days; index += 1) {
    const weather = weatherDays[index];
    const rainy = Boolean(weather?.isRainy);
    const picks = selectDayPois(pois, usedIds, request, rainy, activitiesPerDay);
    const activities: DayActivity[] = picks.map((poi, activityIndex) => {
      const hits = matchedTags(poi.tags, preferences);
      let reason = '城市热门景点';
      if (hits.length > 0) reason = `匹配偏好：${hits.join('、')}`;
      else if (rainy && poi.indoor) reason = '雨天室内备选';
      return {
        timeSlot: timeSlots[activityIndex] ?? 'evening',
        poiId: poi.id,
        name: poi.name,
        indoor: poi.indoor,
        durationMinutes: poi.recommendedDurationMinutes,
        ticketPrice: poi.ticketPrice,
        tags: [...poi.tags],
        reason,
      };
    });
    const rainTip = rainy
      ? `第 ${index + 1} 天${weather?.condition ?? '有雨'}，已优先安排室内景点，请携带雨具并预留交通时间。`
      : undefined;
    const names = activities.map((activity) => activity.name).join(' → ');
    dailyPlans.push({
      day: index + 1,
      date: weather?.date,
      weather: weather ? { ...weather } : undefined,
      activities,
      rainTip,
      summary: names ? `第 ${index + 1} 天：${names}` : `第 ${index + 1} 天：暂无可安排景点`,
    });
  }

  const tips: string[] = [];
  for (const day of dailyPlans) {
    if (day.rainTip) tips.push(day.rainTip);
  }
  if (hotel) {
    tips.push(
      `推荐住宿：${hotel.name}（${HOTEL_TIER_LABEL[hotel.tier]}档，约 ${hotel.pricePerNight} 元/晚）`
    );
  }
  const nights = Math.max(0, days - 1);
  tips.push(
    `预算口径：${nights} 晚住宿 + 景点门票 + 每日餐饮约 ${TRAVEL_MEAL_COST_PER_DAY} 元/人` +
      `与市内交通约 ${TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY} 元/人。`
  );

  const highlights = Array.from(
    new Set(dailyPlans.flatMap((day) => day.activities.map((activity) => activity.name)))
  ).slice(0, 6);

  const baseItinerary: TravelItinerary = {
    city: request.city,
    days,
    hotel,
    dailyPlans,
    totalCost: 0,
    highlights,
    tips,
    notes: [],
    weatherSource: state.weatherSource,
    weatherNote: state.weatherNote,
    revision: 0,
  };
  return applyItineraryCost(request, baseItinerary);
}

function extractJsonObject(content: string): string {
  const stripped = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return stripped;
  return stripped.slice(start, end + 1);
}

/**
 * live 模式下让模型对确定性行程做点评与微调建议：
 * 输出必须通过 travelReviewSchema 校验；任何异常都保留确定性行程并记录 note。
 */
async function enrichItineraryWithLlmReview(
  itinerary: TravelItinerary,
  request: TravelRequest,
  options: TravelPlannerOptions
): Promise<TravelItinerary> {
  if (!options.complete) return itinerary;
  try {
    const completion = await options.complete({
      model: options.model ?? resolveModel('fast'),
      messages: [
        {
          role: 'system',
          content:
            '你是旅行规划审校助手。请基于给定行程输出严格 JSON 对象，字段：' +
            'review（字符串，整体点评）、suggestions（字符串数组，微调建议）、' +
            'dayAdjustments（数组，元素为 { day: number, suggestion: string }）。不要输出 Markdown 代码块以外的内容。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            request,
            itinerary: {
              city: itinerary.city,
              days: itinerary.days,
              hotel: itinerary.hotel,
              totalCost: itinerary.totalCost,
              dailyPlans: itinerary.dailyPlans.map((day) => ({
                day: day.day,
                weather: day.weather?.condition,
                activities: day.activities.map((activity) => ({
                  name: activity.name,
                  indoor: activity.indoor,
                  ticketPrice: activity.ticketPrice,
                })),
              })),
            },
          }),
        },
      ],
      jsonMode: true,
      signal: options.signal,
    });
    const content = completion.choices[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('模型未返回点评内容');
    }
    const parsed = travelReviewSchema.parse(
      JSON.parse(extractJsonObject(content)) as unknown
    );
    const llmSuggestions = [
      ...parsed.suggestions,
      ...parsed.dayAdjustments.map((item) => `第 ${item.day} 天：${item.suggestion}`),
    ];
    const tips = [...(itinerary.tips ?? [])];
    for (const suggestion of parsed.suggestions) {
      const line = `LLM 建议：${suggestion}`;
      if (!tips.includes(line)) tips.push(line);
    }
    return {
      ...itinerary,
      tips,
      llmReview: parsed.review,
      llmSuggestions,
    };
  } catch (err: unknown) {
    const message = errorMessage(err);
    return {
      ...itinerary,
      notes: [
        ...(itinerary.notes ?? []),
        `LLM 点评不可用，已回退确定性行程：${message}`,
      ],
    };
  }
}

interface RevisionResult {
  itinerary: TravelItinerary;
  reason: string;
  changes: string[];
}

function cloneItinerary(itinerary: TravelItinerary): TravelItinerary {
  return JSON.parse(JSON.stringify(itinerary)) as TravelItinerary;
}

/**
 * 一次自动修订：
 * 1. 超预算时逐级降级酒店档次（premium → standard → budget）；
 * 2. 仍超预算则从高到低替换高价景点（雨天仍保持室内约束）；
 * 3. 未超预算但未达标时，替换未命中偏好的活动并补齐雨天提醒。
 */
function reviseTravelItinerary(
  request: TravelRequest,
  itinerary: TravelItinerary,
  pois: PoiItem[],
  hotels: HotelOption[],
  evaluation?: TravelEvalResult
): RevisionResult {
  const travelers = getTravelers(request);
  const budget = request.budget;
  const overBudget = (candidate: TravelItinerary): boolean =>
    Number.isFinite(budget) && budget > 0
      ? candidate.totalCost > budget
      : candidate.totalCost > 0;
  const initialOver = overBudget(itinerary);
  let revised = cloneItinerary(itinerary);
  const changes: string[] = [];
  const usedIds = new Set(
    revised.dailyPlans.flatMap((day) => day.activities.map((activity) => activity.poiId))
  );

  // 1. 酒店逐级降档
  while (overBudget(revised) && revised.hotel && revised.hotel.tier !== 'budget') {
    const currentRank = HOTEL_TIER_RANK[revised.hotel.tier];
    const lowerHotels = hotels
      .filter((hotel) => HOTEL_TIER_RANK[hotel.tier] < currentRank)
      .sort((left, right) => {
        const rankDiff = HOTEL_TIER_RANK[right.tier] - HOTEL_TIER_RANK[left.tier];
        if (rankDiff !== 0) return rankDiff;
        if (right.rating !== left.rating) return right.rating - left.rating;
        return left.pricePerNight - right.pricePerNight;
      });
    const nextHotel = lowerHotels[0];
    if (!nextHotel) break;
    changes.push(
      `酒店降级：${revised.hotel.name}（${HOTEL_TIER_LABEL[revised.hotel.tier]}档）→ ` +
        `${nextHotel.name}（${HOTEL_TIER_LABEL[nextHotel.tier]}档）`
    );
    revised = { ...revised, hotel: nextHotel };
    revised = applyItineraryCost(request, revised);
  }

  // 2. 仍超预算则按门票从高到低替换为更便宜且未使用的景点
  if (overBudget(revised)) {
    const expensiveRefs: Array<{
      dayIndex: number;
      activityIndex: number;
      ticketPrice: number;
    }> = [];
    revised.dailyPlans.forEach((day, dayIndex) => {
      day.activities.forEach((activity, activityIndex) => {
        if (activity.ticketPrice > 0) {
          expensiveRefs.push({
            dayIndex,
            activityIndex,
            ticketPrice: activity.ticketPrice,
          });
        }
      });
    });
    expensiveRefs.sort((left, right) => {
      if (right.ticketPrice !== left.ticketPrice) {
        return right.ticketPrice - left.ticketPrice;
      }
      if (left.dayIndex !== right.dayIndex) return left.dayIndex - right.dayIndex;
      return left.activityIndex - right.activityIndex;
    });

    for (const ref of expensiveRefs) {
      if (!overBudget(revised)) break;
      const day = revised.dailyPlans[ref.dayIndex];
      const activity = day?.activities[ref.activityIndex];
      if (!day || !activity) continue;
      const rainy = Boolean(day.weather?.isRainy);
      const preferences = request.preferences ?? [];
      const candidates = pois
        .filter(
          (poi) =>
            !usedIds.has(poi.id) &&
            poi.ticketPrice < activity.ticketPrice &&
            (!rainy || poi.indoor)
        )
        .sort((left, right) => {
          const matchDiff =
            preferenceMatchCount(right, preferences) -
            preferenceMatchCount(left, preferences);
          if (matchDiff !== 0) return matchDiff;
          if (left.ticketPrice !== right.ticketPrice) {
            return left.ticketPrice - right.ticketPrice;
          }
          if (right.rating !== left.rating) return right.rating - left.rating;
          return left.id.localeCompare(right.id);
        });
      const replacement = candidates[0];
      if (!replacement) continue;
      usedIds.delete(activity.poiId);
      usedIds.add(replacement.id);
      const hits = matchedTags(replacement.tags, preferences);
      changes.push(
        `替换高价景点：第 ${day.day} 天「${activity.name}」（¥${activity.ticketPrice}）→ ` +
          `「${replacement.name}」（¥${replacement.ticketPrice}）`
      );
      day.activities[ref.activityIndex] = {
        ...activity,
        poiId: replacement.id,
        name: replacement.name,
        indoor: replacement.indoor,
        durationMinutes: replacement.recommendedDurationMinutes,
        ticketPrice: replacement.ticketPrice,
        tags: [...replacement.tags],
        reason:
          hits.length > 0
            ? `修订替换，匹配偏好：${hits.join('、')}`
            : '修订替换为低价景点',
      };
      revised = applyItineraryCost(request, revised);
    }
  }

  // 3. 未超预算但未达标：替换偏好不匹配的活动并补齐雨天提醒
  const needsQualityRevision =
    !overBudget(revised) && evaluation !== undefined && !evaluation.passed;
  if (needsQualityRevision) {
    for (const day of revised.dailyPlans) {
      if (day.weather?.isRainy && !(day.rainTip && day.rainTip.trim().length > 0)) {
        day.rainTip = `第 ${day.day} 天${day.weather.condition}，已补充雨天提醒，请优先选择室内景点。`;
        changes.push(`补充第 ${day.day} 天雨天提醒`);
      }
    }
    const preferences = request.preferences ?? [];
    if (preferences.length > 0 && pois.length > 0) {
      revised.dailyPlans.forEach((day, dayIndex) => {
        const rainy = Boolean(day.weather?.isRainy);
        day.activities.forEach((activity, activityIndex) => {
          if (matchedTags(activity.tags, preferences).length > 0) return;
          const candidates = pois
            .filter(
              (poi) =>
                !usedIds.has(poi.id) &&
                preferenceMatchCount(poi, preferences) > 0 &&
                (!rainy || poi.indoor)
            )
            .sort((left, right) => {
              const matchDiff =
                preferenceMatchCount(right, preferences) -
                preferenceMatchCount(left, preferences);
              if (matchDiff !== 0) return matchDiff;
              if (right.rating !== left.rating) return right.rating - left.rating;
              return left.ticketPrice - right.ticketPrice;
            });
          const replacement = candidates.find((poi) => {
            if (!Number.isFinite(budget) || budget <= 0) return true;
            const delta = (poi.ticketPrice - activity.ticketPrice) * travelers;
            return revised.totalCost + delta <= budget;
          });
          if (!replacement) return;
          usedIds.delete(activity.poiId);
          usedIds.add(replacement.id);
          const hits = matchedTags(replacement.tags, preferences);
          changes.push(
            `优化偏好匹配：第 ${day.day} 天「${activity.name}」→「${replacement.name}」`
          );
          const currentDay = revised.dailyPlans[dayIndex];
          if (!currentDay) return;
          currentDay.activities[activityIndex] = {
            ...activity,
            poiId: replacement.id,
            name: replacement.name,
            indoor: replacement.indoor,
            durationMinutes: replacement.recommendedDurationMinutes,
            ticketPrice: replacement.ticketPrice,
            tags: [...replacement.tags],
            reason: `修订替换，匹配偏好：${hits.join('、')}`,
          };
          revised = applyItineraryCost(request, revised);
        });
      });
    }
  }

  if (changes.length === 0) {
    changes.push('未找到可进一步降本或优化的项目');
  }

  const reason = initialOver
    ? `初稿总花费 ¥${itinerary.totalCost} 超出预算 ¥${budget}，触发自动降本修订`
    : '初稿未达标，触发自动优化修订';
  revised.revision = (itinerary.revision ?? 0) + 1;
  revised.notes = [...(revised.notes ?? []), ...changes];
  revised = applyItineraryCost(request, revised);

  return { itinerary: revised, reason, changes };
}

function buildTravelGraph(
  request: TravelRequest,
  options: TravelPlannerOptions,
  mode: TravelMode,
  tools: TravelToolSet
) {
  const graph = createStateGraph<TravelGraphState>();

  graph.addNode('gather_context', async () => gatherContextNode(request, tools));

  graph.addNode('draft_itinerary', async (state) => {
    let itinerary = draftTravelItinerary(request, state);
    let draftNote: string | undefined;
    if (mode === 'live' && options.complete) {
      const previousNotes = itinerary.notes?.length ?? 0;
      itinerary = await enrichItineraryWithLlmReview(itinerary, request, options);
      if (!itinerary.llmReview) {
        const newNotes = itinerary.notes?.slice(previousNotes) ?? [];
        if (newNotes.length > 0) draftNote = newNotes[newNotes.length - 1];
      }
    }
    return { itinerary, draftNote };
  });

  graph.addNode('evaluate_itinerary', async (state) => {
    if (!state.itinerary) {
      throw new Error('【旅行规划】draft_itinerary 未产出行程，无法评估');
    }
    const evaluation = evaluateTravelItinerary(request, state.itinerary);
    return { evaluation };
  });

  graph.addNode('revise_itinerary', async (state) => {
    if (!state.itinerary) {
      throw new Error('【旅行规划】draft_itinerary 未产出行程，无法修订');
    }
    const revision = reviseTravelItinerary(
      request,
      state.itinerary,
      state.pois ?? [],
      state.hotels ?? [],
      state.evaluation
    );
    const nextRevision = state.revisions + 1;
    const revisedItinerary: TravelItinerary = {
      ...revision.itinerary,
      revision: nextRevision,
    };
    return {
      itinerary: revisedItinerary,
      revisions: nextRevision,
      revisionLog: [...(state.revisionLog ?? []), revision.reason],
      lastRevision: {
        revision: nextRevision,
        reason: revision.reason,
        changes: revision.changes,
      },
    };
  });

  graph
    .setEntryPoint('gather_context')
    .addEdge('gather_context', 'draft_itinerary')
    .addEdge('draft_itinerary', 'evaluate_itinerary')
    .addEdge('revise_itinerary', 'evaluate_itinerary')
    .addConditionalEdge('evaluate_itinerary', (state) => {
      const overBudget = Boolean(
        state.itinerary &&
          Number.isFinite(request.budget) &&
          request.budget >= 0 &&
          state.itinerary.totalCost > request.budget
      );
      const notPassed = state.evaluation ? !state.evaluation.passed : true;
      if ((overBudget || notPassed) && state.revisions < 1) {
        return 'revise_itinerary';
      }
      return GRAPH_END;
    });

  return graph.compile();
}

/**
 * 流式执行旅行规划状态图：
 * gather_context（并行工具）→ draft_itinerary（确定性规划 + 可选 live LLM 点评）
 * → evaluate_itinerary → 条件边（超预算或未达标且修订次数 < 1）→ revise_itinerary → evaluate_itinerary → END。
 */
export async function* streamTravelPlan(
  request: TravelRequest,
  options: TravelPlannerOptions = {}
): AsyncGenerator<AppEvent, TravelPlanResult> {
  const mode: TravelMode = options.mode ?? request.mode ?? 'offline';
  const tools = createTravelTools({
    mode,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });
  const compiled = buildTravelGraph(request, options, mode, tools);
  const initialState: TravelGraphState = {
    request,
    mode,
    revisions: 0,
    revisionLog: [],
  };

  let lastState = initialState;
  for await (const step of compiled.run(initialState, { maxSteps: 12 })) {
    lastState = step.state;
    const node = step.node as TravelNodeName;
    yield { type: 'travel_node', node, step: step.step };

    if (node === 'gather_context') {
      for (const trace of step.state.toolTraces ?? []) {
        yield {
          type: 'tool_call',
          tool: trace.tool,
          input: trace.input,
          callId: trace.callId,
        };
        yield {
          type: 'tool_result',
          tool: trace.tool,
          output: trace.output,
          ok: trace.ok,
          durationMs: trace.durationMs,
          callId: trace.callId,
        };
      }
      if (step.state.weather) {
        yield {
          type: 'travel_weather',
          city: request.city,
          source: step.state.weatherSource ?? 'fallback',
          days: step.state.weather,
          ...(step.state.weatherNote ? { note: step.state.weatherNote } : {}),
        };
      }
    } else if (node === 'draft_itinerary' && step.state.itinerary) {
      yield {
        type: 'travel_itinerary',
        itinerary: step.state.itinerary,
        stage: 'draft',
      };
      if (step.state.draftNote) {
        yield {
          type: 'travel_note',
          content: step.state.draftNote,
          source: 'planner',
        };
      }
      if (step.state.itinerary.llmReview) {
        yield {
          type: 'travel_note',
          content: step.state.itinerary.llmReview,
          source: 'llm',
        };
      }
    } else if (node === 'evaluate_itinerary' && step.state.evaluation) {
      yield {
        type: 'travel_eval',
        evaluation: step.state.evaluation,
      };
    } else if (node === 'revise_itinerary' && step.state.itinerary) {
      if (step.state.lastRevision) {
        yield {
          type: 'travel_revision',
          revision: step.state.lastRevision.revision,
          reason: step.state.lastRevision.reason,
          changes: step.state.lastRevision.changes,
        };
      }
      yield {
        type: 'travel_itinerary',
        itinerary: step.state.itinerary,
        stage: 'revised',
      };
    }
  }

  if (!lastState.itinerary || !lastState.evaluation) {
    throw new Error('【旅行规划】状态图未能产出完整的行程与评估结果');
  }
  return {
    itinerary: lastState.itinerary,
    evaluation: lastState.evaluation,
    revisions: lastState.revisions,
  };
}

/** 便捷收集函数：消费完整事件流并返回终态行程、评估、修订次数与事件列表 */
export async function planTravel(
  request: TravelRequest,
  options: TravelPlannerOptions = {}
): Promise<TravelPlanCollectResult> {
  const generator = streamTravelPlan(request, options);
  const events: AppEvent[] = [];
  let finalResult: TravelPlanResult | undefined;
  while (true) {
    const next = await generator.next();
    if (next.done) {
      finalResult = next.value;
      break;
    }
    events.push(next.value);
  }
  if (!finalResult) {
    throw new Error('【旅行规划】事件流意外结束，未返回终态结果');
  }
  return { ...finalResult, events };
}
