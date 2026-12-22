import type {
  TravelEvalResult,
  TravelItinerary,
  TravelPreference,
  TravelRequest,
  TravelRewardBreakdown,
  TravelRewardDimension,
} from '../types.js';

/**
 * 4 个可验证奖励维度的权重（总和 = 1）。
 * 与前端 TravelLab.vue 的评分条共用同一份常量，避免两处各写一套数字。
 */
export const TRAVEL_REWARD_WEIGHTS = {
  budget_compliance: 0.35,
  days_coverage: 0.25,
  preference_match: 0.25,
  weather_adaptation: 0.15,
} as const satisfies Record<TravelRewardDimension, number>;

/** 总分达到该阈值视为「达标」；超预算仍由独立维度与路由判断 */
export const TRAVEL_PASS_THRESHOLD = 0.7;

const DIMENSION_LABELS: Record<TravelRewardDimension, string> = {
  budget_compliance: '预算合规',
  days_coverage: '日程覆盖',
  preference_match: '偏好匹配',
  weather_adaptation: '雨天适配',
};

const BUDGET_OVER_TOLERANCE = 0.15;
const RAIN_REMINDER_SCORE = 0.8;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function formatMoney(value: number): string {
  return Number.isFinite(value) ? `¥${Math.round(value * 100) / 100}` : '无效金额';
}

function evaluateBudgetCompliance(
  request: TravelRequest,
  itinerary: TravelItinerary
): { score: number; reason: string; budgetCompliant: boolean } {
  const totalCost = itinerary.totalCost;
  const budget = request.budget;
  if (!Number.isFinite(totalCost)) {
    return { score: 0, reason: '行程总花费不是有效数值', budgetCompliant: false };
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    if (totalCost <= 0) {
      return { score: 1, reason: '预算未设置正数上限，且行程无额外花费', budgetCompliant: true };
    }
    return {
      score: 0,
      reason: `预算无效或为 0，但行程总花费为 ${formatMoney(totalCost)}`,
      budgetCompliant: false,
    };
  }
  if (totalCost <= budget) {
    return {
      score: 1,
      reason: `总花费 ${formatMoney(totalCost)} 未超出预算 ${formatMoney(budget)}`,
      budgetCompliant: true,
    };
  }

  const overRatio = (totalCost - budget) / budget;
  if (overRatio > BUDGET_OVER_TOLERANCE) {
    return {
      score: 0,
      reason:
        `总花费 ${formatMoney(totalCost)} 超出预算 ${formatMoney(budget)} 达 ` +
        `${(overRatio * 100).toFixed(1)}%，超过 15% 容差上限，预算项归零`,
      budgetCompliant: false,
    };
  }
  const score = clamp01(1 - overRatio / BUDGET_OVER_TOLERANCE);
  return {
    score,
    reason:
      `总花费 ${formatMoney(totalCost)} 超出预算 ${formatMoney(budget)} ` +
      `${(overRatio * 100).toFixed(1)}%（≤15% 容差内），按比例扣分`,
    budgetCompliant: false,
  };
}

function evaluateDaysCoverage(
  request: TravelRequest,
  itinerary: TravelItinerary
): { score: number; reason: string } {
  if (!Number.isFinite(request.days) || request.days <= 0) {
    return { score: 0, reason: `请求天数无效（${request.days}）` };
  }
  const plans = itinerary.dailyPlans;
  if (plans.length !== request.days) {
    return {
      score: 0,
      reason: `行程包含 ${plans.length} 天，与请求的 ${request.days} 天严格不一致`,
    };
  }
  const activeDays = plans.filter((day) => day.activities.length >= 2).length;
  const score = activeDays / request.days;
  return {
    score,
    reason:
      activeDays === request.days
        ? `天数严格等于 ${request.days} 天，且每天至少 2 个活动`
        : `天数一致，但仅 ${activeDays}/${request.days} 天满足每天至少 2 个活动`,
  };
}

function matchedPreferenceTags(
  tags: TravelPreference[],
  preferences: string[]
): string[] {
  const wanted = new Set(preferences.map((item) => item.toLowerCase()));
  const hits: string[] = [];
  for (const tag of tags) {
    if (wanted.has(tag.toLowerCase()) && !hits.includes(tag)) hits.push(tag);
  }
  return hits;
}

function evaluatePreferenceMatch(
  request: TravelRequest,
  itinerary: TravelItinerary
): { score: number; reason: string } {
  const preferences = request.preferences ?? [];
  if (preferences.length === 0) {
    return { score: 1, reason: '未指定偏好标签，按满分处理' };
  }
  const activities = itinerary.dailyPlans.flatMap((day) => day.activities);
  if (activities.length === 0) {
    return { score: 0, reason: '行程中没有任何活动，无法命中偏好标签' };
  }
  const matched = activities.filter(
    (activity) => matchedPreferenceTags(activity.tags, preferences).length > 0
  );
  const score = matched.length / activities.length;
  return {
    score,
    reason: `安排的 ${activities.length} 个活动中有 ${matched.length} 个命中用户偏好标签`,
  };
}

function evaluateWeatherAdaptation(itinerary: TravelItinerary): {
  score: number;
  reason: string;
} {
  const rainyDays = itinerary.dailyPlans.filter((day) => day.weather?.isRainy);
  if (rainyDays.length === 0) {
    return { score: 1, reason: '行程期间无雨天，无需雨天室内调度' };
  }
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
  return {
    score: clamp01(scoreSum / rainyDays.length),
    reason: details.join('；'),
  };
}

/**
 * 评估一份旅行行程的 4 个可验证奖励维度，返回加权总分（0 ~ 1）与逐项明细。
 * 纯函数、无副作用，供状态图节点与离线测试直接复用。
 */
export function evaluateTravelItinerary(
  request: TravelRequest,
  itinerary: TravelItinerary
): TravelEvalResult {
  const budget = evaluateBudgetCompliance(request, itinerary);
  const days = evaluateDaysCoverage(request, itinerary);
  const preference = evaluatePreferenceMatch(request, itinerary);
  const weather = evaluateWeatherAdaptation(itinerary);

  const breakdowns: TravelRewardBreakdown[] = [
    {
      dimension: 'budget_compliance',
      label: DIMENSION_LABELS.budget_compliance,
      weight: TRAVEL_REWARD_WEIGHTS.budget_compliance,
      score: clamp01(budget.score),
      reason: budget.reason,
    },
    {
      dimension: 'days_coverage',
      label: DIMENSION_LABELS.days_coverage,
      weight: TRAVEL_REWARD_WEIGHTS.days_coverage,
      score: clamp01(days.score),
      reason: days.reason,
    },
    {
      dimension: 'preference_match',
      label: DIMENSION_LABELS.preference_match,
      weight: TRAVEL_REWARD_WEIGHTS.preference_match,
      score: clamp01(preference.score),
      reason: preference.reason,
    },
    {
      dimension: 'weather_adaptation',
      label: DIMENSION_LABELS.weather_adaptation,
      weight: TRAVEL_REWARD_WEIGHTS.weather_adaptation,
      score: clamp01(weather.score),
      reason: weather.reason,
    },
  ];

  const totalScore = clamp01(
    breakdowns.reduce((sum, item) => sum + item.score * item.weight, 0)
  );
  const passed = totalScore >= TRAVEL_PASS_THRESHOLD;

  return {
    totalScore,
    passed,
    budgetCompliant: budget.budgetCompliant,
    breakdowns,
    summary:
      `加权总分 ${totalScore.toFixed(4)}（${passed ? '达标' : '未达标'}）；` +
      breakdowns
        .map((item) => `${item.label} ${item.score.toFixed(2)}×${item.weight}`)
        .join(' + '),
  };
}
