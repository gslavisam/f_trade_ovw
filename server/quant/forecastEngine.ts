import { linearRegression, mean, quantileSorted } from 'simple-statistics';
import type { PriceHistoryPoint } from '../store.ts';
import type {
  ForecastEngineResult,
  ForecastModelName,
  HorizonForecastResult,
} from '../types.ts';

export const MIN_EXPERIMENTAL_FORECAST_BARS = 200;
export const MIN_RECOMMENDED_FORECAST_BARS = 500;
const FORECAST_HORIZONS: ReadonlyArray<3 | 7 | 14> = [3, 7, 14];

const MODEL_LABELS: Record<ForecastModelName, string> = {
  RANDOM_WALK: 'Random Walk (Baseline)',
  EXPONENTIAL_SMOOTHING: 'Exponential Smoothing (SES α=0.25)',
  REGULARIZED_TREND_REGRESSION: 'Regularized Trend Regression (Damped)',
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
    // Slight mean-anchoring toward lastPrice over short horizons so SES remains stable
    const weightLevel = Math.min(0.85, 0.5 + horizon * 0.025);
    return level * weightLevel + lastPrice * (1 - weightLevel);
  }

  // REGULARIZED_TREND_REGRESSION on log prices with L2 shrinkage + geometric horizon damping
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
  // Shrink slope (regularization) and clamp extreme daily log-drift to ±1.2%/day
  const shrunkSlope = Math.max(-0.012, Math.min(0.012, rawSlope * 0.35));

  // Geometric damping sum: phi + phi^2 + ... + phi^horizon
  const phi = 0.85;
  let dampedSteps = 0;
  for (let k = 1; k <= horizon; k++) {
    dampedSteps += Math.pow(phi, k);
  }

  return lastPrice * Math.exp(shrunkSlope * dampedSteps);
}

export function runForecastEngine(params: {
  history: PriceHistoryPoint[];
  assetType: string;
  currentPrice?: number;
  isStablecoin?: boolean;
}): ForecastEngineResult {
  const { history, assetType, currentPrice, isStablecoin = false } = params;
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

  if (isStablecoin) {
    return {
      status: 'NOT_APPLICABLE',
      observations_count: rawCloses.length,
      min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
      min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
      calendar_label: calendarLabel,
      selected_model: null,
      model_label: 'Nije primenljivo (Stablecoin paritet $1.00)',
      model_scores: [],
      horizons: [],
      note: 'Stablecoin instrument je vezan za $1.00 — statistička prognoza smera cene je isključena.',
    };
  }

  if (rawCloses.length < MIN_EXPERIMENTAL_FORECAST_BARS) {
    return {
      status: 'INSUFFICIENT_HISTORY',
      observations_count: rawCloses.length,
      min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
      min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
      calendar_label: calendarLabel,
      selected_model: null,
      model_label: 'INSUFFICIENT_HISTORY',
      model_scores: [],
      horizons: [],
      note: `Dostupno je ${rawCloses.length} dnevnih opažanja (minimum za eksperimentalni forecast je ${MIN_EXPERIMENTAL_FORECAST_BARS}, a preporučeno ${MIN_RECOMMENDED_FORECAST_BARS}–750).`,
    };
  }

  const closes = [...rawCloses];
  const refPrice =
    typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0
      ? currentPrice
      : closes[closes.length - 1];
  // Sync latest bar close with live reference price if needed for clean forward projection
  if (typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0) {
    closes[closes.length - 1] = currentPrice;
  }

  const maxHorizon = 14;
  const evalEnd = closes.length - 1 - maxHorizon;
  const minTrain = 60;
  const evalStart = Math.max(minTrain, evalEnd - 260);

  interface EvalStats {
    relErrs: number[];
    absPctErrs: number[];
    sqPctErrs: number[];
    absDollarErrs: number[];
  }

  const perModelHorizon: Record<ForecastModelName, Record<3 | 7 | 14, EvalStats>> = {
    RANDOM_WALK: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
    },
    EXPONENTIAL_SMOOTHING: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
    },
    REGULARIZED_TREND_REGRESSION: {
      3: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      7: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
      14: { relErrs: [], absPctErrs: [], sqPctErrs: [], absDollarErrs: [] },
    },
  };

  for (let t = evalStart; t <= evalEnd; t++) {
    const windowSlice = closes.slice(Math.max(0, t - 60), t + 1);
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
    return {
      model,
      label: MODEL_LABELS[model],
      avg_mape_pct: Number(mean(horizonMapes).toFixed(2)),
      avg_rmse_pct: Number(mean(horizonRmses).toFixed(2)),
    };
  }).sort((a, b) => a.avg_mape_pct - b.avg_mape_pct);

  const selectedModel = modelScores[0].model;
  const currentTail = closes.slice(-60);

  const getConformalQuantileProbs = (sampleSize: number): { lowP: number; highP: number } => {
    const pad = Math.min(0.035, 0.015 + 1.2 / Math.max(25, sampleSize));
    return {
      lowP: Number(Math.max(0.05, 0.1 - pad).toFixed(4)),
      highP: Number(Math.min(0.95, 0.9 + pad).toFixed(4)),
    };
  };

  const horizons: HorizonForecastResult[] = FORECAST_HORIZONS.map((h) => {
    const bucket = perModelHorizon[selectedModel][h];
    const sortedRel = [...bucket.relErrs].sort((a, b) => a - b);
    const { lowP, highP } = getConformalQuantileProbs(sortedRel.length);
    const q10 = sortedRel.length >= 10 ? quantileSorted(sortedRel, lowP) : -0.05;
    const q90 = sortedRel.length >= 10 ? quantileSorted(sortedRel, highP) : 0.05;

    // Walk-forward out-of-sample coverage verification for nominal 80% conformal empirical interval
    let covered = 0;
    let totalChecked = 0;
    const calibrationMin = 30;
    if (bucket.relErrs.length > calibrationMin + 10) {
      for (let k = calibrationMin; k < bucket.relErrs.length; k++) {
        const priorSorted = bucket.relErrs.slice(0, k).sort((a, b) => a - b);
        const stepProbs = getConformalQuantileProbs(priorSorted.length);
        const lowBand = quantileSorted(priorSorted, stepProbs.lowP);
        const highBand = quantileSorted(priorSorted, stepProbs.highP);
        const obsErr = bucket.relErrs[k];
        if (obsErr >= lowBand && obsErr <= highBand) {
          covered++;
        }
        totalChecked++;
      }
    }

    const rawExpected = predictSingleModel(selectedModel, currentTail, h);
    const expectedPrice = roundPrice(rawExpected, refPrice);
    const expectedChangePct = Number((((rawExpected - refPrice) / refPrice) * 100).toFixed(2));

    const rawLow = rawExpected * (1 + q10);
    const rawHigh = rawExpected * (1 + q90);
    const intervalLow = roundPrice(Math.min(rawLow, rawExpected), refPrice);
    const intervalHigh = roundPrice(Math.max(rawHigh, rawExpected), refPrice);

    return {
      horizon_days: h,
      calendar_unit: calendarUnit,
      expected_price: expectedPrice,
      expected_change_pct: expectedChangePct,
      interval_low: intervalLow,
      interval_high: intervalHigh,
      interval_pct_low: Number((q10 * 100).toFixed(2)),
      interval_pct_high: Number((q90 * 100).toFixed(2)),
      nominal_coverage_pct: 80,
      empirical_coverage_pct:
        totalChecked > 0 ? Number(((covered / totalChecked) * 100).toFixed(1)) : null,
      historical_mape_pct:
        bucket.absPctErrs.length > 0 ? Number(mean(bucket.absPctErrs).toFixed(2)) : 0,
      historical_mae:
        bucket.absDollarErrs.length > 0 ? roundPrice(mean(bucket.absDollarErrs), refPrice) : 0,
      sample_count: bucket.relErrs.length,
    };
  });

  const status: ForecastEngineResult['status'] =
    closes.length >= MIN_RECOMMENDED_FORECAST_BARS ? 'FULL' : 'EXPERIMENTAL';

  const rwNote =
    selectedModel === 'RANDOM_WALK'
      ? ' Random Walk daje istu centralnu procenu (trenutnu cenu) za sva 3 horizonta jer kratkoročni trend ne nadmašuje šum; sa vremenom se širi empirijski 80% opseg.'
      : '';

  const note =
    status === 'FULL'
      ? `Puna rolling evaluacija na ${closes.length} dnevnih opažanja (${calendarLabel}); 80% interval je izveden iz kalibrisanih empirijskih kvantila istorijskih grešaka.${rwNote}`
      : `Eksperimentalni forecast na ${closes.length} opažanja (preporučeno ${MIN_RECOMMENDED_FORECAST_BARS}–750); rezultati služe kao statistički kontekst, ne kao garancija.${rwNote}`;

  return {
    status,
    observations_count: closes.length,
    min_recommended_observations: MIN_RECOMMENDED_FORECAST_BARS,
    min_experimental_observations: MIN_EXPERIMENTAL_FORECAST_BARS,
    calendar_label: calendarLabel,
    selected_model: selectedModel,
    model_label: MODEL_LABELS[selectedModel],
    model_scores: modelScores,
    horizons,
    note,
  };
}
