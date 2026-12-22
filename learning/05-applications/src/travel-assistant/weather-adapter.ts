import type { TravelMode, WeatherDay } from '../types.js';
import { getCityData, getFallbackWeather } from './data/cities.js';

/** 与 Open-Meteo 对齐的 WMO 天气代码中文映射 */
const WMO_CONDITION_ZH: Record<number, string> = {
  0: '晴',
  1: '大部晴朗',
  2: '局部多云',
  3: '阴',
  45: '雾',
  48: '雾凇',
  51: '小毛毛雨',
  53: '毛毛雨',
  55: '大毛毛雨',
  56: '冻毛毛雨',
  57: '强冻毛毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '冻雨',
  67: '强冻雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '雪粒',
  80: '小阵雨',
  81: '中阵雨',
  82: '强阵雨',
  85: '小阵雪',
  86: '强阵雪',
  95: '雷阵雨',
  96: '雷阵雨伴冰雹',
  99: '强雷阵雨伴冰雹',
};

const RAINY_WEATHER_CODES = new Set([
  51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99,
]);

export function describeWeatherCode(code: number): string {
  return WMO_CONDITION_ZH[code] ?? `天气代码 ${code}`;
}

export function isRainyWeatherCode(code: number): boolean {
  return RAINY_WEATHER_CODES.has(code);
}

export interface FetchCityWeatherOptions {
  mode?: TravelMode;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface CityWeatherResult {
  source: 'open-meteo' | 'fallback';
  days: WeatherDay[];
  note?: string;
}

interface OpenMeteoPayload {
  daily?: {
    time?: unknown;
    weather_code?: unknown;
    temperature_2m_max?: unknown;
    temperature_2m_min?: unknown;
    precipitation_probability_max?: unknown;
  };
}

function asNumberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const numbers = value.map((item) => Number(item));
  return numbers.every((item) => Number.isFinite(item)) ? numbers : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every((item) => typeof item === 'string') ? (value as string[]) : undefined;
}

function parseOpenMeteoPayload(payload: unknown, requestedDays: number): WeatherDay[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const daily = (payload as OpenMeteoPayload).daily;
  if (!daily || typeof daily !== 'object') return null;

  const times = asStringArray(daily.time);
  const codes = asNumberArray(daily.weather_code);
  const maxTemps = asNumberArray(daily.temperature_2m_max);
  const minTemps = asNumberArray(daily.temperature_2m_min);
  if (!times || !codes || !maxTemps || !minTemps) return null;
  if (times.length === 0 || codes.length !== times.length) return null;
  if (maxTemps.length !== times.length || minTemps.length !== times.length) return null;

  const precip = asNumberArray(daily.precipitation_probability_max);
  const count = Math.min(times.length, requestedDays);
  const days: WeatherDay[] = [];
  for (let index = 0; index < count; index += 1) {
    const code = Math.round(codes[index]!);
    days.push({
      date: times[index]!,
      condition: describeWeatherCode(code),
      weatherCode: code,
      minTempC: minTemps[index]!,
      maxTempC: maxTemps[index]!,
      precipitationProbability:
        precip && precip.length === times.length ? precip[index] : undefined,
      isRainy: isRainyWeatherCode(code),
      source: 'open-meteo',
    });
  }
  return days.length > 0 ? days : null;
}

/**
 * 查询城市多日天气。
 *
 * - mode === 'offline'：直接返回本地兜底天气，零网络请求；
 * - mode === 'live'：调用免费免 Key 的 Open-Meteo Forecast API，超时 4s；
 *   网络异常、非 200、返回结构异常或城市未内置坐标时一律优雅降级为本地兜底天气，
 *   并在 note 中说明原因，绝不抛出未捕获异常。
 */
export async function fetchCityWeather(
  city: string,
  days: number,
  options: FetchCityWeatherOptions = {}
): Promise<CityWeatherResult> {
  const safeDays = Math.floor(days);
  if (!Number.isFinite(days) || safeDays <= 0) {
    return {
      source: 'fallback',
      days: [],
      note: `请求天数无效（${days}），已返回空天气列表`,
    };
  }

  const mode = options.mode ?? 'offline';
  if (mode === 'offline') {
    return {
      source: 'fallback',
      days: getFallbackWeather(city, safeDays),
    };
  }

  const cityData = getCityData(city);
  if (!cityData) {
    return {
      source: 'fallback',
      days: getFallbackWeather(city, safeDays),
      note: `未内置城市「${city}」的坐标，已降级为本地兜底天气`,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4000;
  try {
    const params = new URLSearchParams({
      latitude: String(cityData.lat),
      longitude: String(cityData.lon),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: String(Math.min(16, Math.max(1, safeDays))),
    });
    const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      throw new Error(`Open-Meteo HTTP ${response.status}`);
    }
    const payload = (await response.json()) as unknown;
    const parsed = parseOpenMeteoPayload(payload, safeDays);
    if (!parsed) {
      throw new Error('Open-Meteo 返回数据结构不符合预期');
    }
    return {
      source: 'open-meteo',
      days: parsed,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      source: 'fallback',
      days: getFallbackWeather(city, safeDays),
      note: `Open-Meteo 实时天气获取失败，已降级为本地兜底天气：${message}`,
    };
  }
}
