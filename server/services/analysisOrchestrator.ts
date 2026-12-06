import {
  callChatCompletion,
  callJsonCompletion,
  callReportWithContinuations,
  getProviderCandidates,
} from '../ai/llmRouter.ts';
import {
  buildFinancialReportPrompts,
  buildMarketAnalysisMessages,
} from '../ai/promptBuilder.ts';
import {
  CryptoDataProvider,
  MultiAssetDataProvider,
} from '../providers/marketDataProvider.ts';
import {
  getBinanceFuturesMetrics,
  getNewsAndSentiment,
  getOrderBookWalls,
  getOrderBookZones,
  PolymarketProvider,
  PremiumNewsProvider,
} from '../providers/newsAndSentiment.ts';
import {
  buildQuantitativeAnalysis,
  calcSwingTradeSetup,
  computeFullIndicators,
  deriveMarketRegimeContext,
  reconcileForecastWithSetup,
} from '../quant/calculator.ts';
import { marketCache } from '../cacheManager.ts';
import { buildQuantitativeReport } from '../quant/reportBuilder.ts';
import {
  AssetIndicatorCacheService,
  PriceHistoryCacheService,
  type PriceHistoryPoint,
} from '../store.ts';
import {
  formatCompactUsd,
  type MacroContextInfo,
  type MarketAssetItem,
  type RssHeadlineItem,
  type ScreenerItem,
  type SwingTradeSetup,
} from '../types.ts';

export const AIServiceProvider = {
  getOrderBookZones,
  getOrderBookWalls,
  getBinanceFuturesMetrics,
  getNewsAndSentiment,

  async getAssetTelemetry(assetId: string, assetType: string, assetName: string, ticker: string, force = false) {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId || ticker, assetType);
    const needsMacro = resolved.asset_type === 'index' || resolved.asset_type === 'commodity';
    const [hist200, news, l2Zones, futures, polymarket, premiumNews, macroContext] = await Promise.all([
      MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 200),
      getNewsAndSentiment(assetName || ticker, resolved.asset_type, ticker || resolved.asset_id, force),
      resolved.asset_type === 'crypto' ? getOrderBookZones(ticker, force) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? getBinanceFuturesMetrics(ticker, force) : Promise.resolve(null),
      PolymarketProvider.getStructuredOdds(assetName || ticker, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto' ? PremiumNewsProvider.getPremiumNews(assetName || ticker) : Promise.resolve([]),
      needsMacro ? MultiAssetDataProvider.getMacroContext(force) : Promise.resolve(null),
    ]);

    const indicators = computeFullIndicators(hist200);
    const lastPrice = hist200.length > 0 ? hist200[hist200.length - 1].price : 0;
    const regime = deriveMarketRegimeContext(lastPrice, indicators);
    const relativeStrength = await MultiAssetDataProvider.getRelativeStrength(
      resolved.asset_type,
      resolved.asset_id,
      hist200
    );
    const tradeSetup = lastPrice > 0 ? calcSwingTradeSetup({ price: lastPrice, indicators }) : null;

    const mergedNews: RssHeadlineItem[] = [
      ...news.headlines,
      ...premiumNews.map((p) => ({
        text: p.text,
        sentiment: p.sentiment,
        source: p.source,
        link: p.link,
        age_label: p.age_label,
        pub_ts: p.pub_ts,
      })),
    ];

    return {
      indicators,
      trade_setup: tradeSetup,
      trend_regime: regime.trend_regime,
      rvol: regime.rvol,
      obv_trend: regime.obv_trend,
      obv_trend_pct: regime.obv_trend_pct,
      order_book: l2Zones
        ? l2Zones.summary
        : resolved.asset_type === 'crypto'
          ? 'L2 Order Book trenutno nije dostupan.'
          : 'L2 Order Book je dostupan samo za kripto parove.',
      l2_zones: l2Zones,
      futures,
      relative_strength: relativeStrength,
      macro_context: macroContext,
      earnings_alert: news.earnings_alert,
      earnings_headline: news.earnings_headline,
      sentiment_category: news.sentiment_category,
      overall_sentiment: news.overall_sentiment,
      headlines: mergedNews.slice(0, 10),
      polymarket,
    };
  },

  async getMarketAnalysis(
    assetName: string,
    ticker: string,
    assetType: string,
    cena: number,
    promena: number,
    historyData: PriceHistoryPoint[],
    force = false
  ): Promise<Record<string, unknown>> {
    const now = new Date();
    const trenutniDatum = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;
    const resolved = MultiAssetDataProvider.resolveAsset(ticker || assetName, assetType);

    const needsMacro = resolved.asset_type === 'index' || resolved.asset_type === 'commodity';
    const [hist200Fetched, l2Zones, futures, newsSentimentData, polymarketOdds, premiumNews, macroContext] = await Promise.all([
      !force && historyData.length >= 160
        ? Promise.resolve(historyData)
        : MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 200),
      resolved.asset_type === 'crypto' ? getOrderBookZones(ticker, force) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? getBinanceFuturesMetrics(ticker, force) : Promise.resolve(null),
      getNewsAndSentiment(assetName, resolved.asset_type, ticker || resolved.asset_id, force),
      PolymarketProvider.getMarketOdds(assetName, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto' ? PremiumNewsProvider.getPremiumNews(assetName) : Promise.resolve([]),
      needsMacro ? MultiAssetDataProvider.getMacroContext(force) : Promise.resolve(null),
    ]);

    const hist200 = hist200Fetched.length >= historyData.length ? hist200Fetched : historyData;
    const allPrices = hist200.map((h) => Number(h.price.toFixed(4)));
    const priceTrend = allPrices.slice(-10);
    const fullIndicators = computeFullIndicators(hist200);
    const effectivePrice = cena > 0 ? cena : allPrices[allPrices.length - 1] || 0;
    const regime = deriveMarketRegimeContext(effectivePrice, fullIndicators);
    const relativeStrength = await MultiAssetDataProvider.getRelativeStrength(
      resolved.asset_type,
      resolved.asset_id,
      hist200
    );

    const quantBase = buildQuantitativeAnalysis({
      assetName,
      ticker,
      assetType: resolved.asset_type,
      price: effectivePrice,
      change24h: promena,
      fullIndicators,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData,
      orderBookZones: l2Zones,
      futures,
      relativeStrength,
      premiumNews,
      macroContext,
    });
    const baseSetup = quantBase.trade_setup as SwingTradeSetup;

    if (getProviderCandidates().length > 0) {
      const messages = buildMarketAnalysisMessages({
        trenutniDatum,
        assetName,
        ticker,
        assetType: resolved.asset_type,
        assetId: resolved.asset_id,
        effectivePrice,
        promena,
        priceTrend,
        fullIndicators,
        regime,
        baseSetup,
        quantBase,
        relativeStrength,
        l2Zones,
        futures,
        newsSentimentData,
        polymarketOdds,
        macroContext,
      });

      const parsed = await callJsonCompletion(messages);
      if (parsed) {
        const finalStance = String(parsed.stance || quantBase.stance || 'NEUTRAL');
        const finalRec = String(parsed.recommendation || quantBase.recommendation || 'HOLD');
        const finalSetup = calcSwingTradeSetup({
          price: effectivePrice,
          stance: finalStance,
          recommendation: finalRec,
          indicators: fullIndicators,
        });
        parsed.trade_setup = finalSetup;
        parsed.forecast = reconcileForecastWithSetup(
          parsed.forecast as { expected?: unknown; bull?: unknown; bear?: unknown; confidence?: unknown },
          effectivePrice,
          finalSetup,
          finalStance
        );
        parsed.trend_regime = regime.trend_regime;
        parsed.rvol = regime.rvol;
        parsed.obv_trend = regime.obv_trend;
        parsed.relative_strength = relativeStrength;
        parsed.macro_context = macroContext;
        parsed.futures = futures;
        parsed.l2_zones = l2Zones;
        parsed.earnings_alert = newsSentimentData.earnings_alert;
        parsed.earnings_headline = newsSentimentData.earnings_headline;
        return parsed;
      }
    }

    return {
      ...quantBase,
      trend_regime: regime.trend_regime,
      rvol: regime.rvol,
      obv_trend: regime.obv_trend,
      relative_strength: relativeStrength,
      macro_context: macroContext,
      futures,
      l2_zones: l2Zones,
      earnings_alert: newsSentimentData.earnings_alert,
      earnings_headline: newsSentimentData.earnings_headline,
    };
  },

  async getChatResponse(
    messages: Array<{ role: string; content: string }>,
    assetContext?: { id?: string; name?: string; ticker?: string; asset_type?: string; current_price?: number; change_24h?: number }
  ): Promise<{ response: string; sources: RssHeadlineItem[] }> {
    const formatted = messages.map((m) => ({
      role: (m.role === 'system' || m.role === 'assistant' ? m.role : 'user') as 'system' | 'user' | 'assistant',
      content: m.content,
    }));

    let sources: RssHeadlineItem[] = [];
    let telemetrySummary = '';

    if (assetContext?.name || assetContext?.ticker) {
      const aName = assetContext.name || assetContext.ticker || '';
      const aTicker = assetContext.ticker || aName;
      const aType = assetContext.asset_type || 'crypto';
      try {
        const telemetry = await AIServiceProvider.getAssetTelemetry(
          assetContext.id || aTicker,
          aType,
          aName,
          aTicker
        );
        sources = telemetry.headlines.filter((h) => Boolean(h.link)).slice(0, 4);
        const ind = telemetry.indicators;
        telemetrySummary = [
          `Instrument: ${aName} (${aTicker}, ${aType})`,
          `Cena: $${Number(assetContext.current_price || 0).toFixed(2)} (${Number(assetContext.change_24h || 0) >= 0 ? '+' : ''}${Number(assetContext.change_24h || 0).toFixed(2)}%)`,
          `Trend režim (200D): ${telemetry.trend_regime || 'SIDEWAYS'}`,
          ind.SMA_50 !== null && ind.SMA_50 !== undefined ? `SMA(50): $${ind.SMA_50}` : '',
          ind.SMA_200 !== null && ind.SMA_200 !== undefined ? `SMA(200): $${ind.SMA_200}` : '',
          ind.RSI_14 !== undefined ? `RSI(14): ${ind.RSI_14}` : '',
          ind.SMA_20 !== undefined ? `SMA(20): $${ind.SMA_20}` : '',
          ind.MACD !== undefined ? `MACD: ${ind.MACD} (Signal: ${ind.MACD_signal ?? 'N/A'})` : '',
          telemetry.rvol !== null && telemetry.rvol !== undefined ? `RVOL: ${telemetry.rvol}x · OBV: ${telemetry.obv_trend}` : '',
          telemetry.relative_strength
            ? `Relativna snaga (30D): ${telemetry.relative_strength.asset_return_30d}% vs ${telemetry.relative_strength.benchmark} ${telemetry.relative_strength.benchmark_return_30d}% (${telemetry.relative_strength.status})`
            : '',
          telemetry.macro_context
            ? `Makro kontekst (DXY & 10Y prinos): ${telemetry.macro_context.summary}`
            : '',
          telemetry.futures
            ? `Binance Futures: Funding ${telemetry.futures.funding_rate_pct}%, OI ${formatCompactUsd(telemetry.futures.open_interest_usd)} (${telemetry.futures.bias})`
            : '',
          ind.BB_lower !== undefined && ind.BB_upper !== undefined
            ? `Bollinger: $${ind.BB_lower} – $${ind.BB_upper}`
            : '',
          `Sentiment vesti: ${telemetry.sentiment_category}${telemetry.earnings_alert ? ' (EARNINGS PROZOR <72h)' : ''}`,
          telemetry.order_book && !telemetry.order_book.includes('nije dostupan') && !telemetry.order_book.includes('samo za kripto')
            ? telemetry.order_book
            : '',
          telemetry.polymarket.length > 0
            ? `Polymarket: ${telemetry.polymarket[0].question} (${telemetry.polymarket[0].odds})`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        formatted.unshift({
          role: 'system',
          content: `Aktivni instrument u fokusu korisnika:\n${telemetrySummary}\nOdgovaraj konkretno, na srpskom jeziku, koristeći ove realne podatke.`,
        });
      } catch {
        // ignore telemetry enrich failure
      }
    }

    const llmReply = await callChatCompletion(formatted);
    if (llmReply) {
      return { response: llmReply, sources };
    }

    // Live-data quantitative answer when LLM keys are not configured or providers fail
    const lastUserQ = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const qLower = lastUserQ.toLowerCase();
    const portfolioCtx = messages.find((m) => m.role === 'system' && m.content.includes('portfoliju'));

    if (assetContext?.name || assetContext?.ticker) {
      const aName = assetContext.name || assetContext.ticker || '';
      const aTicker = assetContext.ticker || aName;
      const aType = assetContext.asset_type || 'crypto';
      const telemetry = await AIServiceProvider.getAssetTelemetry(
        assetContext.id || aTicker,
        aType,
        aName,
        aTicker
      );
      sources = telemetry.headlines.filter((h) => Boolean(h.link)).slice(0, 4);
      const ind = telemetry.indicators;
      const price = Number(assetContext.current_price || 0);
      const chg = Number(assetContext.change_24h || 0);
      const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
      const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
      const rsi14 = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : null;
      const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
      const bbHigh = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;

      const lines: string[] = [];
      if (qLower.includes('zašto') || qLower.includes('pomeril') || qLower.includes('vest')) {
        lines.push(
          `**Pregled kretanja za ${aName} (${aTicker}):** Cena trenutno iznosi **$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}** (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% u poslednja 24h).`
        );
        lines.push(
          `Trend režim (200D) je **${telemetry.trend_regime}**, RVOL je **${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'}**, a medijski sentiment je **${telemetry.sentiment_category}**.`
        );
        if (telemetry.earnings_alert && telemetry.earnings_headline) {
          lines.push(`⚠️ **Earnings prozor (<72h):** *${telemetry.earnings_headline}*`);
        }
        if (telemetry.headlines[0]?.text) {
          lines.push(`Glavni naslov (${telemetry.headlines[0].age_label || 'sveže'}): *"${telemetry.headlines[0].text}"*`);
        }
      } else if (qLower.includes('podrš') || qLower.includes('otpor') || qLower.includes('indikator') || qLower.includes('tehni')) {
        lines.push(`**Tehnički presek (200D) za ${aName} (${aTicker}):**`);
        lines.push(`- **Režim trenda:** ${telemetry.trend_regime}${sma50 !== null ? ` (SMA 50: $${sma50.toFixed(2)})` : ''}`);
        if (rsi14 !== null) {
          const rsiDesc = rsi14 > 70 ? 'zona prekupljenosti (>70)' : rsi14 < 30 ? 'zona preprodanosti (<30)' : 'neutralan zamah';
          lines.push(`- **RSI (14):** ${rsi14} (${rsiDesc})`);
        }
        if (sma20 !== null) {
          lines.push(`- **SMA (20):** $${sma20.toFixed(2)} — cena je ${price >= sma20 ? 'iznad' : 'ispod'} 20-dnevnog proseka`);
        }
        lines.push(`- **Volumen & Tok:** RVOL=${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'} · OBV(10D)=${telemetry.obv_trend}`);
        if (bbLow !== null && bbHigh !== null) {
          lines.push(`- **Bollinger opseg:** $${bbLow.toFixed(2)} – $${bbHigh.toFixed(2)}`);
        }
        if (telemetry.order_book && !telemetry.order_book.includes('nije dostupan') && !telemetry.order_book.includes('samo za kripto')) {
          lines.push(`- **${telemetry.order_book}**`);
        }
        if (telemetry.futures) {
          lines.push(
            `- **Binance Futures:** Funding ${telemetry.futures.funding_rate_pct}% · Open Interest ${formatCompactUsd(telemetry.futures.open_interest_usd)}`
          );
        }
      } else {
        lines.push(`**Kvantitativni sažetak za ${aName} (${aTicker}):**`);
        lines.push(
          `- **Cena & Trend:** $${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%) · ${telemetry.trend_regime}`
        );
        if (rsi14 !== null && sma20 !== null) {
          lines.push(`- **Momentum & Volumen:** RSI(14)=${rsi14}, RVOL=${telemetry.rvol !== null && telemetry.rvol !== undefined ? `${telemetry.rvol}x` : 'N/A'}, MACD=${ind.MACD ?? 'N/A'}`);
        }
        if (telemetry.relative_strength) {
          lines.push(
            `- **Relativna snaga (30D):** ${telemetry.relative_strength.asset_return_30d}% vs ${telemetry.relative_strength.benchmark} ${telemetry.relative_strength.benchmark_return_30d}% (${telemetry.relative_strength.status})`
          );
        }
        if (telemetry.polymarket.length > 0) {
          lines.push(`- **Polymarket:** ${telemetry.polymarket[0].question} (${telemetry.polymarket[0].odds})`);
        }
        if (telemetry.headlines[0]?.text) {
          lines.push(`- **Aktuelno (${telemetry.headlines[0].age_label || 'sveže'}):** ${telemetry.headlines[0].text}`);
        }
      }

      if (portfolioCtx) {
        lines.push(`\n**Vaš praćeni portfolio:**\n${portfolioCtx.content.split('\n').slice(1, -1).join('\n')}`);
      }

      return { response: lines.join('\n\n'), sources };
    }

    const portfolioNote = portfolioCtx ? `\n\nVaš praćeni portfolio:\n${portfolioCtx.content}` : '';
    return {
      response: `Izaberite bilo koji instrument na tabli da biste dobili detaljnu kvantitativnu sintezu, tehničke indikatore i žive vesti u panelu **Istražite**. Za punu generativnu konverzaciju podesite API ključ u okruženju.${portfolioNote}`,
      sources,
    };
  },

  async getMarketScreener(
    assets: MarketAssetItem[],
    assetType: string,
    force = false
  ): Promise<ScreenerItem[]> {
    const normType = (assetType || 'crypto').toLowerCase();
    const needsMacro = normType === 'index' || normType === 'commodity';
    const macroContext: MacroContextInfo | null = needsMacro
      ? await MultiAssetDataProvider.getMacroContext().catch(() => null)
      : null;

    return Promise.all(
      assets.map(async (asset): Promise<ScreenerItem> => {
        const resolved = MultiAssetDataProvider.resolveAsset(asset.id || asset.ticker, normType);
        const histKeyId = `${asset.id}_${normType}`;
        let hist200 = force ? null : PriceHistoryCacheService.getHistory(histKeyId, '200');
        if (!hist200 || hist200.length < 20) {
          hist200 = await MultiAssetDataProvider.getPriceHistory(resolved.asset_id, resolved.asset_type, 200).catch(
            () => [] as PriceHistoryPoint[]
          );
          if (hist200.length > 0) {
            PriceHistoryCacheService.saveHistory(histKeyId, '200', hist200);
          }
        }

        const effectivePrice =
          asset.current_price > 0
            ? asset.current_price
            : hist200.length > 0
              ? hist200[hist200.length - 1].price
              : 0;
        const fullIndicators = computeFullIndicators(hist200);
        const regime = deriveMarketRegimeContext(effectivePrice, fullIndicators);

        const cachedNews = marketCache.get<{
          overall_sentiment: number;
          sentiment_category: string;
          headlines: RssHeadlineItem[];
          earnings_alert?: boolean;
          earnings_headline?: string;
        }>(`news_v6_${normType}_${(asset.ticker || asset.id).toLowerCase()}`);

        const quant = buildQuantitativeAnalysis({
          assetName: asset.name,
          ticker: asset.ticker,
          assetType: normType,
          price: effectivePrice,
          change24h: asset.change_24h || 0,
          fullIndicators,
          trendRegime: regime.trend_regime,
          rvol: regime.rvol,
          obvTrend: regime.obv_trend,
          newsSentimentData: cachedNews || {
            overall_sentiment: 0.5,
            sentiment_category: 'NEUTRAL',
            headlines: [],
          },
          orderBookZones: null,
          futures: null,
          relativeStrength: null,
          premiumNews: [],
          macroContext,
        });

        const metrics = deriveScreenerMetrics(effectivePrice, fullIndicators, quant);

        return {
          ...asset,
          current_price: effectivePrice,
          trend_regime: regime.trend_regime,
          ...metrics,
          rvol: regime.rvol,
          obv_trend: regime.obv_trend,
          earnings_alert: Boolean(cachedNews?.earnings_alert),
        };
      })
    );
  },
};

export function deriveScreenerMetrics(
  effectivePrice: number,
  fullIndicators: Record<string, unknown>,
  quant: Record<string, unknown>
) {
  const setup = quant.trade_setup as SwingTradeSetup;
  const forecast = (quant.forecast || {}) as { confidence?: number };
  const bestRr =
    setup.direction === 'SHORT'
      ? Math.max(setup.risk_reward, setup.rr_entry_high ?? setup.risk_reward)
      : Math.max(setup.risk_reward, setup.rr_entry_low ?? setup.risk_reward);

  const rsiVal = typeof fullIndicators.RSI_14 === 'number' ? Number(fullIndicators.RSI_14.toFixed(1)) : null;
  const rec = String(quant.recommendation || 'HOLD');
  const rsiCaution: 'OVERSOLD_SELL' | 'OVERBOUGHT_BUY' | null =
    rec === 'SELL' && rsiVal !== null && rsiVal < 30
      ? 'OVERSOLD_SELL'
      : rec === 'BUY' && rsiVal !== null && rsiVal > 70
        ? 'OVERBOUGHT_BUY'
        : null;

  const idealEdge = setup.direction === 'SHORT' ? setup.entry_high : setup.entry_low;
  const distToEntryPct =
    effectivePrice > 0 ? Number((((idealEdge - effectivePrice) / effectivePrice) * 100).toFixed(2)) : 0;
  const targetPct =
    effectivePrice > 0 ? Number((((setup.target_1 - effectivePrice) / effectivePrice) * 100).toFixed(2)) : 0;
  const inEntryZone =
    effectivePrice > 0 && effectivePrice >= setup.entry_low && effectivePrice <= setup.entry_high;

  return {
    recommendation: rec,
    stance: String(quant.stance || 'NEUTRAL'),
    risk_level: String(quant.risk_level || 'MEDIUM'),
    rsi14: rsiVal,
    rsi_caution: rsiCaution,
    atr_pct: setup.atr_pct,
    direction: setup.direction,
    entry_low: setup.entry_low,
    entry_high: setup.entry_high,
    stop_loss: setup.stop_loss,
    target_1: setup.target_1,
    target_2: setup.target_2,
    model_confidence: Number(forecast.confidence || 65),
    risk_reward: setup.risk_reward,
    best_rr: Number(bestRr.toFixed(2)),
    rr_meets_2: bestRr >= 2.0,
    dist_to_entry_pct: distToEntryPct,
    target_pct: targetPct,
    in_entry_zone: inEntryZone,
  };
}

export const FinancialAgentService = {
  async _collectCryptoData(coinId: string) {
    const [details, hist200] = await Promise.all([
      CryptoDataProvider.getAssetDetails(coinId),
      CryptoDataProvider.getPriceHistory(coinId, 200),
    ]);

    const allPrices = hist200.map((h) => Number(h.price.toFixed(4)));
    const series = allPrices.slice(-10);
    const indicators = computeFullIndicators(hist200);
    const currentPrice = details?.current_price || allPrices[allPrices.length - 1] || 0;
    const changePercent = details?.change_24h || 0;

    AssetIndicatorCacheService.save(coinId, 'crypto', currentPrice, changePercent, series, indicators);

    return {
      current_price: currentPrice,
      change_percent: changePercent,
      price_series: series,
      history: hist200,
      name: details?.name || coinId,
      indicators,
    };
  },

  async _collectStockData(ticker: string, resolvedAssetType = 'stock') {
    const [details, hist200] = await Promise.all([
      MultiAssetDataProvider._getYahooAssetDetails(ticker, resolvedAssetType),
      MultiAssetDataProvider._getYahooHistory(ticker, 200),
    ]);

    if (!hist200.length) {
      return { error: `Nema podataka za ${ticker}` };
    }

    const current = details.current_price > 0 ? details.current_price : hist200[hist200.length - 1].price;
    const prev = hist200.length > 1 ? hist200[hist200.length - 2].price : current;
    const change = details.change_24h || (prev ? ((current - prev) / prev) * 100 : 0);
    const series = hist200.slice(-10).map((h) => Number(h.price.toFixed(4)));
    const indicators = computeFullIndicators(hist200);

    AssetIndicatorCacheService.save(ticker, resolvedAssetType, current, change, series, indicators);

    return {
      current_price: current,
      change_percent: change,
      price_series: series,
      history: hist200,
      name: details.name || ticker,
      indicators,
    };
  },

  async runAnalysis(instrumentName: string, assetType: string, ticker: string, force = false) {
    const normalized = (assetType || 'crypto').toLowerCase();
    const resolved = MultiAssetDataProvider.resolveAsset(ticker || instrumentName, normalized);

    const marketData =
      resolved.asset_type === 'crypto'
        ? await FinancialAgentService._collectCryptoData(resolved.asset_id)
        : await FinancialAgentService._collectStockData(resolved.asset_id, resolved.asset_type);

    if ('error' in marketData && marketData.error) {
      return { error: marketData.error };
    }

    const needsMacro = resolved.asset_type === 'index' || resolved.asset_type === 'commodity';
    const [newsResult, polyResult, l2Zones, futures, relativeStrength, macroContext] = await Promise.all([
      getNewsAndSentiment(instrumentName, normalized, ticker || resolved.asset_id, force).catch(() => ({
        overall_sentiment: 0.5,
        headlines: [] as RssHeadlineItem[],
        sentiment_category: 'NEUTRAL',
        earnings_alert: false,
        earnings_headline: undefined as string | undefined,
      })),
      PolymarketProvider.getMarketOdds(instrumentName, resolved.asset_type, ticker).catch(() => 'Nema podataka.'),
      resolved.asset_type === 'crypto' ? getOrderBookZones(ticker, force) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? getBinanceFuturesMetrics(ticker, force) : Promise.resolve(null),
      MultiAssetDataProvider.getRelativeStrength(resolved.asset_type, resolved.asset_id, marketData.history || []),
      needsMacro ? MultiAssetDataProvider.getMacroContext(force) : Promise.resolve(null),
    ]);

    const ind = marketData.indicators || {};
    const price = marketData.current_price || 0;
    const change = marketData.change_percent || 0;
    const series = marketData.price_series || [];
    const regime = deriveMarketRegimeContext(price, ind);
    const quantAnchor = buildQuantitativeAnalysis({
      assetName: instrumentName,
      ticker,
      assetType: normalized,
      price,
      change24h: change,
      fullIndicators: ind,
      trendRegime: regime.trend_regime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData: {
        overall_sentiment: newsResult.overall_sentiment ?? 0.5,
        sentiment_category: newsResult.sentiment_category || 'NEUTRAL',
        headlines: newsResult.headlines || [],
        earnings_alert: newsResult.earnings_alert,
        earnings_headline: newsResult.earnings_headline,
      },
      orderBookZones: l2Zones,
      futures,
      relativeStrength,
      premiumNews: [],
      macroContext,
    });
    const quantSetup = quantAnchor.trade_setup as SwingTradeSetup;
    const quantForecast = quantAnchor.forecast as { expected: number; bull: number; bear: number; confidence: number };
    const latestDollarVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : null;
    const heads = (newsResult.headlines || [])
      .slice(0, 8)
      .map((h) => `${h.age_label ? `[${h.age_label}${h.source ? ` · ${h.source}` : ''}] ` : ''}${h.text || ''}`);
    const now = new Date();
    const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;

    let usedProvider = 'quantitative-engine';
    let reportText = '';

    if (getProviderCandidates().length > 0) {
      const { systemMsg, userMsg } = buildFinancialReportPrompts({
        instrumentName,
        ticker,
        assetType: normalized,
        resolvedAssetType: resolved.asset_type,
        resolvedAssetId: resolved.asset_id,
        today,
        price,
        change,
        series,
        ind,
        regime,
        relativeStrength,
        l2Zones,
        futures,
        quantAnchor,
        quantSetup,
        quantForecast,
        latestDollarVol,
        newsResult,
        heads,
        polyResult: String(polyResult),
        macroContext,
      });

      const llmReport = await callReportWithContinuations(systemMsg, userMsg);
      if (llmReport) {
        reportText = llmReport.reportText;
        usedProvider = llmReport.usedProvider;
      }
    }

    if (!reportText) {
      reportText = buildQuantitativeReport({
        instrumentName,
        ticker,
        assetType: normalized,
        price,
        change,
        series,
        ind,
        trendRegime: regime.trend_regime,
        rvol: regime.rvol,
        obvTrend: regime.obv_trend,
        relativeStrength,
        futures,
        orderBookZones: l2Zones,
        l2Summary: l2Zones ? l2Zones.summary : 'L2 Order Book je dostupan samo za kripto parove.',
        news: newsResult,
        poly: String(polyResult),
        macroContext,
      });
    }

    return {
      instrument_name: instrumentName,
      asset_type: normalized,
      ticker,
      current_price: marketData.current_price || 0,
      report: reportText,
      ai_provider: usedProvider,
    };
  },
};
