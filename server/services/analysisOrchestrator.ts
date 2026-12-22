import {
  callChatCompletion,
  callJsonCompletion,
  callJsonCompletionWithMeta,
  getProviderCandidates,
} from '../ai/llmRouter.ts';
import {
  buildMarketAnalysisMessages,
  buildReportNarrativeEnrichmentMessages,
} from '../ai/promptBuilder.ts';
import {
  CryptoDataProvider,
  evaluateDataQuality,
  MultiAssetDataProvider,
} from '../providers/marketDataProvider.ts';
import { SecEdgarProvider } from '../providers/secEdgarProvider.ts';
import { TradingViewProvider } from '../providers/tradingViewProvider.ts';
import { getOptionsContext } from '../providers/optionsProvider.ts';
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
  buildStablecoinMetrics,
  calcSwingTradeSetup,
  computeFullIndicators,
  computeMarketStructure,
  deriveMarketRegimeContext,
  reconcileForecastWithSetup,
} from '../quant/calculator.ts';
import { marketCache } from '../cacheManager.ts';
import { runForecastEngine } from '../quant/forecastEngine.ts';
import { buildQuantitativeReport, sanitizeNarrativeEnrichment } from '../quant/reportBuilder.ts';
import {
  AssetIndicatorCacheService,
  type PriceHistoryPoint,
} from '../store.ts';
import {
  formatCompactUsd,
  isEtfAsset,
  isStablecoinAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  type AssetClassKey,
  type EtfProfileInfo,
  type FuturesContractMetadata,
  type MacroContextInfo,
  type MarketAssetItem,
  type MarketOutlook,
  type ReportNarrativeEnrichment,
  type RssHeadlineItem,
  type ScreenerItem,
  type SetupStatus,
  type SwingTradeSetup,
  type TradeAction,
} from '../types.ts';

export const AIServiceProvider = {
  getOrderBookZones,
  getOrderBookWalls,
  getBinanceFuturesMetrics,
  getNewsAndSentiment,

  async getAssetBrief(
    assetId: string,
    assetType: string,
    assetName: string,
    ticker: string,
    passedPrice = 0,
    passedChange = 0,
    force = false
  ) {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId || ticker, assetType);
    const histBundle = await MultiAssetDataProvider.getHistoryWithMeta(
      resolved.asset_id,
      resolved.asset_type,
      260,
      force
    );
    const hist260 = histBundle.history;
    const histLast = hist260.length > 0 ? hist260[hist260.length - 1].price : 0;
    const effectivePrice = passedPrice > 0 ? passedPrice : histLast;
    const change1dPct =
      passedChange !== 0
        ? passedChange
        : hist260.length >= 2 && hist260[hist260.length - 2].price > 0
          ? ((effectivePrice - hist260[hist260.length - 2].price) / hist260[hist260.length - 2].price) * 100
          : 0;

    const dataQuality = evaluateDataQuality({
      assetType: resolved.asset_type,
      price: effectivePrice,
      history: hist260,
      meta: histBundle.meta,
    });
    const indicators = computeFullIndicators(hist260, {
      assetType: resolved.asset_type,
      session: dataQuality.session,
    });
    const regime = deriveMarketRegimeContext(effectivePrice, indicators);
    const isStable = isStablecoinAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const isRwa = !isStable && isTokenizedRwaAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const assetProfile = resolveAssetClassProfile({
      assetType: resolved.asset_type,
      ticker: ticker || resolved.asset_id,
      id: resolved.asset_id,
      name: assetName,
      isStablecoin: isStable,
    });
    const stableMetrics = isStable && effectivePrice > 0 ? buildStablecoinMetrics(effectivePrice, 0) : null;
    const baseDir =
      regime.trend_regime === 'DOWNTREND' || regime.trend_regime === 'STRONG_DOWNTREND'
        ? 'SHORT'
        : regime.trend_regime === 'UPTREND' || regime.trend_regime === 'STRONG_UPTREND'
          ? 'LONG'
          : 'NEUTRAL';
    const marketStructure =
      effectivePrice > 0 && !isStable && !isRwa
        ? computeMarketStructure({
            history: hist260,
            price: effectivePrice,
            indicators,
            rvol: regime.rvol,
            direction: baseDir,
          })
        : null;

    const cachedNews = marketCache.get<{
      overall_sentiment: number;
      sentiment_category: string;
      headlines: RssHeadlineItem[];
      earnings_alert?: boolean;
      earnings_headline?: string;
    }>(`news_v6_${resolved.asset_type}_${(ticker || resolved.asset_id).toLowerCase()}`);

    const newsData = cachedNews || {
      overall_sentiment: 0.5,
      sentiment_category: 'NEUTRAL',
      headlines: [] as RssHeadlineItem[],
      earnings_alert: false,
      earnings_headline: undefined as string | undefined,
    };

    const resolvedRegime = isStable ? 'STABLECOIN' : isRwa ? 'TOKENIZED_RWA' : regime.trend_regime;
    const quantBase =
      effectivePrice > 0
        ? buildQuantitativeAnalysis({
            assetName: assetName || ticker || resolved.asset_id,
            ticker: ticker || resolved.asset_id,
            assetType: resolved.asset_type,
            assetId: resolved.asset_id,
            price: effectivePrice,
            change24h: change1dPct,
            isStablecoin: isStable,
            fullIndicators: indicators,
            trendRegime: resolvedRegime,
            rvol: regime.rvol,
            obvTrend: regime.obv_trend,
            newsSentimentData: newsData,
            orderBookZones: null,
            futures: null,
            relativeStrength: null,
            premiumNews: [],
            macroContext: null,
            marketStructure,
            dataQuality,
            secFundamentals: null,
          })
        : null;

    const tradeSetup = (quantBase?.trade_setup as SwingTradeSetup | undefined) ?? null;

    return {
      is_brief: true,
      live_price: effectivePrice,
      change_24h: Number(change1dPct.toFixed(2)),
      telemetry: {
        indicators,
        trade_setup: tradeSetup,
        market_structure: marketStructure,
        data_quality: dataQuality,
        sec_fundamentals: null,
        trend_regime: resolvedRegime,
        is_stablecoin: isStable,
        is_tokenized_rwa: isRwa,
        asset_class_key: assetProfile.key,
        etf_profile: assetProfile.etfProfile,
        futures_contract: assetProfile.futuresContract,
        index_proxy_hint: assetProfile.indexProxyHint,
        stablecoin_metrics: stableMetrics,
        momentum_confirmation: regime.momentum_confirmation,
        divergence: regime.divergence,
        macd_hist_direction: regime.macd_hist_direction,
        rvol: regime.rvol,
        obv_trend: regime.obv_trend,
        obv_trend_pct: regime.obv_trend_pct,
        order_book:
          resolved.asset_type === 'crypto'
            ? 'Učitavanje L2 dubine u pozadini...'
            : 'L2 Order Book je dostupan samo za kripto parove.',
        l2_zones: null,
        futures: null,
        relative_strength: null,
        macro_context: null,
        earnings_alert: Boolean(newsData.earnings_alert),
        earnings_headline: newsData.earnings_headline,
        sentiment_category: newsData.sentiment_category,
        overall_sentiment: newsData.overall_sentiment,
        headlines: newsData.headlines.slice(0, 6),
        polymarket: [],
        signal_explanation: quantBase?.signal_explanation ?? null,
        tradingview_consensus: null,
        forecast_engine: null,
      },
      analysis: quantBase
        ? {
            ...quantBase,
            trend_regime: resolvedRegime,
            momentum_confirmation: regime.momentum_confirmation,
            divergence: regime.divergence,
            macd_hist_direction: regime.macd_hist_direction,
            rvol: regime.rvol,
            obv_trend: regime.obv_trend,
            earnings_alert: Boolean(newsData.earnings_alert),
            earnings_headline: newsData.earnings_headline,
          }
        : null,
    };
  },

  async getAssetTelemetry(assetId: string, assetType: string, assetName: string, ticker: string, force = false) {
    const resolved = MultiAssetDataProvider.resolveAsset(assetId || ticker, assetType);
    const needsMacro =
      resolved.asset_type === 'index' ||
      resolved.asset_type === 'commodity' ||
      resolved.asset_type === 'stock';
    const isStock = resolved.asset_type === 'stock';
    const isEtf = isStock && isEtfAsset(ticker || resolved.asset_id, assetName, resolved.asset_type);

    const [histBundle, news, l2Zones, futures, polymarket, premiumNews, macroContext, secFund] = await Promise.all([
      MultiAssetDataProvider.getHistoryWithMeta(resolved.asset_id, resolved.asset_type, 750, force),
      getNewsAndSentiment(assetName || ticker, resolved.asset_type, ticker || resolved.asset_id, force),
      resolved.asset_type === 'crypto' ? getOrderBookZones(ticker, force) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? getBinanceFuturesMetrics(ticker, force) : Promise.resolve(null),
      PolymarketProvider.getStructuredOdds(assetName || ticker, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto' ? PremiumNewsProvider.getPremiumNews(assetName || ticker) : Promise.resolve([]),
      needsMacro ? MultiAssetDataProvider.getMacroContext(force) : Promise.resolve(null),
      isStock && !isEtf ? SecEdgarProvider.getFundamentals(ticker || resolved.asset_id, 0, force).catch(() => null) : Promise.resolve(null),
    ]);

    const hist260 = histBundle.history;
    const lastPrice = hist260.length > 0 ? hist260[hist260.length - 1].price : 0;
    const enrichedSec = secFund && lastPrice > 0 ? SecEdgarProvider._enrichWithPrice(secFund, lastPrice) : secFund;
    const dataQuality = evaluateDataQuality({
      assetType: resolved.asset_type,
      price: lastPrice,
      history: hist260,
      meta: histBundle.meta,
    });

    const indicators = computeFullIndicators(hist260, {
      assetType: resolved.asset_type,
      session: dataQuality.session,
    });
    const regime = deriveMarketRegimeContext(lastPrice, indicators);
    const [relativeStrength, tvConsensus, optionsContext] = await Promise.all([
      MultiAssetDataProvider.getRelativeStrength(resolved.asset_type, resolved.asset_id, hist260),
      TradingViewProvider.getConsensus(
        resolved.asset_id,
        resolved.asset_type,
        ticker || resolved.asset_id,
        lastPrice,
        force
      ).catch(() => null),
      lastPrice > 0
        ? getOptionsContext({
            assetType: resolved.asset_type,
            ticker: ticker || resolved.asset_id,
            assetName,
            assetId: resolved.asset_id,
            spotPrice: lastPrice,
            force,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const isStable = isStablecoinAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const isRwa = !isStable && isTokenizedRwaAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const assetProfile = resolveAssetClassProfile({
      assetType: resolved.asset_type,
      ticker: ticker || resolved.asset_id,
      id: resolved.asset_id,
      name: assetName,
      isStablecoin: isStable,
    });
    const resolvedRegime = isStable ? 'STABLECOIN' : isRwa ? 'TOKENIZED_RWA' : regime.trend_regime;
    const stableMetrics = isStable && lastPrice > 0 ? buildStablecoinMetrics(lastPrice, 0) : null;
    const baseDir =
      regime.trend_regime === 'DOWNTREND' || regime.trend_regime === 'STRONG_DOWNTREND'
        ? 'SHORT'
        : regime.trend_regime === 'UPTREND' || regime.trend_regime === 'STRONG_UPTREND'
          ? 'LONG'
          : 'NEUTRAL';
    const marketStructure =
      lastPrice > 0 && !isStable && !isRwa
        ? computeMarketStructure({
            history: hist260,
            price: lastPrice,
            indicators,
            rvol: regime.rvol,
            direction: baseDir,
          })
        : null;

    const change1dPct =
      hist260.length >= 2 && hist260[hist260.length - 2].price > 0
        ? ((lastPrice - hist260[hist260.length - 2].price) / hist260[hist260.length - 2].price) * 100
        : 0;
    const quantPreview =
      lastPrice > 0
        ? buildQuantitativeAnalysis({
            assetName: assetName || ticker || resolved.asset_id,
            ticker: ticker || resolved.asset_id,
            assetType: resolved.asset_type,
            assetId: resolved.asset_id,
            price: lastPrice,
            change24h: change1dPct,
            isStablecoin: isStable,
            fullIndicators: indicators,
            trendRegime: resolvedRegime,
            rvol: regime.rvol,
            obvTrend: regime.obv_trend,
            newsSentimentData: news,
            orderBookZones: l2Zones,
            futures,
            relativeStrength,
            premiumNews,
            macroContext,
            marketStructure,
            dataQuality,
            secFundamentals: enrichedSec,
          })
        : null;
    const tradeSetup = (quantPreview?.trade_setup as SwingTradeSetup | undefined) ?? null;

    const secHeadlines: RssHeadlineItem[] = (enrichedSec?.recent_filings || [])
      .slice(0, 2)
      .map((f) => ({
        text: `SEC Filing ${f.form}: ${f.description || f.form} (${f.filing_date})`,
        sentiment: 'neutral',
        source: 'SEC EDGAR',
        link: f.url,
        age_label: f.filing_date,
        event_type: 'SEC_FILING' as const,
      }));

    const mergedNews: RssHeadlineItem[] = [
      ...news.headlines,
      ...secHeadlines,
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
      market_structure: marketStructure,
      data_quality: dataQuality,
      sec_fundamentals: enrichedSec,
      trend_regime: resolvedRegime,
      is_stablecoin: isStable,
      is_tokenized_rwa: isRwa,
      asset_class_key: assetProfile.key,
      etf_profile: assetProfile.etfProfile,
      futures_contract: assetProfile.futuresContract,
      index_proxy_hint: assetProfile.indexProxyHint,
      stablecoin_metrics: stableMetrics,
      momentum_confirmation: regime.momentum_confirmation,
      divergence: regime.divergence,
      macd_hist_direction: regime.macd_hist_direction,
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
      options_context: optionsContext,
      relative_strength: relativeStrength,
      macro_context: macroContext,
      earnings_alert: news.earnings_alert,
      earnings_headline: news.earnings_headline,
      sentiment_category: news.sentiment_category,
      overall_sentiment: news.overall_sentiment,
      headlines: mergedNews.slice(0, 12),
      polymarket,
      signal_explanation: quantPreview?.signal_explanation ?? null,
      tradingview_consensus: tvConsensus,
      forecast_engine: runForecastEngine({
        history: hist260,
        assetType: resolved.asset_type,
        currentPrice: lastPrice,
        isStablecoin: isStable,
        isTokenizedRwa: isRwa,
      }),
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
    const needsMacro =
      resolved.asset_type === 'index' ||
      resolved.asset_type === 'commodity' ||
      resolved.asset_type === 'stock';
    const isStock = resolved.asset_type === 'stock';
    const isEtf = isStock && isEtfAsset(ticker || resolved.asset_id, assetName, resolved.asset_type);

    const [histBundle, l2Zones, futures, newsSentimentData, polymarketOdds, premiumNews, macroContext, secFund] = await Promise.all([
      !force && historyData.length >= 210
        ? Promise.resolve({ history: historyData, meta: null })
        : MultiAssetDataProvider.getHistoryWithMeta(resolved.asset_id, resolved.asset_type, 260, force),
      resolved.asset_type === 'crypto' ? getOrderBookZones(ticker, force) : Promise.resolve(null),
      resolved.asset_type === 'crypto' ? getBinanceFuturesMetrics(ticker, force) : Promise.resolve(null),
      getNewsAndSentiment(assetName, resolved.asset_type, ticker || resolved.asset_id, force),
      PolymarketProvider.getMarketOdds(assetName, resolved.asset_type, ticker),
      resolved.asset_type === 'crypto' ? PremiumNewsProvider.getPremiumNews(assetName) : Promise.resolve([]),
      needsMacro ? MultiAssetDataProvider.getMacroContext(force) : Promise.resolve(null),
      isStock && !isEtf ? SecEdgarProvider.getFundamentals(ticker || resolved.asset_id, cena, force).catch(() => null) : Promise.resolve(null),
    ]);

    const hist260 = histBundle.history.length >= historyData.length ? histBundle.history : historyData;
    const allPrices = hist260.map((h) => Number(h.price.toFixed(4)));
    const priceTrend = allPrices.slice(-10);
    const effectivePrice = cena > 0 ? cena : allPrices[allPrices.length - 1] || 0;
    const enrichedSec = secFund && effectivePrice > 0 ? SecEdgarProvider._enrichWithPrice(secFund, effectivePrice) : secFund;

    const dataQuality = evaluateDataQuality({
      assetType: resolved.asset_type,
      price: effectivePrice,
      history: hist260,
      meta: histBundle.meta,
    });

    const fullIndicators = computeFullIndicators(hist260, {
      assetType: resolved.asset_type,
      session: dataQuality.session,
    });
    const regime = deriveMarketRegimeContext(effectivePrice, fullIndicators);
    const [relativeStrength, tvConsensus, optionsContext] = await Promise.all([
      MultiAssetDataProvider.getRelativeStrength(resolved.asset_type, resolved.asset_id, hist260),
      TradingViewProvider.getConsensus(
        resolved.asset_id,
        resolved.asset_type,
        ticker || resolved.asset_id,
        effectivePrice,
        force
      ).catch(() => null),
      effectivePrice > 0
        ? getOptionsContext({
            assetType: resolved.asset_type,
            ticker: ticker || resolved.asset_id,
            assetName,
            assetId: resolved.asset_id,
            spotPrice: effectivePrice,
            force,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const isStable = isStablecoinAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const isRwa = !isStable && isTokenizedRwaAsset(resolved.asset_id, ticker, assetName, resolved.asset_type);
    const resolvedRegime = isStable ? 'STABLECOIN' : isRwa ? 'TOKENIZED_RWA' : regime.trend_regime;
    const prelimDir =
      regime.trend_regime === 'DOWNTREND' || regime.trend_regime === 'STRONG_DOWNTREND'
        ? 'SHORT'
        : regime.trend_regime === 'UPTREND' || regime.trend_regime === 'STRONG_UPTREND'
          ? 'LONG'
          : 'NEUTRAL';
    const marketStructure =
      effectivePrice > 0 && !isStable && !isRwa
        ? computeMarketStructure({
            history: hist260,
            price: effectivePrice,
            indicators: fullIndicators,
            rvol: regime.rvol,
            direction: prelimDir,
          })
        : null;

    const quantBase = buildQuantitativeAnalysis({
      assetName,
      ticker,
      assetType: resolved.asset_type,
      assetId: resolved.asset_id,
      price: effectivePrice,
      change24h: promena,
      isStablecoin: isStable,
      fullIndicators,
      trendRegime: resolvedRegime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      newsSentimentData,
      orderBookZones: l2Zones,
      futures,
      relativeStrength,
      premiumNews,
      macroContext,
      marketStructure,
      dataQuality,
      secFundamentals: enrichedSec,
    });
    const baseSetup = quantBase.trade_setup as SwingTradeSetup;

    if (!isStable && !isRwa && getProviderCandidates().length > 0 && dataQuality.status !== 'INSUFFICIENT_DATA') {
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
        optionsContext,
        newsSentimentData,
        polymarketOdds,
        macroContext,
        marketStructure,
        dataQuality,
        secFundamentals: enrichedSec,
      });

      const parsed = await callJsonCompletion(messages);
      if (parsed) {
        // Lock deterministic decision & trade setup levels so LLM cannot invent numbers or bypass gates
        parsed.stance = quantBase.stance;
        parsed.recommendation = quantBase.recommendation;
        parsed.market_outlook = quantBase.market_outlook;
        parsed.trade_action = quantBase.trade_action;
        parsed.setup_status = quantBase.setup_status;
        parsed.setup_quality = quantBase.setup_quality;
        parsed.risk_level = quantBase.risk_level;
        parsed.risk_breakdown = quantBase.risk_breakdown;
        parsed.is_stablecoin = false;
        parsed.is_tokenized_rwa = false;
        parsed.is_etf = quantBase.is_etf;
        parsed.asset_class_key = quantBase.asset_class_key;
        parsed.etf_profile = quantBase.etf_profile;
        parsed.futures_contract = quantBase.futures_contract;
        parsed.index_proxy_hint = quantBase.index_proxy_hint;
        parsed.portfolio_action = quantBase.portfolio_action;
        parsed.stablecoin_metrics = null;
        parsed.horizon_label = baseSetup.horizon;
        parsed.probability_status = baseSetup.probability_status;
        parsed.probability_note = baseSetup.probability_note;
        parsed.trade_setup = baseSetup;
        parsed.market_structure = marketStructure;
        parsed.data_quality = dataQuality;
        parsed.sec_fundamentals = enrichedSec;
        parsed.tradingview_consensus = tvConsensus;
        parsed.signal_explanation = quantBase.signal_explanation;
        parsed.forecast = reconcileForecastWithSetup(
          parsed.forecast as { expected?: unknown; bull?: unknown; bear?: unknown; confidence?: unknown },
          effectivePrice,
          baseSetup,
          String(quantBase.stance || 'NEUTRAL')
        );
        parsed.trend_regime = regime.trend_regime;
        parsed.momentum_confirmation = regime.momentum_confirmation;
        parsed.divergence = regime.divergence;
        parsed.macd_hist_direction = regime.macd_hist_direction;
        parsed.rvol = regime.rvol;
        parsed.obv_trend = regime.obv_trend;
        parsed.relative_strength = relativeStrength;
        parsed.macro_context = macroContext;
        parsed.futures = futures;
        parsed.options_context = optionsContext;
        parsed.l2_zones = l2Zones;
        parsed.earnings_alert = newsSentimentData.earnings_alert;
        parsed.earnings_headline = newsSentimentData.earnings_headline;
        return parsed;
      }
    }

    return {
      ...quantBase,
      trend_regime: resolvedRegime,
      momentum_confirmation: regime.momentum_confirmation,
      divergence: regime.divergence,
      macd_hist_direction: regime.macd_hist_direction,
      rvol: regime.rvol,
      obv_trend: regime.obv_trend,
      relative_strength: relativeStrength,
      macro_context: macroContext,
      futures,
      options_context: optionsContext,
      l2_zones: l2Zones,
      sec_fundamentals: enrichedSec,
      tradingview_consensus: tvConsensus,
      earnings_alert: newsSentimentData.earnings_alert,
      earnings_headline: newsSentimentData.earnings_headline,
    };
  },

  async getChatResponse(
    messages: Array<{ role: string; content: string }>,
    assetContext?: { id?: string; name?: string; ticker?: string; asset_type?: string; current_price?: number; change_24h?: number },
    portfolioContext?: string
  ): Promise<{ response: string; sources: RssHeadlineItem[] }> {
    // Strip any client-supplied system messages so system instructions stay server-controlled
    const formatted: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content: 'Ti si stručni finansijski analitičar. Odgovaraj koncizno na srpskom jeziku.',
      },
      ...messages
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-24)
        .map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: m.content.slice(0, 4000),
        })),
    ];

    if (portfolioContext && portfolioContext.trim()) {
      formatted.splice(1, 0, {
        role: 'system',
        content: portfolioContext.trim(),
      });
    }

    let sources: RssHeadlineItem[] = [];
    let telemetrySummary = '';
    let cachedTelemetry: Awaited<ReturnType<typeof AIServiceProvider.getAssetTelemetry>> | null = null;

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
        cachedTelemetry = telemetry;
        sources = telemetry.headlines.filter((h) => Boolean(h.link)).slice(0, 4);
        const ind = telemetry.indicators;
        telemetrySummary = [
          `Instrument: ${aName} (${aTicker}, ${aType})`,
          `Cena: $${Number(assetContext.current_price || 0).toFixed(2)} (${Number(assetContext.change_24h || 0) >= 0 ? '+' : ''}${Number(assetContext.change_24h || 0).toFixed(2)}%)`,
          telemetry.data_quality ? `Kvalitet podataka: ${telemetry.data_quality.status} (${telemetry.data_quality.as_of_label}, sesija: ${telemetry.data_quality.session})` : '',
          `Trend režim (200D): ${telemetry.trend_regime || 'RANGE'} | ADX(14): ${ind.ADX_14 ?? 'N/A'}`,
          ind.SMA_50 !== null && ind.SMA_50 !== undefined ? `SMA(50): $${ind.SMA_50}` : '',
          ind.SMA_200 !== null && ind.SMA_200 !== undefined ? `SMA(200): $${ind.SMA_200}` : '',
          ind.RSI_14 !== undefined ? `RSI(14): ${ind.RSI_14}` : '',
          ind.SMA_20 !== undefined ? `SMA(20): $${ind.SMA_20}` : '',
          ind.MACD !== undefined ? `MACD: ${ind.MACD} (Signal: ${ind.MACD_signal ?? 'N/A'})` : '',
          telemetry.market_structure
            ? `Struktura: Podrška $${telemetry.market_structure.nearest_support} (${telemetry.market_structure.dist_to_support_atr}×ATR) · Otpor $${telemetry.market_structure.nearest_resistance} (${telemetry.market_structure.dist_to_resistance_atr}×ATR)`
            : '',
          telemetry.rvol !== null && telemetry.rvol !== undefined ? `RVOL: ${telemetry.rvol}x · OBV: ${telemetry.obv_trend}` : '',
          telemetry.relative_strength
            ? `Relativna snaga (30D): ${telemetry.relative_strength.asset_return_30d}% vs ${telemetry.relative_strength.benchmark} ${telemetry.relative_strength.benchmark_return_30d}% (${telemetry.relative_strength.status})`
            : '',
          telemetry.sec_fundamentals
            ? `SEC EDGAR (${telemetry.sec_fundamentals.latest_form || 'filing'}): Prihod ${telemetry.sec_fundamentals.revenue ? formatCompactUsd(telemetry.sec_fundamentals.revenue) : 'N/A'}, FCF ${telemetry.sec_fundamentals.free_cash_flow ? formatCompactUsd(telemetry.sec_fundamentals.free_cash_flow) : 'N/A'}`
            : '',
          telemetry.macro_context
            ? `Makro kontekst (DXY, 10Y prinos & VIX): ${telemetry.macro_context.summary}`
            : '',
          telemetry.futures
            ? `Binance Futures: Funding ${telemetry.futures.funding_rate_pct}%, OI ${formatCompactUsd(telemetry.futures.open_interest_usd)} (${telemetry.futures.bias})`
            : '',
          telemetry.options_context
            ? `Opcijski kontekst: ${telemetry.options_context.summary} (${telemetry.options_context.hedging_note})`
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

    const lastUserQ = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const qLower = lastUserQ.toLowerCase();

    if (assetContext?.name || assetContext?.ticker) {
      const aName = assetContext.name || assetContext.ticker || '';
      const aTicker = assetContext.ticker || aName;
      const aType = assetContext.asset_type || 'crypto';
      const telemetry =
        cachedTelemetry ??
        (await AIServiceProvider.getAssetTelemetry(
          assetContext.id || aTicker,
          aType,
          aName,
          aTicker
        ));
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
        lines.push(`- **Režim trenda:** ${telemetry.trend_regime}${sma50 !== null ? ` (SMA 50: $${sma50.toFixed(2)})` : ''}${typeof ind.ADX_14 === 'number' ? ` · ADX(14): ${ind.ADX_14}` : ''}`);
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
        if (telemetry.options_context) {
          lines.push(`- **Opcijski kontekst:** ${telemetry.options_context.summary}`);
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

      if (portfolioContext) {
        lines.push(`\n**Vaš praćeni portfolio:**\n${portfolioContext.split('\n').slice(1, -1).join('\n')}`);
      }

      return { response: lines.join('\n\n'), sources };
    }

    const portfolioNote = portfolioContext ? `\n\nVaš praćeni portfolio:\n${portfolioContext}` : '';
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
    const needsMacro = normType === 'index' || normType === 'commodity' || normType === 'stock';
    const macroContext: MacroContextInfo | null = needsMacro
      ? await MultiAssetDataProvider.getMacroContext().catch(() => null)
      : null;

    return Promise.all(
      assets.map(async (asset): Promise<ScreenerItem> => {
        const resolved = MultiAssetDataProvider.resolveAsset(asset.id || asset.ticker, normType);
        const histBundle = await MultiAssetDataProvider.getHistoryWithMeta(
          resolved.asset_id,
          resolved.asset_type,
          260,
          force
        ).catch(() => ({ history: [] as PriceHistoryPoint[], meta: null }));
        const hist260 = histBundle.history;

        const effectivePrice =
          asset.current_price > 0
            ? asset.current_price
            : hist260.length > 0
              ? hist260[hist260.length - 1].price
              : 0;
        const dataQuality = evaluateDataQuality({
          assetType: resolved.asset_type,
          price: effectivePrice,
          history: hist260,
          meta: histBundle.meta,
        });
        const fullIndicators = computeFullIndicators(hist260, {
          assetType: resolved.asset_type,
          session: dataQuality.session,
        });
        const regime = deriveMarketRegimeContext(effectivePrice, fullIndicators);
        const prelimDir =
          regime.trend_regime === 'DOWNTREND' || regime.trend_regime === 'STRONG_DOWNTREND'
            ? 'SHORT'
            : regime.trend_regime === 'UPTREND' || regime.trend_regime === 'STRONG_UPTREND'
              ? 'LONG'
              : 'NEUTRAL';
        const isStable = isStablecoinAsset(resolved.asset_id || asset.id, asset.ticker, asset.name, normType);
        const isRwa = !isStable && isTokenizedRwaAsset(resolved.asset_id || asset.id, asset.ticker, asset.name, normType);
        const resolvedRegime = isStable ? 'STABLECOIN' : isRwa ? 'TOKENIZED_RWA' : regime.trend_regime;
        const marketStructure =
          effectivePrice > 0 && !isStable && !isRwa
            ? computeMarketStructure({
                history: hist260,
                price: effectivePrice,
                indicators: fullIndicators,
                rvol: regime.rvol,
                direction: prelimDir,
              })
            : null;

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
          assetId: resolved.asset_id || asset.id,
          price: effectivePrice,
          change24h: asset.change_24h || 0,
          volume24h: asset.volume_24h || 0,
          isStablecoin: isStable,
          fullIndicators,
          trendRegime: resolvedRegime,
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
          marketStructure,
          dataQuality,
        });

        const metrics = deriveScreenerMetrics(effectivePrice, fullIndicators, quant);
        const instrumentKind =
          normType === 'stock'
            ? asset.instrument_kind || (isEtfAsset(asset.ticker, asset.name, normType) ? 'etf' : 'equity')
            : undefined;

        return {
          ...asset,
          instrument_kind: instrumentKind,
          current_price: effectivePrice,
          trend_regime: resolvedRegime,
          adx14: regime.adx14,
          data_quality_status: dataQuality.status,
          ...metrics,
          rvol: regime.rvol,
          obv_trend: regime.obv_trend,
          earnings_alert: instrumentKind === 'etf' ? false : Boolean(cachedNews?.earnings_alert),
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
  const isStablecoin = Boolean(quant.is_stablecoin);
  const isTokenizedRwa = Boolean(quant.is_tokenized_rwa);
  const stablecoinMetrics = (quant.stablecoin_metrics as ScreenerItem['stablecoin_metrics']) ?? null;
  const assetClassKey = quant.asset_class_key as AssetClassKey | undefined;
  const etfProfile = (quant.etf_profile as EtfProfileInfo | null | undefined) ?? null;
  const futuresContract = (quant.futures_contract as FuturesContractMetadata | null | undefined) ?? null;
  const indexProxyHint = (quant.index_proxy_hint as string | null | undefined) ?? null;
  const portfolioAction = typeof quant.portfolio_action === 'string' ? quant.portfolio_action : undefined;

  if (isStablecoin || isTokenizedRwa) {
    return {
      recommendation: 'HOLD',
      market_outlook: 'NEUTRAL' as MarketOutlook,
      trade_action: 'HOLD' as TradeAction,
      setup_status: 'CONDITIONAL' as SetupStatus,
      setup_quality: undefined,
      entry_caution: false,
      entry_caution_reason: undefined,
      stance: 'NEUTRAL',
      risk_level: String(quant.risk_level || (isTokenizedRwa ? 'MEDIUM' : 'LOW')),
      rsi14: typeof fullIndicators.RSI_14 === 'number' ? Number(fullIndicators.RSI_14.toFixed(1)) : null,
      rsi_caution: null,
      atr_pct: setup.atr_pct,
      direction: 'NEUTRAL' as const,
      entry_low: setup.entry_low,
      entry_high: setup.entry_high,
      stop_loss: setup.stop_loss,
      target_1: setup.target_1,
      target_2: setup.target_2,
      model_confidence: 0,
      risk_reward: 0,
      net_risk_reward: 0,
      best_rr: 0,
      rr_meets_2: false,
      dist_to_entry_pct: 0,
      target_pct: 0,
      in_entry_zone: false,
      is_stablecoin: isStablecoin,
      is_tokenized_rwa: isTokenizedRwa,
      asset_class_key: assetClassKey,
      etf_profile: null,
      futures_contract: null,
      index_proxy_hint: null,
      portfolio_action: portfolioAction,
      confirmation_status: 'NEUTRAL' as const,
      stablecoin_metrics: stablecoinMetrics,
    };
  }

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
  const setupStatus = (quant.setup_status as SetupStatus) || undefined;
  const confirmationStatus: ScreenerItem['confirmation_status'] = setup.entry_caution
    ? 'WALL_CAUTION'
    : setupStatus === 'CONFIRMED' || setup.breakout_confirmed
      ? 'CONFIRMED'
      : 'BREAKOUT_WAIT';

  return {
    recommendation: rec,
    market_outlook: (quant.market_outlook as MarketOutlook) || undefined,
    trade_action: (quant.trade_action as TradeAction) || undefined,
    setup_status: setupStatus,
    setup_quality: setup.setup_quality,
    entry_caution: setup.entry_caution,
    entry_caution_reason: setup.entry_caution_reason,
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
    net_risk_reward: setup.net_risk_reward,
    best_rr: Number(bestRr.toFixed(2)),
    rr_meets_2: bestRr >= 2.0,
    dist_to_entry_pct: distToEntryPct,
    target_pct: targetPct,
    in_entry_zone: inEntryZone,
    is_stablecoin: false,
    is_tokenized_rwa: false,
    is_etf: Boolean(quant.is_etf),
    asset_class_key: assetClassKey,
    etf_profile: etfProfile,
    futures_contract: futuresContract,
    index_proxy_hint: indexProxyHint,
    portfolio_action: portfolioAction,
    confirmation_status: confirmationStatus,
    stablecoin_metrics: null,
  };
}

export const FinancialAgentService = {
  async _collectCryptoData(coinId: string, force = false) {
    const [details, histBundle] = await Promise.all([
      CryptoDataProvider.getAssetDetails(coinId),
      MultiAssetDataProvider.getHistoryWithMeta(coinId, 'crypto', 750, force),
    ]);

    const histAll = histBundle.history;
    const allPrices = histAll.map((h) => Number(h.price.toFixed(4)));
    const series = allPrices.slice(-10);
    const indicators = computeFullIndicators(histAll, { assetType: 'crypto', session: '24/7' });
    const currentPrice = details?.current_price || allPrices[allPrices.length - 1] || 0;
    const changePercent = details?.change_24h || 0;

    AssetIndicatorCacheService.save(coinId, 'crypto', currentPrice, changePercent, series, indicators);

    return {
      current_price: currentPrice,
      change_percent: changePercent,
      price_series: series,
      history: histAll,
      meta: histBundle.meta,
      name: details?.name || coinId,
      indicators,
    };
  },

  async _collectStockData(ticker: string, resolvedAssetType = 'stock', force = false) {
    const [details, histBundle] = await Promise.all([
      MultiAssetDataProvider._getYahooAssetDetails(ticker, resolvedAssetType),
      MultiAssetDataProvider.getHistoryWithMeta(ticker, resolvedAssetType, 750, force),
    ]);

    const histAll = histBundle.history;
    if (!histAll.length) {
      return { error: `Nema podataka za ${ticker}` };
    }

    const current = details.current_price > 0 ? details.current_price : histAll[histAll.length - 1].price;
    const prev = histAll.length > 1 ? histAll[histAll.length - 2].price : current;
    const change = details.change_24h || (prev ? ((current - prev) / prev) * 100 : 0);
    const series = histAll.slice(-10).map((h) => Number(h.price.toFixed(4)));
    const indicators = computeFullIndicators(histAll, {
      assetType: resolvedAssetType,
      session: histBundle.meta?.session,
    });

    AssetIndicatorCacheService.save(ticker, resolvedAssetType, current, change, series, indicators);

    return {
      current_price: current,
      change_percent: change,
      price_series: series,
      history: histAll,
      meta: histBundle.meta,
      name: details.name || ticker,
      indicators,
    };
  },

  async runAnalysis(instrumentName: string, assetType: string, ticker: string, force = false) {
    const normalized = (assetType || 'crypto').toLowerCase();
    const resolved = MultiAssetDataProvider.resolveAsset(ticker || instrumentName, normalized);

    const marketData =
      resolved.asset_type === 'crypto'
        ? await FinancialAgentService._collectCryptoData(resolved.asset_id, force)
        : await FinancialAgentService._collectStockData(resolved.asset_id, resolved.asset_type, force);

    if ('error' in marketData && marketData.error) {
      return { error: marketData.error };
    }

    const price = marketData.current_price || 0;
    const needsMacro =
      resolved.asset_type === 'index' ||
      resolved.asset_type === 'commodity' ||
      resolved.asset_type === 'stock';
    const isStock = resolved.asset_type === 'stock';
    const isEtf = isStock && isEtfAsset(ticker || resolved.asset_id, instrumentName, resolved.asset_type);

    const [newsResult, polyResult, l2Zones, futures, relativeStrength, macroContext, secFund, tvConsensus, optionsContext] = await Promise.all([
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
      isStock && !isEtf ? SecEdgarProvider.getFundamentals(ticker || resolved.asset_id, price, force).catch(() => null) : Promise.resolve(null),
      TradingViewProvider.getConsensus(
        resolved.asset_id,
        resolved.asset_type,
        ticker || resolved.asset_id,
        price,
        force
      ).catch(() => null),
      price > 0
        ? getOptionsContext({
            assetType: resolved.asset_type,
            ticker: ticker || resolved.asset_id,
            assetName: instrumentName,
            assetId: resolved.asset_id,
            spotPrice: price,
            force,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const ind = marketData.indicators || {};
    const change = marketData.change_percent || 0;
    const series = marketData.price_series || [];
    const dataQuality = evaluateDataQuality({
      assetType: resolved.asset_type,
      price,
      history: marketData.history || [],
      meta: marketData.meta,
    });
    const regime = deriveMarketRegimeContext(price, ind);
    const prelimDir =
      regime.trend_regime === 'DOWNTREND' || regime.trend_regime === 'STRONG_DOWNTREND'
        ? 'SHORT'
        : regime.trend_regime === 'UPTREND' || regime.trend_regime === 'STRONG_UPTREND'
          ? 'LONG'
          : 'NEUTRAL';
    const isStable = isStablecoinAsset(resolved.asset_id, ticker, instrumentName, resolved.asset_type);
    const isRwa = !isStable && isTokenizedRwaAsset(resolved.asset_id, ticker, instrumentName, resolved.asset_type);
    const resolvedRegime = isStable ? 'STABLECOIN' : isRwa ? 'TOKENIZED_RWA' : regime.trend_regime;
    const marketStructure =
      price > 0 && !isStable && !isRwa
        ? computeMarketStructure({
            history: marketData.history || [],
            price,
            indicators: ind,
            rvol: regime.rvol,
            direction: prelimDir,
          })
        : null;

    const quantAnchor = buildQuantitativeAnalysis({
      assetName: instrumentName,
      ticker,
      assetType: normalized,
      assetId: resolved.asset_id,
      price,
      change24h: change,
      isStablecoin: isStable,
      fullIndicators: ind,
      trendRegime: resolvedRegime,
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
      marketStructure,
      dataQuality,
      secFundamentals: secFund,
    });
    const quantSetup = quantAnchor.trade_setup as SwingTradeSetup;
    const stableMetrics = (quantAnchor.stablecoin_metrics as ReturnType<typeof buildStablecoinMetrics> | null) ?? null;
    const forecastEngine = runForecastEngine({
      history: marketData.history || [],
      assetType: resolved.asset_type,
      currentPrice: price,
      isStablecoin: isStable,
      isTokenizedRwa: isRwa,
    });
    const heads = (newsResult.headlines || [])
      .slice(0, 8)
      .map(
        (h) =>
          `${h.event_type ? `[${h.event_type}] ` : ''}${h.age_label ? `[${h.age_label}${h.source ? ` · ${h.source}` : ''}] ` : ''}${h.text || ''}`
      );
    const now = new Date();
    const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;

    let usedProvider = 'quantitative-engine';
    let aiModelLabel: string | null = null;
    let narrativeEnrichment: ReportNarrativeEnrichment | null = null;

    if (!isStable && !isRwa && getProviderCandidates().length > 0 && dataQuality.status !== 'INSUFFICIENT_DATA') {
      const enrichMessages = buildReportNarrativeEnrichmentMessages({
        instrumentName,
        ticker,
        assetType: normalized,
        today,
        price,
        change,
        trendRegime: regime.trend_regime,
        marketOutlook: String(quantAnchor.market_outlook || quantAnchor.stance || 'NEUTRAL'),
        tradeAction: String(quantAnchor.trade_action || quantAnchor.recommendation || 'HOLD'),
        setupStatus: String(quantAnchor.setup_status || 'CONDITIONAL'),
        riskReward: quantSetup.risk_reward,
        heads,
        newsSentimentCategory: newsResult.sentiment_category || 'NEUTRAL',
        secFundamentals: secFund,
        optionsContext,
      });

      const aiRes = await callJsonCompletionWithMeta(enrichMessages);
      narrativeEnrichment = aiRes ? sanitizeNarrativeEnrichment(aiRes.data) : null;
      if (narrativeEnrichment && aiRes) {
        aiModelLabel = aiRes.usedProvider;
        usedProvider = `quantitative-engine + ${aiRes.usedProvider}`;
      }
    }

    const reportText = buildQuantitativeReport({
      instrumentName,
      ticker,
      assetType: normalized,
      price,
      change,
      series,
      ind,
      trendRegime: resolvedRegime,
      rvol: regime.rvol,
      obvTrend: regime.obv_trend,
      relativeStrength,
      futures,
      optionsContext,
      orderBookZones: l2Zones,
      l2Summary: l2Zones ? l2Zones.summary : 'L2 Order Book je dostupan samo za kripto parove.',
      news: newsResult,
      poly: String(polyResult),
      macroContext,
      marketStructure,
      dataQuality,
      secFundamentals: secFund,
      tradingviewConsensus: tvConsensus,
      regimeDetail: regime,
      forecastEngine,
      narrativeEnrichment,
      aiModel: aiModelLabel,
      isStablecoin: isStable,
      isTokenizedRwa: isRwa,
      stablecoinMetrics: stableMetrics,
    });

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
