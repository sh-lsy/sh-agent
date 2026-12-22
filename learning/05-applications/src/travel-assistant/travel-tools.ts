import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import type { ExecutableTool } from '@framework/types.js';
import type { HotelOption, PoiItem, TravelMode, TravelPreference } from '../types.js';
import { SUPPORTED_CITIES, getCityData } from './data/cities.js';
import { fetchCityWeather } from './weather-adapter.js';

export interface TravelToolOptions {
  /** 天气工具模式：offline 用内置兜底数据，live 调 Open-Meteo */
  mode?: TravelMode;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface TravelToolSet {
  getCityWeather: ExecutableTool;
  searchAttractions: ExecutableTool;
  searchHotels: ExecutableTool;
  all: ExecutableTool[];
}

function normalizePreferences(preferences: string[] | undefined): string[] {
  return (preferences ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean);
}

function countPreferenceMatches(tags: TravelPreference[], preferences: string[]): number {
  if (preferences.length === 0) return 0;
  const preferenceSet = new Set(preferences);
  let matches = 0;
  for (const tag of tags) {
    if (preferenceSet.has(tag.toLowerCase())) matches += 1;
  }
  return matches;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function unsupportedCityPayload(city: string): Record<string, unknown> {
  return {
    city,
    error: `暂不支持城市「${city}」，内置城市：${SUPPORTED_CITIES.join('、')}`,
  };
}

/** 工具 1：查询城市多日天气（zod 校验 + 防御性包装） */
export function createGetCityWeatherTool(options: TravelToolOptions = {}): ExecutableTool {
  return defineTool({
    name: 'get_city_weather',
    description:
      '查询指定城市未来若干天的天气预报，返回 JSON：{ city, source, days: WeatherDay[], note? }。' +
      'source 为 open-meteo（实时）或 fallback（本地兜底）；days[].isRainy 可用于判断雨天。',
    schema: z.object({
      city: z.string().min(1).describe('城市名，如「成都」「北京」「京都」'),
      days: z
        .number()
        .int()
        .min(1)
        .max(16)
        .default(3)
        .describe('查询天数，1 ~ 16，默认 3'),
    }),
    execute: async ({ city, days }) => {
      try {
        const result = await fetchCityWeather(city, days, {
          mode: options.mode ?? 'offline',
          fetchImpl: options.fetchImpl,
          timeoutMs: options.timeoutMs,
        });
        return JSON.stringify({ city, ...result });
      } catch (err: unknown) {
        return JSON.stringify({
          city,
          source: 'fallback',
          days: [],
          note: `天气工具异常，未能返回天气数据：${errorMessage(err)}`,
        });
      }
    },
  });
}

/** 工具 2：按城市与偏好检索景点（优先返回命中偏好的高分景点） */
export function createSearchAttractionsTool(_options: TravelToolOptions = {}): ExecutableTool {
  return defineTool({
    name: 'search_attractions',
    description:
      '检索指定城市的内置景点集合，返回 JSON：{ city, count, pois: PoiItem[] }。' +
      '可按偏好标签排序、可只看室内景点；每个景点包含 indoor、ticketPrice、recommendedDurationMinutes 与 tags。',
    schema: z.object({
      city: z.string().min(1).describe('城市名，如「成都」「北京」「京都」'),
      preferences: z
        .array(z.string())
        .optional()
        .describe('偏好标签数组，如 ["history","food"]，命中越多排序越靠前'),
      indoorOnly: z.boolean().optional().describe('仅返回室内景点（雨天室内优先时使用）'),
      limit: z.number().int().min(1).max(50).optional().describe('最多返回条数，默认 20'),
    }),
    execute: ({ city, preferences, indoorOnly, limit }) => {
      try {
        const cityData = getCityData(city);
        if (!cityData) {
          return JSON.stringify({ ...unsupportedCityPayload(city), count: 0, pois: [] });
        }
        const normalized = normalizePreferences(preferences);
        const filtered = indoorOnly
          ? cityData.pois.filter((poi) => poi.indoor)
          : [...cityData.pois];
        filtered.sort((left, right) => {
          const leftMatches = countPreferenceMatches(left.tags, normalized);
          const rightMatches = countPreferenceMatches(right.tags, normalized);
          if (rightMatches !== leftMatches) return rightMatches - leftMatches;
          if (right.rating !== left.rating) return right.rating - left.rating;
          if (left.ticketPrice !== right.ticketPrice) return left.ticketPrice - right.ticketPrice;
          return left.id.localeCompare(right.id);
        });
        const pois: PoiItem[] = filtered.slice(0, limit ?? 20);
        return JSON.stringify({
          city: cityData.name,
          count: pois.length,
          pois,
        });
      } catch (err: unknown) {
        return JSON.stringify({
          city,
          count: 0,
          pois: [],
          error: `景点检索失败：${errorMessage(err)}`,
        });
      }
    },
  });
}

/** 工具 3：按城市与酒店档次检索住宿选项（价格从低到高） */
export function createSearchHotelsTool(_options: TravelToolOptions = {}): ExecutableTool {
  return defineTool({
    name: 'search_hotels',
    description:
      '检索指定城市的内置酒店选项，返回 JSON：{ city, count, hotels: HotelOption[] }。' +
      '每个酒店包含 tier（budget/standard/premium）、pricePerNight、rating 与 distanceToCenterKm。',
    schema: z.object({
      city: z.string().min(1).describe('城市名，如「成都」「北京」「京都」'),
      tier: z.enum(['budget', 'standard', 'premium']).optional().describe('筛选酒店档次'),
      maxPricePerNight: z.number().positive().optional().describe('每晚最高价格（元）'),
    }),
    execute: ({ city, tier, maxPricePerNight }) => {
      try {
        const cityData = getCityData(city);
        if (!cityData) {
          return JSON.stringify({ ...unsupportedCityPayload(city), count: 0, hotels: [] });
        }
        let hotels: HotelOption[] = [...cityData.hotels];
        if (tier) hotels = hotels.filter((hotel) => hotel.tier === tier);
        if (maxPricePerNight !== undefined) {
          hotels = hotels.filter((hotel) => hotel.pricePerNight <= maxPricePerNight!);
        }
        hotels.sort((left, right) => {
          if (left.pricePerNight !== right.pricePerNight) {
            return left.pricePerNight - right.pricePerNight;
          }
          return right.rating - left.rating;
        });
        return JSON.stringify({
          city: cityData.name,
          count: hotels.length,
          hotels,
        });
      } catch (err: unknown) {
        return JSON.stringify({
          city,
          count: 0,
          hotels: [],
          error: `酒店检索失败：${errorMessage(err)}`,
        });
      }
    },
  });
}

/** 一次性构建 3 个旅行工具，供状态图 gather_context 并行调用 */
export function createTravelTools(options: TravelToolOptions = {}): TravelToolSet {
  const getCityWeather = createGetCityWeatherTool(options);
  const searchAttractions = createSearchAttractionsTool(options);
  const searchHotels = createSearchHotelsTool(options);
  return {
    getCityWeather,
    searchAttractions,
    searchHotels,
    all: [getCityWeather, searchAttractions, searchHotels],
  };
}
