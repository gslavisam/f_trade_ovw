import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFinancialReportPrompts,
  buildReportNarrativeEnrichmentMessages,
  getAssetClassPromptGuidelines,
  isCompleteReport,
} from '../ai/promptBuilder.ts';
import {
  buildQuantitativeAnalysis,
  buildSignalExplanation,
  calcSwingTradeSetup,
  computeFullIndicators,
  computeMarketStructure,
  deriveMarketRegimeContext,
  describeStochasticZone,
  describeWilliamsRZone,
  getUsRegularSessionProgress,
  reconcileForecastWithSetup,
  sliceTrailingOneYear,
} from '../quant/calculator.ts';
import { getProviderCandidates } from '../ai/llmRouter.ts';
import {
  deriveMacroRiskMood,
  evaluateDataQuality,
  inferUsMarketSession,
  MultiAssetDataProvider,
} from '../providers/marketDataProvider.ts';
import {
  classifyNewsEventType,
  isQuotePageHeadline,
  PolymarketProvider,
  shouldEmitEarningsAlert,
} from '../providers/newsAndSentiment.ts';
import { SecEdgarProvider } from '../providers/secEdgarProvider.ts';
import {
  classifyAnalystMark,
  classifyTradingViewScore,
  parseTradingViewScannerRow,
  pickBestTradingViewStockSymbol,
} from '../providers/tradingViewProvider.ts';
import {
  buildQuantitativeReport,
  normalizeEkavicaText,
  sanitizeNarrativeEnrichment,
} from '../quant/reportBuilder.ts';
import { computeScreenerHeaderCards } from '../../shared/screenerStats.ts';
import { runForecastEngine } from '../quant/forecastEngine.ts';
import { deriveScreenerMetrics } from '../services/analysisOrchestrator.ts';
import { isEtfAsset, isStablecoinAsset } from '../types.ts';
import { SmartCache } from '../cacheManager.ts';
import {
  clampInt,
  createRateLimiter,
  isOriginAllowed,
  normalizeAssetType,
  parsePositiveId,
} from '../middleware.ts';
import { DailyHistoryService, ScreenerSnapshotService, type PriceHistoryPoint } from '../store.ts';
import {
  buildExternalResearchLinks,
  buildTradingViewUrl,
  getNewsImpactTag,
} from '../../src/utils/tradingView.ts';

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
  it('computes structural LONG stop/target & exact R:R edges and clamps entry_low above nearest SMA support', () => {
    const setup = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: {
        ATR_14: 4,
        SMA_20: 98.5,
        SMA_50: 95,
        Swing_Low_20: 93,
        Swing_High_20: 112,
        BB_lower: 94,
        BB_upper: 112.5,
      },
    });

    assert.equal(setup.direction, 'LONG');
    // Stop anchored below structural SMA_50 (95 - 0.35*4 = 93.6) and Target 1 anchored to Swing_High_20 (112)
    assert.equal(setup.stop_loss, 93.6);
    assert.equal(setup.target_1, 112);
    assert.ok(setup.target_2 > setup.target_1);
    assert.equal(setup.soft_invalidation, 98.5);
    assert.ok(setup.entry_low > 98.5, `Expected entry_low (${setup.entry_low}) > SMA20 soft invalidation (98.5)`);
    assert.ok(setup.rr_entry_low !== undefined && setup.rr_entry_high !== undefined);
    assert.ok(setup.rr_entry_low > setup.risk_reward && setup.risk_reward > setup.rr_entry_high);

    const expectedCurrentRR = Number(((112 - 100) / (100 - 93.6)).toFixed(2));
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

    assert.equal(regime.trend_regime, 'STRONG_UPTREND');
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

  it('detects DOWNTREND + DISTRIBUCIJA + earnings risk -> HIGH risk REDUCE/HOLD when RSI is deeply oversold (<30) and SELL when momentum has room', () => {
    const hist = makeHistory(200, 300, -0.004, 'down');
    const lastPx = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(lastPx, ind);

    assert.equal(regime.trend_regime, 'STRONG_DOWNTREND');
    assert.equal(regime.obv_trend, 'DISTRIBUCIJA');

    const quantOversold = buildQuantitativeAnalysis({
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

    assert.equal(quantOversold.market_outlook, 'BEARISH');
    assert.equal(quantOversold.trade_action, 'REDUCE');
    assert.equal(quantOversold.setup_status, 'CONDITIONAL');
    assert.equal(quantOversold.risk_level, 'HIGH');

    // Now test confirmed SHORT SELL when RSI is not oversold (>= 30) and room exists below price
    const indBearValid = {
      ...ind,
      RSI_14: 38.5,
      Low_52W: Number((lastPx * 0.72).toFixed(2)),
      Swing_Low_20: Number((lastPx * 0.78).toFixed(2)),
      BB_lower: Number((lastPx * 0.85).toFixed(2)),
    };
    const quantSell = buildQuantitativeAnalysis({
      assetName: 'Alphabet Inc.',
      ticker: 'GOOG',
      assetType: 'stock',
      price: lastPx,
      change24h: -2.4,
      fullIndicators: indBearValid,
      trendRegime: 'STRONG_DOWNTREND',
      rvol: 1.5,
      obvTrend: 'DISTRIBUCIJA',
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

    assert.equal(quantSell.stance, 'BEARISH');
    assert.equal(quantSell.trade_action, 'SELL');
    assert.equal(quantSell.recommendation, 'SELL');
    assert.equal(quantSell.setup_status, 'CONFIRMED');
    assert.equal(quantSell.risk_level, 'HIGH');
    const forecast = quantSell.forecast as { expected: number; bull: number; bear: number };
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
    assert.doesNotMatch(report, /Boldovani rezime sekcije|Rezime tehničke slike:|Rezime fundamentalnog konteksta:|Rezime swing plana:/i);
    assert.doesNotMatch(report, /konfluencija:\s*\d+%/i);
    assert.match(report, /Verovatnoća:\s*\*\*Nije procenjena\*\*/i);
    assert.match(report, /Strategija A: Pullback/);
    assert.match(report, /Strategija B: Breakout/);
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
      catalysts.some((c) => c.includes('Makro kontekst') && c.includes('DXY 105.40')),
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

    assert.match(userMsg, /Makro kontekst \(DXY & US 10Y Prinos — korelacija/);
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
    assert.match(report, /\*\*Makro kontekst \(DXY & US 10Y Prinos — korelacija\):\*\*/);
  });

  it('evaluates Screener best_rr and rr_meets_2 deterministically across LONG and SHORT structural setups', () => {
    const longSetup = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: { ATR_14: 4, SMA_20: 97, Swing_Low_20: 94, Swing_High_20: 112 },
    });
    const bestLongRr = Math.max(longSetup.risk_reward, longSetup.rr_entry_low ?? longSetup.risk_reward);
    assert.ok(bestLongRr >= 2.0, `Expected LONG entry edge best_rr (${bestLongRr}) >= 2.0`);

    const shortSetup = calcSwingTradeSetup({
      price: 255,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: { ATR_14: 9, SMA_20: 259, Swing_Low_20: 230, Swing_High_20: 268 },
    });
    const bestShortRr = Math.max(shortSetup.risk_reward, shortSetup.rr_entry_high ?? shortSetup.risk_reward);
    assert.ok(bestShortRr >= 2.0, `Expected SHORT entry edge best_rr (${bestShortRr}) >= 2.0`);

    // Tight ceiling (104.5) should yield low structural R:R (< 1.5), NOT hardcoded 1.60
    const cappedLong = calcSwingTradeSetup({
      price: 100,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: { ATR_14: 4, SMA_20: 97, Swing_Low_20: 93, Swing_High_20: 104.5 },
    });
    assert.equal(cappedLong.target_1, 104.5);
    assert.ok(cappedLong.risk_reward < 1.2, `Expected capped structural RR < 1.2, got ${cappedLong.risk_reward}`);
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

  it('anchors Target 1 directly to 52W floor and embeds Stop-vs-SMA, RSI 30-40, and risk-vs-exposure into prompts and fallback', () => {
    const ind: Record<string, number | null> = {
      ATR_14: 13.02,
      ATR_pct: 9.38,
      RSI_14: 34.6,
      SMA_20: 157.08,
      SMA_50: 194.71,
      SMA_200: 201.77,
      Swing_Low_20: 124.5,
      Swing_High_20: 185,
      BB_lower: 129.44,
      BB_upper: 184.72,
      Low_52W: 124.5,
      High_52W: 243.37,
    };
    const setup = calcSwingTradeSetup({
      price: 138.81,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: ind,
    });

    // Target 1 directly anchors to 52W Low ($124.50) rather than fantasy 2.4xATR below it
    assert.equal(setup.target_1, 124.5);
    assert.ok(setup.risk_reward < 1.0, `Expected structural R:R to 52W low < 1.0, got ${setup.risk_reward}`);

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'NVIDIA Corporation',
      ticker: 'NVDA',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'NVDA',
      today: '07.12.2026.',
      price: 138.81,
      change: -7.81,
      series: [152.55, 156.67, 151.72, 150.57, 138.81],
      ind,
      regime: { trend_regime: 'DOWNTREND', rvol: 0.9, obv_trend: 'DISTRIBUCIJA' },
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: { recommendation: 'HOLD', stance: 'BEARISH', market_outlook: 'BEARISH', trade_action: 'REDUCE', setup_status: 'CONDITIONAL', risk_level: 'HIGH' },
      quantSetup: setup,
      quantForecast: { expected: 112, bull: 158.34, bear: 89.33, confidence: 64 },
      latestDollarVol: 47_455_057_151,
      newsResult: { sentiment_category: 'NEUTRAL', earnings_alert: true, earnings_headline: '10-Q delay' },
      heads: ['[pre 23h · CNBC] Nvidia 10-Q delay adds to investor anxiety'],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
    });

    assert.match(userMsg, /NIJE još oversold jer je >= 30/);
    assert.match(userMsg, /ISPOD SMA_200 \(\$201\.77/);
    assert.match(userMsg, /nominalna veličina pozicije iznosi/);

    const fallback = buildQuantitativeReport({
      instrumentName: 'NVIDIA Corporation',
      ticker: 'NVDA',
      assetType: 'stock',
      price: 138.81,
      change: -7.81,
      series: [152.55, 156.67, 151.72, 150.57, 138.81],
      ind,
      trendRegime: 'DOWNTREND',
      rvol: 0.9,
      obvTrend: 'DISTRIBUCIJA',
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih relevantnih Polymarket tržišta.',
    });

    assert.equal(isCompleteReport(fallback), true);
    assert.match(fallback, /RVOL \(20D\)/);
    assert.match(fallback, /direktno vezan za \*\*52W dno \(\$124\.50\)\*\*/);
  });
});

describe('Phase 1 & Phase 2: Data Quality, Technical Engine v2, Structure Caution, SEC EDGAR & News', () => {
  it('enforces Data Quality INSUFFICIENT_DATA gate and STALE session note', () => {
    const shortHist = makeHistory(25, 100, 0.002, 'flat');
    const dqInsufficient = evaluateDataQuality({
      assetType: 'stock',
      price: 105,
      history: shortHist,
      minBarsRequired: 200,
    });
    assert.equal(dqInsufficient.status, 'INSUFFICIENT_DATA');
    assert.ok(dqInsufficient.missing_fields.includes('ohlcv_minimum_50d'));

    const fullHist = makeHistory(220, 100, 0.001, 'flat');
    const dqStale = evaluateDataQuality({
      assetType: 'stock',
      price: 120,
      history: fullHist,
      meta: {
        as_of_ts: Date.now() - 36 * 3600 * 1000,
        session: 'CLOSED',
        currency: 'USD',
        source: 'Yahoo Finance',
        adjustment: 'SPLIT_ADJUSTED',
      },
      minBarsRequired: 200,
    });
    assert.equal(dqStale.status, 'STALE');
    assert.ok(dqStale.stale_market_note && dqStale.stale_market_note.includes('CLOSED'));

    const quantInsufficient = buildQuantitativeAnalysis({
      assetName: 'Test Corp',
      ticker: 'TEST',
      assetType: 'stock',
      price: 105,
      change24h: 0.5,
      fullIndicators: computeFullIndicators(shortHist),
      trendRegime: 'RANGE',
      rvol: null,
      obvTrend: 'NEUTRALNO',
      newsSentimentData: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
      dataQuality: dqInsufficient,
    });
    assert.equal(quantInsufficient.trade_action, 'WAIT');
    assert.equal(quantInsufficient.setup_status, 'INSUFFICIENT_DATA');
  });

  it('classifies TRANSITION when price > SMA_200 but SMA_200 slope is negative, and RANGE when ADX < 18', () => {
    const transRegime = deriveMarketRegimeContext(105, {
      SMA_50: 102,
      SMA_200: 100,
      SMA_200_slope_pct: -0.6,
      SMA_50_slope_pct: 0.8,
      SMA_alignment: 0,
      ADX_14: 26,
      Plus_DI_14: 24,
      Minus_DI_14: 18,
      RSI_14: 55,
      MACD_histogram: 0.3,
      MACD_hist_dir_code: 1,
    });
    assert.equal(transRegime.trend_regime, 'TRANSITION');

    const rangeRegime = deriveMarketRegimeContext(101, {
      SMA_50: 100,
      SMA_200: 99,
      SMA_200_slope_pct: 0.1,
      SMA_50_slope_pct: 0.2,
      SMA_alignment: 0,
      ADX_14: 14.5,
      Plus_DI_14: 17,
      Minus_DI_14: 16,
      RSI_14: 51,
      MACD_histogram: 0.02,
      MACD_hist_dir_code: 0,
    });
    assert.equal(rangeRegime.trend_regime, 'RANGE');
  });

  it('does not auto-flip STRONG_UPTREND to SELL when RSI is overbought (>70)', () => {
    const hist = makeHistory(210, 100, 0.004, 'up');
    const lastPx = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    ind.RSI_14 = 74.5;
    ind.Stochastic_K = 88;
    const quant = buildQuantitativeAnalysis({
      assetName: 'Strong Trend Asset',
      ticker: 'STR',
      assetType: 'stock',
      price: lastPx,
      change24h: 1.4,
      fullIndicators: ind,
      trendRegime: 'STRONG_UPTREND',
      rvol: 1.3,
      obvTrend: 'AKUMULACIJA',
      newsSentimentData: { overall_sentiment: 0.65, sentiment_category: 'POSITIVE', headlines: [] },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
    });
    assert.equal(quant.market_outlook, 'BULLISH');
    assert.notEqual(quant.recommendation, 'SELL');
    assert.notEqual(quant.trade_action, 'SELL');
  });

  it('triggers ENTRY_CAUTION and WAIT trade_action when overhead resistance is < 0.5xATR without breakout', () => {
    const hist = makeHistory(60, 100, 0.001, 'flat');
    // Inject a clear prior swing pivot resistance just 0.3*ATR above current price
    const lastIdx = hist.length - 1;
    const px = hist[lastIdx].price;
    const pivotIdx = lastIdx - 10;
    const resistanceWall = Number((px + 1.0).toFixed(2));
    hist[pivotIdx - 2].high = px - 1;
    hist[pivotIdx - 1].high = px - 0.5;
    hist[pivotIdx].high = resistanceWall;
    hist[pivotIdx + 1].high = px - 0.5;
    hist[pivotIdx + 2].high = px - 1;

    const ind: Record<string, number | null> = {
      ATR_14: 4.0,
      ATR_pct: Number(((4.0 / px) * 100).toFixed(2)),
      SMA_20: Number((px - 1.5).toFixed(2)),
      SMA_50: Number((px - 4.0).toFixed(2)),
      SMA_200: Number((px - 8.0).toFixed(2)),
      Swing_Low_20: Number((px - 6.0).toFixed(2)),
      Swing_High_20: Number((resistanceWall + 5.0).toFixed(2)),
      RSI_14: 58,
      ADX_14: 26,
      Plus_DI_14: 25,
      Minus_DI_14: 15,
    };

    const ms = computeMarketStructure({
      history: hist,
      price: px,
      indicators: ind,
      rvol: 0.9,
      direction: 'LONG',
    });
    assert.equal(ms.entry_caution, true);
    assert.ok(ms.dist_to_resistance_atr < 0.5);

    const setup = calcSwingTradeSetup({
      price: px,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: ind,
      marketStructure: ms,
    });
    assert.equal(setup.entry_caution, true);
    assert.equal(setup.setup_quality, 'ENTRY_CAUTION');
    assert.ok(typeof setup.net_risk_reward === 'number' && setup.net_risk_reward < setup.risk_reward);

    const quant = buildQuantitativeAnalysis({
      assetName: 'Wall Test',
      ticker: 'WALL',
      assetType: 'stock',
      price: px,
      change24h: 0.5,
      fullIndicators: ind,
      trendRegime: 'UPTREND',
      rvol: 0.9,
      obvTrend: 'AKUMULACIJA',
      newsSentimentData: { overall_sentiment: 0.72, sentiment_category: 'POSITIVE', headlines: [] },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
      marketStructure: ms,
    });
    assert.equal(quant.market_outlook, 'BULLISH');
    assert.equal(quant.trade_action, 'WAIT');
    assert.equal(quant.setup_quality, 'ENTRY_CAUTION');
  });

  it('classifies news event types and enriches SEC EDGAR valuation ratios accurately', () => {
    assert.equal(classifyNewsEventType('NVIDIA Q3 earnings beat EPS estimates'), 'EARNINGS');
    assert.equal(classifyNewsEventType('Microsoft files Form 10-Q with SEC'), 'SEC_FILING');
    assert.equal(classifyNewsEventType('FTC launches antitrust lawsuit probe'), 'LITIGATION');
    assert.equal(classifyNewsEventType('Company raises full-year revenue guidance'), 'GUIDANCE');
    assert.equal(classifyNewsEventType('Analyst upgrades stock and hikes price target'), 'ANALYST');
    assert.equal(classifyNewsEventType('Fed FOMC signals slower interest rate cuts'), 'MACRO');

    const enriched = SecEdgarProvider._enrichWithPrice(
      {
        ticker: 'TEST',
        cik: '0000123456',
        entity_name: 'Test Inc.',
        revenue: 10_000_000_000,
        operating_income: 2_500_000_000,
        operating_margin_pct: 25,
        net_debt: 2_000_000_000,
        free_cash_flow: 2_000_000_000,
        shares_outstanding: 500_000_000,
        recent_filings: [{ form: '10-K', filing_date: '2026-02-20' }],
        source: 'SEC EDGAR',
      },
      100
    );
    assert.equal(enriched.computed_market_cap, 50_000_000_000);
    assert.equal(enriched.price_to_sales, 5);
    assert.equal(enriched.fcf_yield_pct, 4);
    assert.equal(enriched.ev_to_ebit, 20.8);
  });

  it('includes Data Quality, Technical Engine v2, and SEC EDGAR context in prompts and fallback report', () => {
    const hist = makeHistory(210, 150, 0.002, 'up');
    const price = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(price, ind);
    const ms = computeMarketStructure({ history: hist, price, indicators: ind, rvol: 1.2, direction: 'LONG' });
    const dq = evaluateDataQuality({
      assetType: 'stock',
      price,
      history: hist,
      meta: {
        as_of_ts: Date.now(),
        session: 'REGULAR',
        currency: 'USD',
        source: 'Yahoo Finance',
        adjustment: 'SPLIT_ADJUSTED',
      },
    });
    const sec = SecEdgarProvider._enrichWithPrice(
      {
        ticker: 'MSFT',
        cik: '0000789019',
        entity_name: 'Microsoft Corporation',
        latest_form: '10-K',
        fiscal_period_end: '2026-06-30',
        revenue: 245_000_000_000,
        operating_income: 109_000_000_000,
        operating_margin_pct: 44.5,
        net_debt: -20_000_000_000,
        free_cash_flow: 74_000_000_000,
        shares_outstanding: 7_430_000_000,
        recent_filings: [{ form: '10-Q', filing_date: '2026-10-30', description: 'Quarterly Report' }],
        source: 'SEC EDGAR',
      },
      price
    );

    const setup = calcSwingTradeSetup({
      price,
      stance: 'BULLISH',
      recommendation: 'BUY',
      indicators: ind,
      marketStructure: ms,
    });

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Microsoft Corporation',
      ticker: 'MSFT',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'MSFT',
      today: '07.12.2026.',
      price,
      change: 1.2,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      regime,
      relativeStrength: {
        benchmark: 'S&P 500',
        asset_return_30d: 7.4,
        benchmark_return_30d: 2.1,
        spread_pct: 5.3,
        status: 'OUTPERFORM',
        beta_1y: 1.12,
        realized_vol_1y_pct: 22.5,
        max_drawdown_1y_pct: -14.2,
      },
      l2Zones: null,
      futures: null,
      quantAnchor: {
        recommendation: 'BUY',
        stance: 'BULLISH',
        market_outlook: 'BULLISH',
        trade_action: 'BUY',
        setup_status: 'CONFIRMED',
        risk_level: 'LOW',
      },
      quantSetup: setup,
      quantForecast: { expected: Number((price * 1.04).toFixed(2)), bull: Number((price * 1.09).toFixed(2)), bear: Number((price * 0.96).toFixed(2)), confidence: 76 },
      latestDollarVol: 6_500_000_000,
      newsResult: { sentiment_category: 'POSITIVE', earnings_alert: false },
      heads: ['[ANALYST · pre 2h · Reuters] Microsoft cloud demand expands'],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
      dataQuality: dq,
      marketStructure: ms,
      secFundamentals: sec,
    });

    assert.match(userMsg, /Validacija podataka \(Data Quality Gate\):/);
    assert.match(userMsg, /Zvanični SEC EDGAR Fundamenti/);
    assert.match(userMsg, /ADX_14:/);

    const fallback = buildQuantitativeReport({
      instrumentName: 'Microsoft Corporation',
      ticker: 'MSFT',
      assetType: 'stock',
      price,
      change: 1.2,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength: {
        benchmark: 'S&P 500',
        asset_return_30d: 7.4,
        benchmark_return_30d: 2.1,
        spread_pct: 5.3,
        status: 'OUTPERFORM',
        beta_1y: 1.12,
        realized_vol_1y_pct: 22.5,
        max_drawdown_1y_pct: -14.2,
      },
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { overall_sentiment: 0.7, sentiment_category: 'POSITIVE', headlines: [] },
      poly: 'Nema aktivnih relevantnih Polymarket tržišta.',
      dataQuality: dq,
      marketStructure: ms,
      secFundamentals: sec,
      regimeDetail: regime,
    });

    assert.equal(isCompleteReport(fallback), true);
    assert.match(fallback, /SEC EDGAR Fundamenti/);
    assert.match(fallback, /ADX \(14\)/);
  });
});

describe('Sprint 1 Reliability: Stablecoins, Pullback vs Breakout, P0.2/P0.4/P0.5 & P1/P2 Polish', () => {
  it('suppresses swing BUY/SELL/R:R signals on stablecoins (USDT/USDC) and emits Peg report & prompt', () => {
    assert.equal(isStablecoinAsset('tether', 'USDT', 'Tether', 'crypto'), true);
    assert.equal(isStablecoinAsset('usd-coin', 'USDC', 'USD Coin', 'crypto'), true);
    assert.equal(isStablecoinAsset('bitcoin', 'BTC', 'Bitcoin', 'crypto'), false);

    const stableHist = makeHistory(200, 1.0, 0.0, 'flat').map((h) => ({
      ...h,
      price: 1.0002,
      open: 1.0,
      high: 1.0005,
      low: 0.9998,
    }));
    const ind = computeFullIndicators(stableHist);
    const quant = buildQuantitativeAnalysis({
      assetName: 'Tether',
      ticker: 'USDT',
      assetType: 'crypto',
      assetId: 'tether',
      price: 1.0002,
      change24h: 0.01,
      volume24h: 45_000_000_000,
      isStablecoin: true,
      fullIndicators: ind,
      trendRegime: 'STABLECOIN',
      rvol: 1.0,
      obvTrend: 'NEUTRALNO',
      newsSentimentData: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
    });

    assert.equal(quant.is_stablecoin, true);
    assert.equal(quant.trend_regime, 'STABLECOIN');
    assert.equal(quant.trade_action, 'HOLD');
    assert.equal(quant.recommendation, 'HOLD');
    const setup = quant.trade_setup as ReturnType<typeof calcSwingTradeSetup>;
    assert.equal(setup.risk_reward, 0);
    assert.equal(setup.direction, 'NEUTRAL');
    const metrics = quant.stablecoin_metrics as { peg_status: string; peg_deviation_pct: number };
    assert.equal(metrics.peg_status, 'PEGGED');
    assert.ok(Math.abs(metrics.peg_deviation_pct) < 0.3);

    const screenerStable = deriveScreenerMetrics(1.0002, ind, quant);
    assert.equal(screenerStable.is_stablecoin, true);
    assert.equal(screenerStable.risk_reward, 0);
    assert.equal(screenerStable.best_rr, 0);
    assert.equal(screenerStable.rr_meets_2, false);

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Tether',
      ticker: 'USDT',
      assetType: 'crypto',
      resolvedAssetType: 'crypto',
      resolvedAssetId: 'tether',
      today: '07.12.2026.',
      price: 1.0002,
      change: 0.01,
      series: [1.0, 1.0001, 1.0002],
      ind,
      regime: { trend_regime: 'STABLECOIN', rvol: 1.0, obv_trend: 'NEUTRALNO' },
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: quant,
      quantSetup: setup,
      latestDollarVol: 45_000_000_000,
      newsResult: { sentiment_category: 'NEUTRAL', earnings_alert: false },
      heads: [],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
      isStablecoin: true,
      stablecoinMetrics: quant.stablecoin_metrics as NonNullable<typeof quant.stablecoin_metrics> & never,
    });
    assert.match(userMsg, /STABLECOIN \(USD-pegged\)/);
    assert.match(userMsg, /bez Target 1\/2 ili R:R/i);

    const pegReport = buildQuantitativeReport({
      instrumentName: 'Tether',
      ticker: 'USDT',
      assetType: 'crypto',
      price: 1.0002,
      change: 0.01,
      series: [1.0, 1.0001, 1.0002],
      ind,
      trendRegime: 'STABLECOIN',
      rvol: 1.0,
      obvTrend: 'NEUTRALNO',
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih relevantnih Polymarket tržišta.',
      isStablecoin: true,
      stablecoinMetrics: quant.stablecoin_metrics as never,
    });
    assert.equal(isCompleteReport(pegReport), true);
    assert.match(pegReport, /Stablecoin Peg/);
    assert.doesNotMatch(pegReport, /Target 1/);
  });

  it('separates Pullback vs Breakout strategies (P0.3), enforces pure invalidation (P0.4) & NOT_ESTIMATED probability (P0.2)', () => {
    const setup = calcSwingTradeSetup({
      price: 64.41,
      stance: 'BULLISH',
      recommendation: 'HOLD',
      indicators: {
        ATR_14: 2.0,
        SMA_20: 63.66,
        SMA_50: 61.5,
        Swing_Low_20: 60.8,
        Swing_High_20: 64.89,
        BB_lower: 61.2,
        BB_upper: 65.5,
      },
    });

    assert.equal(setup.horizon, '3–14 trgovačkih dana');
    assert.equal(setup.probability_status, 'NOT_ESTIMATED');
    assert.ok(setup.pullback_strategy && setup.breakout_strategy);
    assert.ok(
      setup.pullback_strategy.entry_high <= setup.breakout_strategy.entry_low,
      `Pullback high (${setup.pullback_strategy.entry_high}) should not exceed Breakout low (${setup.breakout_strategy.entry_low})`
    );
    assert.notEqual(setup.pullback_strategy.risk_reward, 0);
    assert.notEqual(setup.breakout_strategy.risk_reward, 0);
    assert.doesNotMatch(setup.pullback_strategy.invalidation, /\bSHORT\b/i);
    assert.doesNotMatch(setup.breakout_strategy.invalidation, /\bSHORT\b/i);

    const shortSetup = calcSwingTradeSetup({
      price: 138.81,
      stance: 'BEARISH',
      recommendation: 'SELL',
      indicators: {
        ATR_14: 6.5,
        SMA_20: 145,
        SMA_50: 160,
        Swing_Low_20: 132,
        Swing_High_20: 155,
      },
    });
    assert.ok(shortSetup.pullback_strategy && shortSetup.breakout_strategy);
    assert.doesNotMatch(shortSetup.pullback_strategy.invalidation, /\bLONG\b/i);
    assert.doesNotMatch(shortSetup.breakout_strategy.invalidation, /\bLONG\b/i);
  });

  it('infers US market session without UNKNOWN and filters generic quote-page headlines', () => {
    // 2026-12-07 15:00 UTC (Monday regular hours) -> REGULAR
    const monRegular = Date.UTC(2026, 11, 7, 15, 0, 0);
    assert.equal(inferUsMarketSession(monRegular, monRegular - 60_000), 'REGULAR');
    // Saturday -> CLOSED
    const sat = Date.UTC(2026, 11, 5, 15, 0, 0);
    assert.equal(inferUsMarketSession(sat, sat - 60_000), 'CLOSED');

    assert.equal(isQuotePageHeadline('MGA Stock Price Today | Magna International Live Chart'), true);
    assert.equal(isQuotePageHeadline('Magna International Reports Q3 Margin Expansion'), false);
  });

  it('enriches SEC EDGAR with TTM + standalone quarter + explicit FCF Yield formula (P0.5)', () => {
    const enriched = SecEdgarProvider._enrichWithPrice(
      {
        ticker: 'MGA',
        cik: '0000749098',
        entity_name: 'MAGNA INTERNATIONAL INC',
        latest_form: '40-F',
        fiscal_period_end: '2025-12-31',
        valuation_basis: 'TTM',
        valuation_period_label: 'TTM (2025-10 – 2026-09)',
        revenue: 42_000_000_000,
        operating_income: 2_100_000_000,
        operating_margin_pct: 5.0,
        net_debt: 3_500_000_000,
        free_cash_flow: 1_200_000_000,
        ttm_revenue: 43_000_000_000,
        ttm_operating_income: 2_300_000_000,
        ttm_free_cash_flow: 1_500_000_000,
        ttm_period_label: 'TTM (2025-10 – 2026-09)',
        latest_quarter: {
          form: '6-K',
          fiscal_period_end: '2026-09-30',
          filed_date: '2026-11-01',
          revenue: 10_900_000_000,
          operating_income: 610_000_000,
          operating_margin_pct: 5.6,
          free_cash_flow: 420_000_000,
        },
        shares_outstanding: 286_000_000,
        recent_filings: [{ form: '40-F', filing_date: '2026-03-27' }],
        source: 'SEC EDGAR',
      },
      64.41
    );

    assert.ok(enriched.fcf_yield_formula && enriched.fcf_yield_formula.includes('MCap'));
    assert.ok(enriched.fcf_yield_formula && enriched.fcf_yield_formula.includes('TTM'));
    assert.equal(enriched.latest_quarter?.form, '6-K');
  });

  it('builds deterministic 3-point signal explanations for WAIT, BUY, SELL, and STABLECOIN', () => {
    const setup = calcSwingTradeSetup({
      price: 64.41,
      stance: 'BULLISH',
      recommendation: 'HOLD',
      indicators: {
        ATR_14: 2.0,
        SMA_20: 63.66,
        Swing_Low_20: 60.8,
        Swing_High_20: 64.89,
      },
    });
    setup.entry_caution = true;

    const waitExpl = buildSignalExplanation({
      assetName: 'Magna International',
      ticker: 'MGA',
      price: 64.41,
      trendRegime: 'RANGE',
      marketOutlook: 'BULLISH',
      tradeAction: 'WAIT',
      setupStatus: 'CONDITIONAL',
      tradeSetup: setup,
      indicators: { RSI_14: 58.2, ATR_pct: 3.1 },
      rvol: 1.05,
    });
    assert.match(waitExpl.why_signal, /WAIT/);
    assert.ok(waitExpl.what_changes.includes(String(setup.resistance_level)));
    assert.ok(waitExpl.main_risk.includes(String(setup.resistance_level)));

    const buyExpl = buildSignalExplanation({
      assetName: 'Nvidia',
      ticker: 'NVDA',
      price: 140,
      trendRegime: 'STRONG_UPTREND',
      marketOutlook: 'BULLISH',
      tradeAction: 'BUY',
      setupStatus: 'CONFIRMED',
      tradeSetup: setup,
      indicators: { RSI_14: 61, ATR_pct: 2.8 },
      rvol: 1.4,
      earningsAlert: true,
    });
    assert.match(buyExpl.why_signal, /STRONG_UPTREND/);
    assert.match(buyExpl.main_risk, /Earnings/);

    const sellExpl = buildSignalExplanation({
      assetName: 'Sample Bear',
      ticker: 'BEAR',
      price: 50,
      trendRegime: 'DOWNTREND',
      marketOutlook: 'BEARISH',
      tradeAction: 'SELL',
      setupStatus: 'CONFIRMED',
      tradeSetup: setup,
      indicators: { RSI_14: 29.5, ATR_pct: 3.2 },
    });
    assert.match(sellExpl.why_signal, /DOWNTREND/);
    assert.match(sellExpl.main_risk, /short squeeze/i);

    const stableExpl = buildSignalExplanation({
      assetName: 'Tether',
      ticker: 'USDT',
      price: 1.0,
      trendRegime: 'STABLECOIN',
      isStablecoin: true,
      stablecoinMetrics: {
        peg_target: 1.0,
        peg_deviation_pct: 0.01,
        peg_status: 'PEGGED',
        volume_24h_usd: 1_000_000_000,
        issuer_risk_note: 'Rezerve',
      },
    });
    assert.match(stableExpl.why_signal, /\$1\.00/);
    assert.match(stableExpl.main_risk, /depeg/i);
  });

  it('maps TradingView symbols and news impact tags accurately', () => {
    assert.equal(
      buildTradingViewUrl('BTC', 'crypto', 'bitcoin'),
      'https://www.tradingview.com/chart/?symbol=BINANCE%3ABTCUSDT'
    );
    assert.equal(
      buildTradingViewUrl('USDT', 'crypto', 'tether'),
      'https://www.tradingview.com/chart/?symbol=CRYPTO%3AUSDTUSD'
    );
    assert.equal(
      buildTradingViewUrl('SPX', 'index', 's-p-500'),
      'https://www.tradingview.com/chart/?symbol=SP%3ASPX'
    );
    assert.equal(
      buildTradingViewUrl('^IXIC', 'index', '^IXIC'),
      'https://www.tradingview.com/chart/?symbol=NASDAQ%3AIXIC'
    );
    assert.equal(
      buildTradingViewUrl('^GDAXI', 'index', '^GDAXI'),
      'https://www.tradingview.com/chart/?symbol=XETR%3ADAX'
    );
    assert.equal(
      buildTradingViewUrl('^FTSE', 'index', '^FTSE'),
      'https://www.tradingview.com/chart/?symbol=FTSE%3AUKX'
    );
    assert.equal(
      buildTradingViewUrl('^FCHI', 'index', '^FCHI'),
      'https://www.tradingview.com/chart/?symbol=EURONEXT%3APX1'
    );
    assert.equal(
      buildTradingViewUrl('^STOXX50E', 'index', '^STOXX50E'),
      'https://www.tradingview.com/chart/?symbol=TVC%3ASX5E'
    );
    assert.equal(
      buildTradingViewUrl('^N225', 'index', '^N225'),
      'https://www.tradingview.com/chart/?symbol=TVC%3ANI225'
    );
    assert.equal(
      buildTradingViewUrl('^HSI', 'index', '^HSI'),
      'https://www.tradingview.com/chart/?symbol=HSI%3AHSI'
    );
    assert.equal(
      buildTradingViewUrl('GC=F', 'commodity', 'gold'),
      'https://www.tradingview.com/chart/?symbol=COMEX%3AGC1!'
    );
    assert.equal(
      buildTradingViewUrl('NVDA', 'stock', 'NVDA'),
      'https://www.tradingview.com/chart/?symbol=NVDA'
    );

    assert.equal(getNewsImpactTag({ sentiment: 'positive', event_type: 'ANALYST' }).label, 'Podrška ceni');
    assert.equal(getNewsImpactTag({ sentiment: 'negative', event_type: 'MARKET_MOVE' }).label, 'Pritisak na cenu');
    assert.equal(getNewsImpactTag({ sentiment: 'neutral', event_type: 'EARNINGS' }).label, 'Rizik iznenađenja');
    assert.equal(getNewsImpactTag({ sentiment: 'neutral', event_type: 'GENERAL' }).label, 'Informativno');

    const stockLinks = buildExternalResearchLinks('AAPL', 'stock', 'AAPL');
    assert.equal(stockLinks.find((l) => l.id === 'google_finance')?.url, 'https://www.google.com/finance/?q=AAPL');
    assert.equal(stockLinks.find((l) => l.id === 'perplexity_finance')?.url, 'https://www.perplexity.ai/finance/AAPL');
    assert.equal(stockLinks.find((l) => l.id === 'yahoo_finance')?.url, 'https://finance.yahoo.com/quote/AAPL');
    assert.equal(stockLinks.find((l) => l.id === 'finviz')?.url, 'https://finviz.com/quote.ashx?t=AAPL');

    const cryptoLinks = buildExternalResearchLinks('BTC', 'crypto', 'bitcoin');
    assert.equal(cryptoLinks.find((l) => l.id === 'google_finance')?.url, 'https://www.google.com/finance/quote/BTC-USD');
    assert.equal(cryptoLinks.find((l) => l.id === 'coinglass')?.url, 'https://www.coinglass.com/currencies/BTC');

    const indexLinks = buildExternalResearchLinks('^GSPC', 'index', '^GSPC');
    assert.equal(indexLinks.find((l) => l.id === 'google_finance')?.url, 'https://www.google.com/finance/quote/.INX:INDEXSP');
    assert.equal(indexLinks.find((l) => l.id === 'yahoo_finance')?.url, 'https://finance.yahoo.com/quote/%5EGSPC');

    const commLinks = buildExternalResearchLinks('GC=F', 'commodity', 'GC=F');
    assert.equal(commLinks.find((l) => l.id === 'google_finance')?.url, 'https://www.google.com/finance/');
    assert.equal(commLinks.find((l) => l.id === 'yahoo_finance')?.url, 'https://finance.yahoo.com/quote/GC%3DF');
  });
});

describe('TypeScript Forecast Engine v1 (AI Report)', () => {
  it('returns INSUFFICIENT_HISTORY below 200 bars and NOT_APPLICABLE for stablecoins', () => {
    const shortHist = makeHistory(140, 100, 0.001, 'flat');
    const insuff = runForecastEngine({ history: shortHist, assetType: 'stock', currentPrice: 115 });
    assert.equal(insuff.status, 'INSUFFICIENT_HISTORY');
    assert.equal(insuff.horizons.length, 0);

    const stableRes = runForecastEngine({
      history: makeHistory(300, 1.0, 0, 'flat'),
      assetType: 'crypto',
      currentPrice: 1.0,
      isStablecoin: true,
    });
    assert.equal(stableRes.status, 'NOT_APPLICABLE');
    assert.equal(stableRes.horizons.length, 0);
  });

  it('evaluates 3 models with rolling error and empirical 80% intervals on 600+ observations', () => {
    const hist600 = makeHistory(620, 80, 0.0008, 'up');
    const lastPx = hist600[hist600.length - 1].price;

    const stockForecast = runForecastEngine({
      history: hist600,
      assetType: 'stock',
      currentPrice: lastPx,
    });
    assert.equal(stockForecast.status, 'FULL');
    assert.equal(stockForecast.calendar_label, 'trgovački dani');
    assert.equal(stockForecast.model_scores.length, 3);
    assert.ok(stockForecast.selected_model);
    assert.equal(stockForecast.horizons.length, 3);

    for (const h of stockForecast.horizons) {
      assert.equal(h.calendar_unit, 'trgovačkih dana');
      assert.equal(h.nominal_coverage_pct, 80);
      assert.ok(h.interval_low <= h.expected_price && h.expected_price <= h.interval_high);
      assert.ok(h.historical_mape_pct >= 0);
      assert.ok(h.empirical_coverage_pct !== null && h.empirical_coverage_pct >= 50 && h.empirical_coverage_pct <= 100);
    }

    const cryptoForecast = runForecastEngine({
      history: makeHistory(260, 50000, 0.001, 'up'),
      assetType: 'crypto',
      currentPrice: 64000,
    });
    assert.equal(cryptoForecast.status, 'EXPERIMENTAL');
    assert.equal(cryptoForecast.calendar_label, 'kalendarski dani');
    assert.equal(cryptoForecast.horizons[1].horizon_days, 7);
    assert.equal(cryptoForecast.horizons[1].calendar_unit, 'kalendarskih dana');
  });

  it('embeds Forecast Engine v1 table into quantitative report and AI report prompts', () => {
    const hist600 = makeHistory(600, 100, 0.0006, 'up');
    const price = hist600[hist600.length - 1].price;
    const ind = computeFullIndicators(hist600);
    const regime = deriveMarketRegimeContext(price, ind);
    const forecastEngine = runForecastEngine({
      history: hist600,
      assetType: 'stock',
      currentPrice: price,
    });

    const quant = buildQuantitativeAnalysis({
      assetName: 'Nvidia',
      ticker: 'NVDA',
      assetType: 'stock',
      price,
      change24h: 1.4,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData: { overall_sentiment: 0.6, sentiment_category: 'POSITIVE', headlines: [] },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
    });

    const report = buildQuantitativeReport({
      instrumentName: 'Nvidia',
      ticker: 'NVDA',
      assetType: 'stock',
      price,
      change: 1.4,
      series: hist600.slice(-10).map((p) => p.price),
      ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { sentiment_category: 'POSITIVE', headlines: [] },
      poly: 'Nema aktivnih tržišta.',
      regimeDetail: regime,
      forecastEngine,
    });

    assert.equal(isCompleteReport(report), true);
    assert.match(report, /Forecast Engine v1/);
    assert.match(report, /Empirijski 80% opseg/);
    assert.match(report, /\*\*3D\*\*/);
    assert.match(report, /\*\*7D\*\*/);
    assert.match(report, /\*\*14D\*\*/);

    const prompts = buildFinancialReportPrompts({
      instrumentName: 'Nvidia',
      ticker: 'NVDA',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'NVDA',
      today: '07.12.2026.',
      price,
      change: 1.4,
      series: hist600.slice(-10).map((p) => p.price),
      ind,
      regime,
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: quant,
      quantSetup: quant.trade_setup as never,
      latestDollarVol: 1_000_000_000,
      newsResult: { sentiment_category: 'POSITIVE' },
      heads: [],
      polyResult: 'Nema aktivnih tržišta.',
      forecastEngine,
    });

    assert.match(prompts.userMsg, /Statistički Forecast Engine v1/);
    assert.match(prompts.userMsg, /Empirijski 80% opseg/);
  });
});

describe('Audit fixes: 52W 1Y slicing, Intraday RVOL, ADX<18 Regime, Oscillator Guards & .env Model Ordering', () => {
  it('computes 52W High/Low strictly on trailing 1Y window even when 750 bars are passed', () => {
    const dayMs = 24 * 3600 * 1000;
    const endTs = Date.UTC(2026, 11, 7, 20, 0, 0);
    const hist750: PriceHistoryPoint[] = [];
    for (let i = 0; i < 750; i++) {
      const ts = endTs - (749 - i) * dayMs;
      // Older 2Y low of $164 vs trailing 1Y low of $243
      const price = i < 200 ? 164 : i < 500 ? 250 + (i % 10) : 244 + (i - 500) * 0.45;
      hist750.push({
        date: `D${i}`,
        ts,
        open: price,
        high: price + 1,
        low: price - 0.5,
        price,
        volume: 40_000_000,
      });
    }

    const oneYear = sliceTrailingOneYear(hist750, 'stock');
    assert.ok(oneYear.length >= 360 && oneYear.length <= 366);
    const ind = computeFullIndicators(hist750, { assetType: 'stock', session: 'CLOSED' });
    assert.ok((ind.Low_52W ?? 0) > 240, `Expected 52W low > 240 (trailing 1Y), got ${ind.Low_52W}`);
  });

  it('normalizes intraday RVOL during US regular session instead of showing partial-volume artifact', () => {
    const dayMs = 24 * 3600 * 1000;
    // Monday 2026-12-07 11:30 AM ET = 16:30 UTC (2 hours = 120/390 = 0.308 elapsed)
    const nowMs = Date.UTC(2026, 11, 7, 16, 30, 0);
    const prog = getUsRegularSessionProgress(nowMs, nowMs - 5 * 60_000);
    assert.equal(prog.isIntradayRegular, true);
    assert.ok(prog.elapsedFraction > 0.28 && prog.elapsedFraction < 0.33);

    const hist: PriceHistoryPoint[] = [];
    for (let i = 0; i < 30; i++) {
      const isLast = i === 29;
      hist.push({
        date: `D${i}`,
        ts: isLast ? nowMs - 5 * 60_000 : nowMs - (29 - i) * dayMs,
        open: 340,
        high: 345,
        low: 338,
        price: 342,
        volume: isLast ? 13_500_000 : 44_000_000,
      });
    }
    const ind = computeFullIndicators(hist, { assetType: 'stock', session: 'REGULAR', nowMs });
    assert.equal(ind.RVOL_intraday_adjusted, 1);
    assert.ok((ind.RVOL ?? 0) > 0.9 && (ind.RVOL ?? 0) < 1.1, `Expected normalized RVOL ~1.0x, got ${ind.RVOL}`);
  });

  it('prevents UPTREND when ADX < 18 and -DI > +DI below SMA_20, and enforces oscillator/debt guards', () => {
    const regime = deriveMarketRegimeContext(343.1, {
      SMA_20: 351.6,
      SMA_50: 340.0,
      SMA_200: 307.5,
      SMA_50_slope_pct: 1.4,
      SMA_200_slope_pct: 0.9,
      SMA_alignment: 1,
      ADX_14: 12.2,
      Plus_DI_14: 19.8,
      Minus_DI_14: 27.9,
      RSI_14: 44.3,
      MACD_histogram: -1.2,
      MACD_hist_dir_code: -1,
    });
    assert.equal(regime.trend_regime, 'TRANSITION');
    assert.match(describeStochasticZone(27.8), /NIJE oversold/i);
    assert.match(describeWilliamsRZone(-72.2), /NIJE oversold/i);
  });

  it('orders AI providers and model fallbacks strictly from .env with generic openrouter/free fallback', () => {
    const candidates = getProviderCandidates({
      ACTIVE_AI_PROVIDER: 'openrouter,groq',
      OPENROUTER_API_KEY: 'sk-or-test-key-1234567890',
      OPENROUTER_MODEL: 'nvidia/nemotron-3.5-super-vl:free,nvidia/nemotron-3.5-lightning:free',
      GROQ_API_KEY: 'gsk_test_key_1234567890',
      GROQ_MODEL: 'openai/gpt-oss-120b,llama-3.3-70b-versatile',
    });

    assert.equal(candidates[0].provider, 'openrouter');
    assert.deepEqual(candidates[0].models, [
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
      'openrouter/free',
    ]);
    assert.equal(candidates[1].provider, 'groq');
    assert.deepEqual(candidates[1].models, ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']);
  });

  it('supports paid Anthropic provider with ordered models and places it first by default when ACTIVE_AI_PROVIDER is unset', () => {
    const defaultCand = getProviderCandidates({
      ACTIVE_AI_PROVIDER: '',
      ANTHROPIC_API_KEY: 'sk-ant-test-key-1234567890',
      ANTHROPIC_MODEL: 'claude-haiku-5-5,claude-sonnet-5-5',
      OPENROUTER_API_KEY: 'sk-or-test-key-1234567890',
      OPENROUTER_MODEL: 'baidu/ernie-5.5-flash-preview:free',
    });

    assert.equal(defaultCand[0].provider, 'anthropic');
    assert.equal(defaultCand[0].kind, 'anthropic');
    assert.deepEqual(defaultCand[0].models, ['claude-haiku-5-5', 'claude-sonnet-5-5']);
    assert.equal(defaultCand[1].provider, 'openrouter');
    assert.deepEqual(defaultCand[1].models, [
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
      'openrouter/free',
    ]);

    const openrouterFirst = getProviderCandidates({
      ACTIVE_AI_PROVIDER: 'openrouter,nvidia',
      ANTHROPIC_API_KEY: 'sk-ant-test-key-1234567890',
      ANTHROPIC_MODEL: 'claude-haiku-5-5',
      OPENROUTER_API_KEY: 'sk-or-test-key-1234567890',
      NVIDIA_API_KEY: 'nvapi-test-key-1234567890',
      NVIDIA_MODEL: 'z-ai/glm-5.3-flash',
    });
    assert.equal(openrouterFirst[0].provider, 'openrouter');
    assert.equal(openrouterFirst[1].provider, 'nvidia');
    assert.deepEqual(openrouterFirst[1].models, ['z-ai/glm-5.3-flash']);
    assert.equal(openrouterFirst[2].provider, 'anthropic');
  });

  it('computes independent SL distance & position size for Strategy A/B and checks Net Debt < 1.5x Operating CF under heavy CapEx', () => {
    const hist = makeHistory(220, 180, 0.001, 'up');
    const price = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist, { assetType: 'stock', session: 'CLOSED' });
    const regime = deriveMarketRegimeContext(price, ind);
    const ms = computeMarketStructure({ history: hist, price, indicators: ind, rvol: 1.0, direction: 'LONG' });
    const setup = calcSwingTradeSetup({
      price,
      stance: 'BULLISH',
      recommendation: 'HOLD',
      indicators: ind,
      marketStructure: ms,
    });

    assert.ok((setup.pullback_strategy?.stop_distance_pct ?? 0) > 0);
    assert.ok((setup.pullback_strategy?.position_size_pct ?? 0) > 0);
    assert.ok((setup.breakout_strategy?.stop_distance_pct ?? 0) > 0);
    assert.ok((setup.breakout_strategy?.position_size_pct ?? 0) > 0);

    // High CapEx scenario: net_debt=$70B, FCF=$50B (ratio 1.4x >= 1.0), Operating CF=$120B (ratio 0.58x < 1.5)
    const secHeavyCapex = SecEdgarProvider._enrichWithPrice(
      {
        ticker: 'GOOGL',
        cik: '0001652044',
        entity_name: 'Alphabet Inc.',
        latest_form: '10-K',
        revenue: 350_000_000_000,
        operating_income: 112_000_000_000,
        operating_margin_pct: 32.0,
        cash_and_equivalents: 95_000_000_000,
        total_debt: 165_000_000_000,
        net_debt: 70_000_000_000,
        operating_cash_flow: 120_000_000_000,
        capex: 70_000_000_000,
        free_cash_flow: 50_000_000_000,
        shares_outstanding: 12_000_000_000,
        recent_filings: [{ form: '10-K', filing_date: '2026-02-05' }],
        source: 'SEC EDGAR',
      },
      price
    );

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Alphabet Inc.',
      ticker: 'GOOGL',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'GOOGL',
      today: '08.12.2026.',
      price,
      change: 0.5,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      regime,
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: { market_outlook: 'NEUTRAL', trade_action: 'HOLD', setup_status: 'CONDITIONAL', risk_level: 'LOW' },
      quantSetup: setup,
      latestDollarVol: 2_000_000_000,
      newsResult: { sentiment_category: 'NEUTRAL' },
      heads: [],
      polyResult: 'Nema aktivnih tržišta.',
      marketStructure: ms,
      secFundamentals: secHeavyCapex,
    });

    assert.match(userMsg, /SL distanca/);
    assert.match(userMsg, /Strategiju A .* i Strategiju B/);
    assert.match(userMsg, /Operating CF-a .* < 1\.5× prag/);
    assert.match(userMsg, /CapEx ciklus/);

    const fallback = buildQuantitativeReport({
      instrumentName: 'Alphabet Inc.',
      ticker: 'GOOGL',
      assetType: 'stock',
      price,
      change: 0.5,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih tržišta.',
      marketStructure: ms,
      secFundamentals: secHeavyCapex,
      regimeDetail: regime,
    });

    assert.match(fallback, /Strategija A \(.*SL\) →/);
    assert.match(fallback, /Strategija B \(.*SL\) →/);
    assert.match(fallback, /Operating CF-a < 1\.5×/);
  });
});

describe('Persistent SQLite Daily History & Incremental Delta Sync', () => {
  const dayMs = 24 * 3600 * 1000;

  function makeDatedBars(count: number, startDayUtcMs: number, basePrice = 100, scale = 1): PriceHistoryPoint[] {
    const out: PriceHistoryPoint[] = [];
    for (let i = 0; i < count; i++) {
      const ts = startDayUtcMs + i * dayMs + 20 * 3600 * 1000; // 20:00 UTC
      const px = Number(((basePrice + i * 0.5) / scale).toFixed(2));
      out.push({
        date: new Date(ts).toISOString().slice(0, 10),
        ts,
        open: px,
        high: Number((px + 1 / scale).toFixed(2)),
        low: Number((px - 1 / scale).toFixed(2)),
        price: px,
        volume: 1_000_000 + i * 1000,
      });
    }
    return out;
  }

  it('upserts daily bars by bar_day, updates intraday candle without duplicating, and persists metadata', () => {
    const testId = '__test_upsert_bar_day__';
    DailyHistoryService.clearBars(testId, 'stock');
    try {
      const start = Date.UTC(2026, 9, 1, 0, 0, 0);
      const initial = makeDatedBars(10, start, 200);
      DailyHistoryService.upsertBars(testId, 'stock', initial, {
        replaceAll: true,
        coveredDays: 260,
        meta: { as_of_ts: initial[9].ts, session: 'REGULAR', currency: 'USD', source: 'Yahoo Finance', adjustment: 'SPLIT_ADJUSTED' },
        nowMs: start + 10 * dayMs,
      });

      const firstRead = DailyHistoryService.getBars(testId, 'stock');
      assert.equal(firstRead.bars.length, 10);
      assert.equal(firstRead.coveredDays, 260);

      // Same UTC day as bar[9] (different hour/minute) + 1 new day -> total should be 11, not 12
      const sameDayUpdate: PriceHistoryPoint = {
        ...initial[9],
        ts: Number(initial[9].ts) + 3600 * 1000,
        price: 299.99,
        volume: 2_500_000,
      };
      const nextDayBar = makeDatedBars(1, start + 10 * dayMs, 305)[0];
      DailyHistoryService.upsertBars(testId, 'stock', [sameDayUpdate, nextDayBar], {
        replaceAll: false,
        nowMs: start + 11 * dayMs,
      });

      const secondRead = DailyHistoryService.getBars(testId, 'stock');
      assert.equal(secondRead.bars.length, 11);
      assert.equal(secondRead.bars[9].price, 299.99);
      assert.equal(secondRead.bars[10].price, 305);
      assert.equal(secondRead.coveredDays, 260);
    } finally {
      DailyHistoryService.clearBars(testId, 'stock');
    }
  });

  it('syncs full baseline once, skips network within TTL, merges deltas, and resets on stock split', async () => {
    const testId = '__TEST_DELTA_SPLIT__';
    DailyHistoryService.clearBars(testId, 'stock');
    try {
      const start = Date.UTC(2025, 0, 1, 0, 0, 0);
      const baseBars = makeDatedBars(260, start, 100, 1);
      const fetchedReqDays: number[] = [];
      let clockMs = start + 260 * dayMs;
      let splitActive = false;
      let extraDayOffset = 0;

      const mockFetchYahoo = async (_ticker: string, days: number) => {
        fetchedReqDays.push(days);
        const scale = splitActive ? 10 : 1; // simulate 10:1 stock split
        const full = makeDatedBars(260 + extraDayOffset, start, 100, scale);
        const slice = days >= 200 ? full : full.slice(-days);
        return {
          history: slice,
          meta: {
            as_of_ts: Number(slice[slice.length - 1].ts),
            session: 'CLOSED' as const,
            currency: 'USD',
            source: 'Mock Yahoo',
            adjustment: 'SPLIT_ADJUSTED' as const,
          },
        };
      };

      // 1) Cold start -> fetches full 750d
      const r1 = await MultiAssetDataProvider.syncDailyHistoryWithMeta(testId, 'stock', 750, false, {
        fetchYahoo: mockFetchYahoo,
        nowMs: () => clockMs,
        deltaTtlMs: 180_000,
        deltaDays: 30,
      });
      assert.deepEqual(fetchedReqDays, [750]);
      assert.equal(r1.history.length, 260);

      // 2) Warm call within 3-min TTL -> zero network fetches
      clockMs += 60_000;
      const r2 = await MultiAssetDataProvider.syncDailyHistoryWithMeta(testId, 'stock', 750, false, {
        fetchYahoo: mockFetchYahoo,
        nowMs: () => clockMs,
        deltaTtlMs: 180_000,
        deltaDays: 30,
      });
      assert.deepEqual(fetchedReqDays, [750]);
      assert.equal(r2.history.length, 260);

      // 3) After TTL expires + 2 new days arrive -> fetches ONLY 30d delta and merges cleanly
      clockMs += 2 * dayMs;
      extraDayOffset = 2;
      const r3 = await MultiAssetDataProvider.syncDailyHistoryWithMeta(testId, 'stock', 750, false, {
        fetchYahoo: mockFetchYahoo,
        nowMs: () => clockMs,
        deltaTtlMs: 180_000,
        deltaDays: 30,
      });
      assert.deepEqual(fetchedReqDays, [750, 30]);
      assert.equal(r3.history.length, 262);
      assert.equal(r3.history[0].price, baseBars[0].price);

      // 4) Stock split happens (10:1) -> 30d delta shows scale mismatch and automatically triggers full 750d reset
      clockMs += dayMs;
      extraDayOffset = 3;
      splitActive = true;
      const r4 = await MultiAssetDataProvider.syncDailyHistoryWithMeta(testId, 'stock', 750, false, {
        fetchYahoo: mockFetchYahoo,
        nowMs: () => clockMs,
        deltaTtlMs: 180_000,
        deltaDays: 30,
      });
      assert.deepEqual(fetchedReqDays, [750, 30, 30, 750]);
      assert.equal(r4.history.length, 263);
      assert.equal(r4.history[0].price, Number((baseBars[0].price / 10).toFixed(2)));
    } finally {
      DailyHistoryService.clearBars(testId, 'stock');
    }
  });
});

describe('TradingView Scanner Consensus & Wall Street Analyst Targets', () => {
  it('classifies TradingView Technicals scores and Wall Street analyst marks accurately', () => {
    assert.equal(classifyTradingViewScore(0.62), 'STRONG_BUY');
    assert.equal(classifyTradingViewScore(0.24), 'BUY');
    assert.equal(classifyTradingViewScore(0.0), 'NEUTRAL');
    assert.equal(classifyTradingViewScore(-0.18), 'SELL');
    assert.equal(classifyTradingViewScore(-0.58), 'STRONG_SELL');

    assert.equal(classifyAnalystMark(1.25), 'STRONG_BUY');
    assert.equal(classifyAnalystMark(1.69), 'BUY');
    assert.equal(classifyAnalystMark(3.0), 'NEUTRAL');
    assert.equal(classifyAnalystMark(4.0), 'SELL');
    assert.equal(classifyAnalystMark(4.7), 'STRONG_SELL');
  });

  it('prefers exact US exchange symbol matches and strips HTML emphasis tags', () => {
    const picked = pickBestTradingViewStockSymbol(
      [
        { symbol: '<em>MGA</em>', exchange: 'TSX', type: 'stock' },
        { symbol: '<em>MGA</em>', exchange: 'NYSE', type: 'stock' },
        { symbol: 'MGAB', exchange: 'NASDAQ', type: 'stock' },
      ],
      'mga'
    );
    assert.deepEqual(picked, { tvSymbol: 'NYSE:MGA', exchange: 'NYSE' });
  });

  it('parses MGA scanner row and injects Consensus into AI prompts and fallback report', () => {
    const parsed = parseTradingViewScannerRow(
      'NYSE:MGA',
      [-0.1788, -0.3333, -0.0243, 71.755, 80.12, 59.0, 72.33, 1.69, 7, 1, 12, 0, 1, 21],
      62.95,
      true
    );
    assert.ok(parsed);
    assert.equal(parsed.symbol, 'NYSE:MGA');
    assert.equal(parsed.technicals_label, 'SELL');
    assert.equal(parsed.ma_label, 'SELL');
    assert.equal(parsed.oscillators_label, 'NEUTRAL');
    assert.equal(parsed.analyst_rating_label, 'BUY');
    assert.equal(parsed.analyst_total, 21);
    assert.deepEqual(parsed.analyst_counts, {
      strong_buy: 7,
      buy: 1,
      hold: 12,
      underperform: 0,
      sell: 1,
    });
    assert.equal(parsed.price_target_avg, 71.76);
    assert.equal(parsed.price_target_upside_pct, 14);

    const hist = makeHistory(200, 60, 0.0005, 'flat');
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(62.95, ind);
    const setup = calcSwingTradeSetup({
      price: 62.95,
      stance: 'NEUTRAL',
      recommendation: 'HOLD',
      indicators: ind,
    });

    const { userMsg } = buildFinancialReportPrompts({
      instrumentName: 'Magna International Inc.',
      ticker: 'MGA',
      assetType: 'stock',
      resolvedAssetType: 'stock',
      resolvedAssetId: 'MGA',
      today: '08.12.2026.',
      price: 62.95,
      change: -0.52,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      regime,
      relativeStrength: null,
      l2Zones: null,
      futures: null,
      quantAnchor: { recommendation: 'HOLD', stance: 'NEUTRAL', risk_level: 'MEDIUM' },
      quantSetup: setup,
      latestDollarVol: 100_000_000,
      newsResult: { sentiment_category: 'NEUTRAL', earnings_alert: false },
      heads: [],
      polyResult: 'Nema aktivnih relevantnih Polymarket tržišta.',
      tradingviewConsensus: parsed,
    });

    assert.match(userMsg, /TradingView Scanner & Wall Street Konsenzus \(NYSE:MGA\):/);
    assert.match(userMsg, /Technicals=Sell/);
    assert.match(userMsg, /Wall Street Analyst Rating=Buy .* 21 analitičara/);
    assert.match(userMsg, /1Y Price Target Prosek=\$71\.76/);

    const fallback = buildQuantitativeReport({
      instrumentName: 'Magna International Inc.',
      ticker: 'MGA',
      assetType: 'stock',
      price: 62.95,
      change: -0.52,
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
      tradingviewConsensus: parsed,
      regimeDetail: regime,
    });

    assert.equal(isCompleteReport(fallback), true);
    assert.match(fallback, /\*\*TradingView & Wall Street Konsenzus \(NYSE:MGA\):\*\*/);
    assert.match(fallback, /1Y Target Prosek \*\*\$71\.76\*\*/);
  });
});

describe('Report Quality Audit & Option 1 Architecture', () => {
  it('prevents BEARISH outlook in TRANSITION above SMA_200 when short-term momentum is rising (MSFT rule)', () => {
    const quant = buildQuantitativeAnalysis({
      assetName: 'Microsoft Corporation',
      ticker: 'MSFT',
      assetType: 'stock',
      price: 476.88,
      change24h: 3.99,
      fullIndicators: {
        SMA_20: 493.98,
        SMA_50: 514.94,
        SMA_200: 447.89,
        ATR_14: 16.13,
        ATR_pct: 3.38,
        RSI_14: 42.3,
        RSI_5d_change: 8.1,
        MACD: -8.5,
        MACD_signal: -10.2,
        MACD_histogram: -1.4,
        MACD_hist_dir_code: 1,
        ADX_14: 21.0,
        Low_52W: 349.2,
        High_52W: 559.15,
        Swing_Low_20: 446.13,
        Swing_High_20: 505.0,
      },
      trendRegime: 'TRANSITION',
      rvol: 0.96,
      obvTrend: 'NEUTRALNO',
      newsSentimentData: {
        overall_sentiment: 0.5,
        sentiment_category: 'NEUTRAL',
        headlines: [],
      },
      orderBookZones: null,
      futures: null,
      relativeStrength: {
        benchmark: 'S&P 500',
        asset_return_30d: -4.2,
        benchmark_return_30d: 1.5,
        spread_pct: -5.7,
        status: 'UNDERPERFORM',
      },
      premiumNews: [],
    });

    assert.notEqual(quant.market_outlook, 'BEARISH');
    assert.equal(quant.market_outlook, 'NEUTRAL');
    assert.notEqual(quant.trade_action, 'SELL');
    const setup = quant.trade_setup as ReturnType<typeof calcSwingTradeSetup>;
    assert.ok(setup.pullback_strategy);
    assert.ok(
      setup.pullback_strategy.entry_high - setup.pullback_strategy.entry_low >= setup.atr14 * 0.4,
      'Pullback zone width should be meaningful (>= 0.4xATR)'
    );
  });

  it('never emits SELL + CONDITIONAL contradiction and blocks SELL in RANGE or weak R:R (GOOGL rule)', () => {
    const quantRange = buildQuantitativeAnalysis({
      assetName: 'Alphabet Inc.',
      ticker: 'GOOGL',
      assetType: 'stock',
      price: 280.06,
      change24h: -1.6,
      fullIndicators: {
        SMA_20: 282,
        SMA_50: 307,
        SMA_200: 333,
        ATR_14: 11.2,
        ATR_pct: 4.0,
        RSI_14: 44.0,
        ADX_14: 16.9,
        MACD_histogram: -1.8,
        MACD_hist_dir_code: -1,
        Low_52W: 260.69,
        High_52W: 404.47,
        Swing_Low_20: 260.69,
        Swing_High_20: 305.0,
      },
      trendRegime: 'RANGE',
      rvol: 0.73,
      obvTrend: 'DISTRIBUCIJA',
      newsSentimentData: {
        overall_sentiment: 0.35,
        sentiment_category: 'NEGATIVE',
        headlines: [],
      },
      orderBookZones: null,
      futures: null,
      relativeStrength: null,
      premiumNews: [],
    });

    assert.notEqual(quantRange.trade_action, 'SELL');
    assert.equal(quantRange.setup_status, 'CONDITIONAL');
    const setup = quantRange.trade_setup as ReturnType<typeof calcSwingTradeSetup>;
    assert.equal(setup.target_1, 260.69);
  });

  it('classifies dividend and Cramer deal headlines accurately and checks SEC filing dates & one-time gain anomalies in code', () => {
    assert.equal(classifyNewsEventType('Microsoft declares quarterly cash dividend of $0.83'), 'DIVIDEND');
    assert.notEqual(classifyNewsEventType('Jim Cramer: What is the deal with mega-cap tech?'), 'MA_DEAL');
    assert.equal(classifyNewsEventType('Microsoft completes $69B Activision acquisition deal'), 'MA_DEAL');

    const sec = SecEdgarProvider._enrichWithPrice(
      {
        ticker: 'GOOGL',
        cik: '0001652044',
        entity_name: 'Alphabet Inc.',
        latest_form: '10-K',
        revenue: 402_840_000_000,
        ttm_revenue: 471_100_000_000,
        operating_income: 129_000_000_000,
        ttm_operating_income: 157_000_000_000,
        net_income: 132_200_000_000,
        ttm_net_income: 170_000_000_000,
        operating_margin_pct: 33.3,
        one_time_gain_anomaly: {
          detected: true,
          net_income: 170_000_000_000,
          operating_income: 157_000_000_000,
          period_label: 'TTM',
          note: 'Neto dobit prelazi EBIT zbog jednokratnih investicionih dobitaka.',
        },
        shares_outstanding: 12_200_000_000,
        recent_filings: [
          { form: '8-K', filing_date: '2026-11-05' },
          { form: '10-Q', filing_date: '2026-10-28' },
        ],
        source: 'SEC EDGAR',
      },
      280.06,
      '2026-12-08'
    );

    assert.equal(sec.filing_date_check?.all_filings_past_or_today, true);
    assert.equal(sec.filing_date_check?.future_dated_count, 0);
    assert.equal(sec.recent_filings[0].is_future_dated, false);
    assert.equal(sec.recent_filings[0].days_ago, 33);
    assert.equal(sec.one_time_gain_anomaly?.detected, true);
  });

  it('sanitizes ijekavica and injects Option 1 JSON narrative enrichment into buildQuantitativeReport', () => {
    assert.equal(
      normalizeEkavicaText('Prosječna cijena dionice sa udjelom promjene.'),
      'Prosečna cena akcije sa udelom promene.'
    );

    // Strips hallucinated future-date SEC claims cleanly and normalizes decimal commas
    const cleaned = sanitizeNarrativeEnrichment({
      daily_driver_summary: 'Prosječna cijena je skočila za +3,99% na $476,88 uz promet od 3,858 BTC i prihod $133,75B (R:R 1:0,41).',
      anomaly_commentary: 'Prijave su datirane posle 08.12.2026.',
      signal_conflict_synthesis: 'Režim je TRANSITION, pa je NEUTRAL opravdan dok se ne probije SMA-20.',
      key_news_catalysts: [
        { headline_topic: 'AI bezbednost', impact: 'BULLISH', why_it_matters: 'Pokrenuo jutarnji rast dionice od +2,50%.' },
      ],
    });

    assert.ok(cleaned);
    assert.match(cleaned.daily_driver_summary, /Prosečna cena/);
    assert.match(cleaned.daily_driver_summary, /\+3\.99%/);
    assert.match(cleaned.daily_driver_summary, /\$476\.88/);
    assert.match(cleaned.daily_driver_summary, /3,858 BTC/);
    assert.match(cleaned.daily_driver_summary, /\$133\.75B/);
    assert.match(cleaned.daily_driver_summary, /1:0\.41/);
    assert.equal(cleaned.anomaly_commentary, null);
    assert.match(cleaned.key_news_catalysts[0].why_it_matters, /akcije od \+2\.50%/);

    const hist = makeHistory(210, 450, 0.0005, 'flat');
    const price = hist[hist.length - 1].price;
    const ind = computeFullIndicators(hist);
    const regime = deriveMarketRegimeContext(price, ind);
    const report = buildQuantitativeReport({
      instrumentName: 'Microsoft Corporation',
      ticker: 'MSFT',
      assetType: 'stock',
      price,
      change: 3.99,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: 'TRANSITION',
      rvol: 0.96,
      obvTrend: 'NEUTRALNO',
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih tržišta.',
      tradingviewConsensus: {
        symbol: 'NASDAQ:MSFT',
        technicals_score: 0.35,
        technicals_label: 'BUY',
        ma_label: 'STRONG_BUY',
        oscillators_label: 'NEUTRAL',
        analyst_rating_label: 'STRONG_BUY',
        analyst_rating_mark: 4.7,
        analyst_total: 42,
        price_target_avg: 580,
        price_target_low: 500,
        price_target_high: 650,
        price_target_upside_pct: 25,
        source: 'TradingView Scanner',
      },
      regimeDetail: regime,
      narrativeEnrichment: cleaned,
      aiModel: 'anthropic (claude-haiku-4-5-20251001)',
    });

    assert.equal(isCompleteReport(report), true);
    assert.match(report, /obim blizu 20D proseka/);
    assert.doesNotMatch(report, /nizak RVOL/i);
    assert.match(report, /\*\*AI obrada:\*\* anthropic \(claude-haiku-4-5-20251001\)/);
    assert.match(report, /\*\*Glavni pokretač dana \(AI\):\*\*/);
    assert.match(report, /\*\*Sažetak ključnih katalizatora \(AI\):\*\*/);
    assert.match(report, /\*\*Sinteza signala \(AI\):\*\*/);
    assert.doesNotMatch(report, /\(AI JSON\)/);
    assert.doesNotMatch(report, /ENTRY_CAUTION \(ENTRY_CAUTION\)/);
    assert.doesNotMatch(report, /\(\(/);
    assert.doesNotMatch(report, / \|\| /);
    assert.match(report, /\n- Cena \(/);
    assert.match(report, /\n- \*\*Volumen & Tok:\*\*/);
    assert.match(report, /TradingView & Wall Street Konsenzus \(NASDAQ:MSFT\)/);

    const cryptoReport = buildQuantitativeReport({
      instrumentName: 'Bitcoin',
      ticker: 'BTC',
      assetType: 'crypto',
      price,
      change: 1.25,
      series: hist.slice(-10).map((h) => h.price),
      ind,
      trendRegime: 'TRANSITION',
      rvol: 1.05,
      obvTrend: 'AKUMULACIJA',
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'Spread 0.01%',
      news: { overall_sentiment: 0.5, sentiment_category: 'NEUTRAL', headlines: [] },
      poly: 'Nema aktivnih tržišta.',
      tradingviewConsensus: {
        symbol: 'BINANCE:BTCUSDT',
        technicals_score: 0.35,
        technicals_label: 'BUY',
        ma_label: 'STRONG_BUY',
        oscillators_label: 'NEUTRAL',
        source: 'TradingView Scanner',
      },
      regimeDetail: regime,
    });
    assert.match(cryptoReport, /TradingView Tehnički Konsenzus \(BINANCE:BTCUSDT\)/);
    assert.doesNotMatch(cryptoReport, /\*\*AI obrada:\*\*/);
    assert.doesNotMatch(cryptoReport, /\(AI\)/);

    const msgs = buildReportNarrativeEnrichmentMessages({
      instrumentName: 'Microsoft Corporation',
      ticker: 'MSFT',
      assetType: 'stock',
      today: '08.12.2026.',
      price,
      change: 3.99,
      trendRegime: 'TRANSITION',
      marketOutlook: 'NEUTRAL',
      tradeAction: 'HOLD',
      setupStatus: 'CONDITIONAL',
      riskReward: 1.45,
      heads: ['[REGULATORY] Brad Smith proposes 5-point AI legislation'],
      newsSentimentCategory: 'NEUTRAL',
    });
    assert.equal(msgs.length, 2);
    assert.match(msgs[0].content, /dividende NIJE izvor gap rizika/i);
  });

  it('respects overhead SMA_50 in Breakout LONG, clarifies RANGE below SMA_200, flags FALLING MACD histogram, and marks stale news', () => {
    const setup = calcSwingTradeSetup({
      price: 280.06,
      stance: 'NEUTRAL',
      recommendation: 'HOLD',
      indicators: {
        ATR_14: 11.22,
        SMA_20: 282.32,
        SMA_50: 306.13,
        SMA_200: 333.23,
        High_52W: 404.47,
        Low_52W: 260.69,
        Swing_Low_20: 270.98,
        Swing_High_20: 296.6,
        BB_lower: 264.66,
        BB_upper: 299.99,
      },
      marketStructure: {
        nearest_support: 272.0,
        nearest_resistance: 292.21,
        support_levels: [272.0, 260.69],
        resistance_levels: [292.21, 306.13, 333.23, 404.47],
        dist_to_support_pct: 2.88,
        dist_to_resistance_pct: 4.34,
        dist_to_resistance_atr: 1.08,
        dist_to_support_atr: 0.72,
        entry_caution: false,
        breakout_confirmed: false,
      },
    });
    assert.ok(setup.breakout_strategy);
    assert.equal(setup.breakout_strategy.target_1, 306.13);
    assert.equal(setup.breakout_strategy.target_2, 333.23);
    assert.ok(setup.breakout_strategy.risk_reward < 1.0);

    assert.equal(
      isQuotePageHeadline('Alphabet Inc. (GOOG) Stock Price, News, Quote & History - Yahoo! Finance Canada'),
      true
    );

    const hist = makeHistory(210, 340, -0.0008, 'down');
    const ind = {
      ...computeFullIndicators(hist),
      SMA_20: 282.32,
      SMA_50: 306.13,
      SMA_50_slope_pct: -3.72,
      SMA_200: 333.23,
      SMA_200_slope_pct: -1.21,
      RSI_14: 44.0,
      RSI_5d_change: -9.35,
      MACD: -5.06,
      MACD_signal: -7.26,
      MACD_histogram: 2.2,
      ADX_14: 16.9,
      Plus_DI_14: 22.7,
      Minus_DI_14: 28.7,
      ATR_14: 11.22,
      ATR_pct: 4.01,
      High_52W: 404.47,
      Low_52W: 260.69,
    };
    const report = buildQuantitativeReport({
      instrumentName: 'Alphabet Inc.',
      ticker: 'GOOG',
      assetType: 'stock',
      price: 280.06,
      change: -1.38,
      series: [276.58, 270.98, 272.44, 291.78, 296.6, 288.49, 287.74, 281.75, 283.98, 280.06],
      ind,
      trendRegime: 'RANGE',
      rvol: 0.78,
      obvTrend: 'NEUTRALNO',
      relativeStrength: null,
      futures: null,
      orderBookZones: null,
      l2Summary: 'N/A',
      news: {
        overall_sentiment: 0.35,
        sentiment_category: 'NEGATIVE',
        headlines: [
          { text: 'Nasdaq opinion piece', sentiment: 'neutral', source: 'Nasdaq', age_label: 'pre 5d' },
          { text: 'Alphabet earnings miss', sentiment: 'negative', source: 'Reuters', age_label: 'pre 6 ned.' },
          { text: 'Alphabet capex report', sentiment: 'negative', source: 'CNBC', age_label: 'pre 6 ned.' },
        ],
      },
      poly: 'Nema aktivnih tržišta.',
      regimeDetail: {
        adx14: 16.9,
        plus_di: 22.7,
        minus_di: 28.7,
        sma200_slope_pct: -1.21,
        sma50_slope_pct: -3.72,
        rsi_change_5d: -9.35,
        macd_hist_direction: 'FALLING',
        divergence: 'NONE',
        momentum_confirmation: 'PARTIAL',
      },
    });

    assert.match(report, /Bočna konsolidacija unutar šire silazne strukture/);
    assert.match(report, /3D smer je FALLING.*gubi zamah/);
    assert.match(report, /Sentiment vesti:\*\* NEGATIVE \*\(napomena: većina vesti je starija od 14 dana/);
    assert.match(report, /negativan medijski sentiment \(starije vesti >14d\)/);
  });
});

describe('Security middleware, input validation, and SmartCache hardening', () => {
  it('enforces safe CORS origins without breaking same-origin or local development', () => {
    assert.equal(isOriginAllowed(undefined, 'localhost:3000', { NODE_ENV: 'production' }), true);
    assert.equal(isOriginAllowed('https://app.example.com', 'app.example.com', { NODE_ENV: 'production' }), true);
    assert.equal(isOriginAllowed('http://localhost:3000', '127.0.0.1:3000', { NODE_ENV: 'development' }), true);
    assert.equal(isOriginAllowed('https://evil.example.com', 'app.example.com', { NODE_ENV: 'production' }), false);
    assert.equal(
      isOriginAllowed('https://trusted.example.com', 'app.example.com', {
        NODE_ENV: 'production',
        CORS_ALLOWED_ORIGINS: 'https://trusted.example.com',
      }),
      true
    );
  });

  it('enforces rate limit window and resets after expiry', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2 });
    const t0 = 1_700_000_000_000;
    assert.equal(limiter.check('1.2.3.4', t0).allowed, true);
    assert.equal(limiter.check('1.2.3.4', t0 + 1000).allowed, true);
    assert.equal(limiter.check('1.2.3.4', t0 + 2000).allowed, false);
    assert.equal(limiter.check('5.6.7.8', t0 + 2000).allowed, true);
    assert.equal(limiter.check('1.2.3.4', t0 + 61_000).allowed, true);
  });

  it('clamps and validates API query/path parameters', () => {
    assert.equal(clampInt('500', 10, 1, 50), 50);
    assert.equal(clampInt('-5', 10, 1, 50), 1);
    assert.equal(clampInt('abc', 10, 1, 50), 10);
    assert.equal(normalizeAssetType('STOCK'), 'stock');
    assert.equal(normalizeAssetType('invalid'), 'crypto');
    assert.equal(parsePositiveId('42'), 42);
    assert.equal(parsePositiveId('0'), null);
    assert.equal(parsePositiveId('12abc'), null);
  });

  it('bounds SmartCache size, deduplicates concurrent getOrCompute, and separates AI keys by assetType/ticker', async () => {
    const cache = new SmartCache(50);
    for (let i = 0; i < 65; i++) {
      cache.set(`k${i}`, i, 60);
    }
    assert.ok(cache.size() <= 50);

    let calls = 0;
    const [a, b] = await Promise.all([
      cache.getOrCompute('shared-key', 60, async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { ok: true };
      }),
      cache.getOrCompute('shared-key', 60, async () => {
        calls += 1;
        return { ok: false };
      }),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, { ok: true });
    assert.deepEqual(b, { ok: true });

    const keyCrypto = cache.generateAiKey('Alpha', 100, 'crypto', 'ALP');
    const keyStock = cache.generateAiKey('Alpha', 100, 'stock', 'ALP');
    assert.notEqual(keyCrypto, keyStock);
  });

  it('includes Binance spot link for non-stablecoin crypto and persists screener snapshots in SQLite', () => {
    const btcLinks = buildExternalResearchLinks('BTC', 'crypto', 'bitcoin');
    assert.equal(
      btcLinks.find((l) => l.id === 'binance')?.url,
      'https://www.binance.com/en/trade/BTC_USDT?type=spot'
    );
    const usdtLinks = buildExternalResearchLinks('USDT', 'crypto', 'tether');
    assert.equal(usdtLinks.find((l) => l.id === 'binance'), undefined);
    const stockLinks = buildExternalResearchLinks('NVDA', 'stock', 'NVDA');
    assert.equal(stockLinks.find((l) => l.id === 'binance'), undefined);

    const testKey = 'screener_test_unit_snapshot';
    const sample = [{ id: 'bitcoin', ticker: 'BTC', risk_reward: 2.4 }];
    ScreenerSnapshotService.save(testKey, 'crypto', sample, 1_700_000_000_000);
    const loaded = ScreenerSnapshotService.get<{ id: string; ticker: string; risk_reward: number }>(testKey);
    assert.ok(loaded);
    assert.equal(loaded.updatedAt, 1_700_000_000_000);
    assert.deepEqual(loaded.items, sample);
  });

  it('parses TradingView multi-timeframe (1H/4H/1D/1W) confluence for crypto and stocks', () => {
    const cryptoRow = parseTradingViewScannerRow(
      'BINANCE:BTCUSDT',
      [-0.55, -0.93, -0.18, -0.6, -0.4, -0.35],
      70000,
      false
    );
    assert.ok(cryptoRow?.mtf);
    assert.equal(cryptoRow.mtf.h1?.label, 'STRONG_SELL');
    assert.equal(cryptoRow.mtf.h4?.label, 'SELL');
    assert.equal(cryptoRow.mtf.d1.label, 'STRONG_SELL');
    assert.equal(cryptoRow.mtf.w1?.label, 'SELL');

    const stockRow = parseTradingViewScannerRow(
      'NASDAQ:NVDA',
      [0.45, 0.7, 0.2, 160, 200, 120, 155, 1.4, 30, 10, 4, 0, 0, 44, 0.52, 0.31, 0.65],
      130,
      true
    );
    assert.ok(stockRow?.mtf);
    assert.equal(stockRow.mtf.h1?.label, 'STRONG_BUY');
    assert.equal(stockRow.mtf.h4?.label, 'BUY');
    assert.equal(stockRow.mtf.d1.label, 'BUY');
    assert.equal(stockRow.mtf.w1?.label, 'STRONG_BUY');
    assert.equal(stockRow.analyst_total, 44);
  });
});

describe('Sector/Thematic ETFs & Macro VIX Risk Mood', () => {
  it('detects curated and heuristic ETFs under stock while excluding crypto/index/commodity and single equities', () => {
    assert.equal(isEtfAsset('XLK', 'Technology Select Sector SPDR Fund', 'stock'), true);
    assert.equal(isEtfAsset('SMH', 'VanEck Semiconductor ETF', 'stock'), true);
    assert.equal(isEtfAsset('TLT', 'iShares 20+ Year Treasury Bond ETF', 'stock'), true);
    assert.equal(isEtfAsset('NVDA', 'NVIDIA Corporation', 'stock'), false);
    assert.equal(isEtfAsset('XLK', 'Technology Select Sector SPDR Fund', 'crypto'), false);
  });

  it('never triggers earnings_alert for ETFs and emits dedicated ETF swing guidelines', () => {
    assert.equal(
      shouldEmitEarningsAlert({
        assetType: 'stock',
        ticker: 'XLK',
        assetName: 'Technology Select Sector SPDR Fund',
        title: 'XLK rallies as Microsoft beats Q3 earnings estimates',
        ageHours: 4,
      }),
      false
    );
    assert.equal(
      shouldEmitEarningsAlert({
        assetType: 'stock',
        ticker: 'NVDA',
        assetName: 'NVIDIA Corporation',
        title: 'NVIDIA reports Q3 earnings beat ahead of guidance call',
        ageHours: 4,
      }),
      true
    );

    const etfGuide = getAssetClassPromptGuidelines('stock', 'XLE', 'XLE');
    assert.match(etfGuide, /SEKTORSKE I TEMATSKE ETF-OVE/i);
    assert.match(etfGuide, /sektorsku rotaciju/i);
  });

  it('derives RISK_ON, NEUTRAL, and RISK_OFF regimes from VIX, DXY, and US 10Y yield', () => {
    const riskOn = deriveMacroRiskMood({
      dxy: { symbol: 'DX-Y.NYB', label: 'DXY', value: 101.2, change_1d_pct: -0.3, change_20d_pct: -1.4, unit: '' },
      us10y: { symbol: '^TNX', label: 'US 10Y', value: 4.05, change_1d_pct: -0.9, change_20d_pct: -3.2, unit: '%' },
      vix: { symbol: '^VIX', label: 'VIX', value: 14.2, change_1d_pct: -2.1, change_20d_pct: -8.0, unit: '' },
    });
    assert.equal(riskOn.risk_mood, 'RISK_ON');
    assert.equal(riskOn.risk_mood_label, 'RISK-ON');

    const riskOff = deriveMacroRiskMood({
      dxy: { symbol: 'DX-Y.NYB', label: 'DXY', value: 106.5, change_1d_pct: 0.4, change_20d_pct: 1.9, unit: '' },
      us10y: { symbol: '^TNX', label: 'US 10Y', value: 4.78, change_1d_pct: 1.1, change_20d_pct: 4.5, unit: '%' },
      vix: { symbol: '^VIX', label: 'VIX', value: 26.8, change_1d_pct: 9.4, change_20d_pct: 22.0, unit: '' },
    });
    assert.equal(riskOff.risk_mood, 'RISK_OFF');
    assert.equal(riskOff.risk_mood_label, 'RISK-OFF');
    assert.match(riskOff.regime, /VIX 26\.80/);

    const neutral = deriveMacroRiskMood({
      dxy: { symbol: 'DX-Y.NYB', label: 'DXY', value: 103.5, change_1d_pct: 0.05, change_20d_pct: 0.2, unit: '' },
      us10y: { symbol: '^TNX', label: 'US 10Y', value: 4.25, change_1d_pct: -0.1, change_20d_pct: 0.4, unit: '%' },
      vix: { symbol: '^VIX', label: 'VIX', value: 17.5, change_1d_pct: 1.2, change_20d_pct: 2.0, unit: '' },
    });
    assert.equal(neutral.risk_mood, 'NEUTRAL');
  });
});

describe('Screener Header Metric Cards (Option 2)', () => {
  it('computes 200D regime breadth, clickable top mover, clickable best R:R, and 24h basket breadth for stocks/ETFs', () => {
    const cards = computeScreenerHeaderCards({
      assetType: 'stock',
      screenerLoading: false,
      scopeLabel: 'ETF-ova',
      items: [
        {
          id: 'XLK',
          ticker: 'XLK',
          name: 'Technology Select Sector SPDR Fund',
          current_price: 230,
          change_24h: 1.4,
          isEtf: true,
          screener: { trend_regime: 'UPTREND', direction: 'LONG', risk_reward: 2.1, in_entry_zone: false },
        },
        {
          id: 'SMH',
          ticker: 'SMH',
          name: 'VanEck Semiconductor ETF',
          current_price: 255,
          change_24h: -3.2,
          isEtf: true,
          screener: { trend_regime: 'STRONG_UPTREND', direction: 'LONG', risk_reward: 3.4, in_entry_zone: true },
        },
        {
          id: 'TLT',
          ticker: 'TLT',
          name: 'iShares 20+ Year Treasury Bond ETF',
          current_price: 92,
          change_24h: 0.6,
          isEtf: true,
          screener: { trend_regime: 'DOWNTREND', direction: 'SHORT', risk_reward: 1.8, in_entry_zone: false },
        },
      ],
    });

    assert.equal(cards.length, 4);
    assert.equal(cards[0].id, 'regime_200d');
    assert.equal(cards[0].value, '67%');
    assert.equal(cards[0].subtitle, '2 od 3 ETF-ova u uptrendu');

    assert.equal(cards[1].id, 'top_mover');
    assert.equal(cards[1].value, '-3.20%');
    assert.equal(cards[1].targetAssetId, 'SMH');

    assert.equal(cards[2].id, 'best_rr');
    assert.equal(cards[2].value, '1:3.4');
    assert.equal(cards[2].targetAssetId, 'SMH');
    assert.match(cards[2].subtitle, /SMH · LONG · Entry zona/);

    assert.equal(cards[3].id, 'breadth_24h');
    assert.equal(cards[3].value, '67%');
    assert.equal(cards[3].subtitle, '2 u plusu · 1 u minusu');
  });

  it('excludes stablecoins and includes BTC Dom & Fear & Greed card for crypto', () => {
    const cards = computeScreenerHeaderCards({
      assetType: 'crypto',
      screenerLoading: false,
      cryptoGlobal: { btcDominance: 57.4, fearGreedValue: 38, fearGreedLabel: 'Fear' },
      items: [
        {
          id: 'bitcoin',
          ticker: 'BTC',
          name: 'Bitcoin',
          current_price: 95000,
          change_24h: 2.5,
          screener: { trend_regime: 'UPTREND', direction: 'LONG', risk_reward: 2.6, in_entry_zone: false },
        },
        {
          id: 'tether',
          ticker: 'USDT',
          name: 'Tether',
          current_price: 1.0,
          change_24h: 0.01,
          screener: { trend_regime: 'STABLECOIN', direction: 'NEUTRAL', risk_reward: 0, in_entry_zone: false, is_stablecoin: true },
        },
      ],
    });

    assert.equal(cards[0].value, '100%');
    assert.equal(cards[0].subtitle, '1 od 1 u uptrendu');
    assert.equal(cards[1].targetAssetId, 'bitcoin');
    assert.equal(cards[2].value, '1:2.6');
    assert.equal(cards[3].id, 'crypto_global');
    assert.equal(cards[3].value, '57.4%');
    assert.equal(cards[3].subtitle, 'Fear & Greed: 38 · Fear');
    assert.equal(cards[3].tone, 'negative');
  });

  it('shows clean scanning state while screener is loading', () => {
    const cards = computeScreenerHeaderCards({
      assetType: 'index',
      screenerLoading: true,
      items: [
        {
          id: '^GSPC',
          ticker: 'SPX',
          name: 'S&P 500',
          current_price: 6000,
          change_24h: 0.45,
          screener: null,
        },
      ],
    });

    assert.equal(cards[0].value, 'Skenira...');
    assert.equal(cards[1].value, '+0.45%');
    assert.equal(cards[2].value, 'Skenira...');
    assert.equal(cards[3].value, '100%');
  });
});

describe('Expanded Commodity Futures & Serbian/English Aliases', () => {
  it('resolves agricultural and soft commodity aliases including Serbian diacritics', () => {
    assert.deepEqual(MultiAssetDataProvider.resolveAsset('soja', 'commodity'), {
      asset_type: 'commodity',
      asset_id: 'ZS=F',
    });
    assert.deepEqual(MultiAssetDataProvider.resolveAsset('kakao', 'commodity'), {
      asset_type: 'commodity',
      asset_id: 'CC=F',
    });
    assert.deepEqual(MultiAssetDataProvider.resolveAsset('šećer', 'commodity'), {
      asset_type: 'commodity',
      asset_id: 'SB=F',
    });
    assert.deepEqual(MultiAssetDataProvider.resolveAsset('pšenica', 'commodity'), {
      asset_type: 'commodity',
      asset_id: 'ZW=F',
    });
    assert.deepEqual(MultiAssetDataProvider.resolveAsset('bakar', 'commodity'), {
      asset_type: 'commodity',
      asset_id: 'HG=F',
    });
  });
});

describe('AI Hardware, Cloud & Software Stock Watchlist Expansion', () => {
  it('resolves new AI/tech aliases and keeps all individual equities distinct from ETFs', () => {
    const pairs: Array<[string, string]> = [
      ['broadcom', 'AVGO'],
      ['tsmc', 'TSM'],
      ['micron', 'MU'],
      ['palantir', 'PLTR'],
      ['arista', 'ANET'],
      ['marvell', 'MRVL'],
      ['servicenow', 'NOW'],
      ['snowflake', 'SNOW'],
    ];
    for (const [alias, expectedTicker] of pairs) {
      assert.deepEqual(MultiAssetDataProvider.resolveAsset(alias, 'stock'), {
        asset_type: 'stock',
        asset_id: expectedTicker,
      });
      assert.equal(isEtfAsset(expectedTicker, expectedTicker, 'stock'), false);
    }
  });
});

describe('Global & Sector Index Watchlist Expansion', () => {
  it('resolves index search aliases and maps ^SOX / ^VXN TradingView symbols', () => {
    const pairs: Array<[string, string]> = [
      ['ndx', '^NDX'],
      ['russell', '^RUT'],
      ['sox', '^SOX'],
      ['stoxx', '^STOXX50E'],
      ['nikkei', '^N225'],
      ['vxn', '^VXN'],
    ];
    for (const [alias, expectedTicker] of pairs) {
      assert.deepEqual(MultiAssetDataProvider.resolveAsset(alias, 'index'), {
        asset_type: 'index',
        asset_id: expectedTicker,
      });
    }
    assert.equal(
      buildTradingViewUrl('^SOX', 'index', '^SOX'),
      'https://www.tradingview.com/chart/?symbol=NASDAQ%3ASOX'
    );
    assert.equal(
      buildTradingViewUrl('^VXN', 'index', '^VXN'),
      'https://www.tradingview.com/chart/?symbol=CBOE%3AVXN'
    );
  });
});

describe('Polymarket Gamma API Scoring & Parsing', () => {
  it('parses Gamma JSON-stringified outcomes/outcomePrices and matches asset & alias terms', () => {
    const nvdaScored = PolymarketProvider._scoreMarket(
      {
        question: 'Will NVIDIA close above $140 this week?',
        active: true,
        closed: false,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.42", "0.58"]',
        volume24hr: 25000,
      },
      'nvidia corporation',
      'nvda',
      'stock',
      ['nvidia', 'nvda']
    );
    assert.ok(nvdaScored);
    assert.equal(nvdaScored.oddsText, 'Yes: 42% / No: 58%');
    assert.ok(nvdaScored.score > 250);

    const goldScored = PolymarketProvider._scoreMarket(
      {
        question: 'Will Gold hit $3,200 by June?',
        active: true,
        closed: false,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.315", "0.685"]',
        volume24hr: 18000,
      },
      'gold futures',
      'gc=f',
      'commodity',
      ['gold', 'xauusd']
    );
    assert.ok(goldScored);
    assert.equal(goldScored.oddsText, 'Yes: 32% / No: 69%');
  });

  it('rejects closed markets, near-settled 99% markets, esports, and unrelated crypto markets for stocks', () => {
    const closedMarket = PolymarketProvider._scoreMarket(
      {
        question: 'Will Bitcoin hit $100k?',
        active: true,
        closed: true,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.50", "0.50"]',
      },
      'bitcoin',
      'btc',
      'crypto',
      ['bitcoin', 'btc']
    );
    assert.equal(closedMarket, null);

    const settledMarket = PolymarketProvider._scoreMarket(
      {
        question: 'Will Bitcoin stay above $50k?',
        active: true,
        closed: false,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.99", "0.01"]',
      },
      'bitcoin',
      'btc',
      'crypto',
      ['bitcoin', 'btc']
    );
    assert.equal(settledMarket, null);

    const esportsMarket = PolymarketProvider._scoreMarket(
      {
        question: 'Counter-Strike: Team A vs. Team B (BO3) Map 1 Winner',
        active: true,
        closed: false,
        outcomes: '["Team A", "Team B"]',
        outcomePrices: '["0.55", "0.45"]',
      },
      'nvidia',
      'nvda',
      'stock',
      ['nvidia', 'nvda']
    );
    assert.equal(esportsMarket, null);

    const cryptoMarketForStock = PolymarketProvider._scoreMarket(
      {
        question: 'Will Solana reach $300 in Q2?',
        active: true,
        closed: false,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.25", "0.75"]',
      },
      'microsoft',
      'msft',
      'stock',
      ['microsoft', 'msft']
    );
    assert.equal(cryptoMarketForStock, null);
  });
});




