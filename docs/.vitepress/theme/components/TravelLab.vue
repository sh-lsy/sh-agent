<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import LiveModelRunner from './LiveModelRunner.vue';
import type {
  DayActivity,
  DayPlan,
  HotelOption,
  HotelTier,
  PoiItem,
  TravelEvalResult,
  TravelItinerary,
  TravelNodeName,
  TravelPreference,
  TravelRequest,
  TravelRewardBreakdown,
  TravelRewardDimension,
  WeatherDay,
} from '@apps/types.js';

// ============================================================================
// 与 learning/05-applications/src/travel-assistant 保持 1:1 的数据与常量口径
// ============================================================================

const SUPPORTED_CITIES: SupportedCity[] = ['成都', '北京', '京都'];
type SupportedCity = '成都' | '北京' | '京都';

interface CityData {
  name: SupportedCity;
  description: string;
  pois: PoiItem[];
  hotels: HotelOption[];
  fallbackWeather: WeatherDay[];
}

const TRAVEL_REWARD_WEIGHTS: Record<TravelRewardDimension, number> = {
  budget_compliance: 0.35,
  days_coverage: 0.25,
  preference_match: 0.25,
  weather_adaptation: 0.15,
};
const TRAVEL_PASS_THRESHOLD = 0.7;
const TRAVEL_MEAL_COST_PER_DAY = 80;
const TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY = 30;
const BUDGET_OVER_TOLERANCE = 0.15;
const RAIN_REMINDER_SCORE = 0.8;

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
const DIMENSION_LABELS: Record<TravelRewardDimension, string> = {
  budget_compliance: '预算合规',
  days_coverage: '日程覆盖',
  preference_match: '偏好匹配',
  weather_adaptation: '雨天适配',
};

const CHENGDU_POIS: PoiItem[] = [
  {
    id: 'chengdu-kuanzhai-alleys',
    city: '成都',
    name: '宽窄巷子',
    category: 'historic-street',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'food', 'photography'],
    description: '清代古街巷改造的城市名片，适合漫步拍照与品尝小吃。',
    rating: 4.6,
  },
  {
    id: 'chengdu-museum',
    city: '成都',
    name: '成都博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'art'],
    description: '免费开放的城市历史博物馆，雨天室内游览首选。',
    rating: 4.8,
  },
  {
    id: 'chengdu-panda-base',
    city: '成都',
    name: '成都大熊猫繁育研究基地',
    category: 'nature-reserve',
    indoor: false,
    ticketPrice: 55,
    recommendedDurationMinutes: 180,
    tags: ['nature', 'family', 'photography'],
    description: '近距离观察大熊猫，建议上午前往，园区较大需预留半天。',
    rating: 4.9,
  },
  {
    id: 'chengdu-wuhou-shrine',
    city: '成都',
    name: '武侯祠',
    category: 'historic-site',
    indoor: false,
    ticketPrice: 50,
    recommendedDurationMinutes: 90,
    tags: ['history', 'culture'],
    description: '三国文化圣地，祠庙与园林结合，适合历史爱好者。',
    rating: 4.6,
  },
  {
    id: 'chengdu-jinli',
    city: '成都',
    name: '锦里古街',
    category: 'historic-street',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 90,
    tags: ['food', 'history', 'nightlife', 'photography'],
    description: '紧邻武侯祠的川味美食与夜景街区，晚间氛围最佳。',
    rating: 4.5,
  },
  {
    id: 'chengdu-jinsha-museum',
    city: '成都',
    name: '金沙遗址博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 70,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'art'],
    description: '古蜀文明遗址与室内展厅，适合雨天深度参观。',
    rating: 4.7,
  },
  {
    id: 'chengdu-renmin-park',
    city: '成都',
    name: '人民公园鹤鸣茶社',
    category: 'park',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 90,
    tags: ['relaxation', 'food', 'nature'],
    description: '体验成都慢生活的地道茶馆，适合行程后半段放松。',
    rating: 4.6,
  },
  {
    id: 'chengdu-science-museum',
    city: '成都',
    name: '四川科技馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 0,
    recommendedDurationMinutes: 150,
    tags: ['family', 'science'],
    description: '互动展项丰富的室内科技馆，亲子与雨天都合适。',
    rating: 4.7,
  },
  {
    id: 'chengdu-natural-history-museum',
    city: '成都',
    name: '成都自然博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 40,
    recommendedDurationMinutes: 150,
    tags: ['nature', 'family', 'science'],
    description: '恐龙与自然标本展陈，室内空间宽敞。',
    rating: 4.7,
  },
];

const CHENGDU_HOTELS: HotelOption[] = [
  {
    id: 'chengdu-hotel-budget',
    city: '成都',
    name: '宽窄巷子青年旅舍',
    tier: 'budget',
    pricePerNight: 220,
    rating: 4.2,
    distanceToCenterKm: 1.2,
    description: '干净整洁的经济型住宿，步行可达地铁站。',
    tags: ['budget', 'metro'],
  },
  {
    id: 'chengdu-hotel-standard',
    city: '成都',
    name: '春熙路悦享酒店',
    tier: 'standard',
    pricePerNight: 480,
    rating: 4.6,
    distanceToCenterKm: 0.8,
    description: '位于市中心商圈，交通便利、性价比均衡。',
    tags: ['standard', 'shopping'],
  },
  {
    id: 'chengdu-hotel-premium',
    city: '成都',
    name: '锦江畔精品酒店',
    tier: 'premium',
    pricePerNight: 980,
    rating: 4.8,
    distanceToCenterKm: 1.5,
    description: '临江景观房与完善设施，适合休闲度假。',
    tags: ['premium', 'relaxation'],
  },
];

const CHENGDU_WEATHER: WeatherDay[] = [
  {
    date: '2026-05-01',
    condition: '局部多云',
    weatherCode: 2,
    minTempC: 16,
    maxTempC: 23,
    precipitationProbability: 20,
    isRainy: false,
    source: 'fallback',
  },
  {
    date: '2026-05-02',
    condition: '小雨',
    weatherCode: 61,
    minTempC: 14,
    maxTempC: 19,
    precipitationProbability: 75,
    isRainy: true,
    source: 'fallback',
  },
  {
    date: '2026-05-03',
    condition: '阴',
    weatherCode: 3,
    minTempC: 15,
    maxTempC: 22,
    precipitationProbability: 30,
    isRainy: false,
    source: 'fallback',
  },
];

const BEIJING_POIS: PoiItem[] = [
  {
    id: 'beijing-forbidden-city',
    city: '北京',
    name: '故宫博物院',
    category: 'historic-site',
    indoor: false,
    ticketPrice: 60,
    recommendedDurationMinutes: 180,
    tags: ['history', 'culture', 'photography'],
    description: '明清皇宫建筑群，需提前预约，步行量大。',
    rating: 4.9,
  },
  {
    id: 'beijing-temple-of-heaven',
    city: '北京',
    name: '天坛公园',
    category: 'historic-site',
    indoor: false,
    ticketPrice: 15,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'photography'],
    description: '祭天建筑群与古柏林，清晨拍摄光线最佳。',
    rating: 4.7,
  },
  {
    id: 'beijing-summer-palace',
    city: '北京',
    name: '颐和园',
    category: 'park',
    indoor: false,
    ticketPrice: 30,
    recommendedDurationMinutes: 180,
    tags: ['nature', 'history', 'photography'],
    description: '皇家园林与昆明湖，适合慢游半天。',
    rating: 4.8,
  },
  {
    id: 'beijing-great-wall',
    city: '北京',
    name: '八达岭长城',
    category: 'historic-site',
    indoor: false,
    ticketPrice: 40,
    recommendedDurationMinutes: 240,
    tags: ['history', 'photography', 'nature'],
    description: '经典长城段落，往返市区耗时较长，建议早出发。',
    rating: 4.8,
  },
  {
    id: 'beijing-national-museum',
    city: '北京',
    name: '中国国家博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 0,
    recommendedDurationMinutes: 150,
    tags: ['history', 'culture', 'art'],
    description: '国家级综合博物馆，免费预约，室内展陈丰富。',
    rating: 4.8,
  },
  {
    id: 'beijing-natural-museum',
    city: '北京',
    name: '北京自然博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['nature', 'family', 'science'],
    description: '古生物与动植物标本展，亲子友好。',
    rating: 4.6,
  },
  {
    id: 'beijing-798',
    city: '北京',
    name: '798 艺术区',
    category: 'art-district',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['art', 'culture', 'photography', 'shopping'],
    description: '当代艺术画廊与创意店铺聚集区。',
    rating: 4.5,
  },
  {
    id: 'beijing-nanluoguxiang',
    city: '北京',
    name: '南锣鼓巷',
    category: 'historic-street',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 90,
    tags: ['food', 'history', 'nightlife', 'shopping'],
    description: '胡同风情与特色小吃街区，适合傍晚逛吃。',
    rating: 4.4,
  },
  {
    id: 'beijing-capital-museum',
    city: '北京',
    name: '首都博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'art'],
    description: '了解北京城历史变迁的室内博物馆。',
    rating: 4.6,
  },
  {
    id: 'beijing-science-center',
    city: '北京',
    name: '中国科学技术馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 30,
    recommendedDurationMinutes: 150,
    tags: ['family', 'science'],
    description: '互动科学展项，适合亲子和雨天备选。',
    rating: 4.7,
  },
];

const BEIJING_HOTELS: HotelOption[] = [
  {
    id: 'beijing-hotel-budget',
    city: '北京',
    name: '前门胡同青年旅舍',
    tier: 'budget',
    pricePerNight: 260,
    rating: 4.1,
    distanceToCenterKm: 1.6,
    description: '胡同里的经济型住宿，靠近地铁与小吃街。',
    tags: ['budget', 'metro'],
  },
  {
    id: 'beijing-hotel-standard',
    city: '北京',
    name: '王府井悦居酒店',
    tier: 'standard',
    pricePerNight: 560,
    rating: 4.6,
    distanceToCenterKm: 1.0,
    description: '市中心标准酒店，前往故宫与天安门方便。',
    tags: ['standard', 'shopping'],
  },
  {
    id: 'beijing-hotel-premium',
    city: '北京',
    name: '长安街景观大酒店',
    tier: 'premium',
    pricePerNight: 1180,
    rating: 4.8,
    distanceToCenterKm: 0.6,
    description: '高层景观房与行政酒廊，适合休闲度假。',
    tags: ['premium', 'relaxation'],
  },
];

const BEIJING_WEATHER: WeatherDay[] = [
  {
    date: '2026-05-01',
    condition: '晴',
    weatherCode: 0,
    minTempC: 9,
    maxTempC: 19,
    precipitationProbability: 5,
    isRainy: false,
    source: 'fallback',
  },
  {
    date: '2026-05-02',
    condition: '大部晴朗',
    weatherCode: 1,
    minTempC: 10,
    maxTempC: 21,
    precipitationProbability: 10,
    isRainy: false,
    source: 'fallback',
  },
  {
    date: '2026-05-03',
    condition: '局部多云',
    weatherCode: 2,
    minTempC: 11,
    maxTempC: 20,
    precipitationProbability: 15,
    isRainy: false,
    source: 'fallback',
  },
];

const KYOTO_POIS: PoiItem[] = [
  {
    id: 'kyoto-kiyomizu-dera',
    city: '京都',
    name: '清水寺',
    category: 'temple',
    indoor: false,
    ticketPrice: 40,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'photography'],
    description: '京都地标古寺，俯瞰市区，适合清晨前往。',
    rating: 4.8,
  },
  {
    id: 'kyoto-fushimi-inari',
    city: '京都',
    name: '伏见稻荷大社',
    category: 'shrine',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 150,
    tags: ['history', 'culture', 'photography'],
    description: '千本鸟居步道，免费开放，建议轻装徒步。',
    rating: 4.8,
  },
  {
    id: 'kyoto-arashiyama-bamboo',
    city: '京都',
    name: '岚山竹林小径',
    category: 'nature',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 120,
    tags: ['nature', 'photography', 'relaxation'],
    description: '竹林与渡月桥自然风光，适合慢节奏散步。',
    rating: 4.6,
  },
  {
    id: 'kyoto-kinkakuji',
    city: '京都',
    name: '金阁寺',
    category: 'temple',
    indoor: false,
    ticketPrice: 50,
    recommendedDurationMinutes: 90,
    tags: ['history', 'culture', 'photography'],
    description: '金箔外观的禅寺与庭园，经典京都景点。',
    rating: 4.7,
  },
  {
    id: 'kyoto-national-museum',
    city: '京都',
    name: '京都国立博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 70,
    recommendedDurationMinutes: 120,
    tags: ['history', 'culture', 'art'],
    description: '日本与东亚艺术收藏，室内观展体验安静。',
    rating: 4.6,
  },
  {
    id: 'kyoto-nishiki-market',
    city: '京都',
    name: '锦市场',
    category: 'market',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 90,
    tags: ['food', 'culture', 'shopping'],
    description: '百年商店街，适合品尝京料理与购买伴手礼。',
    rating: 4.5,
  },
  {
    id: 'kyoto-gion',
    city: '京都',
    name: '祇园花见小路',
    category: 'historic-street',
    indoor: false,
    ticketPrice: 0,
    recommendedDurationMinutes: 90,
    tags: ['culture', 'history', 'nightlife', 'photography'],
    description: '传统町屋街区，傍晚氛围独特，注意文明游览。',
    rating: 4.7,
  },
  {
    id: 'kyoto-manga-museum',
    city: '京都',
    name: '京都国际漫画博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 80,
    recommendedDurationMinutes: 120,
    tags: ['anime', 'culture', 'family', 'art'],
    description: '漫画资料与互动展览，动漫爱好者必去。',
    rating: 4.5,
  },
  {
    id: 'kyoto-aquarium',
    city: '京都',
    name: '京都水族馆',
    category: 'aquarium',
    indoor: true,
    ticketPrice: 120,
    recommendedDurationMinutes: 150,
    tags: ['family', 'nature', 'science'],
    description: '市区室内水族馆，亲子与雨天游览友好。',
    rating: 4.6,
  },
  {
    id: 'kyoto-railway-museum',
    city: '京都',
    name: '京都铁道博物馆',
    category: 'museum',
    indoor: true,
    ticketPrice: 90,
    recommendedDurationMinutes: 150,
    tags: ['family', 'history', 'science'],
    description: '展示蒸汽机车与铁道历史，馆内空间宽敞。',
    rating: 4.7,
  },
  {
    id: 'kyoto-tea-ceremony',
    city: '京都',
    name: '京都茶道体验馆',
    category: 'experience',
    indoor: true,
    ticketPrice: 100,
    recommendedDurationMinutes: 90,
    tags: ['culture', 'relaxation', 'history'],
    description: '室内抹茶与茶道体验，适合雨天放慢节奏。',
    rating: 4.6,
  },
];

const KYOTO_HOTELS: HotelOption[] = [
  {
    id: 'kyoto-hotel-budget',
    city: '京都',
    name: '京都站前胶囊旅舍',
    tier: 'budget',
    pricePerNight: 320,
    rating: 4.1,
    distanceToCenterKm: 2.0,
    description: '交通便利的紧凑型住宿，适合预算有限的行程。',
    tags: ['budget', 'metro'],
  },
  {
    id: 'kyoto-hotel-standard',
    city: '京都',
    name: '四条河原町和风酒店',
    tier: 'standard',
    pricePerNight: 680,
    rating: 4.6,
    distanceToCenterKm: 1.0,
    description: '商圈附近的日式标准酒店，步行可达锦市场。',
    tags: ['standard', 'shopping'],
  },
  {
    id: 'kyoto-hotel-premium',
    city: '京都',
    name: '东山温泉精品旅馆',
    tier: 'premium',
    pricePerNight: 1480,
    rating: 4.8,
    distanceToCenterKm: 1.8,
    description: '带温泉与庭园的精品旅馆，适合休闲度假。',
    tags: ['premium', 'relaxation'],
  },
];

const KYOTO_WEATHER: WeatherDay[] = [
  {
    date: '2026-05-01',
    condition: '晴',
    weatherCode: 0,
    minTempC: 10,
    maxTempC: 19,
    precipitationProbability: 10,
    isRainy: false,
    source: 'fallback',
  },
  {
    date: '2026-05-02',
    condition: '小雨',
    weatherCode: 61,
    minTempC: 11,
    maxTempC: 16,
    precipitationProbability: 80,
    isRainy: true,
    source: 'fallback',
  },
  {
    date: '2026-05-03',
    condition: '局部多云',
    weatherCode: 2,
    minTempC: 12,
    maxTempC: 20,
    precipitationProbability: 20,
    isRainy: false,
    source: 'fallback',
  },
];

const CITY_DATA: Record<SupportedCity, CityData> = {
  成都: {
    name: '成都',
    description: '慢节奏美食与三国文化之城，春雨较多，适合博物馆与茶馆搭配。',
    pois: CHENGDU_POIS,
    hotels: CHENGDU_HOTELS,
    fallbackWeather: CHENGDU_WEATHER,
  },
  北京: {
    name: '北京',
    description: '历史建筑与博物馆密集，代表性景点之间距离较远，需预留交通时间。',
    pois: BEIJING_POIS,
    hotels: BEIJING_HOTELS,
    fallbackWeather: BEIJING_WEATHER,
  },
  京都: {
    name: '京都',
    description: '古寺、庭园与和风街区密集，适合文化漫步与茶道体验。',
    pois: KYOTO_POIS,
    hotels: KYOTO_HOTELS,
    fallbackWeather: KYOTO_WEATHER,
  },
};

/** 与 cities.ts 的 getFallbackWeather 一致：超过 3 天按周期延展并顺延日期 */
function shiftIsoDate(isoDate: string, offsetDays: number): string {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!matched) return isoDate;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

function getFallbackWeather(city: SupportedCity, days: number): WeatherDay[] {
  if (!Number.isFinite(days) || days <= 0) return [];
  const base = CITY_DATA[city].fallbackWeather;
  const count = Math.floor(days);
  const firstDate = base[0]!.date;
  return Array.from({ length: count }, (_, index) => {
    const template = base[index % base.length]!;
    return {
      ...template,
      date: shiftIsoDate(firstDate, index),
      source: 'fallback' as const,
    };
  });
}

// ============================================================================
// 与 travel-planner.ts / travel-eval.ts 对齐的离线确定性规划与评估算法
// ============================================================================

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatMoney(value: number): string {
  return Number.isFinite(value) ? `¥${Math.round(value * 100) / 100}` : '无效金额';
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
    if (candidates.length === 0) candidates = pool.filter((poi) => !localIds.has(poi.id));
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

function draftTravelItinerary(
  request: TravelRequest,
  weatherDays: WeatherDay[],
  cityData: CityData
): TravelItinerary {
  const days = getRequestedDays(request);
  const preferences = request.preferences ?? [];
  const hotel = pickHotel(request, cityData.hotels);
  const activitiesPerDay = request.pace === 'packed' ? 3 : 2;
  const usedIds = new Set<string>();
  const timeSlots: Array<DayActivity['timeSlot']> = ['morning', 'afternoon', 'evening'];
  const dailyPlans: DayPlan[] = [];

  for (let index = 0; index < days; index += 1) {
    const weather = weatherDays[index];
    const rainy = Boolean(weather?.isRainy);
    const picks = selectDayPois(cityData.pois, usedIds, request, rainy, activitiesPerDay);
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
    weatherSource: 'fallback',
    revision: 0,
  };
  return applyItineraryCost(request, baseItinerary);
}

function cloneItinerary(itinerary: TravelItinerary): TravelItinerary {
  return JSON.parse(JSON.stringify(itinerary)) as TravelItinerary;
}

interface RevisionResult {
  itinerary: TravelItinerary;
  reason: string;
  changes: string[];
}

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
    const currentHotel = revised.hotel;
    const currentRank = HOTEL_TIER_RANK[currentHotel.tier];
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
      `酒店降级：${currentHotel.name}（${HOTEL_TIER_LABEL[currentHotel.tier]}档）→ ` +
        `${nextHotel.name}（${HOTEL_TIER_LABEL[nextHotel.tier]}档）`
    );
    revised = { ...revised, hotel: nextHotel };
    revised = applyItineraryCost(request, revised);
  }

  // 2. 仍超预算：按门票从高到低替换为更便宜且未使用的景点（雨天保持室内）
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

  // 3. 未超预算但未达标：补齐雨天提醒并替换未命中偏好的活动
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
            reason: hits.length > 0 ? `修订替换，匹配偏好：${hits.join('、')}` : '修订替换',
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

function evaluateTravelItinerary(
  request: TravelRequest,
  itinerary: TravelItinerary
): TravelEvalResult {
  // 1) 预算合规
  const totalCost = itinerary.totalCost;
  const budget = request.budget;
  let budgetScore = 0;
  let budgetReason = '';
  let budgetCompliant = false;
  if (!Number.isFinite(totalCost)) {
    budgetReason = '行程总花费不是有效数值';
  } else if (!Number.isFinite(budget) || budget <= 0) {
    if (totalCost <= 0) {
      budgetScore = 1;
      budgetReason = '预算未设置正数上限，且行程无额外花费';
      budgetCompliant = true;
    } else {
      budgetReason = `预算无效或为 0，但行程总花费为 ${formatMoney(totalCost)}`;
    }
  } else if (totalCost <= budget) {
    budgetScore = 1;
    budgetReason = `总花费 ${formatMoney(totalCost)} 未超出预算 ${formatMoney(budget)}`;
    budgetCompliant = true;
  } else {
    const overRatio = (totalCost - budget) / budget;
    if (overRatio > BUDGET_OVER_TOLERANCE) {
      budgetReason =
        `总花费 ${formatMoney(totalCost)} 超出预算 ${formatMoney(budget)} 达 ` +
        `${(overRatio * 100).toFixed(1)}%，超过 15% 容差上限，预算项归零`;
    } else {
      budgetScore = clamp01(1 - overRatio / BUDGET_OVER_TOLERANCE);
      budgetReason =
        `总花费 ${formatMoney(totalCost)} 超出预算 ${formatMoney(budget)} ` +
        `${(overRatio * 100).toFixed(1)}%（≤15% 容差内），按比例扣分`;
    }
  }

  // 2) 日程覆盖
  let daysScore = 0;
  let daysReason = '';
  if (!Number.isFinite(request.days) || request.days <= 0) {
    daysReason = `请求天数无效（${request.days}）`;
  } else if (itinerary.dailyPlans.length !== request.days) {
    daysReason = `行程包含 ${itinerary.dailyPlans.length} 天，与请求的 ${request.days} 天严格不一致`;
  } else {
    const activeDays = itinerary.dailyPlans.filter((day) => day.activities.length >= 2).length;
    daysScore = activeDays / request.days;
    daysReason =
      activeDays === request.days
        ? `天数严格等于 ${request.days} 天，且每天至少 2 个活动`
        : `天数一致，但仅 ${activeDays}/${request.days} 天满足每天至少 2 个活动`;
  }

  // 3) 偏好匹配
  let prefScore = 0;
  let prefReason = '';
  const preferences = request.preferences ?? [];
  const allActivities = itinerary.dailyPlans.flatMap((day) => day.activities);
  if (preferences.length === 0) {
    prefScore = 1;
    prefReason = '未指定偏好标签，按满分处理';
  } else if (allActivities.length === 0) {
    prefReason = '行程中没有任何活动，无法命中偏好标签';
  } else {
    const matched = allActivities.filter(
      (activity) => matchedTags(activity.tags, preferences).length > 0
    );
    prefScore = matched.length / allActivities.length;
    prefReason = `安排的 ${allActivities.length} 个活动中有 ${matched.length} 个命中用户偏好标签`;
  }

  // 4) 雨天适配
  let weatherScore = 0;
  let weatherReason = '';
  const rainyDays = itinerary.dailyPlans.filter((day) => day.weather?.isRainy);
  if (rainyDays.length === 0) {
    weatherScore = 1;
    weatherReason = '行程期间无雨天，无需雨天室内调度';
  } else {
    let scoreSum = 0;
    const details: string[] = [];
    for (const day of rainyDays) {
      const activities = day.activities;
      if (activities.length === 0) {
        details.push(`第 ${day.day} 天为雨天但没有安排活动`);
        continue;
      }
      const indoorCount = activities.filter((activity) => activity.indoor).length;
      const indoorRatio = indoorCount / activities.length;
      const hasRainTip = typeof day.rainTip === 'string' && day.rainTip.trim().length > 0;
      if (indoorCount === activities.length) {
        scoreSum += 1;
        details.push(`第 ${day.day} 天雨天 ${indoorCount}/${activities.length} 项均为室内活动`);
      } else if (hasRainTip) {
        scoreSum += RAIN_REMINDER_SCORE;
        details.push(
          `第 ${day.day} 天雨天室内 ${indoorCount}/${activities.length} 项，已提供雨天提醒`
        );
      } else {
        scoreSum += indoorRatio;
        details.push(
          `第 ${day.day} 天雨天室内 ${indoorCount}/${activities.length} 项且缺少雨天提醒`
        );
      }
    }
    weatherScore = clamp01(scoreSum / rainyDays.length);
    weatherReason = details.join('；');
  }

  const breakdowns: TravelRewardBreakdown[] = [
    {
      dimension: 'budget_compliance',
      label: DIMENSION_LABELS.budget_compliance,
      weight: TRAVEL_REWARD_WEIGHTS.budget_compliance,
      score: clamp01(budgetScore),
      reason: budgetReason,
    },
    {
      dimension: 'days_coverage',
      label: DIMENSION_LABELS.days_coverage,
      weight: TRAVEL_REWARD_WEIGHTS.days_coverage,
      score: clamp01(daysScore),
      reason: daysReason,
    },
    {
      dimension: 'preference_match',
      label: DIMENSION_LABELS.preference_match,
      weight: TRAVEL_REWARD_WEIGHTS.preference_match,
      score: clamp01(prefScore),
      reason: prefReason,
    },
    {
      dimension: 'weather_adaptation',
      label: DIMENSION_LABELS.weather_adaptation,
      weight: TRAVEL_REWARD_WEIGHTS.weather_adaptation,
      score: clamp01(weatherScore),
      reason: weatherReason,
    },
  ];

  const totalScore = clamp01(
    breakdowns.reduce((sum, item) => sum + item.score * item.weight, 0)
  );
  const passed = totalScore >= TRAVEL_PASS_THRESHOLD;

  return {
    totalScore,
    passed,
    budgetCompliant,
    breakdowns,
    summary:
      `加权总分 ${totalScore.toFixed(4)}（${passed ? '达标' : '未达标'}）；` +
      breakdowns
        .map((item) => `${item.label} ${item.score.toFixed(2)}×${item.weight}`)
        .join(' + '),
  };
}

// ============================================================================
// 实验台状态：参数变更即时重算；默认停在最终结果，可重置后逐步回放
// ============================================================================

interface PlanStep {
  node: TravelNodeName | 'end';
  title: string;
  detail: string;
  itinerary: TravelItinerary | null;
  evaluation: TravelEvalResult | null;
  staleEvaluation?: boolean;
  weather?: WeatherDay[];
  revision?: { reason: string; changes: string[] };
  toolNames?: string[];
}

interface Simulation {
  request: TravelRequest;
  weather: WeatherDay[];
  draft: TravelItinerary;
  draftEval: TravelEvalResult;
  shouldRevise: boolean;
  finalItinerary: TravelItinerary;
  finalEval: TravelEvalResult;
  steps: PlanStep[];
}

const PREF_OPTIONS: Array<{ id: TravelPreference; label: string }> = [
  { id: 'history', label: '历史' },
  { id: 'culture', label: '文化' },
  { id: 'food', label: '美食' },
  { id: 'nature', label: '自然' },
  { id: 'relaxation', label: '休闲' },
  { id: 'family', label: '亲子' },
  { id: 'photography', label: '摄影' },
  { id: 'art', label: '艺术' },
];

const NODE_FLOW: Array<{ id: TravelNodeName; zh: string; desc: string }> = [
  { id: 'gather_context', zh: '收集上下文', desc: '并行天气 / 景点 / 酒店' },
  { id: 'draft_itinerary', zh: '生成初稿', desc: '确定性贪心 + 偏好排序' },
  { id: 'evaluate_itinerary', zh: '四维评估', desc: '加权得分与预算合规' },
  { id: 'revise_itinerary', zh: '自动修订', desc: '酒店降档 + 景点替换' },
];

const TIME_LABELS: Record<DayActivity['timeSlot'], string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚间',
};

function buildSimulation(
  city: SupportedCity,
  days: number,
  budget: number,
  preferences: TravelPreference[]
): Simulation {
  const request: TravelRequest = {
    city,
    days,
    budget,
    preferences: [...preferences],
    travelers: 1,
    pace: 'balanced',
    mode: 'offline',
  };
  const cityData = CITY_DATA[city];
  const weather = getFallbackWeather(city, days);
  const draft = draftTravelItinerary(request, weather, cityData);
  const draftEval = evaluateTravelItinerary(request, draft);
  const overBudget = Number.isFinite(budget) && budget >= 0 && draft.totalCost > budget;
  // 初始 state.revisions = 0，满足 state.revisions < 1，所以最多修订 1 轮
  const shouldRevise = overBudget || !draftEval.passed;

  let finalItinerary = draft;
  let finalEval = draftEval;
  let revisionReason = '';
  let revisionChanges: string[] = [];
  let revisedItinerary: TravelItinerary | undefined;
  let revisedEval: TravelEvalResult | undefined;
  if (shouldRevise) {
    const revision = reviseTravelItinerary(
      request,
      draft,
      cityData.pois,
      cityData.hotels,
      draftEval
    );
    revisedItinerary = { ...revision.itinerary, revision: 1 };
    revisionReason = revision.reason;
    revisionChanges = revision.changes;
    revisedEval = evaluateTravelItinerary(request, revisedItinerary);
    finalItinerary = revisedItinerary;
    finalEval = revisedEval;
  }

  const rainyCount = weather.filter((day) => day.isRainy).length;
  const steps: PlanStep[] = [
    {
      node: 'gather_context',
      title: 'gather_context · 并行采集事实数据',
      detail:
        `并行调用 get_city_weather / search_attractions / search_hotels：${city} ${days} 天、` +
        `${cityData.pois.length} 个景点、${cityData.hotels.length} 家酒店；离线兜底天气含 ${rainyCount} 个雨天。`,
      itinerary: null,
      evaluation: null,
      weather,
      toolNames: ['get_city_weather', 'search_attractions', 'search_hotels'],
    },
    {
      node: 'draft_itinerary',
      title: 'draft_itinerary · 确定性生成初稿',
      detail:
        `按偏好命中数 → 评分 → 票价排序，每天安排 2 个景点（雨天优先 indoor）。` +
        `初稿总花费 ${formatMoney(draft.totalCost)}，${draft.hotel ? `酒店为${draft.hotel.name}（${HOTEL_TIER_LABEL[draft.hotel.tier]}档）` : '未选择酒店'}。`,
      itinerary: draft,
      evaluation: null,
    },
    {
      node: 'evaluate_itinerary',
      title: 'evaluate_itinerary · 四维奖励评估',
      detail: draftEval.summary,
      itinerary: draft,
      evaluation: draftEval,
    },
  ];

  if (shouldRevise && revisedItinerary && revisedEval) {
    steps.push({
      node: 'revise_itinerary',
      title: 'revise_itinerary · 触发自动修订',
      detail: `${revisionReason}；变更：${revisionChanges.join('；')}。`,
      itinerary: revisedItinerary,
      evaluation: draftEval,
      staleEvaluation: true,
      revision: { reason: revisionReason, changes: revisionChanges },
    });
    steps.push({
      node: 'evaluate_itinerary',
      title: 'evaluate_itinerary · 修订后复评',
      detail: revisedEval.summary,
      itinerary: revisedItinerary,
      evaluation: revisedEval,
    });
  }

  steps.push({
    node: 'end',
    title: shouldRevise ? 'END · 修订后交付最终行程' : 'END · 无需修订直接交付',
    detail: shouldRevise
      ? `条件边因 revisions = 1 结束并交付修订稿：总花费 ${formatMoney(finalItinerary.totalCost)}，加权总分 ${finalEval.totalScore.toFixed(3)}，预算合规：${finalEval.budgetCompliant ? '是' : '否'}。`
      : `条件边返回 GRAPH_END：初稿预算合规且加权总分 ${finalEval.totalScore.toFixed(3)} ≥ ${TRAVEL_PASS_THRESHOLD}，无需触发 revise_itinerary。`,
    itinerary: finalItinerary,
    evaluation: finalEval,
    ...(shouldRevise
      ? { revision: { reason: revisionReason, changes: revisionChanges } }
      : {}),
  });

  return {
    request,
    weather,
    draft,
    draftEval,
    shouldRevise,
    finalItinerary,
    finalEval,
    steps,
  };
}

const selectedCity = ref<SupportedCity>('成都');
const days = ref(3);
const budget = ref(4000);
const preferences = ref<TravelPreference[]>(['history', 'culture', 'food']);

const PRESETS: Array<{
  id: string;
  label: string;
  hint: string;
  city: SupportedCity;
  days: number;
  budget: number;
  preferences: TravelPreference[];
}> = [
  {
    id: 'tight',
    label: '紧预算触发自动修订',
    hint: '成都 3 天 · ¥850 · history / food',
    city: '成都',
    days: 3,
    budget: 850,
    preferences: ['history', 'food'],
  },
  {
    id: 'relaxed',
    label: '宽松舒适游',
    hint: '京都 3 天 · ¥6000 · 含 relaxation',
    city: '京都',
    days: 3,
    budget: 6000,
    preferences: ['history', 'culture', 'relaxation'],
  },
];

const simulation = computed(() =>
  buildSimulation(selectedCity.value, days.value, budget.value, preferences.value)
);
const steps = computed(() => simulation.value.steps);
const stepIdx = ref(simulation.value.steps.length - 1);
const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const safeStepIdx = computed(() =>
  Math.min(Math.max(stepIdx.value, 0), Math.max(0, steps.value.length - 1))
);
const currentStep = computed<PlanStep>(() => steps.value[safeStepIdx.value] ?? steps.value[0]!);
const visibleItinerary = computed(() => currentStep.value.itinerary);
const visibleEval = computed(() => currentStep.value.evaluation);
const activeNode = computed(() => currentStep.value.node);
const visitedNodes = computed(
  () => new Set(steps.value.slice(0, safeStepIdx.value).map((step) => step.node))
);
const evaluateVisits = computed(
  () => steps.value.slice(0, safeStepIdx.value + 1).filter((step) => step.node === 'evaluate_itinerary').length
);

const budgetSummary = computed(() => {
  const itinerary = visibleItinerary.value;
  if (!itinerary) return null;
  const cap = Math.max(1, budget.value);
  const ratio = itinerary.totalCost / cap;
  const delta = itinerary.totalCost - budget.value;
  return {
    total: itinerary.totalCost,
    cap: budget.value,
    pct: Math.min(100, ratio * 100),
    over: delta > 0,
    delta,
  };
});

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

watch(simulation, () => {
  stop();
  stepIdx.value = steps.value.length - 1;
});

function applyPreset(preset: (typeof PRESETS)[number]) {
  selectedCity.value = preset.city;
  days.value = preset.days;
  budget.value = preset.budget;
  preferences.value = [...preset.preferences];
}

function togglePreference(pref: TravelPreference) {
  const current = new Set(preferences.value);
  if (current.has(pref)) current.delete(pref);
  else current.add(pref);
  preferences.value = PREF_OPTIONS.map((option) => option.id).filter((id) => current.has(id));
}

function resetFlow() {
  stop();
  stepIdx.value = 0;
}

function prevStep() {
  stop();
  stepIdx.value = Math.max(0, safeStepIdx.value - 1);
}

function nextStep() {
  stop();
  stepIdx.value = Math.min(steps.value.length - 1, safeStepIdx.value + 1);
}

function jumpToNode(node: TravelNodeName) {
  stop();
  const found = steps.value.findIndex((step) => step.node === node);
  if (found >= 0) stepIdx.value = found;
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  if (safeStepIdx.value >= steps.value.length - 1) stepIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (safeStepIdx.value < steps.value.length - 1) stepIdx.value += 1;
    else stop();
  }, 1600);
}

function weatherIcon(weather?: WeatherDay): string {
  if (!weather) return '🌤️';
  if (weather.isRainy) return '🌧️';
  if (weather.condition.includes('晴')) return '☀️';
  if (weather.condition.includes('多云')) return '⛅';
  if (weather.condition.includes('阴')) return '☁️';
  return '🌤️';
}

function tierLabel(tier: HotelTier): string {
  return HOTEL_TIER_LABEL[tier];
}

function formatCost(value: number): string {
  return `¥${Math.round(value * 100) / 100}`;
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="tl-wrap sh-no-print">
    <div class="tl-head">
      <div class="tl-head-main">
        <div class="tl-title">旅行助手双模实验台（TravelLab）</div>
        <div class="tl-sub">
          真实确定性规划 + 3 工具并行取数 + 四维可验证奖励 + 超预算单轮修订；所有城市、酒店、门票、天气与算法口径均对齐
          learning/05-applications/src/travel-assistant/
        </div>
      </div>
      <div class="tl-presets">
        <button
          v-for="preset in PRESETS"
          :key="preset.id"
          type="button"
          class="tl-preset sh-focusable"
          :title="preset.hint"
          @click="applyPreset(preset)"
        >
          <span class="tl-preset-title">{{ preset.label }}</span>
          <span class="tl-preset-hint">{{ preset.hint }}</span>
        </button>
      </div>
    </div>

    <!-- 本地真实大模型与 Open-Meteo 实时调用舱 -->
    <LiveModelRunner
      paradigm="apps_travel"
      title="真实引擎直连（Open-Meteo 实时天气 + 本地 .env 大模型审校）"
      hint="点击后由本地 VitePress 服务端调用 streamTravelPlan(mode='live')：真实拉取 Open-Meteo 城市实时天气并调用 .env 大模型生成结构化行程点评。"
      :payload="{ city: selectedCity, days, budget, preferences }"
    />

    <!-- 参数控制 -->
    <div class="tl-config">
      <div class="tl-config-row">
        <div class="tl-field">
          <span class="tl-field-label">城市</span>
          <div class="tl-pills">
            <button
              v-for="city in SUPPORTED_CITIES"
              :key="city"
              type="button"
              class="tl-pill sh-focusable"
              :class="{ active: selectedCity === city }"
              @click="selectedCity = city"
            >
              {{ city }}
            </button>
          </div>
        </div>
        <div class="tl-field">
          <span class="tl-field-label">天数</span>
          <div class="tl-pills">
            <button
              v-for="d in [1, 2, 3, 4, 5]"
              :key="d"
              type="button"
              class="tl-pill sh-focusable"
              :class="{ active: days === d }"
              @click="days = d"
            >
              {{ d }} 天
            </button>
          </div>
        </div>
        <div class="tl-field tl-field-budget">
          <span class="tl-field-label">
            总预算
            <strong class="tl-money">¥{{ budget }}</strong>
          </span>
          <input
            v-model.number="budget"
            type="range"
            class="tl-range"
            min="300"
            max="8000"
            step="50"
            aria-label="总预算（元）"
          />
        </div>
      </div>

      <div class="tl-config-row tl-pref-row">
        <span class="tl-field-label">偏好标签</span>
        <div class="tl-prefs">
          <button
            v-for="option in PREF_OPTIONS"
            :key="option.id"
            type="button"
            class="tl-pref sh-focusable"
            :class="{ active: preferences.includes(option.id) }"
            :title="option.id"
            @click="togglePreference(option.id)"
          >
            {{ option.label }}
          </button>
        </div>
        <span class="tl-city-desc">{{ CITY_DATA[selectedCity].description }}</span>
      </div>
    </div>

    <!-- 状态图与播放控制 -->
    <div class="tl-graph">
      <div class="tl-graph-head">
        <div class="tl-graph-title">
          StateGraph 回放
          <span class="tl-step-count">
            步骤 {{ safeStepIdx + 1 }} / {{ steps.length }} · 当前
            <code>{{ currentStep.node }}</code>
          </span>
        </div>
        <div class="tl-actions">
          <button type="button" class="tl-btn sh-focusable" @click="resetFlow">重置</button>
          <button type="button" class="tl-btn sh-focusable" :disabled="safeStepIdx === 0" @click="prevStep">
            上一步
          </button>
          <button
            type="button"
            class="tl-btn sh-focusable"
            :disabled="safeStepIdx === steps.length - 1"
            @click="nextStep"
          >
            下一步
          </button>
          <button type="button" class="tl-btn primary sh-focusable" @click="togglePlay">
            {{ playing ? '暂停' : '自动播放' }}
          </button>
        </div>
      </div>

      <div class="tl-flow">
        <div
          v-for="(node, index) in NODE_FLOW"
          :key="node.id"
          class="tl-node sh-focusable"
          :class="{
            active: activeNode === node.id,
            visited: visitedNodes.has(node.id),
            revise: node.id === 'revise_itinerary' && simulation.shouldRevise,
            muted: node.id === 'revise_itinerary' && !simulation.shouldRevise,
          }"
          role="button"
          tabindex="0"
          :title="node.desc"
          @click="jumpToNode(node.id)"
          @keydown.enter.prevent="jumpToNode(node.id)"
          @keydown.space.prevent="jumpToNode(node.id)"
        >
          <div class="tl-node-top">
            <span class="tl-node-index">{{ index + 1 }}</span>
            <code class="tl-node-id">{{ node.id }}</code>
          </div>
          <div class="tl-node-zh">{{ node.zh }}</div>
          <div class="tl-node-desc">{{ node.desc }}</div>
          <span
            v-if="node.id === 'evaluate_itinerary' && activeNode === node.id"
            class="tl-node-round"
          >
            第 {{ evaluateVisits }} 次评估
          </span>
        </div>
      </div>
      <div class="tl-graph-note">
        条件边：<code>evaluate_itinerary</code> 发现「超预算或未达标」且 <code>revisions &lt; 1</code> →
        <code>revise_itinerary</code> → 回到 <code>evaluate_itinerary</code>；自动修订最多 1 次，运行时
        <code>maxSteps: 12</code> 兜底。
      </div>
      <div class="tl-narration">
        <strong>{{ currentStep.title }}</strong>
        <span>{{ currentStep.detail }}</span>
      </div>
    </div>

    <div class="tl-main">
      <div class="tl-left">
        <!-- 尚未生成初稿时展示 gather_context 的工具与天气 -->
        <div v-if="!visibleItinerary" class="tl-placeholder">
          <div class="tl-placeholder-title">gather_context 正在并行获取事实数据…</div>
          <div class="tl-tool-chips">
            <span v-for="tool in currentStep.toolNames ?? []" :key="tool" class="tl-tool-chip">
              {{ tool }}
            </span>
          </div>
          <div v-if="currentStep.weather" class="tl-weather-strip">
            <div v-for="day in currentStep.weather" :key="day.date" class="tl-weather-item">
              <span class="tl-weather-icon">{{ weatherIcon(day) }}</span>
              <span>{{ day.date.slice(5) }} · {{ day.condition }}</span>
              <span class="tl-weather-temp">{{ day.minTempC }}~{{ day.maxTempC }}℃</span>
            </div>
          </div>
          <div class="tl-placeholder-hint">
            点击「下一步」或「自动播放」进入 draft_itinerary，查看按天分栏行程卡片、预算进度条与四维奖励仪表盘。
          </div>
        </div>

        <template v-else>
          <!-- 预算进度条 -->
          <div class="tl-card tl-budget-card">
            <div class="tl-card-head">
              <div>
                <div class="tl-card-title">预算进度与花费拆分</div>
                <div class="tl-card-sub">
                  {{ selectedCity }} · {{ visibleItinerary.days }} 天 · {{
                    visibleItinerary.revision ? `修订稿 v${visibleItinerary.revision}` : '初稿'
                  }}
                  · 预算 ¥{{ budget }}
                </div>
              </div>
              <span class="tl-status-badge" :class="budgetSummary?.over ? 'danger' : 'observe'">
                {{ budgetSummary?.over ? '超出预算' : '预算合规' }}
              </span>
            </div>
            <div v-if="budgetSummary" class="tl-budget-bar-row">
              <div class="tl-budget-track">
                <div
                  class="tl-budget-fill"
                  :class="budgetSummary.over ? 'over' : 'ok'"
                  :style="{ width: `${budgetSummary.pct}%` }"
                />
              </div>
              <div class="tl-budget-meta">
                <span>
                  总花费 <strong>{{ formatCost(budgetSummary.total) }}</strong> / 预算
                  <strong>{{ formatCost(budgetSummary.cap) }}</strong>
                </span>
                <span :class="budgetSummary.over ? 'tl-over-text' : 'tl-ok-text'">
                  {{
                    budgetSummary.over
                      ? `超出 ${formatCost(budgetSummary.delta)}`
                      : `剩余 ${formatCost(-budgetSummary.delta)}`
                  }}
                </span>
              </div>
            </div>
            <div v-if="visibleItinerary.costBreakdown" class="tl-breakdown">
              <div class="tl-breakdown-item">
                <span>住宿</span>
                <strong>{{ formatCost(visibleItinerary.costBreakdown.hotel) }}</strong>
                <small>max(0, days - 1) 晚</small>
              </div>
              <div class="tl-breakdown-item">
                <span>门票</span>
                <strong>{{ formatCost(visibleItinerary.costBreakdown.tickets) }}</strong>
                <small>按人数 × 景点票价</small>
              </div>
              <div class="tl-breakdown-item">
                <span>餐饮</span>
                <strong>{{ formatCost(visibleItinerary.costBreakdown.meals) }}</strong>
                <small>{{ TRAVEL_MEAL_COST_PER_DAY }} 元/人/天</small>
              </div>
              <div class="tl-breakdown-item">
                <span>市内交通</span>
                <strong>{{ formatCost(visibleItinerary.costBreakdown.localTransport) }}</strong>
                <small>{{ TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY }} 元/人/天</small>
              </div>
            </div>
            <div v-if="visibleItinerary.hotel" class="tl-hotel">
              <span class="tl-hotel-label">当前住宿</span>
              <strong>{{ visibleItinerary.hotel.name }}</strong>
              <span class="tl-tier" :class="`tier-${visibleItinerary.hotel.tier}`">
                {{ tierLabel(visibleItinerary.hotel.tier) }}档
              </span>
              <span class="tl-hotel-meta">
                {{ visibleItinerary.hotel.pricePerNight }} 元/晚 · 评分
                {{ visibleItinerary.hotel.rating.toFixed(1) }} · 距市中心
                {{ visibleItinerary.hotel.distanceToCenterKm }} km
              </span>
            </div>
          </div>

          <!-- 按天分栏行程卡片 -->
          <div class="tl-days-head">
            <div class="tl-card-title">按天行程卡片</div>
            <div class="tl-card-sub">
              天气图标 · 室内/室外徽章 · 雨天提示；标签高亮表示命中当前偏好
            </div>
          </div>
          <div class="tl-days">
            <div
              v-for="day in visibleItinerary.dailyPlans"
              :key="`${day.day}-${day.date ?? ''}`"
              class="tl-day-card"
              :class="{ rainy: day.weather?.isRainy }"
            >
              <div class="tl-day-head">
                <div>
                  <div class="tl-day-title">
                    Day {{ day.day }}
                    <span class="tl-day-date">{{ day.date?.slice(5) }}</span>
                  </div>
                  <div v-if="day.weather" class="tl-day-weather">
                    <span class="tl-weather-icon">{{ weatherIcon(day.weather) }}</span>
                    <span>{{ day.weather.condition }}</span>
                    <span class="tl-weather-temp">
                      {{ day.weather.minTempC }}~{{ day.weather.maxTempC }}℃
                    </span>
                    <span v-if="day.weather.precipitationProbability !== undefined" class="tl-precip">
                      降水 {{ day.weather.precipitationProbability }}%
                    </span>
                  </div>
                </div>
                <span
                  v-if="day.weather"
                  class="tl-weather-badge"
                  :class="day.weather.isRainy ? 'rain' : 'dry'"
                >
                  {{ day.weather.isRainy ? '雨天' : '户外友好' }}
                </span>
              </div>

              <div class="tl-activities">
                <div v-for="activity in day.activities" :key="`${day.day}-${activity.poiId}`" class="tl-act">
                  <div class="tl-act-top">
                    <span class="tl-slot">{{ TIME_LABELS[activity.timeSlot] }}</span>
                    <strong class="tl-act-name">{{ activity.name }}</strong>
                  </div>
                  <div class="tl-act-badges">
                    <span class="tl-io-badge" :class="activity.indoor ? 'indoor' : 'outdoor'">
                      {{ activity.indoor ? '室内' : '室外' }}
                    </span>
                    <span class="tl-ticket">
                      {{ activity.ticketPrice > 0 ? `门票 ¥${activity.ticketPrice}` : '免费' }}
                    </span>
                    <span class="tl-duration">{{ activity.durationMinutes }} 分钟</span>
                  </div>
                  <div v-if="activity.reason" class="tl-act-reason">{{ activity.reason }}</div>
                  <div class="tl-act-tags">
                    <span
                      v-for="tag in activity.tags"
                      :key="tag"
                      class="tl-tag"
                      :class="{ matched: preferences.includes(tag) }"
                      :title="`标签：${tag}`"
                    >
                      {{ tag }}
                    </span>
                  </div>
                </div>
              </div>

              <div v-if="day.rainTip" class="tl-rain-tip">
                <span class="tl-rain-icon">☔</span>
                <span>{{ day.rainTip }}</span>
              </div>

              <div v-if="day.estimatedCost !== undefined" class="tl-day-cost">
                当日估算 <strong>{{ formatCost(day.estimatedCost) }}</strong>
                <span>（门票 + 餐饮 + 市内交通）</span>
              </div>
            </div>
          </div>

          <!-- 修订记录与提示 -->
          <div v-if="currentStep.revision" class="tl-card tl-revision-card">
            <div class="tl-card-head">
              <div>
                <div class="tl-card-title">revise_itinerary · 自动修订记录</div>
                <div class="tl-card-sub">{{ currentStep.revision.reason }}</div>
              </div>
              <span class="tl-status-badge final">revision {{ visibleItinerary.revision ?? 1 }}</span>
            </div>
            <ol class="tl-revision-list">
              <li v-for="change in currentStep.revision.changes" :key="change">{{ change }}</li>
            </ol>
          </div>

          <div v-if="visibleItinerary.tips?.length" class="tl-card tl-tips-card">
            <div class="tl-card-title">规划提示（tips）</div>
            <ul class="tl-tips-list">
              <li v-for="tip in visibleItinerary.tips" :key="tip">{{ tip }}</li>
            </ul>
          </div>
        </template>
      </div>

      <!-- 右侧：四维奖励仪表盘 -->
      <div class="tl-right">
        <div class="tl-card tl-eval-card">
          <div class="tl-card-head">
            <div>
              <div class="tl-card-title">四维可验证奖励仪表盘</div>
              <div class="tl-card-sub">
                TRAVEL_PASS_THRESHOLD = {{ TRAVEL_PASS_THRESHOLD }}
                <span v-if="currentStep.staleEvaluation">· 修订前评估（即将复评）</span>
              </div>
            </div>
            <span
              v-if="visibleEval"
              class="tl-status-badge"
              :class="visibleEval.passed ? 'observe' : 'danger'"
            >
              {{ visibleEval.passed ? 'PASS 达标' : 'FAIL 未达标' }}
            </span>
          </div>

          <div v-if="!visibleEval" class="tl-empty-panel">
            evaluate_itinerary 尚未运行；点击「下一步」或「自动播放」查看四维加权得分、逐项理由与预算合规结果。
          </div>

          <template v-else>
            <div class="tl-gauge-row">
              <div
                class="tl-gauge"
                :class="visibleEval.passed ? 'pass' : 'fail'"
                :style="{ '--tl-pct': `${(visibleEval.totalScore * 100).toFixed(1)}%` }"
                role="img"
                :aria-label="`加权总分 ${visibleEval.totalScore.toFixed(3)}`"
              >
                <div class="tl-gauge-center">
                  <strong>{{ visibleEval.totalScore.toFixed(3) }}</strong>
                  <span>加权总分</span>
                </div>
              </div>
              <div class="tl-gauge-side">
                <div class="tl-verdict-line">
                  <span class="tl-kv-label">预算合规</span>
                  <span :class="visibleEval.budgetCompliant ? 'tl-ok-text' : 'tl-over-text'">
                    {{ visibleEval.budgetCompliant ? 'budgetCompliant = true' : 'budgetCompliant = false' }}
                  </span>
                </div>
                <div class="tl-verdict-line">
                  <span class="tl-kv-label">判定阈值</span>
                  <span class="tl-mono">{{ TRAVEL_PASS_THRESHOLD }}</span>
                </div>
                <div class="tl-verdict-line">
                  <span class="tl-kv-label">自动修订</span>
                  <span class="tl-mono">
                    {{ visibleItinerary?.revision ? `第 ${visibleItinerary.revision} 次修订` : '未触发（revisions = 0）' }}
                  </span>
                </div>
              </div>
            </div>

            <div class="tl-eval-rows">
              <div
                v-for="item in visibleEval.breakdowns"
                :key="item.dimension"
                class="tl-eval-row"
              >
                <div class="tl-eval-top">
                  <span class="tl-eval-name">
                    <strong>{{ item.label }}</strong>
                    <code>{{ item.dimension }}</code>
                    <span class="tl-weight">权重 {{ item.weight }}</span>
                  </span>
                  <span class="tl-eval-score">{{ item.score.toFixed(2) }}</span>
                </div>
                <div class="tl-eval-track">
                  <div class="tl-eval-fill" :style="{ width: `${item.score * 100}%` }" />
                </div>
                <div class="tl-eval-reason">{{ item.reason }}</div>
              </div>
            </div>
          </template>
        </div>

        <div class="tl-card tl-const-card">
          <div class="tl-card-title">对账常量（与 TS 源码一致）</div>
          <div class="tl-const-grid">
            <div class="tl-const-item">
              <span>budget_compliance</span>
              <strong>0.35</strong>
            </div>
            <div class="tl-const-item">
              <span>days_coverage</span>
              <strong>0.25</strong>
            </div>
            <div class="tl-const-item">
              <span>preference_match</span>
              <strong>0.25</strong>
            </div>
            <div class="tl-const-item">
              <span>weather_adaptation</span>
              <strong>0.15</strong>
            </div>
            <div class="tl-const-item">
              <span>TRAVEL_PASS_THRESHOLD</span>
              <strong>{{ TRAVEL_PASS_THRESHOLD }}</strong>
            </div>
            <div class="tl-const-item">
              <span>餐饮 / 市内交通</span>
              <strong>{{ TRAVEL_MEAL_COST_PER_DAY }} / {{ TRAVEL_LOCAL_TRANSPORT_COST_PER_DAY }} 元</strong>
            </div>
          </div>
          <div class="tl-const-foot">
            数据源：cities.ts（{{ CITY_DATA[selectedCity].pois.length }} 个景点 ·
            {{ CITY_DATA[selectedCity].hotels.length }} 家酒店 · 3 天兜底天气周期延展）；评估器：
            travel-eval.ts 同口径纯函数实现。
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tl-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
  min-width: 0;
}
.tl-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 12px;
}
.tl-head-main {
  flex: 1 1 340px;
  min-width: 0;
}
.tl-title {
  font-size: 15.5px;
  font-weight: 700;
  line-height: 1.4;
}
.tl-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tl-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tl-preset {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 7px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  cursor: pointer;
  text-align: left;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.tl-preset:hover {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.tl-preset-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--sh-action);
}
.tl-preset-hint {
  font-size: 11px;
  color: var(--vp-c-text-2);
  line-height: 1.4;
}
.tl-config {
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
}
.tl-config-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 14px;
}
.tl-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.tl-field-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.tl-money {
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-1);
  font-size: 12.5px;
}
.tl-pills,
.tl-prefs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tl-pill,
.tl-pref {
  padding: 4px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease),
    color 0.18s var(--sh-ease);
}
.tl-pill:hover,
.tl-pref:hover {
  border-color: var(--sh-border-strong);
}
.tl-pill.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 700;
}
.tl-pref.active {
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
  color: var(--sh-observe);
  font-weight: 600;
}
.tl-field-budget {
  flex: 1 1 240px;
  min-width: 200px;
}
.tl-range {
  width: 100%;
  accent-color: var(--sh-action);
  cursor: pointer;
}
.tl-pref-row {
  align-items: center;
  gap: 8px 12px;
}
.tl-city-desc {
  flex: 1 1 240px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.tl-graph {
  padding: 16px;
  border-radius: var(--sh-radius-lg);
  border: 1px solid rgba(56, 189, 248, 0.34);
  background:
    radial-gradient(circle at 15% 20%, rgba(56, 189, 248, 0.16), transparent 45%),
    radial-gradient(circle at 86% 80%, rgba(245, 158, 11, 0.14), transparent 46%),
    linear-gradient(rgba(56, 189, 248, 0.055) 1px, transparent 1px),
    linear-gradient(90deg, rgba(56, 189, 248, 0.055) 1px, transparent 1px),
    linear-gradient(155deg, #071225 0%, #0d1f3d 55%, #071326 100%);
  background-size: auto, auto, 22px 22px, 22px 22px, auto;
  box-shadow:
    inset 0 1px 0 rgba(125, 211, 252, 0.14),
    0 12px 28px rgba(2, 6, 23, 0.3);
  color: #f1f5f9;
  margin-bottom: 14px;
  min-width: 0;
}
.tl-graph-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.tl-graph-title {
  font-size: 13.5px;
  font-weight: 700;
  color: #f8fafc;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.tl-step-count {
  font-size: 11.5px;
  font-weight: 500;
  color: #94a3b8;
}
.tl-step-count code {
  font-family: var(--vp-font-family-mono);
  color: var(--sh-action);
  background: var(--sh-action-bg);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 11px;
}
.tl-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tl-btn {
  padding: 5px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
}
.tl-btn:hover:not(:disabled) {
  border-color: var(--sh-border-strong);
}
.tl-btn.primary {
  border-color: #38bdf8;
  background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%);
  color: #ffffff;
  font-weight: 700;
  box-shadow: 0 3px 12px rgba(37, 99, 235, 0.35);
}
.tl-graph .tl-btn:not(.primary) {
  background: rgba(15, 23, 42, 0.72);
  border-color: rgba(148, 163, 184, 0.34);
  color: #e2e8f0;
}
.tl-graph .tl-btn:not(.primary):hover:not(:disabled) {
  border-color: rgba(56, 189, 248, 0.7);
  color: #ffffff;
}
.tl-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.tl-flow {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.tl-node {
  position: relative;
  padding: 11px 11px 10px;
  border-radius: 11px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(11, 24, 46, 0.78);
  backdrop-filter: blur(8px);
  color: #e2e8f0;
  min-width: 0;
  cursor: pointer;
  transition:
    border-color 0.22s var(--sh-ease),
    background 0.22s var(--sh-ease),
    box-shadow 0.22s var(--sh-ease),
    transform 0.22s var(--sh-ease);
}
.tl-node:hover {
  border-color: rgba(56, 189, 248, 0.65);
  transform: translateY(-2px);
}
.tl-node.visited {
  border-color: rgba(52, 211, 153, 0.62);
  box-shadow: inset 0 0 18px rgba(52, 211, 153, 0.08);
}
.tl-node.active {
  border-color: #38bdf8;
  background: rgba(14, 165, 233, 0.18);
  box-shadow:
    0 0 0 1px rgba(56, 189, 248, 0.45),
    0 0 22px rgba(56, 189, 248, 0.34);
  transform: translateY(-3px);
}
.tl-node.revise.active {
  border-color: #fbbf24;
  background: rgba(245, 158, 11, 0.18);
  box-shadow:
    0 0 0 1px rgba(251, 191, 36, 0.5),
    0 0 22px rgba(245, 158, 11, 0.36);
}
.tl-node.muted {
  opacity: 0.48;
}
.tl-node-top {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
  min-width: 0;
}
.tl-node-index {
  flex: none;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: rgba(56, 189, 248, 0.18);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #bae6fd;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
}
.tl-node-id {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  letter-spacing: -0.02em;
  color: #7dd3fc;
  white-space: nowrap;
  line-height: 1.3;
}
.tl-node.revise .tl-node-id {
  color: #fcd34d;
}
.tl-node-zh {
  font-size: 13px;
  font-weight: 700;
  color: #f8fafc;
}
.tl-node-desc {
  margin-top: 2px;
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.4;
}
.tl-node-round {
  display: inline-block;
  margin-top: 5px;
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 99px;
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 600;
}
.tl-graph-note {
  margin-top: 10px;
  font-size: 11.5px;
  line-height: 1.55;
  color: #94a3b8;
  word-break: break-word;
}
.tl-graph-note code,
.tl-narration code {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: #bae6fd;
  background: rgba(56, 189, 248, 0.14);
  padding: 1px 5px;
  border-radius: 4px;
}
.tl-narration {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-top: 9px;
  padding: 9px 12px;
  border-radius: 9px;
  border: 1px solid rgba(56, 189, 248, 0.32);
  border-left: 3px solid #38bdf8;
  background: rgba(9, 21, 42, 0.85);
  color: #e2e8f0;
  font-size: 12px;
  line-height: 1.55;
}
.tl-narration strong {
  font-weight: 700;
  color: #f8fafc;
}
.tl-narration span {
  color: #cbd5e1;
  word-break: break-word;
}
.tl-main {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(270px, 0.9fr);
  gap: 14px;
  align-items: start;
}
.tl-left,
.tl-right {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.tl-card {
  padding: 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.tl-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 9px;
}
.tl-card-title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}
.tl-card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tl-status-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 99px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid transparent;
}
.tl-status-badge.observe {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.tl-status-badge.danger {
  color: var(--sh-danger);
  background: var(--sh-danger-bg);
  border-color: var(--sh-danger);
}
.tl-status-badge.final {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.tl-placeholder {
  padding: 14px;
  border-radius: var(--sh-radius);
  border: 1px dashed var(--sh-border-strong);
  background: var(--vp-c-bg-soft);
}
.tl-placeholder-title {
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 8px;
}
.tl-tool-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.tl-tool-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--sh-action-bg);
  color: var(--sh-action);
  border: 1px solid var(--sh-action);
}
.tl-weather-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.tl-weather-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  font-size: 11.5px;
}
.tl-weather-temp {
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
}
.tl-placeholder-hint {
  font-size: 12px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}
.tl-budget-bar-row {
  margin-bottom: 10px;
}
.tl-budget-track {
  height: 10px;
  border-radius: 99px;
  background: var(--sh-surface-3);
  overflow: hidden;
  border: 1px solid var(--sh-border);
}
.tl-budget-fill {
  height: 100%;
  border-radius: 99px;
  transition: width 0.35s var(--sh-ease);
}
.tl-budget-fill.ok {
  background: var(--sh-observe);
}
.tl-budget-fill.over {
  background: var(--sh-danger);
}
.tl-budget-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.tl-budget-meta strong {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
}
.tl-over-text {
  color: var(--sh-danger);
  font-weight: 700;
}
.tl-ok-text {
  color: var(--sh-observe);
  font-weight: 700;
}
.tl-breakdown {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
  gap: 6px;
  margin-bottom: 9px;
}
.tl-breakdown-item {
  padding: 6px 8px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11.5px;
  color: var(--vp-c-text-2);
  min-width: 0;
}
.tl-breakdown-item strong {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
}
.tl-breakdown-item small {
  font-size: 10.5px;
  line-height: 1.35;
  color: var(--vp-c-text-2);
}
.tl-hotel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  padding: 7px 9px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  font-size: 12px;
}
.tl-hotel-label {
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.tl-hotel-meta {
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.tl-tier {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
}
.tl-tier.tier-budget {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.tl-tier.tier-standard {
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
}
.tl-tier.tier-premium {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.tl-days-head {
  padding: 2px 2px 0;
}
.tl-days {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(205px, 1fr));
  gap: 10px;
}
.tl-day-card {
  padding: 11px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.tl-day-card.rainy {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.tl-day-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 6px;
}
.tl-day-title {
  font-size: 13px;
  font-weight: 700;
}
.tl-day-date {
  margin-left: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 500;
  color: var(--vp-c-text-2);
}
.tl-day-weather {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.tl-weather-icon {
  font-size: 14px;
  line-height: 1;
}
.tl-precip {
  font-size: 10.5px;
  color: var(--sh-action);
}
.tl-weather-badge {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  white-space: nowrap;
}
.tl-weather-badge.rain {
  color: var(--sh-action);
  background: var(--sh-surface);
  border: 1px solid var(--sh-action);
}
.tl-weather-badge.dry {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border: 1px solid var(--sh-observe);
}
.tl-activities {
  display: grid;
  gap: 7px;
}
.tl-act {
  padding: 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.tl-act-top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  font-size: 12.5px;
}
.tl-slot {
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.tl-act-name {
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}
.tl-act-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--vp-c-text-2);
}
.tl-io-badge {
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid transparent;
  font-size: 10.5px;
}
.tl-io-badge.indoor {
  color: var(--sh-thought);
  background: var(--sh-thought-bg);
  border-color: var(--sh-thought);
}
.tl-io-badge.outdoor {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.tl-ticket {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
}
.tl-duration {
  font-size: 10.5px;
}
.tl-act-reason {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}
.tl-act-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}
.tl-tag {
  font-size: 10px;
  line-height: 1.4;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-mono);
}
.tl-tag.matched {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
  font-weight: 700;
}
.tl-rain-tip {
  display: flex;
  gap: 5px;
  padding: 6px 8px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-action);
  background: var(--sh-surface);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--vp-c-text-1);
}
.tl-rain-icon {
  flex: none;
}
.tl-day-cost {
  font-size: 11.5px;
  color: var(--vp-c-text-2);
  border-top: 1px dashed var(--sh-border);
  padding-top: 6px;
  margin-top: auto;
}
.tl-day-cost strong {
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
}
.tl-revision-list,
.tl-tips-list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tl-revision-list li + li,
.tl-tips-list li + li {
  margin-top: 3px;
}
.tl-tips-list {
  margin-top: 6px;
}
.tl-empty-panel {
  padding: 14px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-border-strong);
  font-size: 12px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.tl-gauge-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.tl-gauge {
  --tl-ring: #38bdf8;
  flex: none;
  width: 116px;
  height: 116px;
  border-radius: 50%;
  background: conic-gradient(var(--tl-ring) var(--tl-pct), rgba(148, 163, 184, 0.2) 0);
  box-shadow: 0 0 22px rgba(52, 211, 153, 0.25);
  display: grid;
  place-items: center;
  position: relative;
}
.tl-gauge.pass {
  --tl-ring: #10b981;
  box-shadow: 0 0 24px rgba(16, 185, 129, 0.28);
}
.tl-gauge.fail {
  --tl-ring: #f43f5e;
  box-shadow: 0 0 24px rgba(244, 63, 94, 0.28);
}
.tl-gauge::before {
  content: '';
  position: absolute;
  inset: 10px;
  border-radius: 50%;
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
}
.tl-gauge-center {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  z-index: 1;
}
.tl-gauge-center strong {
  font-family: var(--vp-font-family-mono);
  font-size: 22px;
  line-height: 1.1;
  font-weight: 800;
}
.tl-gauge-center span {
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.tl-gauge-side {
  flex: 1 1 150px;
  display: grid;
  gap: 5px;
  min-width: 0;
}
.tl-verdict-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 8px;
  font-size: 11.5px;
  line-height: 1.45;
}
.tl-kv-label {
  color: var(--vp-c-text-2);
}
.tl-mono {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.tl-eval-rows {
  display: grid;
  gap: 8px;
}
.tl-eval-row {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
}
.tl-eval-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 4px 8px;
  margin-bottom: 5px;
}
.tl-eval-name {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  font-size: 12px;
  min-width: 0;
}
.tl-eval-name code {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.tl-weight {
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.tl-eval-score {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 800;
}
.tl-eval-track {
  height: 6px;
  border-radius: 99px;
  background: var(--sh-surface-3);
  border: 1px solid var(--sh-border);
  overflow: hidden;
}
.tl-eval-fill {
  height: 100%;
  border-radius: 99px;
  background: var(--sh-action);
  transition: width 0.3s var(--sh-ease);
}
.tl-eval-reason {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.tl-const-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 6px;
  margin-top: 8px;
}
.tl-const-item {
  padding: 5px 7px;
  border-radius: var(--sh-radius-sm);
  background: var(--sh-surface);
  border: 1px solid var(--sh-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.tl-const-item span {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.tl-const-item strong {
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  color: var(--vp-c-text-1);
}
.tl-const-foot {
  margin-top: 8px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
@media (max-width: 860px) {
  .tl-main {
    grid-template-columns: minmax(0, 1fr);
  }
  .tl-flow {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .tl-wrap {
    padding: 12px;
  }
  .tl-graph {
    padding: 10px;
  }
  .tl-day-card {
    padding: 10px;
  }
}
</style>
