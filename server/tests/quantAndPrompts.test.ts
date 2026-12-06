import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFinancialReportPrompts,
  getAssetClassPromptGuidelines,
  isCompleteReport,
} from '../ai/promptBuilder.ts';
import {
  buildQuantitativeAnalysis,
  calcSwingTradeSetup,
  computeFullIndicators,
  deriveMarketRegimeContext,
  reconcileForecastWithSetup,
} from '../quant/calculator.ts';
import { buildQuantitativeReport } from '../quant/reportBuilder.ts';
import { deriveScreenerMetrics } from '../services/analysisOrchestrator.ts';
import type { PriceHistoryPoint } from '../store.ts';

function makeHistory(count: number, startPrice: number, dailyDrift: number, volumeTrend: 'up' | 'down' | 'flat'): PriceHistoryPoint[] {
  const out: PriceHistoryPoint[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    px = Math.max(1, px * (1 + dailyDrift) + Math.sin(i * 0.4) * (startPrice * 0.002));
    const vol =
      volumeTrend === 'up'
        ? 1_000_000 + i * 15_000
        : volumeTrend === 'down'
          ? 2_500_000 - i * 5_000
          : 1_500_000;
    out.push({
      date: `D${i + 1}`,
      open: Number((px * 0.995).toFixed(2)),
      high: Number((px * 1.015).toFixed(2)),
      low: Number((px * 0.985).toFixed(2)),
      price: Number(px.toFixed(2)),
      volume: Math.max(100_000, vol),
    });
  }
  return out;
}

describe('calcSwingTradeSetup', () => {
  it('computes exact LONG R:R edges and clamps entry_low above nearest SMA support', () => {
    const setup = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: {
        ATR_14: 4,
        SMA_20: 98.5,
        SMA_50: 95,
        Swing_Low_20: 93,
        Swing_High_20: 106,
        BB_lower: 94,
        BB_upper: 105,
      },
    });

    assert.equal(setup.direction, 'LONG');
    assert.equal(setup.stop_loss, 94);
    assert.equal(setup.target_1, 109.6);
    assert.equal(setup.target_2, 115.2);
    assert.equal(setup.soft_invalidation, 98.5);
    assert.ok(setup.entry_low > 98.5, `Expected entry_low (${setup.entry_low}) > SMA20 soft invalidation (98.5)`);
    assert.ok(setup.rr_entry_low !== undefined && setup.rr_entry_high !== undefined);
    assert.ok(setup.rr_entry_low > setup.risk_reward && setup.risk_reward > setup.rr_entry_high);

    const expectedCurrentRR = Number(((109.6 - 100) / (100 - 94)).toFixed(2));
    assert.equal(setup.risk_reward, expectedCurrentRR);
  });

  it('computes exact SHORT R:R edges and clamps entry_high below nearest SMA resistance', () => {
    const setup = calcSwingTradeSetup({
      price: 255,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: {
        ATR_14: 9,
        SMA_20: 257.5,
        SMA_50: 270,
        Swing_Low_20: 245,
        Swing_High_20: 268,
        BB_lower: 244,
        BB_upper: 269,
      },
    });

    assert.equal(setup.direction, 'SHORT');
    assert.equal(setup.soft_invalidation, 257.5);
    assert.ok(
      setup.entry_high < 257.5,
      `Expected SHORT entry_high (${setup.entry_high}) < SMA20 soft invalidation (257.5)`
    );
    assert.ok(setup.target_2 < setup.target_1 && setup.target_1 < setup.entry_low);
    assert.ok(setup.entry_high < setup.stop_loss);
    assert.ok(setup.rr_entry_high !== undefined && setup.rr_entry_low !== undefined);
    assert.ok(setup.rr_entry_high > setup.risk_reward && setup.risk_reward > setup.rr_entry_low);

    const exactHighRR = Number(((setup.entry_high - setup.target_1) / (setup.stop_loss - setup.entry_high)).toFixed(2));
    assert.equal(setup.rr_entry_high, exactHighRR);
  });

  it('bounds ATR and sets NEUTRAL direction on HOLD', () => {
    const setup = calcSwingTradeSetup({
      price: 50,
      stance: 'NEUTRAL',
      recommendation: 'HOLD',
      indicators: {
        ATR_14: 0.05,
        Swing_Low_20: 47,
        Swing_High_20: 53,
      },
    });

    assert.equal(setup.direction, 'NEUTRAL');
    assert.equal(setup.atr_pct, 0.8);
    assert.ok(setup.support_level < 50 && setup.resistance_level > 50);
  });
});

describe('computeFullIndicators, deriveMarketRegimeContext & buildQuantitativeAnalysis', () => {
  it('detects UPTREND + AKUMULACIJA and aligns forecast with BUY signal', () => {
    const hist = makeHistory(200, 100, 0.004, 'up');
    const lastPx = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(lastPx, ind);

    assert.equal(regime.trend_regime, 'UPTREND');
    assert.equal(regime.obv_trend, 'AKUMULACIJA');

    const quant = buildQuantitativeAnalysis({
      assetName: 'NVIDIA Corporation',
      ticker: 'NVDA',
      assetType: 'stock',
      price: lastPx,
      change24h: 2.1,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: 1.4,
      obvTrend: regime.obv_trend,
      newsSentimentData: {
        overall_sentiment: 0.78,
        sentiment_category: 'POSITIVE',
        headlines: [{ text: 'NVIDIA beats revenue guidance', sentiment: 'positive' }],
      },
      orderBookZones: null,
      futures: null,
      relativeStrength: {
        benchmark: 'S&P 500',
        asset_return_30d: 14.5,
        benchmark_return_30d: 3.2,
        spread_pct: 11.3,
        status: 'OUTPERFORM',
      },
      premiumNews: [],
    });

    assert.equal(quant.stance, 'BULLISH');
    assert.equal(quant.recommendation, 'BUY');
    const forecast = quant.forecast as { expected: number; bull: number; bear: number; confidence: number };
    assert.ok(forecast.bear < lastPx && lastPx < forecast.expected && forecast.expected < forecast.bull);
  });

  it('detects DOWNTREND + DISTRIBUCIJA + earnings risk -> HIGH risk SELL', () => {
    const hist = makeHistory(200, 300, -0.004, 'down');
    const lastPx = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(lastPx, ind);

    assert.equal(regime.trend_regime, 'DOWNTREND');
    assert.equal(regime.obv_trend, 'DISTRIBUCIJA');

    const quant = buildQuantitativeAnalysis({
      assetName: 'Alphabet Inc.',
      ticker: 'GOOG',
      assetType: 'stock',
      price: lastPx,
      change24h: -2.4,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: 1.5,
      obvTrend: regime.obv_trend,
      newsSentimentData: {
        overall_sentiment: 0.22,
        sentiment_category: 'NEGATIVE',
        headlines: [{ text: 'Alphabet misses cloud guidance ahead of earnings', sentiment: 'negative' }],
        earnings_alert: true,
        earnings_headline: 'Alphabet ahead of earnings call',
      },
      orderBookZones: null,
      futures: null,
      relativeStrength: {
        benchmark: 'S&P 500',
        asset_return_30d: -11.2,
        benchmark_return_30d: 1.5,
        spread_pct: -12.7,
        status: 'UNDERPERFORM',
      },
      premiumNews: [],
    });

    assert.equal(quant.stance, 'BEARISH');
    assert.equal(quant.recommendation, 'SELL');
    assert.equal(quant.risk_level, 'HIGH');
    const forecast = quant.forecast as { expected: number; bull: number; bear: number };
    assert.ok(forecast.expected < lastPx);
  });

  it('reconcileForecastWithSetup corrects inverted LLM forecast predictions', () => {
    const setup = calcSwingTradeSetup({
      price: 200,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: { ATR_14: 6 },
    });
    const reconciled = reconcileForecastWithSetup(
      { expected: 240, bull: 260, bear: 210, confidence: 99 },
      200,
      setup,
      'BEARISH'
    );

    assert.ok(reconciled.expected < 200);
    assert.ok(reconciled.bear < reconciled.expected && reconciled.expected < reconciled.bull);
    assert.equal(reconciled.confidence, 88);
  });
});

describe('Asset-class prompt guidelines & report completeness validation', () => {
  it('returns distinct analytical guidelines per asset class (BTC vs altcoin, stock, index, commodity)', () => {
    const btcGuide = getAssetClassPromptGuidelines('crypto', 'BTC', 'bitcoin');
    const solGuide = getAssetClassPromptGuidelines('crypto', 'SOL', 'solana');
    const stockGuide = getAssetClassPromptGuidelines('stock', 'AMZN', 'AMZN');
    const indexGuide = getAssetClassPromptGuidelines('index', '^NDX', '^NDX');
    const goldGuide = getAssetClassPromptGuidelines('commodity', 'GC=F', 'GC=F');

    assert.match(btcGuide, /Binance Futures Funding Rate/i);
    assert.match(btcGuide, /S&P 500/);
    assert.match(solGuide, /u odnosu na BTC/i);
    assert.match(stockGuide, /overnight gap rizik/i);
    assert.match(indexGuide, /kamatne stope/i);
    assert.match(goldGuide, /DXY/);
  });

  it('embeds deterministic entry-edge R:R values into report prompts', () => {
    const setup = calcSwingTradeSetup({
      price: 255,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: { ATR_14: 8, SMA_20: 258 },
    });
    const { systemMsg, userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Amazon.com, Inc.',
      ticker: 'AMZN',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'AMZN',
      today: '06.12.2026.',
      price: 255,
      change: -1.1,
      series: [260, 258, 255],
      ind: { SMA_20: 258, SMA_50: 265, SMA_200: 240, ATR_14: 8, ATR_pct: 3.14, RSI_14: 44 },
      regime: { trend_regime: 'SIDEWAYS', rvol: 1.1, obv_trend: 'DISTRIBUCIJA' },
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: { recommendation: 'SELL', stance: 'BEARISH', risk_level: 'MEDIUM' },
      quantSetup: setup,
      quantForecast: { expected: 235.8, bull: 267, bear: 224.6, confidence: 70 },
      latestDollarVol: 4_200_000_000,
      newsResult: { sentiment_category: 'NEGATIVE', earnings_alert: false },
      heads: ['Amazon margins pressured'],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
    });

    assert.match(systemMsg, /standardnu berzansku terminologiju/i);
    assert.match(userMsg, new RegExp(`1:${setup.rr_entry_low}`));
    assert.match(userMsg, new RegExp(`1:${setup.rr_entry_high}`));
    assert.match(userMsg, /Meka invalidacija/i);
    assert.match(userMsg, /Specifične smernice za AKCIJE/i);
  });

  it('builds complete quantitative fallback report (sections 0–5) passing isCompleteReport', () => {
    const hist = makeHistory(200, 120, 0.002, 'up');
    const price = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(price, ind);

    const report = buildQuantitativeReport({
      instrumentName: 'Solana',
      ticker: 'SOL',
      assetType: 'crypto',
      price,
      change: 1.8,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength: {
        benchmark: 'BTC',
        asset_return_30d: 12.1,
        benchmark_return_30d: 5.4,
        spread_pct: 6.7,
        status: 'OUTPERFORM',
      },
      futures: {
        symbol: 'SOLUSDT',
        funding_rate_pct: 0.012,
        mark_price: price,
        open_interest: 1_500_000,
        open_interest_usd: Math.round(1_500_000 * price),
        bias: 'NEUTRAL',
      },
      orderBookZones: null,
      l2Summary: 'L2 DUBINA (SOL, ±2%): Bid $4.20M vs Ask $3.80M.',
      news: {
        overall_sentiment: 0.65,
        sentiment_category: 'POSITIVE',
        headlines: [{ text: 'Solana DeFi volume reaches monthly peak', sentiment: 'positive' }],
      },
      poly: 'Nema aktivnih relevantnih Polymarket tržišta.',
    });

    assert.equal(isCompleteReport(report), true);
    assert.match(report, /\*\*Rezime tehničke slike:\*\*/);
    assert.match(report, /\*\*Rezime fundamentalnog konteksta:\*\*/);
    assert.match(report, /\*\*Rezime swing plana:\*\*/);
    assert.match(report, /## 5\. Konačni zaključak/);
  });

  it('rejects truncated reports cut off before sections 3–5', () => {
    const truncated = `## 0. Izvršni rezime
${'Analiza tržišta. '.repeat(60)}
## 1. Tehnička analiza i Režim trenda (200D)
Tehnička slika je jasno silazna.`;

    assert.ok(truncated.length > 1000);
    assert.equal(isCompleteReport(truncated), false);
  });
});

describe('Live Macro Context (DXY & US 10Y) and Screener R:R edge logic', () => {
  const sampleMacro = {
    dxy: {
      symbol: 'DX-Y.NYB',
      label: 'US Dollar Index (DXY)',
      value: 105.4,
      change_1d_pct: 0.45,
      change_20d_pct: 2.35,
      unit: '' as const,
    },
    us10y: {
      symbol: '^TNX',
      label: 'US 10Y Prinos',
      value: 4.92,
      change_1d_pct: 0.82,
      change_20d_pct: 3.1,
      unit: '%' as const,
    },
    regime: 'Jačanje dolara (DXY +2.35% 20D) i rast prinosa (+3.10% 20D) vrše makro pritisak.',
    summary: 'DXY 105.40 (+0.45% 1D / +2.35% 20D) | US 10Y Prinos 4.92% (+0.82% 1D / +3.10% 20D)',
  };

  it('injects MacroContextInfo into commodity quant catalysts, prompts, and fallback report', () => {
    const hist = makeHistory(200, 2600, -0.001, 'flat');
    const price = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(price, ind);

    const quant = buildQuantitativeAnalysis({
      assetName: 'Gold Futures',
      ticker: 'GC=F',
      assetType: 'commodity',
      price,
      change24h: -0.6,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData: {
        overall_sentiment: 0.5,
        sentiment_category: 'NEUTRAL',
        headlines: [],
      },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
      macroContext: sampleMacro,
    });

    const catalysts = (quant.catalysts || []) as string[];
    assert.ok(
      catalysts.some((c) => c.includes('Makro okruženje') && c.includes('DXY 105.40')),
      'Expected macro catalyst line in commodity quant output'
    );

    const setup = quant.trade_setup as ReturnType<typeof calcSwingTradeSetup>;
    const forecast = quant.forecast as { expected: number; bull: number; bear: number; confidence: number };

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Gold Futures',
      ticker: 'GC=F',
      assetType: 'commodity',
      resolvedAssetType: 'commodity',
      resolvedAssetId: 'GC=F',
      today: '06.12.2026.',
      price,
      change: -0.6,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      regime,
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: {
        recommendation: String(quant.recommendation),
        stance: String(quant.stance),
        risk_level: String(quant.risk_level),
      },
      quantSetup: setup,
      quantForecast: forecast,
      latestDollarVol: null,
      newsResult: { sentiment_category: 'NEUTRAL', earnings_alert: false },
      heads: [],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
      macroContext: sampleMacro,
    });

    assert.match(userMsg, /Makro kontekst \(DXY & US 10Y Prinos, živo\):/);
    assert.match(userMsg, /DXY 105\.40/);
    assert.match(userMsg, /Specifične smernice za ROBE \/ FUTURES/i);

    const report = buildQuantitativeReport({
      instrumentName: 'Gold Futures',
      ticker: 'GC=F',
      assetType: 'commodity',
      price,
      change: -0.6,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih relevantnih Polymarket tržišta.',
      macroContext: sampleMacro,
    });

    assert.equal(isCompleteReport(report), true);
    assert.match(report, /\*\*Makro kontekst \(DXY & US 10Y Prinos\):\*\*/);
  });

  it('evaluates Screener best_rr and rr_meets_2 deterministically across LONG and SHORT setups', () => {
    const longSetup = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: { ATR_14: 4, SMA_20: 97, Swing_Low_20: 93, Swing_High_20: 106 },
    });
    const bestLongRr = Math.max(longSetup.risk_reward, longSetup.rr_entry_low ?? longSetup.risk_reward);
    assert.ok(bestLongRr >= 2.0, `Expected LONG entry edge best_rr (${bestLongRr}) >= 2.0`);

    const shortSetup = calcSwingTradeSetup({
      price: 255,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: { ATR_14: 9, SMA_20: 259, Swing_Low_20: 245, Swing_High_20: 268 },
    });
    const bestShortRr = Math.max(shortSetup.risk_reward, shortSetup.rr_entry_high ?? shortSetup.risk_reward);
    assert.ok(bestShortRr >= 2.0, `Expected SHORT entry edge best_rr (${bestShortRr}) >= 2.0`);
  });

  it('derives dist_to_entry_pct, target_pct, in_entry_zone, target_2, and extreme RSI cautions', () => {
    const longSetup = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: { ATR_14: 4, SMA_20: 97, Swing_Low_20: 93, Swing_High_20: 106 },
    });
    const obMetrics = deriveScreenerMetrics(
      100,
      { RSI_14: 74.2 },
      {
        recommendation: 'BUY',
        stance: 'BULLISH',
        risk_level: 'MEDIUM',
        trade_setup: longSetup,
        forecast: { confidence: 78 },
      }
    );
    assert.equal(obMetrics.rsi_caution, 'OVERBOUGHT_BUY');
    assert.equal(obMetrics.target_2, longSetup.target_2);
    assert.equal(obMetrics.model_confidence, 78);
    assert.ok(obMetrics.dist_to_entry_pct <= 0, 'LONG ideal entry edge should be at or below current price');
    assert.ok(obMetrics.target_pct > 0, 'LONG target_pct should be positive');
    assert.equal(typeof obMetrics.in_entry_zone, 'boolean');

    const shortSetup = calcSwingTradeSetup({
      price: 255,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: { ATR_14: 9, SMA_20: 259, Swing_Low_20: 245, Swing_High_20: 268 },
    });
    const osMetrics = deriveScreenerMetrics(
      255,
      { RSI_14: 27.1 },
      {
        recommendation: 'SELL',
        stance: 'BEARISH',
        risk_level: 'MEDIUM',
        trade_setup: shortSetup,
        forecast: { confidence: 72 },
      }
    );
    assert.equal(osMetrics.rsi_caution, 'OVERSOLD_SELL');
    assert.ok(osMetrics.dist_to_entry_pct >= 0, 'SHORT ideal entry edge should be at or above current price');
    assert.ok(osMetrics.target_pct < 0, 'SHORT target_pct should be negative');

    const inZoneMetrics = deriveScreenerMetrics(
      shortSetup.entry_low + (shortSetup.entry_high - shortSetup.entry_low) / 2,
      { RSI_14: 45 },
      {
        recommendation: 'SELL',
        stance: 'BEARISH',
        risk_level: 'LOW',
        trade_setup: shortSetup,
        forecast: { confidence: 70 },
      }
    );
    assert.equal(inZoneMetrics.in_entry_zone, true);
    assert.equal(inZoneMetrics.rsi_caution, null);
  });
});

