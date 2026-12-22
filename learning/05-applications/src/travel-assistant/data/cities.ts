import type { HotelOption, PoiItem, WeatherDay } from '../../types.js';

/**
 * 内置精选城市数据（成都 / 北京 / 京都）。
 *
 * 设计取舍：离线模式必须零网络、结果确定可复现，所以每个城市都内置：
 * - 坐标（供 live 模式直接调用 Open-Meteo，无需额外地理编码）；
 * - 至少 6 个景点，含 indoor / outdoor、门票估算、建议时长与偏好标签；
 * - 至少 3 个档次的酒店（budget / standard / premium）；
 * - 3 天离线兜底天气（其中成都与京都各含一个雨天，便于演示雨天室内优先策略）。
 * 价格为教学用估算值，单位统一为元。
 */

export const SUPPORTED_CITIES = ['成都', '北京', '京都'] as const;
export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export interface CityData {
  name: SupportedCity;
  aliases: string[];
  lat: number;
  lon: number;
  description: string;
  pois: PoiItem[];
  hotels: HotelOption[];
  fallbackWeather: WeatherDay[];
}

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
    lat: 30.6634,
    lon: 104.0596,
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
    lat: 30.6572,
    lon: 104.0631,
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
    lat: 30.7326,
    lon: 104.1456,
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
    lat: 30.6461,
    lon: 104.0489,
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
    lat: 30.6457,
    lon: 104.0495,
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
    lat: 30.6814,
    lon: 104.0118,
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
    lat: 30.6555,
    lon: 104.0567,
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
    lat: 30.6582,
    lon: 104.0648,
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
    lat: 30.6757,
    lon: 104.1336,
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
    lat: 39.9163,
    lon: 116.3972,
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
    lat: 39.8822,
    lon: 116.4066,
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
    lat: 39.9999,
    lon: 116.2755,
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
    lat: 40.3597,
    lon: 116.0204,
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
    lat: 39.9054,
    lon: 116.4012,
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
    lat: 39.8855,
    lon: 116.3907,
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
    lat: 39.9842,
    lon: 116.4954,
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
    lat: 39.9366,
    lon: 116.4032,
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
    lat: 39.9062,
    lon: 116.3427,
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
    lat: 40.0058,
    lon: 116.3906,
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
    lat: 34.9949,
    lon: 135.785,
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
    lat: 34.9671,
    lon: 135.7727,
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
    lat: 35.017,
    lon: 135.6713,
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
    lat: 35.0394,
    lon: 135.7292,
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
    lat: 34.9904,
    lon: 135.773,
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
    lat: 35.005,
    lon: 135.7649,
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
    lat: 35.0037,
    lon: 135.7752,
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
    lat: 35.012,
    lon: 135.7596,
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
    lat: 34.9876,
    lon: 135.7612,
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
    lat: 34.9911,
    lon: 135.7489,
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
    lat: 35.0116,
    lon: 135.7681,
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

export const CITY_DATA: Record<SupportedCity, CityData> = {
  成都: {
    name: '成都',
    aliases: ['chengdu', '成都市'],
    lat: 30.5728,
    lon: 104.0668,
    description: '慢节奏美食与三国文化之城，春雨较多，适合博物馆与茶馆搭配。',
    pois: CHENGDU_POIS,
    hotels: CHENGDU_HOTELS,
    fallbackWeather: CHENGDU_WEATHER,
  },
  北京: {
    name: '北京',
    aliases: ['beijing', 'peking', '北京市'],
    lat: 39.9042,
    lon: 116.4074,
    description: '历史建筑与博物馆密集，代表性景点之间距离较远，需预留交通时间。',
    pois: BEIJING_POIS,
    hotels: BEIJING_HOTELS,
    fallbackWeather: BEIJING_WEATHER,
  },
  京都: {
    name: '京都',
    aliases: ['kyoto', '京都市'],
    lat: 35.0116,
    lon: 135.7681,
    description: '古寺、庭园与和风街区密集，适合文化漫步与茶道体验。',
    pois: KYOTO_POIS,
    hotels: KYOTO_HOTELS,
    fallbackWeather: KYOTO_WEATHER,
  },
};

const GENERIC_FALLBACK_WEATHER: WeatherDay[] = [
  {
    date: '2026-05-01',
    condition: '局部多云',
    weatherCode: 2,
    minTempC: 15,
    maxTempC: 23,
    precipitationProbability: 20,
    isRainy: false,
    source: 'fallback',
  },
  {
    date: '2026-05-02',
    condition: '晴',
    weatherCode: 0,
    minTempC: 16,
    maxTempC: 25,
    precipitationProbability: 10,
    isRainy: false,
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

/** 把用户输入的城市名或英文别名归一为内置城市名 */
export function resolveCityName(city: string): SupportedCity | undefined {
  const key = city.trim().toLowerCase();
  if (!key) return undefined;
  for (const name of SUPPORTED_CITIES) {
    if (name.toLowerCase() === key) return name;
    for (const alias of CITY_DATA[name].aliases) {
      if (alias.toLowerCase() === key) return name;
    }
  }
  return undefined;
}

export function getCityData(city: string): CityData | undefined {
  const name = resolveCityName(city);
  return name ? CITY_DATA[name] : undefined;
}

export function listSupportedCities(): SupportedCity[] {
  return [...SUPPORTED_CITIES];
}

function shiftIsoDate(isoDate: string, offsetDays: number): string {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!matched) return isoDate;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

/**
 * 取本地兜底天气：内置城市使用各自的 3 天离线数据；
 * 请求天数超过 3 天时按周期延展日期与天气，保证返回长度严格等于 days。
 */
export function getFallbackWeather(city: string, days: number): WeatherDay[] {
  if (!Number.isFinite(days) || days <= 0) return [];
  const count = Math.floor(days);
  const data = getCityData(city);
  const base = data?.fallbackWeather ?? GENERIC_FALLBACK_WEATHER;
  if (base.length === 0) return [];
  const firstDate = base[0]!.date;
  return Array.from({ length: count }, (_, index) => {
    const template = base[index % base.length]!;
    return {
      ...template,
      date: shiftIsoDate(firstDate, index),
      source: 'fallback',
    };
  });
}
