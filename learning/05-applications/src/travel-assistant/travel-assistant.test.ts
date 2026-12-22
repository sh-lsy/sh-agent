import { describe, expect, it, vi } from 'vitest';
import {
  evaluateTravelItinerary,
  TRAVEL_REWARD_WEIGHTS,
} from './travel-eval.js';
import { planTravel, streamTravelPlan } from './travel-planner.js';
import { createTravelTools } from './travel-tools.js';
import { fetchCityWeather } from './weather-adapter.js';
import {
  getCityData,
  listSupportedCities,
} from './data/cities.js';
import type {
  AppEvent,
  CompleteFn,
  DayActivity,
  TravelEvalResult,
  TravelItinerary,
  TravelNodeName,
  TravelRequest,
  TravelRewardDimension,
} from '../types.js';

function collectNodeNames(events: AppEvent[]): TravelNodeName[] {
  return events.flatMap((event) => (event.type === 'travel_node' ? [event.node] : []));
}

function dimensionScore(
  evaluation: TravelEvalResult,
  dimension: TravelRewardDimension
): number {
  const found = evaluation.breakdowns.find((item) => item.dimension === dimension);
  if (!found) throw new Error(`缺少评估维度 ${dimension}`);
  return found.score;
}

function createOpenMeteoFetchMock(): ReturnType<typeof vi.fn> {
  const payload = {
    daily: {
      time: ['2026-06-01', '2026-06-02', '2026-06-03'],
      weather_code: [0, 61, 3],
      temperature_2m_max: [25, 21, 22],
      temperature_2m_min: [15, 14, 15],
      precipitation_probability_max: [5, 80, 30],
    },
  };
  return vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('旅行助手内置城市数据契约', () => {
  it('成都/北京/京都均满足景点、酒店与离线天气的最小数据量', () => {
    const cities = listSupportedCities();
    expect(cities).toEqual(['成都', '北京', '京都']);
    for (const city of cities) {
      const data = getCityData(city);
      expect(data).toBeDefined();
      if (!data) continue;
      expect(data.pois.length).toBeGreaterThanOrEqual(6);
      expect(data.pois.some((poi) => poi.indoor)).toBe(true);
      expect(data.pois.some((poi) => !poi.indoor)).toBe(true);
      for (const poi of data.pois) {
        expect(poi.ticketPrice).toBeGreaterThanOrEqual(0);
        expect(poi.recommendedDurationMinutes).toBeGreaterThan(0);
        expect(poi.tags.length).toBeGreaterThan(0);
      }
      const tiers = new Set(data.hotels.map((hotel) => hotel.tier));
      expect(data.hotels.length).toBeGreaterThanOrEqual(3);
      expect(tiers).toEqual(new Set(['budget', 'standard', 'premium']));
      expect(data.fallbackWeather).toHaveLength(3);
    }
  });
});

describe('旅行助手离线完整规划与事件流', () => {
  const budgetByCity: Record<string, number> = {
    成都: 4000,
    北京: 5000,
    京都: 6000,
  };

  it.each(['成都', '北京', '京都'])(
    '%s 离线规划产出 3 天行程、节点流转与四维评估分',
    async (city) => {
      const request: TravelRequest = {
        city,
        days: 3,
        budget: budgetByCity[city]!,
        preferences: ['history', 'culture', 'food'],
        mode: 'offline',
      };
      const neverFetch = vi.fn(async () => {
        throw new Error('offline 模式不应发起真实网络请求');
      });
      const result = await planTravel(request, {
        mode: 'offline',
        fetchImpl: neverFetch as unknown as typeof fetch,
      });

      expect(neverFetch).not.toHaveBeenCalled();
      expect(result.revisions).toBe(0);
      expect(result.itinerary.city).toBe(city);
      expect(result.itinerary.days).toBe(3);
      expect(result.itinerary.dailyPlans).toHaveLength(3);
      for (const day of result.itinerary.dailyPlans) {
        expect(day.activities.length).toBeGreaterThanOrEqual(2);
      }
      expect(result.itinerary.totalCost).toBeLessThanOrEqual(request.budget);
      expect(result.itinerary.weatherSource).toBe('fallback');

      expect(result.evaluation.passed).toBe(true);
      expect(result.evaluation.budgetCompliant).toBe(true);
      expect(result.evaluation.totalScore).toBeGreaterThanOrEqual(0.7);
      expect(result.evaluation.breakdowns).toHaveLength(4);
      for (const breakdown of result.evaluation.breakdowns) {
        expect(breakdown.weight).toBe(TRAVEL_REWARD_WEIGHTS[breakdown.dimension]);
        expect(breakdown.score).toBeGreaterThanOrEqual(0);
        expect(breakdown.score).toBeLessThanOrEqual(1);
      }
      expect(
        Object.values(TRAVEL_REWARD_WEIGHTS).reduce((sum, weight) => sum + weight, 0)
      ).toBeCloseTo(1, 10);

      const nodeNames = collectNodeNames(result.events);
      expect(nodeNames).toEqual([
        'gather_context',
        'draft_itinerary',
        'evaluate_itinerary',
      ]);
      expect(result.events.some((event) => event.type === 'travel_weather')).toBe(true);
      const itineraryEvents = result.events.filter(
        (event) => event.type === 'travel_itinerary'
      );
      expect(itineraryEvents).toHaveLength(1);
      expect(itineraryEvents[0]?.stage).toBe('draft');
      const evalEvents = result.events.filter((event) => event.type === 'travel_eval');
      expect(evalEvents).toHaveLength(1);
      expect(evalEvents[0]?.evaluation.totalScore).toBeCloseTo(
        result.evaluation.totalScore,
        10
      );
      const toolResults = result.events.filter((event) => event.type === 'tool_result');
      expect(toolResults.map((event) => event.tool).sort()).toEqual(
        ['get_city_weather', 'search_attractions', 'search_hotels'].sort()
      );
      expect(toolResults.every((event) => event.ok)).toBe(true);
    }
  );

  it('streamTravelPlan 既逐步 yield 事件，也通过 return 返回终态结果', async () => {
    const request: TravelRequest = {
      city: '成都',
      days: 3,
      budget: 4000,
      preferences: ['history', 'food'],
      mode: 'offline',
    };
    const generator = streamTravelPlan(request, { mode: 'offline' });
    const events: AppEvent[] = [];
    let finalResult:
      | { itinerary: TravelItinerary; evaluation: TravelEvalResult; revisions: number }
      | undefined;
    while (true) {
      const next = await generator.next();
      if (next.done) {
        finalResult = next.value;
        break;
      }
      events.push(next.value);
    }
    expect(finalResult).toBeDefined();
    expect(finalResult?.itinerary.dailyPlans).toHaveLength(3);
    expect(events.some((event) => event.type === 'travel_eval')).toBe(true);
    expect(collectNodeNames(events)).toEqual([
      'gather_context',
      'draft_itinerary',
      'evaluate_itinerary',
    ]);
  });
});

describe('旅行助手紧预算自动修订', () => {
  it('超预算时跳转 revise_itinerary 降级酒店并替换高价景点，使预算达标', async () => {
    const request: TravelRequest = {
      city: '成都',
      days: 3,
      budget: 850,
      preferences: ['history', 'food'],
      mode: 'offline',
    };
    const result = await planTravel(request, { mode: 'offline' });

    expect(result.revisions).toBe(1);
    expect(result.itinerary.totalCost).toBeLessThanOrEqual(850);
    expect(result.itinerary.hotel?.tier).toBe('budget');
    expect(result.evaluation.budgetCompliant).toBe(true);
    expect(dimensionScore(result.evaluation, 'budget_compliance')).toBe(1);
    expect(result.evaluation.passed).toBe(true);

    const nodeNames = collectNodeNames(result.events);
    expect(nodeNames).toEqual([
      'gather_context',
      'draft_itinerary',
      'evaluate_itinerary',
      'revise_itinerary',
      'evaluate_itinerary',
    ]);
    expect(nodeNames.filter((name) => name === 'evaluate_itinerary')).toHaveLength(2);

    const itineraryEvents = result.events.filter(
      (event) => event.type === 'travel_itinerary'
    );
    expect(itineraryEvents.map((event) => event.stage)).toEqual(['draft', 'revised']);
    const draftItinerary = itineraryEvents[0]?.itinerary;
    expect(draftItinerary?.totalCost).toBeGreaterThan(850);
    expect(itineraryEvents[1]?.itinerary.totalCost).toBeLessThanOrEqual(850);

    const revisionEvents = result.events.filter(
      (event) => event.type === 'travel_revision'
    );
    expect(revisionEvents).toHaveLength(1);
    expect(revisionEvents[0]?.revision).toBe(1);
    expect(revisionEvents[0]?.changes.length).toBeGreaterThan(0);
    expect(
      revisionEvents[0]?.changes.some((change) => change.includes('酒店降级'))
    ).toBe(true);
    expect(
      revisionEvents[0]?.changes.some((change) => change.includes('替换高价景点'))
    ).toBe(true);
  });
});

describe('旅行助手雨天适配评分与室内优先策略', () => {
  it('雨天城市离线规划会优先安排 indoor 景点并给出提醒', async () => {
    const request: TravelRequest = {
      city: '京都',
      days: 3,
      budget: 5000,
      preferences: ['history', 'culture'],
      mode: 'offline',
    };
    const result = await planTravel(request, { mode: 'offline' });
    const rainyDays = result.itinerary.dailyPlans.filter(
      (day) => day.weather?.isRainy
    );
    expect(rainyDays.length).toBeGreaterThanOrEqual(1);
    for (const day of rainyDays) {
      expect(day.activities.length).toBeGreaterThanOrEqual(2);
      expect(day.activities.every((activity) => activity.indoor)).toBe(true);
      expect(day.rainTip).toBeTruthy();
      expect(day.rainTip).toContain('雨');
    }
    expect(dimensionScore(result.evaluation, 'weather_adaptation')).toBe(1);
  });

  it('人工构造行程验证雨天适配：无室内无提醒扣分，有提醒加分，全室内满分', () => {
    const request: TravelRequest = {
      city: '京都',
      days: 1,
      budget: 1000,
      preferences: ['history'],
    };
    const rainyWeather = {
      date: '2026-05-02',
      condition: '小雨',
      weatherCode: 61,
      minTempC: 11,
      maxTempC: 16,
      precipitationProbability: 80,
      isRainy: true,
      source: 'fallback' as const,
    };
    const outdoorActivities: DayActivity[] = [
      {
        timeSlot: 'morning',
        poiId: 'outdoor-1',
        name: '户外景点一',
        indoor: false,
        durationMinutes: 90,
        ticketPrice: 0,
        tags: ['history'],
      },
      {
        timeSlot: 'afternoon',
        poiId: 'outdoor-2',
        name: '户外景点二',
        indoor: false,
        durationMinutes: 90,
        ticketPrice: 0,
        tags: ['history'],
      },
    ];
    const indoorActivities: DayActivity[] = outdoorActivities.map((activity, index) => ({
      ...activity,
      poiId: `indoor-${index + 1}`,
      name: `室内景点${index + 1}`,
      indoor: true,
    }));

    const withoutTip: TravelItinerary = {
      city: '京都',
      days: 1,
      totalCost: 500,
      dailyPlans: [
        { day: 1, weather: rainyWeather, activities: outdoorActivities },
      ],
    };
    const withTip: TravelItinerary = {
      ...withoutTip,
      dailyPlans: [
        {
          day: 1,
          weather: rainyWeather,
          activities: outdoorActivities,
          rainTip: '雨天请携带雨具并优先室内活动。',
        },
      ],
    };
    const allIndoor: TravelItinerary = {
      ...withoutTip,
      dailyPlans: [
        {
          day: 1,
          weather: rainyWeather,
          activities: indoorActivities,
          rainTip: '雨天已全部安排室内景点。',
        },
      ],
    };

    const noTipEval = evaluateTravelItinerary(request, withoutTip);
    const tipEval = evaluateTravelItinerary(request, withTip);
    const indoorEval = evaluateTravelItinerary(request, allIndoor);

    expect(dimensionScore(noTipEval, 'weather_adaptation')).toBe(0);
    expect(dimensionScore(tipEval, 'weather_adaptation')).toBeCloseTo(0.8, 10);
    expect(dimensionScore(indoorEval, 'weather_adaptation')).toBe(1);
    expect(tipEval.totalScore).toBeGreaterThan(noTipEval.totalScore);
    expect(indoorEval.totalScore).toBeGreaterThan(tipEval.totalScore);
    expect(indoorEval.totalScore).toBeCloseTo(1, 10);
  });
});

describe('fetchCityWeather 适配器', () => {
  it('offline 模式直接返回本地兜底天气且不调用 fetch', async () => {
    const neverFetch = vi.fn(async () => {
      throw new Error('offline 模式不应调用 fetch');
    });
    const result = await fetchCityWeather('成都', 3, {
      mode: 'offline',
      fetchImpl: neverFetch as unknown as typeof fetch,
    });
    expect(neverFetch).not.toHaveBeenCalled();
    expect(result.source).toBe('fallback');
    expect(result.days).toHaveLength(3);
    expect(result.days[1]?.isRainy).toBe(true);
  });

  it('live 模式用 mock fetchImpl 正确解析 Open-Meteo 响应', async () => {
    let requestedUrl = '';
    let requestedInit: RequestInit | undefined;
    const payload = {
      daily: {
        time: ['2026-06-01', '2026-06-02', '2026-06-03'],
        weather_code: [0, 61, 3],
        temperature_2m_max: [25, 21, 22],
        temperature_2m_min: [15, 14, 15],
        precipitation_probability_max: [5, 80, 30],
      },
    };
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        requestedUrl = String(input);
        requestedInit = init;
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );
    const result = await fetchCityWeather('成都', 3, {
      mode: 'live',
      timeoutMs: 1234,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestedUrl).toContain('https://api.open-meteo.com/v1/forecast?');
    expect(requestedUrl).toContain('latitude=30.5728');
    expect(requestedUrl).toContain('longitude=104.0668');
    expect(requestedUrl).toContain('forecast_days=3');
    expect(requestedInit?.signal).toBeInstanceOf(AbortSignal);
    expect(result.source).toBe('open-meteo');
    expect(result.note).toBeUndefined();
    expect(result.days).toHaveLength(3);
    expect(result.days[0]).toMatchObject({
      date: '2026-06-01',
      condition: '晴',
      minTempC: 15,
      maxTempC: 25,
      isRainy: false,
      source: 'open-meteo',
    });
    expect(result.days[1]).toMatchObject({
      date: '2026-06-02',
      condition: '小雨',
      isRainy: true,
      precipitationProbability: 80,
      source: 'open-meteo',
    });
  });

  it('live 模式遇到网络异常或非 200 时优雅降级为 fallback 并说明原因', async () => {
    const networkErrorFetch = vi.fn(async () => {
      throw new Error('network down');
    });
    const networkResult = await fetchCityWeather('京都', 3, {
      mode: 'live',
      fetchImpl: networkErrorFetch as unknown as typeof fetch,
    });
    expect(networkResult.source).toBe('fallback');
    expect(networkResult.days).toHaveLength(3);
    expect(networkResult.days[1]?.isRainy).toBe(true);
    expect(networkResult.note).toContain('network down');

    const httpErrorFetch = vi.fn(async () => new Response('oops', { status: 500 }));
    const httpResult = await fetchCityWeather('北京', 3, {
      mode: 'live',
      fetchImpl: httpErrorFetch as unknown as typeof fetch,
    });
    expect(httpResult.source).toBe('fallback');
    expect(httpResult.days).toHaveLength(3);
    expect(httpResult.note).toContain('HTTP 500');
  });
});

describe('旅行工具与 live LLM 点评回退', () => {
  it('createTravelTools 产出的 3 个工具均为可执行工具的 Zod 校验契约', async () => {
    const tools = createTravelTools({ mode: 'offline' });
    expect(tools.all.map((tool) => tool.name)).toEqual([
      'get_city_weather',
      'search_attractions',
      'search_hotels',
    ]);

    const weatherRun = await tools.getCityWeather.run({ city: '成都', days: 3 });
    expect(weatherRun.ok).toBe(true);
    const weatherPayload = JSON.parse(weatherRun.output) as {
      source: string;
      days: unknown[];
    };
    expect(weatherPayload.source).toBe('fallback');
    expect(weatherPayload.days).toHaveLength(3);

    const attractionsRun = await tools.searchAttractions.run({
      city: '京都',
      indoorOnly: true,
    });
    expect(attractionsRun.ok).toBe(true);
    const attractionsPayload = JSON.parse(attractionsRun.output) as {
      pois: Array<{ indoor: boolean }>;
    };
    expect(attractionsPayload.pois.length).toBeGreaterThan(0);
    expect(attractionsPayload.pois.every((poi) => poi.indoor)).toBe(true);

    const invalidRun = await tools.searchHotels.run({ city: '' });
    expect(invalidRun.ok).toBe(false);
    expect(invalidRun.output).toContain('校验失败');
  });

  it('live 模式注入 complete 时采纳通过 Zod 校验的点评，失败时自动回退', async () => {
    const request: TravelRequest = {
      city: '成都',
      days: 3,
      budget: 4000,
      preferences: ['history', 'food'],
      mode: 'live',
    };
    const validComplete = vi.fn(async () => ({
      choices: [
        {
          message: {
            role: 'assistant',
            content: JSON.stringify({
              review: '行程节奏合理，雨天已安排室内景点。',
              suggestions: ['提前预约热门博物馆'],
              dayAdjustments: [{ day: 2, suggestion: '雨天带伞并穿防滑鞋' }],
            }),
          },
        },
      ],
    }));
    const validResult = await planTravel(request, {
      mode: 'live',
      fetchImpl: createOpenMeteoFetchMock() as unknown as typeof fetch,
      complete: validComplete as unknown as CompleteFn,
    });
    expect(validResult.itinerary.llmReview).toContain('行程节奏合理');
    expect(validResult.itinerary.llmSuggestions).toContain('第 2 天：雨天带伞并穿防滑鞋');
    expect(
      validResult.events.some(
        (event) => event.type === 'travel_note' && event.source === 'llm'
      )
    ).toBe(true);
    expect(validResult.itinerary.totalCost).toBeLessThanOrEqual(4000);

    const invalidComplete = vi.fn(async () => ({
      choices: [
        {
          message: {
            role: 'assistant',
            content: '这不是合法 JSON',
          },
        },
      ],
    }));
    const invalidResult = await planTravel(request, {
      mode: 'live',
      fetchImpl: createOpenMeteoFetchMock() as unknown as typeof fetch,
      complete: invalidComplete as unknown as CompleteFn,
    });
    expect(invalidResult.itinerary.llmReview).toBeUndefined();
    expect(
      invalidResult.itinerary.notes?.some((note) => note.includes('LLM 点评不可用'))
    ).toBe(true);
    expect(invalidResult.itinerary.dailyPlans).toHaveLength(3);
    expect(
      invalidResult.events.some(
        (event) => event.type === 'travel_note' && event.source === 'planner'
      )
    ).toBe(true);
  });
});
