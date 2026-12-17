import { mean, quantileSorted } from 'simple-statistics';
import { linearRegression } from 'simple-statistics';
import type { PriceHistoryPoint } from '../store.ts';
import type {
  ForecastEngineResult,
  ForecastModelName,
  HorizonForecastResult,
  IntervalModelName,
  IntervalQualityStatus,
} from '../types.ts';

export const MIN_EXPERIMENTAL_FORECAST_BARS = 200;
export const MIN_RECOMMENDED_FORECAST_BARS = 500;
export const EWMA_LAMBDA = 0.94;
const FORECAST_HORIZONS: ReadonlyArray<3 | 7 | 14> = [3, 7, 14];
const NOMINAL_ALPHA = 0.2; // 80% central interval (P10-P90)
const ACI_GAMMA = 0.02;
const RECENCY_DECAY = 0.995;
const EWMA_SPOT_WEIGHT = 0.75;
const EWMA_RATIO_CAP = 1.65;

const MODEL_LABELS: Record<ForecastModelName, string> = {
  RANDOM_WALK: 'Random Walk (Baseline)',
  EXPONENTIAL_SMOOTHING: 'Exponential Smoothing (SES α=0.25)',
  REGULARIZED_TREND_REGRESSION: 'Regularized Trend Regression (Damped)',
};

const INTERVAL_MODEL_LABELS: Record<IntervalModelName, string> = {
  ADAPTIVE_EWMA_CONFORMAL: 'Adaptive EWMA + Conformal (v2)',
  STATIC_EMPIRICAL_CONFORMAL: 'Static Empirical Conformal (v1)',
};

const MODEL_ORDER: ForecastModelName[] = [
  'RANDOM_WALK',
  'EXPONENTIAL_SMOOTHING',
  'REGULARIZED_TREND_REGRESSION',
];

function roundPrice(v: number, refPrice: number): number {
  const dec = refPrice > 0 && refPrice < 1.5 ? 4 : 2;
  return Number(Math.max(0.0001, v).toFixed(dec));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Causal daily log-return EWMA volatility series (RiskMetrics lambda = 0.94).
 * At index t, uses strictly closes[0..t].
 */
export function computeEwmaVolatilitySeries(
  closes: number[],
  lambda: number = EWMA_LAMBDA
): number[] {
  const n = closes.length;
  if (n === 0) return [];
  const logReturns: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev > 0 && curr > 0) {
      const r = Math.log(curr / prev);
      logReturns[i] = clamp(r, -0.35, 0.35);
    }
  }

  const initLen = Math.min(20, Math.max(1, n - 1));
  let initVar = 0;
  for (let i = 1; i <= initLen; i++) {
    initVar += logReturns[i] * logReturns[i];
  }
  initVar = initLen > 0 ? initVar / initLen : 0.015 * 0.015;
  if (!Number.isFinite(initVar) || initVar <= 1e-8) {
    initVar = 0.015 * 0.015;
  }

  const vols: number[] = new Array(n).fill(Math.sqrt(initVar));
  let curVar = initVar;
  for (let i = 1; i < n; i++) {
    curVar = lambda * curVar + (1 - lambda) * (logReturns[i] * logReturns[i]);
    const sigma = clamp(Math.sqrt(Math.max(1e-8, curVar)), 0.001, 0.25);
    vols[i] = sigma;
  }
  vols[0] = clamp(Math.sqrt(initVar), 0.001, 0.25);
  return vols;
}

function weightedQuantile(
  entries: Array<{ val: number; weight: number }>,
  prob: number
): number {
  if (entries.length === 0) return 0;
  const sorted = [...entries].sort((a, b) => a.val - b.val);
  let totalW = 0;
  for (const e of sorted) {
    totalW += e.weight > 0 ? e.weight : 0;
  }
  if (totalW <= 0) {
    return quantileSorted(
      sorted.map((s) => s.val),
      prob
    );
  }
  const target = clamp(prob, 0, 1) * totalW;
  let cum = 0;
  for (let i = 0; i < sorted.length; i++) {
    cum += sorted[i].weight > 0 ? sorted[i].weight : 0;
    if (cum >= target) {
      return sorted[i].val;
    }
  }
  return sorted[sorted.length - 1].val;
}

function computeWinklerIntervalScorePct(
  lowPct: number,
  highPct: number,
  obsPct: number,
  alpha: number = NOMINAL_ALPHA
): number {
  const width = Math.max(0, highPct - lowPct);
  const missLow = obsPct < lowPct ? (2 / alpha) * (lowPct - obsPct) : 0;
  const missHigh = obsPct > highPct ? (2 / alpha) * (obsPct - highPct) : 0;
  return width + missLow + missHigh;
}

function getConformalQuantileProbs(sampleSize: number): { lowP: number; highP: number } {
  const pad = Math.min(0.035, 0.015 + 1.2 / Math.max(25, sampleSize));
  return {
    lowP: Number(Math.max(0.05, 0.1 - pad).toFixed(4)),
    highP: Number(Math.min(0.95, 0.9 + pad).toFixed(4)),
  };
}

export function predictSingleModel(
  model: ForecastModelName,
  windowPrices: number[],
  horizon: number
): number {
  const lastPrice = windowPrices[windowPrices.length - 1];
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return 0;

  if (model === 'RANDOM_WALK') {
    return lastPrice;
  }

  if (model === 'EXPONENTIAL_SMOOTHING') {
    const slice = windowPrices.slice(-Math.min(60, windowPrices.length));
    const alpha = 0.25;
    let level = slice[0];
    for (let i = 1; i < slice.length; i++) {
      level = alpha * slice[i] + (1 - alpha) * level;
    }
    const weightLevel = Math.min(0.85, 0.5 + horizon * 0.025);
    return level * weightLevel + lastPrice * (1 - weightLevel);
  }

  const lookback = windowPrices.slice(-Math.min(45, windowPrices.length));
  if (lookback.length < 15) return lastPrice;

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < lookback.length; i++) {
    const p = lookback[i];
    if (p > 0) {
      pairs.push([i, Math.log(p)]);
    }
  }
  if (pairs.length < 10) return lastPrice;

  const reg = linearRegression(pairs);
  const rawSlope = Number.isFinite(reg.m) ? reg.m : 0;
  const shrunkSlope = Math.max(-0.012, Math.min(0.012, rawSlope * 0.35));

  const phi = 0.85;
  let dampedSteps = 0;
  for (let k = 1; k <= horizon; k++) {
    dampedSteps += Math.pow(phi, k);
  }

  return lastPrice * Math.exp(shrunkSlope * dampedSteps);
}

interface IntervalStepRecord {
  covered: boolean;
  widthPct: number;
  scorePct: number;
}

interface HorizonIntervalEval {
  coveragePct: number | null;
  avgWidthPct: number;
  avgIntervalScore: number;
  nonOverlappingCoveragePct: number | null;
  nonOverlappingSamples: number;
  finalAlphaLow: number;
  finalAlphaHigh: number;
  finalZLow: number;
  finalZHigh: number;
  finalStaticLow: number;
  finalStaticHigh: number;
}

function evaluateHorizonIntervals(
  relErrs: number[],
  horizonSigmas: number[],
  h: number
): Record<IntervalModelName, HorizonIntervalEval> {
  const n = relErrs.length;
  const calibrationMin = 30;
  const startStep = calibrationMin + h;

  const staticSteps: IntervalStepRecord[] = [];
  const adaptiveSteps: IntervalStepRecord[] = [];

  // Symmetric causal ACI state (prevents one-sided quantile collapse on trending markets)
  let alphaTotal = NOMINAL_ALPHA;
  const issuedAdaptiveBands: Array<{ low: number; high: number } | null> = new Array(n).fill(null);

  if (n > startStep + 5) {
    for (let k = startStep; k < n; k++) {
      // Strictly causal realized outcomes up to k - h (zero look-ahead across overlapping horizon h)
      const realizedEnd = k - h;

      // Update ACI using the newly realized step at realizedEnd
      const settledIdx = realizedEnd;
      const settledBand = issuedAdaptiveBands[settledIdx];
      if (settledBand) {
        const obs = relErrs[settledIdx];
        const miss = obs < settledBand.low || obs > settledBand.high ? 1 : 0;
        alphaTotal = clamp(alphaTotal + ACI_GAMMA * (NOMINAL_ALPHA - miss), 0.05, 0.215);
      }

      // 1. Static Empirical Conformal (v1 baseline on realized 0..realizedEnd)
      const priorRel = relErrs.slice(0, realizedEnd + 1).sort((a, b) => a - b);
      const stProbs = getConformalQuantileProbs(priorRel.length);
      const stLow = priorRel.length >= 10 ? quantileSorted(priorRel, stProbs.lowP) : -0.05;
      const stHigh = priorRel.length >= 10 ? quantileSorted(priorRel, stProbs.highP) : 0.05;
      const obsErr = relErrs[k];
      staticSteps.push({
        covered: obsErr >= stLow && obsErr <= stHigh,
        widthPct: Math.max(0, (stHigh - stLow) * 100),
        scorePct: computeWinklerIntervalScorePct(stLow * 100, stHigh * 100, obsErr * 100),
      });

      // 2. Adaptive EWMA + Conformal (v2: stabilized volatility-normalized residuals + exponential recency + symmetric ACI)
      const normEntries: Array<{ val: number; weight: number }> = [];
      for (let j = 0; j <= realizedEnd; j++) {
        const sig = Math.max(0.0015, horizonSigmas[j] || 0.02);
        const age = realizedEnd - j;
        normEntries.push({
          val: relErrs[j] / sig,
          weight: Math.pow(RECENCY_DECAY, age),
        });
      }
      const finSamplePad = Math.min(0.015, 0.8 / Math.max(25, normEntries.length));
      const tailProb = Math.max(0.015, alphaTotal / 2 - finSamplePad);
      const zLow = normEntries.length >= 10 ? weightedQuantile(normEntries, tailProb) : -1.28;
      const zHigh = normEntries.length >= 10 ? weightedQuantile(normEntries, 1 - tailProb) : 1.28;
      const sigNow = Math.max(0.0015, horizonSigmas[k] || 0.02);
      const adLow = Math.min(-0.001, zLow * sigNow);
      const adHigh = Math.max(0.001, zHigh * sigNow);

      issuedAdaptiveBands[k] = { low: adLow, high: adHigh };
      adaptiveSteps.push({
        covered: obsErr >= adLow && obsErr <= adHigh,
        widthPct: Math.max(0, (adHigh - adLow) * 100),
        scorePct: computeWinklerIntervalScorePct(adLow * 100, adHigh * 100, obsErr * 100),
      });
    }
  }

  // Final calibration on ALL realized errors (0..n-1) for live forward prediction
  const sortedAll = [...relErrs].sort((a, b) => a - b);
  const fullStaticProbs = getConformalQuantileProbs(sortedAll.length);
  const finalStaticLow = sortedAll.length >= 10 ? quantileSorted(sortedAll, fullStaticProbs.lowP) : -0.05;
  const finalStaticHigh = sortedAll.length >= 10 ? quantileSorted(sortedAll, fullStaticProbs.highP) : 0.05;

  const fullNormEntries: Array<{ val: number; weight: number }> = [];
  for (let j = 0; j < n; j++) {
    const sig = Math.max(0.0015, horizonSigmas[j] || 0.02);
    const age = n - 1 - j;
    fullNormEntries.push({
      val: relErrs[j] / sig,
      weight: Math.pow(RECENCY_DECAY, age),
    });
  }
  const fullFinPad = Math.min(0.015, 0.8 / Math.max(25, fullNormEntries.length));
  const finalTailProb = Math.max(0.015, alphaTotal / 2 - fullFinPad);
  const finalZLow = fullNormEntries.length >= 10 ? Math.min(-0.25, weightedQuantile(fullNormEntries, finalTailProb)) : -1.28;
  const finalZHigh = fullNormEntries.length >= 10 ? Math.max(0.25, weightedQuantile(fullNormEntries, 1 - finalTailProb)) : 1.28;
  const alphaLow = alphaTotal / 2;
  const alphaHigh = alphaTotal / 2;

  const summarize = (steps: IntervalStepRecord[]): {
    coveragePct: number | null;
    avgWidthPct: number;
    avgIntervalScore: number;
    nonOverlappingCoveragePct: number | null;
    nonOverlappingSamples: number;
  } => {
    if (steps.length === 0) {
      return {
        coveragePct: null,
        avgWidthPct: 0,
        avgIntervalScore: 0,
        nonOverlappingCoveragePct: null,
        nonOverlappingSamples: 0,
      };
    }
    const cov = steps.filter((s) => s.covered).length / steps.length;
    let nonOvCov = 0;
    let nonOvCount = 0;
    for (let idx = 0; idx < steps.length; idx += h) {
      if (steps[idx].covered) nonOvCov++;
      nonOvCount++;
    }
    return {
      coveragePct: Number((cov * 100).toFixed(1)),
      avgWidthPct: Number(mean(steps.map((s) => s.widthPct)).toFixed(2)),
      avgIntervalScore: Number(mean(steps.map((s) => s.scorePct)).toFixed(2)),
      nonOverlappingCoveragePct:
        nonOvCount > 0 ? Number(((nonOvCov / nonOvCount) * 100).toFixed(1)) : null,
      nonOverlappingSamples: nonOvCount,
    };
  };

  const stSum = summarize(staticSteps);
  const adSum = summarize(adaptiveSteps);

  return {
    ADAPTIVE_EWMA_CONFORMAL: {
      ...adSum,
      finalAlphaLow: alphaLow,
      finalAlphaHigh: alphaHigh,
      finalZLow,
      finalZHigh,
      finalStaticLow,
      finalStaticHigh,
    },
    STATIC_EMPIRICAL_CONFORMAL: {
      ...stSum,
      finalAlphaLow: NOMINAL_ALPHA / 2,
      finalAlphaHigh: NOMINAL_ALPHA / 2,
      finalZLow,
      finalZHigh,
      finalStaticLow,
      finalStaticHigh,
    },
  };
}

export function runForecastEngine(params: {
  history: PriceHistoryPoint[];
  assetType: string;
  currentPrice?: number;
  isStablecoin?: boolean;
  isTokenizedRwa?: boolean;
}): ForecastEngineResult {
  const { history, assetType, currentPrice, isStablecoin = false, isTokenizedRwa = false } = params;
  const normType = (assetType || 'crypto').toLowerCase();
  const isCrypto = normType === 'crypto';
  const calendarLabel: ForecastEngineResult['calendar_label'] = isCrypto
    ? 'kalendarski dani'
    : 'trgovački dani';
  const calendarUnit: HorizonForecastResult['calendar_unit'] = isCrypto
    ? 'kalendarskih dana'
    : 'trgovačkih dana';

  const rawCloses = (history || [])
    .map((h) => Number(h.price))
    .filter((p) => Number.isFinite(p) && p > 0);

  if (isStablecoin || isTokenizedRwa) {
    return {
      status: 'NOT_APPLICABLE',
      engine_version: 'v2',
      observations_count: rawCloses.length,
      min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
      min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
      calendar_label: calendarLabel,
      selected_model: null,
      model_label: isTokenizedRwa
        ? 'Nije primenljivo (Tokenizovani RWA / kreditni instrument)'
        : 'Nije primenljivo (Stablecoin paritet $1.00)',
      point_model: null,
      point_model_label: isTokenizedRwa
        ? 'Nije primenljivo (Tokenizovani RWA / kreditni instrument)'
        : 'Nije primenljivo (Stablecoin paritet $1.00)',
      interval_model: null,
      interval_model_label: 'Nije primenljivo',
      model_scores: [],
      interval_scores: [],
      horizons: [],
      note: isTokenizedRwa
        ? 'Tokenizovani RWA / kreditni instrument ne prati standardnu volatilnu tržišnu distribuciju — statistička prognoza smera cene je isključena.'
        : 'Stablecoin instrument je vezan za $1.00 — statistička prognoza smera cene je isključena.',
    };
  }

  if (rawCloses.length < MIN_EXPERIMENTAL_FORECAST_BARS) {
    return {
      status: 'INSUFFICIENT_HISTORY',
      engine_version: 'v2',
      observations_count: rawCloses.length,
      min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
      min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
      calendar_label: calendarLabel,
      selected_model: null,
      model_label: 'INSUFFICIENT_HISTORY',
      point_model: null,
      point_model_label: 'INSUFFICIENT_HISTORY',
      interval_model: null,
      interval_model_label: 'INSUFFICIENT_HISTORY',
      model_scores: [],
      interval_scores: [],
      horizons: [],
      note: `Dostupno je ${rawCloses.length} dnevnih opažanja (minimum za eksperimentalni forecast je ${MIN_EXPERIMENTAL_FORECAST_BARS}, a preporučeno ${MIN_RECOMMENDED_FORECAST_BARS}–750).`,
    };
  }

  const closes = [...rawCloses];
  const refPrice =
    typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0
      ? currentPrice
      : closes[closes.length - 1];
  if (typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0) {
    closes[closes.length - 1] = currentPrice;
  }

  const ewmaVols = computeEwmaVolatilitySeries(closes, EWMA_LAMBDA);
  const causalBaseVols: number[] = new Array(closes.length).fill(0.02);
  let runningVolSum = 0;
  for (let i = 0; i < closes.length; i++) {
    runningVolSum += ewmaVols[i] ?? 0.02;
    causalBaseVols[i] = runningVolSum / (i + 1);
  }
  const getEffDailyVol = (idx: number): number => {
    const base = Math.max(0.0015, causalBaseVols[idx] ?? 0.02);
    const spot = Math.max(0.0015, ewmaVols[idx] ?? base);
    const ratio = clamp(spot / base, 1 / EWMA_RATIO_CAP, EWMA_RATIO_CAP);
    return Math.max(0.0015, base * (EWMA_SPOT_WEIGHT * ratio + (1 - EWMA_SPOT_WEIGHT)));
  };

  const latestEwmaDailyVol = ewmaVols[ewmaVols.length - 1] ?? 0.02;
  const latestEffDailyVol = getEffDailyVol(closes.length - 1);
  const latestEwmaDailyVolPct = Number((latestEwmaDailyVol * 100).toFixed(2));

  const maxHorizon = 14;
  const evalEnd = closes.length - 1 - maxHorizon;
  const minTrain = 60;
  const evalStart = Math.max(minTrain, evalEnd - 260);

  interface EvalStats {
    relErrs: number[];
    absPctErrs: number[];
    sqPctErrs: number[];
    absDollarErrs: number[];
    horizonSigmas: number[];
  }

  const perModelHorizon: Record<ForecastModelName, Record<3 | 7 | 14, EvalStats>> = {
    RANDOM_WALK: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
    },
    EXPONENTIAL_SMOOTHING: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
    },
    REGULARIZED_TREND_REGRESSION: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [], horizonSigmas: [] },
    },
  };

  for (let t = evalStart; t <= evalEnd; t++) {
    const windowSlice = closes.slice(Math.max(0, t - 60), t + 1);
    const sigDailyT = getEffDailyVol(t);
    for (const model of MODEL_ORDER) {
      for (const h of FORECAST_HORIZONS) {
        const pred = predictSingleModel(model, windowSlice, h);
        const actual = closes[t + h];
        if (pred > 0 && actual > 0) {
          const relErr = (actual - pred) / pred;
          const pctErr = relErr * 100;
          const bucket = perModelHorizon[model][h];
          bucket.relErrs.push(relErr);
          bucket.absPctErrs.push(Math.abs(pctErr));
          bucket.sqPctErrs.push(pctErr * pctErr);
          bucket.absDollarErrs.push(Math.abs(actual - pred));
          bucket.horizonSigmas.push(Math.max(0.0015, sigDailyT * Math.sqrt(h)));
        }
      }
    }
  }

  const modelScores = MODEL_ORDER.map((model) => {
    const horizonMapes = FORECAST_HORIZONS.map((h) => {
      const errs = perModelHorizon[model][h].absPctErrs;
      return errs.length > 0 ? mean(errs) : 999;
    });
    const horizonRmses = FORECAST_HORIZONS.map((h) => {
      const sqs = perModelHorizon[model][h].sqPctErrs;
      return sqs.length > 0 ? Math.sqrt(mean(sqs)) : 999;
    });
    const avgMape = Number(mean(horizonMapes).toFixed(2));
    return {
      model,
      label: MODEL_LABELS[model],
      avg_mape_pct: avgMape,
      avg_rmse_pct: Number(mean(horizonRmses).toFixed(2)),
      avg_mae_pct: avgMape,
    };
  }).sort((a, b) => {
    const diff = a.avg_mape_pct - b.avg_mape_pct;
    // Prefer Random Walk benchmark on ties/near-ties (<0.02% MAPE difference)
    if (Math.abs(diff) < 0.02) {
      if (a.model === 'RANDOM_WALK') return -1;
      if (b.model === 'RANDOM_WALK') return 1;
    }
    return diff;
  });

  const selectedModel = modelScores[0].model;

  // Evaluate both interval models for the winning central model across [3, 7, 14]
  const intervalEvalsByHorizon = new Map<3 | 7 | 14, Record<IntervalModelName, HorizonIntervalEval>>();
  for (const h of FORECAST_HORIZONS) {
    const bucket = perModelHorizon[selectedModel][h];
    intervalEvalsByHorizon.set(
      h,
      evaluateHorizonIntervals(bucket.relErrs, bucket.horizonSigmas, h)
    );
  }

  const intervalModelOrder: IntervalModelName[] = [
    'ADAPTIVE_EWMA_CONFORMAL',
    'STATIC_EMPIRICAL_CONFORMAL',
  ];

  const warningCounts = new Map<IntervalModelName, number>();
  const intervalScores = intervalModelOrder.map((intModel) => {
    const covs: number[] = [];
    const widths: number[] = [];
    const winklerScores: number[] = [];
    let warnings = 0;
    for (const h of FORECAST_HORIZONS) {
      const ev = intervalEvalsByHorizon.get(h)![intModel];
      if (ev.coveragePct !== null) {
        covs.push(ev.coveragePct);
        if (ev.coveragePct < 75 || ev.coveragePct > 87) warnings++;
      }
      if (ev.avgWidthPct > 0) widths.push(ev.avgWidthPct);
      if (ev.avgIntervalScore > 0) winklerScores.push(ev.avgIntervalScore);
    }
    warningCounts.set(intModel, warnings);
    const avgCov = covs.length > 0 ? Number(mean(covs).toFixed(1)) : null;
    const avgWidth = widths.length > 0 ? Number(mean(widths).toFixed(2)) : 0;
    const avgScore = winklerScores.length > 0 ? Number(mean(winklerScores).toFixed(2)) : 0;
    const covErr = avgCov !== null ? Number((avgCov - 80).toFixed(1)) : null;
    return {
      model: intModel,
      label: INTERVAL_MODEL_LABELS[intModel],
      avg_coverage_pct: avgCov,
      avg_width_pct: avgWidth,
      avg_interval_score: avgScore,
      coverage_error_pp: covErr,
    };
  });

  // Select Best Interval Model independently using Winkler Interval Score weighted by calibration validity
  const sortedIntervalScores = [...intervalScores].sort((a, b) => {
    const errA = a.avg_coverage_pct !== null ? Math.abs(a.avg_coverage_pct - 80) : 0;
    const errB = b.avg_coverage_pct !== null ? Math.abs(b.avg_coverage_pct - 80) : 0;
    const warnA = warningCounts.get(a.model) ?? 0;
    const warnB = warningCounts.get(b.model) ?? 0;
    const rankA = a.avg_interval_score * (1 + 0.04 * errA + 0.12 * warnA);
    const rankB = b.avg_interval_score * (1 + 0.04 * errB + 0.12 * warnB);
    const diff = rankA - rankB;
    if (Math.abs(diff) < 0.05) {
      if (a.model === 'ADAPTIVE_EWMA_CONFORMAL') return -1;
      if (b.model === 'ADAPTIVE_EWMA_CONFORMAL') return 1;
    }
    return diff;
  });

  const selectedIntervalModel = sortedIntervalScores[0].model;
  const currentTail = closes.slice(-60);

  const horizons: HorizonForecastResult[] = FORECAST_HORIZONS.map((h) => {
    const bucket = perModelHorizon[selectedModel][h];
    const evalPair = intervalEvalsByHorizon.get(h)!;
    const chosenEval = evalPair[selectedIntervalModel];
    const staticEval = evalPair.STATIC_EMPIRICAL_CONFORMAL;

    const rawExpected = predictSingleModel(selectedModel, currentTail, h);
    const expectedPrice = roundPrice(rawExpected, refPrice);
    const expectedChangePct = Number((((rawExpected - refPrice) / refPrice) * 100).toFixed(2));

    const ewmaHorizonSigma = Math.max(0.0015, latestEffDailyVol * Math.sqrt(h));
    const ewmaHorizonVolPct = Number((latestEwmaDailyVol * Math.sqrt(h) * 100).toFixed(2));

    let lowRel: number;
    let highRel: number;
    if (selectedIntervalModel === 'ADAPTIVE_EWMA_CONFORMAL') {
      lowRel = Math.min(-0.001, chosenEval.finalZLow * ewmaHorizonSigma);
      highRel = Math.max(0.001, chosenEval.finalZHigh * ewmaHorizonSigma);
    } else {
      lowRel = chosenEval.finalStaticLow;
      highRel = chosenEval.finalStaticHigh;
    }

    const rawLow = rawExpected * (1 + lowRel);
    const rawHigh = rawExpected * (1 + highRel);
    const intervalLow = roundPrice(Math.min(rawLow, rawExpected), refPrice);
    const intervalHigh = roundPrice(Math.max(rawHigh, rawExpected), refPrice);
    const intervalWidthPct =
      rawExpected > 0
        ? Number((((intervalHigh - intervalLow) / rawExpected) * 100).toFixed(2))
        : 0;

    const empCov = chosenEval.coveragePct;
    const covErr = empCov !== null ? Number((empCov - 80).toFixed(1)) : null;
    const intervalQuality: IntervalQualityStatus =
      empCov === null
        ? 'UNVALIDATED'
        : empCov >= 75 && empCov <= 87
          ? 'CALIBRATED'
          : 'WARNING';

    return {
      horizon_days: h,
      calendar_unit: calendarUnit,
      expected_price: expectedPrice,
      expected_change_pct: expectedChangePct,
      interval_low: intervalLow,
      interval_high: intervalHigh,
      interval_pct_low: Number((lowRel * 100).toFixed(2)),
      interval_pct_high: Number((highRel * 100).toFixed(2)),
      nominal_coverage_pct: 80,
      empirical_coverage_pct: empCov,
      historical_mape_pct:
        bucket.absPctErrs.length > 0 ? Number(mean(bucket.absPctErrs).toFixed(2)) : 0,
      historical_mae:
        bucket.absDollarErrs.length > 0 ? roundPrice(mean(bucket.absDollarErrs), refPrice) : 0,
      sample_count: bucket.relErrs.length,
      interval_model: selectedIntervalModel,
      interval_model_label: INTERVAL_MODEL_LABELS[selectedIntervalModel],
      interval_width_pct: intervalWidthPct,
      interval_score: chosenEval.avgIntervalScore,
      coverage_error_pp: covErr,
      non_overlapping_coverage_pct: chosenEval.nonOverlappingCoveragePct,
      non_overlapping_samples: chosenEval.nonOverlappingSamples,
      interval_quality: intervalQuality,
      ewma_daily_vol_pct: latestEwmaDailyVolPct,
      ewma_horizon_vol_pct: ewmaHorizonVolPct,
      static_empirical_coverage_pct: staticEval.coveragePct,
      static_interval_score: staticEval.avgIntervalScore,
    };
  });

  const status: ForecastEngineResult['status'] =
    closes.length >= MIN_RECOMMENDED_FORECAST_BARS ? 'FULL' : 'EXPERIMENTAL';

  const rwNote =
    selectedModel === 'RANDOM_WALK'
      ? ' Random Walk ostaje centralni benchmark (0.00% drift), dok se raspon P10–P90 dinamički prilagođava trenutnoj volatilnosti.'
      : '';

  const intervalModeNote =
    selectedIntervalModel === 'ADAPTIVE_EWMA_CONFORMAL'
      ? ` Interval model: Adaptive EWMA (λ=${EWMA_LAMBDA}, σ_d=${latestEwmaDailyVolPct}%) + Conformal sa h-dnevnim embargom.`
      : ` Interval model: Static Empirical Conformal sa h-dnevnim embargom.`;

  const note =
    status === 'FULL'
      ? `Puna out-of-sample evaluacija na ${closes.length} opažanja (${calendarLabel}); centralni i intervalni model biraju se nezavisno.${intervalModeNote}${rwNote}`
      : `Eksperimentalni forecast v2 na ${closes.length} opažanja (preporučeno ${MIN_RECOMMENDED_FORECAST_BARS}–750).${intervalModeNote}${rwNote}`;

  return {
    status,
    engine_version: 'v2',
    observations_count: closes.length,
    min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
    min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
    calendar_label: calendarLabel,
    selected_model: selectedModel,
    model_label: MODEL_LABELS[selectedModel],
    point_model: selectedModel,
    point_model_label: MODEL_LABELS[selectedModel],
    interval_model: selectedIntervalModel,
    interval_model_label: INTERVAL_MODEL_LABELS[selectedIntervalModel],
    ewma_lambda: EWMA_LAMBDA,
    ewma_daily_vol_pct: latestEwmaDailyVolPct,
    model_scores: modelScores,
    interval_scores: intervalScores,
    horizons,
    note,
  };
}
