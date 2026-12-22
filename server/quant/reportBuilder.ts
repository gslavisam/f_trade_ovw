import {
  derivePortfolioActionNote,
  evaluateFuturesContractRisk,
  formatCompactUsd,
  isStablecoinAsset,
  isTokenizedRwaAsset,
  resolveAssetClassProfile,
  type BinanceFuturesMetrics,
  type DataQualityInfo,
  type ForecastEngineResult,
  type MacroContextInfo,
  type MarketStructureInfo,
  type OptionsContextInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type ReportNarrativeEnrichment,
  type RiskBreakdownInfo,
  type RssHeadlineItem,
  type SecEdgarFundamentals,
  type StablecoinMetrics,
  type SwingTradeSetup,
  type TradingViewConsensusInfo,
  type TrendRegime,
} from '../types.ts';
import { buildMarketIntelligenceSynthesis } from '../../shared/marketIntelligence.ts';
import type { FuturesRiskEvaluation } from '../../shared/assetClassRules.ts';
import { formatTradingViewLabel } from '../providers/tradingViewProvider.ts';
import {
  buildQuantitativeAnalysis,
  buildStablecoinMetrics,
  calcStrategyPositionSizing,
  describeStochasticZone,
  describeWilliamsRZone,
} from './calculator.ts';

function fmtSecCompact(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
  const sign = v < 0 ? '-' : '';
  return `${sign}${formatCompactUsd(Math.abs(v))}`;
}

export function normalizeEkavicaText(input: string): string {
  return input
    .replace(/\bcijena\b/gi, (m) => (m[0] === 'C' ? 'Cena' : 'cena'))
    .replace(/\bcijenu\b/gi, (m) => (m[0] === 'C' ? 'Cenu' : 'cenu'))
    .replace(/\bcijene\b/gi, (m) => (m[0] === 'C' ? 'Cene' : 'cene'))
    .replace(/\bcijeni\b/gi, (m) => (m[0] === 'C' ? 'Ceni' : 'ceni'))
    .replace(/\bdionice\b/gi, (m) => (m[0] === 'D' ? 'Akcije' : 'akcije'))
    .replace(/\bdionica\b/gi, (m) => (m[0] === 'D' ? 'Akcija' : 'akcija'))
    .replace(/\bdionici\b/gi, (m) => (m[0] === 'D' ? 'Akciji' : 'akciji'))
    .replace(/\bprosječn([a-zčćžšđ]*)\b/gi, (m, suf) => `${m[0] === 'P' ? 'Prosečn' : 'prosečn'}${suf}`)
    .replace(/\budjelom\b/gi, 'udelom')
    .replace(/\budjel\b/gi, 'udeo')
    .replace(/\bvrijednost([a-zčćžšđ]*)\b/gi, (m, suf) => `${m[0] === 'V' ? 'Vrednost' : 'vrednost'}${suf}`)
    .replace(/\bpromjena\b/gi, 'promena')
    .replace(/\bpromjene\b/gi, 'promene')
    .replace(/\bsljedeć([a-zčćžšđ]*)\b/gi, (m, suf) => `${m[0] === 'S' ? 'Sledeć' : 'sledeć'}${suf}`)
    .replace(/\bizvještaj([a-zčćžšđ]*)\b/gi, (m, suf) => `${m[0] === 'I' ? 'Izveštaj' : 'izveštaj'}${suf}`)
    .replace(/\btjedan\b/gi, 'nedelja');
}

export function sanitizeNarrativeEnrichment(raw: unknown): ReportNarrativeEnrichment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const cleanStr = (v: unknown, maxLen = 650): string => {
    if (typeof v !== 'string') return '';
    const normalized = normalizeEkavicaText(v.replace(/\s+/g, ' ').trim()).replace(
      /(\d),(\d{1,2})(?![\d,])/g,
      '$1.$2'
    );
    // Drop hallucinated future-date SEC claims
    if (/datiran[aeio]?\s+posle|buduć[aeio]?(?:g|h)?\s+datum/i.test(normalized)) return '';
    return normalized.slice(0, maxLen);
  };

  const dailyDriver = cleanStr(obj.daily_driver_summary);
  const conflictSynth = cleanStr(obj.signal_conflict_synthesis);
  const anomalyNote = cleanStr(obj.anomaly_commentary);

  const catalystsRaw = Array.isArray(obj.key_news_catalysts) ? obj.key_news_catalysts : [];
  const catalysts: ReportNarrativeEnrichment['key_news_catalysts'] = [];
  for (const item of catalystsRaw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, unknown>;
    const topic = cleanStr(it.headline_topic, 140);
    const why = cleanStr(it.why_it_matters, 260);
    const impRaw = String(it.impact || 'NEUTRAL').toUpperCase();
    const impact: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
      impRaw === 'BULLISH' || impRaw === 'BEARISH' ? impRaw : 'NEUTRAL';
    if (topic && why) {
      catalysts.push({ headline_topic: topic, impact, why_it_matters: why });
    }
  }

  if (!dailyDriver && !conflictSynth && !anomalyNote && catalysts.length === 0) {
    return null;
  }

  return {
    daily_driver_summary: dailyDriver,
    anomaly_commentary: anomalyNote || null,
    signal_conflict_synthesis: conflictSynth,
    key_news_catalysts: catalysts,
  };
}

export interface HorizonOutlooksSummary {
  shortTermTechnical: string;
  longTermFundamental: 'POSITIVE' | 'MIXED' | 'NEGATIVE' | 'N/A';
  longTermFundamentalReason: string;
  statisticalForecast: 'UPWARD BIAS' | 'DOWNWARD BIAS' | 'NEUTRAL CENTRAL ESTIMATE' | 'INSUFFICIENT_HISTORY';
}

export function deriveHorizonOutlooks(params: {
  marketOutlook: string;
  secFundamentals?: SecEdgarFundamentals | null;
  tradingviewConsensus?: TradingViewConsensusInfo | null;
  forecastEngine?: ForecastEngineResult | null;
}): HorizonOutlooksSummary {
  const { marketOutlook, secFundamentals, tradingviewConsensus, forecastEngine } = params;

  let longTermFundamental: HorizonOutlooksSummary['longTermFundamental'] = 'N/A';
  const fundReasons: string[] = [];

  if (secFundamentals || tradingviewConsensus) {
    let score = 0;
    if (secFundamentals) {
      const margin = secFundamentals.operating_margin_pct ?? null;
      const fcf = secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow ?? null;
      const ocf = secFundamentals.ttm_operating_cash_flow ?? secFundamentals.operating_cash_flow ?? null;
      const netDebt = secFundamentals.net_debt_incl_sti ?? secFundamentals.net_debt ?? null;
      if (margin !== null) {
        if (margin >= 15) {
          score += 1;
          fundReasons.push(`EBIT marža ${margin}%`);
        } else if (margin < 0) {
          score -= 1;
          fundReasons.push(`negativna EBIT marža (${margin}%)`);
        }
      }
      if (fcf !== null) {
        if (fcf > 0) {
          score += 1;
          fundReasons.push(`pozitivan FCF (${fmtSecCompact(fcf)})`);
        } else if (fcf < 0) {
          score -= 1;
          fundReasons.push(`negativan FCF (${fmtSecCompact(fcf)})`);
        }
      }
      if (netDebt !== null && netDebt <= 0) {
        score += 1;
        fundReasons.push('neto gotovinska pozicija');
      } else if (netDebt !== null && ocf !== null && ocf > 0 && netDebt > ocf * 3) {
        score -= 1;
        fundReasons.push(`povišen neto dug (${(netDebt / ocf).toFixed(1)}×OCF)`);
      }
    }

    if (tradingviewConsensus) {
      const upside = tradingviewConsensus.price_target_upside_pct;
      const rating = tradingviewConsensus.analyst_rating_label;
      if (rating === 'STRONG_BUY' || rating === 'BUY' || (typeof upside === 'number' && upside >= 10)) {
        score += 1;
        if (typeof upside === 'number') {
          fundReasons.push(`1Y konsenzus ${upside >= 0 ? '+' : ''}${upside}%`);
        }
      } else if (rating === 'STRONG_SELL' || rating === 'SELL' || (typeof upside === 'number' && upside <= -5)) {
        score -= 1;
        if (typeof upside === 'number') {
          fundReasons.push(`1Y konsenzus ${upside}%`);
        }
      }
    }

    longTermFundamental = score >= 2 ? 'POSITIVE' : score <= -1 ? 'NEGATIVE' : 'MIXED';
  }

  let statisticalForecast: HorizonOutlooksSummary['statisticalForecast'] = 'INSUFFICIENT_HISTORY';
  if (forecastEngine && (forecastEngine.status === 'FULL' || forecastEngine.status === 'EXPERIMENTAL') && forecastEngine.horizons.length > 0) {
    const h7 = forecastEngine.horizons.find((h) => h.horizon_days === 7) ?? forecastEngine.horizons[forecastEngine.horizons.length - 1];
    if (h7.expected_change_pct >= 1.5) statisticalForecast = 'UPWARD BIAS';
    else if (h7.expected_change_pct <= -1.5) statisticalForecast = 'DOWNWARD BIAS';
    else statisticalForecast = 'NEUTRAL CENTRAL ESTIMATE';
  }

  return {
    shortTermTechnical: marketOutlook,
    longTermFundamental,
    longTermFundamentalReason: fundReasons.join(', ') || 'nedovoljno dugoročnih fundamentalnih pokazatelja',
    statisticalForecast,
  };
}

export interface ReportConsistencyResult {
  passed: boolean;
  checksTotal: number;
  checksPassed: number;
  warnings: string[];
}

export function validateReportConsistency(params: {
  reportText: string;
  marketStructure?: MarketStructureInfo | null;
  forecastEngine?: ForecastEngineResult | null;
  secFundamentals?: SecEdgarFundamentals | null;
  spotSizing: ReturnType<typeof calcStrategyPositionSizing>;
  pbSizing?: ReturnType<typeof calcStrategyPositionSizing> | null;
  boSizing?: ReturnType<typeof calcStrategyPositionSizing> | null;
  pbStopLoss?: number | null;
  boStopLoss?: number | null;
  maxExposureCapPct?: number;
}): ReportConsistencyResult {
  const {
    reportText,
    marketStructure,
    forecastEngine,
    secFundamentals,
    spotSizing,
    pbSizing,
    boSizing,
    pbStopLoss,
    boStopLoss,
    maxExposureCapPct = 25,
  } = params;

  const warnings: string[] = [];
  let checksTotal = 0;
  let checksPassed = 0;

  // 1. Support vs Resistance proximity consistency
  checksTotal++;
  if (marketStructure) {
    const supCloser =
      marketStructure.dist_to_support_atr <= 0.5 &&
      marketStructure.dist_to_resistance_atr >= 0.75 &&
      marketStructure.dist_to_support_atr < marketStructure.dist_to_resistance_atr;
    if (supCloser && /Strukturni rizik:\s*neposredno ispod otpora/i.test(reportText)) {
      warnings.push('Inverzija podrške/otpora u Market Intelligence tabeli');
    } else {
      checksPassed++;
    }
  } else {
    checksPassed++;
  }

  // 2. Forecast empirical coverage calibration warning
  checksTotal++;
  const underCovered = (forecastEngine?.horizons || []).filter(
    (h) => typeof h.empirical_coverage_pct === 'number' && h.empirical_coverage_pct < h.nominal_coverage_pct - 5
  );
  if (underCovered.length > 0 && !/Forecast Calibration Warning/i.test(reportText)) {
    warnings.push('Nedostaje Forecast Calibration Warning za slabiju pokrivenost intervala');
  } else {
    checksPassed++;
  }

  // 3. SEC balance sheet formula consistency
  checksTotal++;
  if (
    secFundamentals &&
    typeof secFundamentals.total_debt === 'number' &&
    typeof secFundamentals.cash_and_equivalents === 'number' &&
    typeof secFundamentals.net_debt === 'number'
  ) {
    const diff = Math.abs(secFundamentals.total_debt - secFundamentals.cash_and_equivalents - secFundamentals.net_debt);
    const tol = Math.max(1000, Math.abs(secFundamentals.total_debt) * 0.002);
    const hasExplicitCashDebt = /Ukupan dug/i.test(reportText) && /Gotovina/i.test(reportText);
    if (diff > tol || !hasExplicitCashDebt) {
      warnings.push('SEC formula neto duga/pokrića nije potpuno konzistentna');
    } else {
      checksPassed++;
    }
  } else {
    checksPassed++;
  }

  // 4. Position sizing 25% exposure cap & effective risk consistency
  checksTotal++;
  const sizingOk = [spotSizing, pbSizing, boSizing].every((sz) => {
    if (!sz) return true;
    const withinCap = sz.cappedPositionSizePct <= maxExposureCapPct + 0.05;
    const expectedEff = Number(((sz.cappedPositionSizePct * sz.stopDistancePct) / 100).toFixed(2));
    return withinCap && Math.abs(expectedEff - sz.effectiveRiskPct) <= 0.06;
  });
  if (!sizingOk) {
    warnings.push('Pozicioniranje ili efektivni rizik prelazi 25% cap');
  } else {
    checksPassed++;
  }

  // 5. Independent Strategy Stop-Losses in Conclusion
  checksTotal++;
  if (typeof pbStopLoss === 'number' && typeof boStopLoss === 'number') {
    const s5Idx = reportText.indexOf('## 5. Konačni zaključak');
    const s5 = s5Idx >= 0 ? reportText.slice(s5Idx) : reportText;
    const pbDec = pbStopLoss < 1 ? 4 : 2;
    const boDec = boStopLoss < 1 ? 4 : 2;
    const pbPlain = pbStopLoss.toFixed(pbDec);
    const pbLocale = pbStopLoss.toLocaleString('en-US', { minimumFractionDigits: pbDec, maximumFractionDigits: pbDec });
    const boPlain = boStopLoss.toFixed(boDec);
    const boLocale = boStopLoss.toLocaleString('en-US', { minimumFractionDigits: boDec, maximumFractionDigits: boDec });
    if ((!s5.includes(pbPlain) && !s5.includes(pbLocale)) || (!s5.includes(boPlain) && !s5.includes(boLocale))) {
      warnings.push('Nezavisni Stop-Loss nivoi Strategije A/B nisu navedeni u zaključku');
    } else {
      checksPassed++;
    }
  } else {
    checksPassed++;
  }

  return {
    passed: warnings.length === 0,
    checksTotal,
    checksPassed,
    warnings,
  };
}

export function buildQuantitativeReport(params: {
  instrumentName: string;
  ticker: string;
  assetType: string;
  price: number;
  change: number;
  series: number[];
  ind: Record<string, number | null>;
  trendRegime: TrendRegime;
  rvol: number | null;
  obvTrend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  relativeStrength: RelativeStrengthInfo | null;
  futures: BinanceFuturesMetrics | null;
  optionsContext?: OptionsContextInfo | null;
  orderBookZones: OrderBookZones | null;
  l2Summary: string;
  news: {
    overall_sentiment?: number;
    sentiment_category?: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
    headlines?: RssHeadlineItem[];
  };
  poly: string;
  macroContext?: MacroContextInfo | null;
  marketStructure?: MarketStructureInfo | null;
  dataQuality?: DataQualityInfo | null;
  secFundamentals?: SecEdgarFundamentals | null;
  tradingviewConsensus?: TradingViewConsensusInfo | null;
  regimeDetail?: {
    adx14?: number | null;
    plus_di?: number | null;
    minus_di?: number | null;
    sma200_slope_pct?: number | null;
    sma50_slope_pct?: number | null;
    dist_sma200_pct?: number | null;
    rsi_change_5d?: number | null;
    macd_hist_direction?: string;
    divergence?: string;
    momentum_confirmation?: string;
  } | null;
  forecastEngine?: ForecastEngineResult | null;
  narrativeEnrichment?: ReportNarrativeEnrichment | null;
  aiModel?: string | null;
  isStablecoin?: boolean;
  isTokenizedRwa?: boolean;
  stablecoinMetrics?: StablecoinMetrics | null;
}): string {
  const {
    instrumentName,
    ticker,
    assetType,
    price,
    change,
    series,
    ind,
    trendRegime,
    rvol,
    obvTrend,
    relativeStrength,
    futures,
    optionsContext,
    orderBookZones,
    l2Summary,
    news,
    poly,
    macroContext,
    marketStructure,
    dataQuality,
    secFundamentals,
    tradingviewConsensus,
    regimeDetail,
    forecastEngine,
    narrativeEnrichment,
    aiModel,
    isStablecoin: explicitStable,
    isTokenizedRwa: explicitRwa,
    stablecoinMetrics: passedStableMetrics,
  } = params;
  const now = new Date();
  const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;

  const isStable =
    explicitStable ?? (trendRegime === 'STABLECOIN' || isStablecoinAsset(undefined, ticker, instrumentName, assetType));
  const isRwa =
    !isStable &&
    (explicitRwa ??
      (trendRegime === 'TOKENIZED_RWA' || isTokenizedRwaAsset(undefined, ticker, instrumentName, assetType)));
  const assetClassProfile = resolveAssetClassProfile({
    assetType,
    ticker,
    name: instrumentName,
    isStablecoin: isStable,
  });

  const pDec = price > 0 && price < 1.05 ? 4 : 2;
  const fmtPrice = (v: unknown): string => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
    return v.toLocaleString('en-US', { minimumFractionDigits: pDec, maximumFractionDigits: pDec });
  };
  const fmtOsc = (v: unknown, dec = 1): string => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
    return v.toFixed(dec);
  };
  const fmtDollar = (v: unknown): string => {
    const s = fmtPrice(v);
    return s === 'N/A' ? 'N/A' : `$${s}`;
  };

  const quant = buildQuantitativeAnalysis({
    assetName: instrumentName,
    ticker,
    assetType,
    price,
    change24h: change,
    isStablecoin: isStable,
    fullIndicators: ind,
    trendRegime: isStable ? 'STABLECOIN' : trendRegime,
    rvol,
    obvTrend,
    newsSentimentData: {
      overall_sentiment: news.overall_sentiment ?? 0.5,
      sentiment_category: news.sentiment_category || 'NEUTRAL',
      headlines: news.headlines || [],
      earnings_alert: news.earnings_alert,
      earnings_headline: news.earnings_headline,
    },
    orderBookZones,
    futures,
    relativeStrength,
    premiumNews: [],
    macroContext,
    marketStructure,
    dataQuality,
    secFundamentals,
  });

  if (isStable) {
    const sm = passedStableMetrics ?? (quant.stablecoin_metrics as StablecoinMetrics | null) ?? buildStablecoinMetrics(price, 0);
    const validHeads = (news.headlines || []).filter((h) => h.text && !h.text.startsWith('Nema pronađenih'));
    const headsBlock =
      validHeads.length > 0
        ? validHeads
            .slice(0, 5)
            .map((h) => `- [${h.event_type || 'GENERAL'}] ${h.text} *(Izvor: ${h.source || 'RSS'}${h.age_label ? `, ${h.age_label}` : ''})*`)
            .join('\n')
        : '- Nema izdvojenih vesti o rezervama ili depeg događajima za ovaj stablecoin.';
    const dataHdr = dataQuality
      ? `**Datum generisanja:** ${today} | **As-Of:** ${dataQuality.as_of_label} (${dataQuality.session}) | **Kvalitet podataka:** ${dataQuality.status} (${dataQuality.bars_count} sveća)`
      : `**Datum analize:** ${today} | **Tip:** STABLECOIN`;
    const latestVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : sm.volume_24h_usd;

    return `# Finansijski Izveštaj (Stablecoin Peg): ${instrumentName} (${ticker})

${dataHdr} | **Trenutna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(3)}%)

> **Izvršni rezime:** ${instrumentName} (${ticker}) je stablecoin vezan za **$1.00** sa trenutnim odstupanjem od **${sm.peg_deviation_pct >= 0 ? '+' : ''}${sm.peg_deviation_pct}%** (status: **${sm.peg_status}**). Smerni swing BUY/SELL signali i R:R ciljevi su isključeni jer je primarni mandat instrumenta očuvanje pariteta i likvidnosti. Preporučena akcija je **HOLD** (praćenje pega i rezervi izdavaoca).

---

## 1. Stabilnost Pega i Mikrostruktura (200D)
- **Klasifikacija:** **STABLECOIN** ($1.00 paritet)
- **Odstupanje od $1.00:** ${sm.peg_deviation_pct >= 0 ? '+' : ''}${sm.peg_deviation_pct}% (**${sm.peg_status}**)
- **ATR (14) & Raspon:** ${fmtDollar(ind.ATR_14)} (${fmtOsc(ind.ATR_pct, 2)}%) | Bollinger: ${fmtDollar(ind.BB_lower)} – ${fmtDollar(ind.BB_upper)}
- **24h / Dnevni promet:** ${latestVol > 0 ? formatCompactUsd(latestVol) : 'N/A'} | **RVOL (20D):** ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}

**Stabilnost pariteta:** ${sm.issuer_risk_note}

## 2. Likvidnost, L2 Dubina i Vesti o Izdavaocu
- **Dubina tržišta / L2:** ${l2Summary}
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}
- **Polymarket:** ${String(poly || 'Nema aktivnih relevantnih Polymarket tržišta.')}

**Izdvojeni naslovi:**
${headsBlock}

## 3. Peg Pragovi i Depeg Zaštita (Bez Smernog Swing Trejda)
- **Normalna zona pega:** $0.9970 – $1.0030 (±0.3% od pariteta)
- **Prag upozorenja (Minor Depeg):** Pad ispod $0.9950 ili skok iznad $1.0050 uz RVOL > 2.0x
- **Depeg Alert / Izlazni prag:** Zatvaranje ispod $0.9900 (-1.0%) ukazuje na stres likvidnosti i zahteva diverzifikaciju u rezervne parove
- **Verovatnoća swing profita:** Nije primenljivo (stablecoin nije instrument za smerni swing R:R trejding)

## 4. Preporuka i Nivo Rizika
- **Market Outlook:** **NEUTRAL** | **Trade Action:** **HOLD** | **Setup Status:** **CONDITIONAL**
- **Nivo rizika:** **${String(quant.risk_level || 'LOW')}** (${sm.peg_status === 'PEGGED' ? 'stabilan paritet unutar ±0.3%, fokus na rizik izdavaoca i likvidnost' : 'povišena devijacija od $1.00 pega'})

## 5. Konačni zaključak
${instrumentName} (${ticker}) održava status **${sm.peg_status}** sa odstupanjem od ${sm.peg_deviation_pct >= 0 ? '+' : ''}${sm.peg_deviation_pct}% u odnosu na $1.00. Sistem namerno blokira smerne swing BUY/SELL signale i lažni R:R odnos na stablecoin parovima. Pratite 24h likvidnost, transparentnost rezervi izdavaoca i reagujte isključivo ukoliko dođe do probijanja depeg praga ispod $0.9950.`;
  }

  if (isRwa) {
    const validHeads = (news.headlines || []).filter((h) => h.text && !h.text.startsWith('Nema pronađenih'));
    const headsBlock =
      validHeads.length > 0
        ? validHeads
            .slice(0, 5)
            .map((h) => `- [${h.event_type || 'GENERAL'}] ${h.text} *(Izvor: ${h.source || 'RSS'}${h.age_label ? `, ${h.age_label}` : ''})*`)
            .join('\n')
        : '- Nema izdvojenih vesti za ovaj tokenizovani RWA instrument.';
    const dataHdr = dataQuality
      ? `**Datum generisanja:** ${today} | **As-Of:** ${dataQuality.as_of_label} (${dataQuality.session}) | **Kvalitet podataka:** ${dataQuality.status} (${dataQuality.bars_count} sveća)`
      : `**Datum analize:** ${today} | **Tip:** TOKENIZED_RWA`;
    const latestVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : 0;

    return `# Finansijski Izveštaj (Tokenizovani RWA / Kredit): ${instrumentName} (${ticker})

${dataHdr} | **Referentna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(3)}%)

> **Izvršni rezime:** ${instrumentName} (${ticker}) klasifikovan je kao **TOKENIZED_RWA** (tokenizovani kreditni / RWA instrument), a ne volatilna kriptovaluta za swing trgovanje. Zbog niske ili netržišne cene/likvidnosti na spot kripto berzama, smerni swing BUY/SELL/SHORT signali, Target 1/2 ciljevi i statistička prognoza cene namerno su isključeni. Preporučeni stav je **HOLD** uz praćenje likvidnosti i uslova izdavaoca.

---

## 1. Klasifikacija & Tržišna Mikrostruktura
- **Klasifikacija:** **TOKENIZED_RWA** (${assetClassProfile.badgeLabel})
- **Referentna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(3)}%)
- **24h / Dnevni promet:** ${latestVol > 0 ? formatCompactUsd(latestVol) : 'Ograničena on-chain / sekundarna likvidnost'} | **RVOL (20D):** ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}

## 2. Likvidnost, Rizik Izdavaoca i Vesti
- **Dubina tržišta / L2:** ${l2Summary}
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}
- **Polymarket:** ${String(poly || 'Nema aktivnih relevantnih Polymarket tržišta.')}

**Izdvojeni naslovi:**
${headsBlock}

## 3. Operativni Okvir (Bez Smernog Swing Trejda)
- **Swing signali & Ciljevi:** Isključeno (RWA / kreditni tokeni nemaju standardne kripto swing oscilacije).
- **Statistička prognoza (Forecast Engine):** Nije primenljiva (status **NOT_APPLICABLE**).
- **Šta pratiti:** Uslove otkupa/iskorišćenja kod izdavaoca, sekundarnu likvidnost i regulatorni okvir.

## 4. Preporuka i Nivo Rizika
- **Market Bias:** **NEUTRAL** | **Portfolio Action:** **HOLD** *(samo praćenje postojećeg RWA udela; N/A za nove swing ulaze)* | **Setup Status:** **TOKENIZED_RWA**
- **Nivo rizika:** **MEDIUM** (fokus na kreditni, pravni i rizik sekundarne likvidnosti umesto tehničkog R:R-a)

## 5. Konačni zaključak
${instrumentName} (${ticker}) pripada klasi **TOKENIZED_RWA** i zato je isključen iz standardnih kripto swing BUY/SELL/SHORT preporuka i R:R rangiranja. Koristite ga isključivo u skladu sa njegovom kreditnom/prinosnom namenom i pratite sekundarnu likvidnost kod izdavaoca.`;
  }

  const setup = quant.trade_setup as SwingTradeSetup;
  const recommendation = String(quant.recommendation || 'HOLD');
  const marketOutlook = String(quant.market_outlook || quant.stance || 'NEUTRAL');
  const tradeAction = String(quant.trade_action || recommendation || 'HOLD');
  const setupStatus = String(quant.setup_status || 'CONDITIONAL');
  const riskLevel = String(quant.risk_level || 'MEDIUM');
  const riskBreakdown = (quant.risk_breakdown as RiskBreakdownInfo | undefined) ?? null;
  const isIndexClass = assetClassProfile.key === 'INDEX';
  const isCommodityFutures = assetClassProfile.key === 'COMMODITY_FUTURES';
  const etfProfile = assetClassProfile.etfProfile;
  const futuresContract = assetClassProfile.futuresContract;
  const portfolioActionNote = derivePortfolioActionNote({
    assetClassKey: assetClassProfile.key,
    tradeAction,
    setupStatus,
    indexProxyHint: assetClassProfile.indexProxyHint,
  });

  const rsi = typeof ind.RSI_14 === 'number' ? ind.RSI_14 : 50;
  const stochK = typeof ind.Stochastic_K === 'number' ? ind.Stochastic_K : 50;
  const willR = typeof ind.Williams_R === 'number' ? ind.Williams_R : -50;
  const macd = typeof ind.MACD === 'number' ? ind.MACD : null;
  const macdSig = typeof ind.MACD_signal === 'number' ? ind.MACD_signal : null;
  const macdHist = typeof ind.MACD_histogram === 'number' ? ind.MACD_histogram : null;
  const bbUp = typeof ind.BB_upper === 'number' ? ind.BB_upper : null;
  const bbMid = typeof ind.BB_middle === 'number' ? ind.BB_middle : null;
  const bbLow = typeof ind.BB_lower === 'number' ? ind.BB_lower : null;
  const atrPct = typeof ind.ATR_pct === 'number' ? ind.ATR_pct : null;
  const sma20 = typeof ind.SMA_20 === 'number' ? ind.SMA_20 : null;
  const sma50 = typeof ind.SMA_50 === 'number' ? ind.SMA_50 : null;
  const sma200 = typeof ind.SMA_200 === 'number' ? ind.SMA_200 : null;
  const adx14 = regimeDetail?.adx14 ?? (typeof ind.ADX_14 === 'number' ? ind.ADX_14 : null);
  const plusDi = regimeDetail?.plus_di ?? (typeof ind.Plus_DI_14 === 'number' ? ind.Plus_DI_14 : null);
  const minusDi = regimeDetail?.minus_di ?? (typeof ind.Minus_DI_14 === 'number' ? ind.Minus_DI_14 : null);
  const sma200Slope = regimeDetail?.sma200_slope_pct ?? (typeof ind.SMA_200_slope_pct === 'number' ? ind.SMA_200_slope_pct : null);
  const sma50Slope = regimeDetail?.sma50_slope_pct ?? (typeof ind.SMA_50_slope_pct === 'number' ? ind.SMA_50_slope_pct : null);
  const distSma200 = regimeDetail?.dist_sma200_pct ?? (typeof ind.Dist_SMA200_pct === 'number' ? ind.Dist_SMA200_pct : null);
  const rsiChange5d = regimeDetail?.rsi_change_5d ?? (typeof ind.RSI_5d_change === 'number' ? ind.RSI_5d_change : null);
  const macdHistDir = regimeDetail?.macd_hist_direction || 'UNKNOWN';
  const divergence = regimeDetail?.divergence || 'NONE';
  const momConf = regimeDetail?.momentum_confirmation || 'PARTIAL';

  const low52 = typeof ind.Low_52W === 'number' ? ind.Low_52W : null;
  const high52 = typeof ind.High_52W === 'number' ? ind.High_52W : null;
  const pos52 =
    typeof ind.Pos_52W_pct === 'number'
      ? ind.Pos_52W_pct
      : low52 !== null && high52 !== null && high52 > low52
        ? Number((((price - low52) / (high52 - low52)) * 100).toFixed(1))
        : null;
  const latestDollarVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : null;

  // Shared 5-question & conflict synthesis (single source of truth with Market Intelligence Guide)
  const synthesis = buildMarketIntelligenceSynthesis({
    ticker,
    assetName: instrumentName,
    assetType,
    currentPrice: price,
    indicators: {
      ...ind,
      ...(adx14 !== null ? { ADX_14: adx14 } : {}),
      ...(plusDi !== null ? { Plus_DI_14: plusDi } : {}),
      ...(minusDi !== null ? { Minus_DI_14: minusDi } : {}),
      ...(distSma200 !== null ? { Dist_SMA200_pct: distSma200 } : {}),
      ...(rsiChange5d !== null ? { RSI_5d_change: rsiChange5d } : {}),
    },
    trendRegime,
    momentumConf: momConf,
    divergence: (divergence === 'BULLISH' || divergence === 'BEARISH' ? divergence : 'NONE'),
    macdHistDir: (macdHistDir === 'RISING' || macdHistDir === 'FALLING' || macdHistDir === 'FLAT' ? macdHistDir : 'UNKNOWN'),
    rvol,
    obvTrend,
    marketStructure,
    relStrength: relativeStrength,
    macroContext,
    l2Zones: orderBookZones,
    futures,
  });

  let structuralDetail = `**${trendRegime}**`;
  if (trendRegime === 'TRANSITION') {
    structuralDetail =
      sma200 !== null && price > sma200 && (sma200Slope === null || sma200Slope >= -0.25)
        ? `**TRANSITION (Prelazna faza)** (dugoročno iznad SMA_200, ali kratkoročno bez jakog trenda / blago slabljenje uz ADX=${adx14 ?? 'N/A'}, +DI=${plusDi ?? 'N/A'} vs -DI=${minusDi ?? 'N/A'})`
        : `**TRANSITION (Prelazna faza)** (cena je između SMA_50/SMA_200 ili nagib SMA_200 od ${sma200Slope ?? 'N/A'}% još ne potvrđuje pun trend)`;
  } else if (trendRegime === 'RANGE') {
    structuralDetail =
      sma200 !== null && price < sma200 * 0.95 && (sma200Slope === null || sma200Slope < -0.25)
        ? `**RANGE (Bočna konsolidacija unutar šire silazne strukture)** (ADX=${adx14 ?? 'N/A'} ukazuje na odsustvo snažnog usmerenog trenda, ali je cena ${(((price - sma200) / sma200) * 100).toFixed(1)}% ispod opadajućih SMA_50/SMA_200)`
        : `**RANGE (Bočno kretanje)** (ADX=${adx14 ?? 'N/A'} ukazuje na odsustvo snažnog usmerenog trenda)`;
  } else if (trendRegime === 'STRONG_UPTREND') {
    structuralDetail = `**STRONG_UPTREND** (poravnati proseci iznad SMA_200 uz ADX=${adx14 ?? 'N/A'})`;
  } else if (trendRegime === 'UPTREND') {
    structuralDetail = `**UPTREND** (cena iznad SMA_50 i dugoročne strukture)`;
  } else if (trendRegime === 'STRONG_DOWNTREND') {
    structuralDetail = `**STRONG_DOWNTREND** (cena ispod opadajućih SMA_50 i SMA_200 uz ADX=${adx14 ?? 'N/A'})`;
  } else if (trendRegime === 'DOWNTREND') {
    structuralDetail = `**DOWNTREND** (cena ispod ključnih pokretnih proseka; prodavci kontrolišu momentum)`;
  }

  const shortTermLabel =
    sma20 !== null
      ? price >= sma20
        ? 'kratkoročno iznad SMA_20 — podrška'
        : 'kratkoročno ispod SMA_20 — otpor'
      : 'nedovoljno podataka za SMA_20';

  const rsiLabel =
    rsi > 70
      ? trendRegime === 'UPTREND' || trendRegime === 'STRONG_UPTREND'
        ? 'prekupljeno (>70) — momentum nastavka trenda (nije automatski SELL)'
        : 'prekupljeno (>70) — rizik korekcije'
      : rsi < 30
        ? stochK < 20
          ? 'ekstremno preprodato (<30) — moguć kratkoročni tehnički odbitak'
          : 'preprodato (<30)'
        : rsi < 40
          ? 'slab momentum (na pragu preprodanosti, 30–40)'
          : rsi > 60
            ? 'jak momentum (u zamahu ka prekupljenosti, 60–70)'
            : 'neutralna zona (40–60)';

  const seriesFormatted =
    series.length > 0 ? series.map((v) => fmtPrice(v)).join(', ') : 'N/A';

  let maxDailyMove10d = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1] > 0) {
      const pctMove = Math.abs(((series[i] - series[i - 1]) / series[i - 1]) * 100);
      if (pctMove > maxDailyMove10d) maxDailyMove10d = pctMove;
    }
  }

  const techInsights: string[] = [];
  if (sma20 !== null && sma200 !== null && price > 0) {
    const d20 = ((price - sma20) / sma20) * 100;
    const d200 = distSma200 ?? ((price - sma200) / sma200) * 100;
    techInsights.push(
      `Cena (${fmtDollar(price)}) se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na SMA_20 i **${d200 >= 0 ? '+' : ''}${d200.toFixed(1)}%** u odnosu na SMA_200 (${fmtDollar(sma200)}${sma200Slope !== null ? `, 20D nagib ${sma200Slope >= 0 ? '+' : ''}${sma200Slope}%` : ''}).`
    );
  } else if (sma20 !== null && price > 0) {
    const d20 = ((price - sma20) / sma20) * 100;
    techInsights.push(
      `Cena se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na 20-dnevni prosek (${fmtDollar(sma20)}).`
    );
  }

  if (adx14 !== null && plusDi !== null && minusDi !== null) {
    const adxDesc =
      trendRegime === 'TRANSITION' && adx14 >= 25
        ? `pokazuje povišen pritisak ${plusDi >= minusDi ? 'kupaca (+DI)' : 'prodavaca (-DI)'} u okviru prelazne faze`
        : adx14 >= 25
          ? 'pokazuje snažan usmereni trend'
          : adx14 < 18
            ? trendRegime === 'RANGE' && sma200 !== null && price < sma200 * 0.95
              ? 'pokazuje slabu snagu trenda / bočnu konsolidaciju ispod opadajuće dugoročne strukture (SMA_200)'
              : 'pokazuje slabu snagu trenda / bočnu konsolidaciju'
            : 'ukazuje na trend u razvoju, blizu uobičajenog praga od 25 (pratiti promenu ADX-a kroz vreme)';
    techInsights.push(`ADX(14)=**${adx14}** (+DI ${plusDi} vs -DI ${minusDi}) ${adxDesc}.`);
  }

  if (macd !== null && macdSig !== null && macdHist !== null) {
    if (macd < 0 && macdHist > 0) {
      if (macdHistDir === 'FALLING') {
        techInsights.push(
          `Iako je MACD iznad signalne linije (pozitivan Histogram +${fmtPrice(macdHist)}), **3D smer je FALLING** — raniji kratkoročni odbitak gubi zamah u okviru negativnog MACD-a (${fmtPrice(macd)}).`
        );
      } else {
        techInsights.push(
          `Iako je MACD u negativnoj teritoriji (${fmtPrice(macd)}), pozitivan Histogram (+${fmtPrice(macdHist)}, 3D smer: ${macdHistDir}) pokazuje kratkoročno popuštanje pritiska pada.`
        );
      }
    } else if (macd < 0 && macdHist <= 0) {
      if (macdHistDir === 'RISING') {
        techInsights.push(
          `MACD (${fmtPrice(macd)}) i Histogram (${fmtPrice(macdHist)}) ostaju u negativnoj zoni, ali 3D smer **RISING** ukazuje na usporavanje silaznog pritiska.`
        );
      } else {
        techInsights.push(
          `MACD (${fmtPrice(macd)}) je ispod signalne linije uz negativan Histogram (${fmtPrice(macdHist)}, 3D smer: ${macdHistDir}), što potvrđuje aktivan silazni momentum.`
        );
      }
    } else if (macd > 0 && macdHist > 0) {
      if (macdHistDir === 'FALLING') {
        techInsights.push(
          `MACD (${fmtPrice(macd)}) i Histogram (+${fmtPrice(macdHist)}) su i dalje pozitivni, ali 3D smer **FALLING** pokazuje postepeno usporavanje uzlaznog zamaha.`
        );
      } else {
        techInsights.push(
          `MACD (${fmtPrice(macd)}) i pozitivan Histogram (+${fmtPrice(macdHist)}, 3D smer: ${macdHistDir}) potvrđuju pozitivan srednjoročni zamah.`
        );
      }
    } else {
      techInsights.push(
        `MACD je pozitivan (${fmtPrice(macd)}), ali Histogram (${fmtPrice(macdHist)}, 3D smer: ${macdHistDir}) signalizira kratkoročno hlađenje.`
      );
    }
  }

  if (bbLow !== null && bbMid !== null && bbUp !== null && price > 0) {
    const bbPos =
      price <= bbLow
        ? `ispod donjeg Bollinger pojasa (${fmtDollar(bbLow)})`
        : price < bbMid
          ? `u donjoj polovini Bollinger kanala (${fmtDollar(bbLow)} – ${fmtDollar(bbMid)})`
          : price <= bbUp
            ? `u gornjoj polovini Bollinger kanala (${fmtDollar(bbMid)} – ${fmtDollar(bbUp)})`
            : `iznad gornjeg Bollinger pojasa (${fmtDollar(bbUp)})`;
    let oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}${rsiChange5d !== null ? `, 5DΔ ${rsiChange5d >= 0 ? '+' : ''}${rsiChange5d}` : ''}, Stoch ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u uravnoteženoj zoni (potvrda: ${momConf}).`;
    if (rsi < 30 || stochK < 20 || willR <= -85) {
      oscNote = `Oscilatori su u zoni preprodanosti (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}), što podiže rizik naglog tehničkog odbitka.`;
    } else if ((rsi > 70 || stochK > 80) && (trendRegime === 'STRONG_UPTREND' || trendRegime === 'UPTREND')) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}) su u gornjoj zoni tokom aktivnog uzlaznog trenda — to oslikava snagu momentuma, ne automatski SELL signal.`;
    } else if (rsi > 70 || stochK > 80 || willR >= -15) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}) su prekupljeni bez snažnog trenda — potreban je oprez od povlačenja.`;
    }
    techInsights.push(`Bollinger pokazuje da je cena ${bbPos}. ${oscNote}${divergence !== 'NONE' ? ` Detektovana **${divergence} RSI divergencija**.` : ''}`);
  }

  if (atrPct !== null && (atrPct >= 5 || maxDailyMove10d >= 10)) {
    techInsights.push(
      `Povišen ATR (${fmtOsc(atrPct, 2)}% dnevno) zahteva širi Stop-Loss i primenu strogih limita izloženosti.`
    );
  }

  const validHeads = (news.headlines || []).filter(
    (h) => h.text && !h.text.startsWith('Nema pronađenih')
  );
  const staleNewsThresholdMs = 14 * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const datedHeads = validHeads.filter((h) => typeof h.pub_ts === 'number' && h.pub_ts > 0);
  const oldHeadsCount =
    datedHeads.filter((h) => nowMs - h.pub_ts! > staleNewsThresholdMs).length +
    validHeads.filter(
      (h) => !(typeof h.pub_ts === 'number' && h.pub_ts > 0) && /(?:\bned\.|\bmes\.|\bnedelj|\bmesec)/i.test(h.age_label || '')
    ).length;
  const isNewsMostlyStale = validHeads.length > 0 && oldHeadsCount > validHeads.length / 2;

  const headsBlock =
    validHeads.length > 0
      ? validHeads
          .slice(0, 6)
          .map(
            (h) =>
              `- [${h.event_type || 'GENERAL'}] ${h.text} *(Izvor: ${h.source || 'RSS'}${h.age_label ? `, ${h.age_label}` : ''})*`
          )
          .join('\n')
      : '- Nema izdvojenih aktuelnih vesti za ovaj instrument.';

  const headTextAll = validHeads.map((h) => h.text).join(' ').toLowerCase();
  const newsThemes: string[] = [];
  if (/\b(10-q|10-k|8-k|delay|delays|delayed|sec|lawsuit|investigation|antitrust)\b/i.test(headTextAll)) {
    newsThemes.push('regulatorni, pravni ili izveštajni događaj (SEC / dokumentacija)');
  }
  if (/\b(warns|rules|regulation|regulatory|fda|usda|tariff|tariffs|ban|restriction)\b/i.test(headTextAll)) {
    newsThemes.push('regulatorni pritisak (tarife, propisi ili upozorenja)');
  }
  if (/\b(earnings|quarterly|guidance|revenue|eps)\b/i.test(headTextAll)) {
    newsThemes.push('earnings i smernice (guidance / marže)');
  }
  if (/\b(deal|partnership|upgrade|buyback|acquisition)\b/i.test(headTextAll)) {
    newsThemes.push('korporativni katalizator ili M&A aktivnost');
  }

  const contextInsights: string[] = [];
  if (relativeStrength) {
    const absSpread = Math.abs(relativeStrength.spread_pct).toFixed(2);
    contextInsights.push(
      `**DATA / Benchmark:** U 30D prozoru ${ticker} ${relativeStrength.status === 'UNDERPERFORM' ? `zaostaje za ${relativeStrength.benchmark} za -${absSpread}%` : relativeStrength.status === 'OUTPERFORM' ? `nadmašuje ${relativeStrength.benchmark} za +${absSpread}%` : `prati ${relativeStrength.benchmark} (${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}%)`}${typeof relativeStrength.spread_5d === 'number' ? ` · 5D spread ${relativeStrength.spread_5d >= 0 ? '+' : ''}${relativeStrength.spread_5d}%` : ''}${typeof relativeStrength.spread_60d === 'number' ? ` · 60D spread ${relativeStrength.spread_60d >= 0 ? '+' : ''}${relativeStrength.spread_60d}%` : ''}.`
    );
    if (typeof relativeStrength.beta_1y === 'number' || typeof relativeStrength.realized_vol_1y_pct === 'number') {
      contextInsights.push(
        `**DATA / Rizik profil (1Y):** Beta vs ${relativeStrength.benchmark}=${relativeStrength.beta_1y ?? 'N/A'}, realizovana volatilnost=${relativeStrength.realized_vol_1y_pct ?? 'N/A'}%, 1Y Max Drawdown=${relativeStrength.max_drawdown_1y_pct ?? 'N/A'}%.`
      );
    }
  }
  const rvolAdjTag = ind.RVOL_intraday_adjusted === 1 ? ' (intraday normalizovan za protekli deo sesije)' : '';
  if (rvol !== null) {
    const rvolDesc =
      rvol >= 1.25
        ? 'iznadprosečno učešće tržišta u prometu'
        : rvol >= 0.85
          ? 'obim blizu 20D proseka; uslov RVOL ≥ 1.25x za breakout važi na zatvaranju'
          : 'ispodprosečan obim bez volumen ekstrema; uslov RVOL ≥ 1.25x za breakout važi na zatvaranju';
    contextInsights.push(
      `**Volumen & Tok:** RVOL=${rvol.toFixed(2)}x (20D prosek${rvolAdjTag}) uz 10D OBV=${obvTrend} (${rvolDesc}).`
    );
  }
  const secRev = secFundamentals?.ttm_revenue ?? secFundamentals?.revenue;
  const secEbit = secFundamentals?.ttm_operating_income ?? secFundamentals?.operating_income;
  const secNet = secFundamentals?.ttm_net_income ?? secFundamentals?.net_income;
  const secOcf = secFundamentals?.ttm_operating_cash_flow ?? secFundamentals?.operating_cash_flow;
  const secCapex = secFundamentals?.ttm_capex ?? secFundamentals?.capex;
  const secFcf = secFundamentals?.ttm_free_cash_flow ?? secFundamentals?.free_cash_flow;
  const secQ = secFundamentals?.latest_quarter;
  if (secFundamentals) {
    const fcfBase = secFcf;
    const ocfBase = secOcf;
    const netDebtVal = secFundamentals.net_debt;
    const totDebtVal = secFundamentals.total_debt;
    const cashVal = secFundamentals.cash_and_equivalents;
    const stiVal = secFundamentals.short_term_investments;
    const cashPlusSti = secFundamentals.cash_and_short_term_investments;
    const netDebtInclSti = secFundamentals.net_debt_incl_sti;
    const cashPct =
      secFundamentals.cash_coverage_pct ??
      (typeof cashVal === 'number' && typeof totDebtVal === 'number' && totDebtVal > 0
        ? Math.round((cashVal / totDebtVal) * 100)
        : null);

    let debtFormulaNote = '';
    if (typeof totDebtVal === 'number' && typeof cashVal === 'number' && typeof netDebtVal === 'number') {
      const fcfLev =
        netDebtVal <= 0
          ? 'neto gotovinska pozicija'
          : typeof fcfBase === 'number' && fcfBase > 0 && netDebtVal / fcfBase < 1.0
            ? `nizak leveridž (${(netDebtVal / fcfBase).toFixed(2)}× FCF-a)`
            : typeof ocfBase === 'number' && ocfBase > 0 && netDebtVal / ocfBase < 1.5
              ? `zdrav leveridž (${(netDebtVal / ocfBase).toFixed(2)}× Operating CF-a < 1.5×)`
              : '';
      const stiNote =
        typeof stiVal === 'number' && stiVal > 0 && typeof cashPlusSti === 'number' && typeof netDebtInclSti === 'number'
          ? `; ako se uključe kratkoročna ulaganja (${fmtSecCompact(stiVal)} → Cash+STI ${fmtSecCompact(cashPlusSti)}), bilans je ${netDebtInclSti <= 0 ? `neto gotovinska pozicija ${fmtSecCompact(Math.abs(netDebtInclSti))}` : `neto dug ${fmtSecCompact(netDebtInclSti)}`}`
          : '';
      debtFormulaNote = `Neto dug = Ukupan dug (${fmtSecCompact(totDebtVal)}) − Gotovina (${fmtSecCompact(cashVal)}) = ${fmtSecCompact(netDebtVal)}${cashPct !== null ? ` · Pokriće gotovinom (Gotovina / Ukupan dug) = ~${cashPct}%` : ''}${fcfLev ? ` · ${fcfLev}` : ''}${stiNote}.`;
    }
    const secPeriodTag = secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing';
    contextInsights.push(
      `**Bilans & Kvalitet novčanog toka (SEC EDGAR ${secPeriodTag}, prijava ${secFundamentals.as_of_filing_date || 'N/A'}):** Operativni CF ${fmtSecCompact(ocfBase)} − CapEx ${fmtSecCompact(secCapex)} = FCF ${fmtSecCompact(fcfBase)}${typeof secFundamentals.operating_margin_pct === 'number' ? ` uz EBIT maržu od ${secFundamentals.operating_margin_pct}%` : ''}. ${debtFormulaNote}`
    );
    if (secFundamentals.one_time_gain_anomaly?.detected) {
      contextInsights.push(`**Fundamentalna anomalija:** ${secFundamentals.one_time_gain_anomaly.note}`);
    }
    if (secFundamentals.filing_date_check?.all_filings_past_or_today) {
      contextInsights.push(`**Provera SEC datuma:** ${secFundamentals.filing_date_check.note}`);
    }
  }
  if (newsThemes.length > 0) {
    contextInsights.push(`**Dominantne teme vesti:** ${newsThemes.join('; ')}.`);
  }
  if (narrativeEnrichment?.daily_driver_summary) {
    contextInsights.push(`**Glavni pokretač dana (AI):** ${narrativeEnrichment.daily_driver_summary}`);
  }
  if (narrativeEnrichment?.anomaly_commentary) {
    contextInsights.push(`**Tumačenje fundamentalne anomalije (AI):** ${narrativeEnrichment.anomaly_commentary}`);
  }

  const liquidityLine =
    assetType === 'crypto'
      ? `- **Dubina tržišta / L2:** ${l2Summary}`
      : `- **Likvidnost & 52W pozicija:** ${latestDollarVol ? `Dnevni promet ~${formatCompactUsd(latestDollarVol)} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x${rvolAdjTag}` : 'N/A'})` : `RVOL ${rvol !== null ? `${rvol.toFixed(2)}x${rvolAdjTag}` : 'N/A'}`}${pos52 !== null ? ` · Cena je na **${pos52}%** 52W opsega (${fmtDollar(low52)} – ${fmtDollar(high52)})` : ''}`;

  const rsLine = relativeStrength
    ? `- **Relativna snaga vs ${relativeStrength.benchmark}:** 5D spread ${relativeStrength.spread_5d ?? 'N/A'}% · 20D/30D ${ticker} ${relativeStrength.asset_return_30d >= 0 ? '+' : ''}${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark_return_30d >= 0 ? '+' : ''}${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status}) · 60D spread ${relativeStrength.spread_60d ?? 'N/A'}%${typeof relativeStrength.beta_1y === 'number' ? ` · 1Y Beta ${relativeStrength.beta_1y} · Vol ${relativeStrength.realized_vol_1y_pct ?? 'N/A'}% · MaxDD ${relativeStrength.max_drawdown_1y_pct ?? 'N/A'}%` : ''}`
    : '- **Relativna snaga:** N/A';

  const secDebtLine =
    secFundamentals && typeof secFundamentals.total_debt === 'number' && typeof secFundamentals.cash_and_equivalents === 'number'
      ? `Ukupan dug ${fmtSecCompact(secFundamentals.total_debt)} · Gotovina ${fmtSecCompact(secFundamentals.cash_and_equivalents)}${typeof secFundamentals.short_term_investments === 'number' && secFundamentals.short_term_investments > 0 ? ` (+STI ${fmtSecCompact(secFundamentals.short_term_investments)})` : ''} · Neto dug ${fmtSecCompact(secFundamentals.net_debt)}${typeof secFundamentals.cash_coverage_pct === 'number' ? ` (Cash/Debt ${secFundamentals.cash_coverage_pct}%)` : ''}`
      : secFundamentals
        ? `Neto dug ${fmtSecCompact(secFundamentals.net_debt)}`
        : '';

  const secLine = secFundamentals
    ? `- **SEC EDGAR Fundamenti (${secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing'}):** Prihod ${fmtSecCompact(secRev)} · EBIT ${fmtSecCompact(secEbit)} (${secFundamentals.operating_margin_pct ?? 'N/A'}%) · Neto dobit ${fmtSecCompact(secNet)} · OCF ${fmtSecCompact(secOcf)} · CapEx ${fmtSecCompact(secCapex)} · FCF ${fmtSecCompact(secFcf)} · ${secDebtLine}${secFundamentals.price_to_sales ? ` · P/S ${secFundamentals.price_to_sales}x` : ''}${secFundamentals.ev_to_ebit ? ` · EV/EBIT ${secFundamentals.ev_to_ebit}x` : ''}${typeof secFundamentals.fcf_yield_pct === 'number' ? ` · FCF Yield ${secFundamentals.fcf_yield_pct}%${secFundamentals.fcf_yield_formula ? ` (${secFundamentals.fcf_yield_formula})` : ''}` : ''}${secQ ? `\n- **Poslednji kvartal (${secQ.form} kraj ${secQ.fiscal_period_end}):** Prihod ${fmtSecCompact(secQ.revenue)} · EBIT ${fmtSecCompact(secQ.operating_income)} (${secQ.operating_margin_pct ?? 'N/A'}%) · Neto dobit ${fmtSecCompact(secQ.net_income)} · FCF ${fmtSecCompact(secQ.free_cash_flow)}` : ''}`
    : '';

  const etfProfileBlock = etfProfile
    ? `- **ETF Struktura & Referentni Benchmark (${etfProfile.fund_category_label}):** Benchmark: **${etfProfile.benchmark}** | Fokus: ${etfProfile.exposure_focus}${etfProfile.duration_or_commodity_note ? ` | *Napomena klase:* ${etfProfile.duration_or_commodity_note}` : ''}\n`
    : '';

  const futuresContractBlock = futuresContract
    ? `- **Specifikacija Futures Ugovora (${futuresContract.series_label}):** Underlying **${futuresContract.underlying}** (${futuresContract.exchange}) | Veličina 1 ugovora: **${futuresContract.contract_size.toLocaleString('en-US')} ${futuresContract.contract_unit}** | Tick: **${futuresContract.tick_size}** ($${futuresContract.tick_value_usd}/tick) | *Roll & Istek:* ${futuresContract.roll_methodology} ${futuresContract.expiration_note}\n`
    : '';

  const tvConsensusLine = tradingviewConsensus
    ? (() => {
        const hasWallStreet = Boolean(
          (tradingviewConsensus.analyst_rating_label && tradingviewConsensus.analyst_total) ||
            tradingviewConsensus.price_target_avg
        );
        const tvTitle = hasWallStreet
          ? 'TradingView & Wall Street Konsenzus'
          : 'TradingView Tehnički Konsenzus';
        const techPart = `Technicals **${formatTradingViewLabel(tradingviewConsensus.technicals_label)}** (MA: ${formatTradingViewLabel(tradingviewConsensus.ma_label)}, Oscilatori: ${formatTradingViewLabel(tradingviewConsensus.oscillators_label)})`;
        const analystPart =
          tradingviewConsensus.analyst_rating_label && tradingviewConsensus.analyst_total
            ? ` · Analyst Rating **${formatTradingViewLabel(tradingviewConsensus.analyst_rating_label)}** (${tradingviewConsensus.analyst_total} analitičara${typeof tradingviewConsensus.analyst_rating_mark === 'number' ? `, ocena ${tradingviewConsensus.analyst_rating_mark}/5.0` : ''})`
            : '';
        const targetPart = tradingviewConsensus.price_target_avg
          ? ` · 1Y Target Prosek **${fmtDollar(tradingviewConsensus.price_target_avg)}**${typeof tradingviewConsensus.price_target_upside_pct === 'number' ? ` (${tradingviewConsensus.price_target_upside_pct >= 0 ? '+' : ''}${tradingviewConsensus.price_target_upside_pct}%)` : ''} [raspon ${fmtDollar(tradingviewConsensus.price_target_low)}–${fmtDollar(tradingviewConsensus.price_target_high)}]`
          : '';
        return `- **${tvTitle} (${tradingviewConsensus.symbol}):** ${techPart}${analystPart}${targetPart}`;
      })()
    : '';

  const safeAtrForTargets = setup.atr14 > 0 ? setup.atr14 : atrPct !== null && price > 0 ? (price * atrPct) / 100 : price * 0.025;
  const t1Pct = price > 0 ? ((setup.target_1 - price) / price) * 100 : 0;
  const t2Pct = price > 0 ? ((setup.target_2 - price) / price) * 100 : 0;
  const t1Atr = safeAtrForTargets > 0 ? Math.abs(setup.target_1 - price) / safeAtrForTargets : 0;
  const t2Atr = safeAtrForTargets > 0 ? Math.abs(setup.target_2 - price) / safeAtrForTargets : 0;
  const slPct = price > 0 ? ((setup.stop_loss - price) / price) * 100 : 0;

  const pb = setup.pullback_strategy;
  const bo = setup.breakout_strategy;

  let setupType = 'Čekanje potvrde (bez aktivnog ulaza na trenutnoj ceni)';
  let triggerRule =
    pb && bo
      ? `\n  - *Pullback:* ${pb.condition}\n  - *Breakout:* ${bo.condition}`
      : `Čekanje potvrde podrške (${fmtDollar(setup.support_level)}) ili proboja otpora (${fmtDollar(setup.resistance_level)}).`;
  const triggerNeedsTrailingNote = !(pb && bo);
  const invalidationRule =
    pb && bo
      ? `Svaka strategija ima sopstvenu invalidaciju (Spot referenca: ${fmtDollar(setup.stop_loss)}; Strategija A: ${fmtDollar(pb.stop_loss)}; Strategija B: ${fmtDollar(bo.stop_loss)}). Zatvaranje van Stop-Loss nivoa aktivira izlaz iz te pozicije bez automatskog obrtanja smera.`
      : setup.direction === 'SHORT'
        ? `Dnevno zatvaranje iznad ${fmtDollar(setup.stop_loss)} poništava SHORT scenario i aktivira izlaz iz kratke pozicije.`
        : `Dnevno zatvaranje ispod ${fmtDollar(setup.stop_loss)} poništava LONG scenario i aktivira izlaz iz pozicije (ne podrazumeva otvaranje SHORT pozicije).`;
  let floorCeilingNote = '';
  let rrQualityNote = '';

  if (tradeAction === 'BUY') {
    setupType = 'Trend-following LONG';
    triggerRule = pb ? pb.condition : `Održavanje iznad zone ulaza (${fmtDollar(setup.entry_low)}–${fmtDollar(setup.entry_high)}) uz pozitivan momentum.`;
  } else if (tradeAction === 'SELL' || tradeAction === 'REDUCE') {
    setupType = tradeAction === 'REDUCE' ? 'Defanzivno smanjenje / oprez od odbitka' : 'Defanzivni SHORT / Smanjenje izloženosti';
    triggerRule = pb ? pb.condition : `Odbijanje od otpora ${fmtDollar(setup.entry_high)} ili nastavak slabosti ispod podrške (${fmtDollar(setup.support_level)}).`;
  } else if (rsi < 30) {
    setupType = 'Mean-reversion oprez (preprodato kod podrške)';
    triggerRule =
      sma200 !== null && price >= sma200 * 0.97
        ? `Potvrda odbrane SMA_200 (${fmtDollar(sma200)}) i povratak RSI iznad 30 uz RVOL > 1.1x pre ulaska u long.`
        : `Stabilizacija cene i zatvaranje iznad ${fmtDollar(setup.entry_high)} pre hvatanja tehničkog odbitka.`;
  }

  const setupQualityLabel = setup.entry_caution
    ? 'Oprez — blizina zida (<0.5×ATR)'
    : setup.risk_reward < 1.5 && tradeAction !== 'BUY' && tradeAction !== 'SELL'
      ? `Spot R:R ispod praga (1:${setup.risk_reward} — čekanje na zonu)`
      : setup.setup_quality === 'ACCEPTABLE_RR'
        ? 'Povoljan R:R na zoni'
        : setup.setup_quality === 'MARGINAL_SETUP'
          ? 'Granični R:R'
          : 'Slab R:R (< 1:1.5)';

  if (setup.structural_blocker) {
    if (setup.direction === 'SHORT') {
      floorCeilingNote = `Iako dublji cilj spušta projekciju, između trenutne cene i tog nivoa stoji **${setup.structural_blocker_label || '52W dno'} (${fmtDollar(setup.structural_blocker)})**. Realni R:R do prvog zida iznosi samo **1:${setup.structural_rr}**, dok se dublji cilj otvara tek po probijanju tog dna.`;
    } else {
      floorCeilingNote = `Prva velika prepreka na putu ka cilju je **${setup.structural_blocker_label || '52W maksimum'} (${fmtDollar(setup.structural_blocker)})** — realni R:R do prvog zida iznosi samo **1:${setup.structural_rr}**, dok se širi prostor otvara tek po proboju.`;
    }
  } else if (setup.direction === 'SHORT' && low52 !== null && Math.abs(setup.target_1 - low52) / Math.max(1, low52) < 0.005) {
    floorCeilingNote = `Target 1 (${fmtDollar(setup.target_1)}) je direktno vezan za **52W dno (${fmtDollar(low52)})** — realni strukturni R:R do tog zida iznosi **1:${setup.risk_reward}**, bez projektovanja cilja ispod podrške pre njenog proboja.`;
  } else if (setup.direction === 'LONG' && high52 !== null && Math.abs(setup.target_1 - high52) / Math.max(1, high52) < 0.005) {
    floorCeilingNote = `Target 1 (${fmtDollar(setup.target_1)}) je direktno vezan za **52W maksimum (${fmtDollar(high52)})** — realni strukturni R:R do tog otpora iznosi **1:${setup.risk_reward}**.`;
  }

  if (setup.entry_caution && setup.entry_caution_reason) {
    rrQualityNote = `⚠️ **ENTRY_CAUTION:** ${setup.entry_caution_reason} Preporučena akcija je **${tradeAction}** dok se ne aktivira Pullback ili Breakout strategija sa sopstvenim nivoima.`;
  } else if (setup.risk_reward < 2.0 && tradeAction !== 'BUY') {
    rrQualityNote = `Indikativni R:R sa trenutne cene iznosi **1:${setup.risk_reward}** (neto **1:${setup.net_risk_reward ?? setup.risk_reward}**) i ne dostiže prag 1:2.0 — kvalitetniji odnos rizika i nagrade dostupan je tek kroz odvojenu Pullback (1:${pb?.risk_reward ?? 'N/A'}) ili Breakout (1:${bo?.risk_reward ?? 'N/A'}) strategiju.`;
  }

  const altScenario =
    setup.direction === 'SHORT'
      ? `Ukoliko podrška na ${fmtDollar(low52 ?? setup.support_level)} izdrži pritisak i cena se vrati iznad ${fmtDollar(setup.stop_loss)}, SHORT teza je poništena i sledi neutralisanje kratke pozicije.`
      : `Ako se potvrdi proboj iznad ${fmtDollar(setup.resistance_level)} (RVOL ≥ 1.25x), aktivira se Breakout LONG scenario sa sopstvenim Stop-Loss nivoom na ${fmtDollar(bo?.stop_loss ?? setup.stop_loss)}; u suprotnom gubitak ${fmtDollar(setup.support_level)} zahteva disciplinovan izlaz.`;

  const riskFactors: string[] = [];
  if (atrPct !== null && atrPct > 2.2) riskFactors.push(`povišen dnevni raspon ATR ${fmtOsc(atrPct, 2)}%`);
  if (relativeStrength && relativeStrength.spread_pct <= -8) riskFactors.push(`izražen 30D podbačaj vs ${relativeStrength.benchmark} od ${relativeStrength.spread_pct}%`);
  if ((news.sentiment_category || '').toUpperCase() === 'NEGATIVE') {
    riskFactors.push(
      isNewsMostlyStale ? 'negativan medijski sentiment (starije vesti >14d)' : 'negativan medijski sentiment'
    );
  }
  if (obvTrend === 'DISTRIBUCIJA') riskFactors.push('10D distribucija volumena OBV');
  if (news.earnings_alert) riskFactors.push('katalizator rezultata / izveštaja u vestima');
  if (setup.entry_caution) riskFactors.push('neposredna blizina otpora/podrške (<0.5×ATR)');
  const riskReason =
    riskFactors.length > 0 ? riskFactors.join(', ') : 'umerena volatilnost i neutralan protok kapitala';

  // Phase 2 Consistent Capped Position Sizing (Final = MIN(Risk-Based, 25% Exposure Cap))
  const MAX_EXPOSURE_CAP_PCT = 25.0;
  const suggestedRiskCap = atrPct !== null && atrPct >= 5 ? 0.5 : riskLevel === 'HIGH' ? 0.5 : 1.0;
  const spotSizing = calcStrategyPositionSizing(price, price, setup.stop_loss, suggestedRiskCap, MAX_EXPOSURE_CAP_PCT);
  const pbSizing = pb ? calcStrategyPositionSizing(pb.entry_low, pb.entry_high, pb.stop_loss, suggestedRiskCap, MAX_EXPOSURE_CAP_PCT) : null;
  const boSizing = bo ? calcStrategyPositionSizing(bo.entry_low, bo.entry_high, bo.stop_loss, suggestedRiskCap, MAX_EXPOSURE_CAP_PCT) : null;

  const futuresSpotRisk: FuturesRiskEvaluation | null =
    isCommodityFutures && futuresContract
      ? evaluateFuturesContractRisk({
          contract: futuresContract,
          currentPrice: price,
          stopLoss: setup.stop_loss,
          capitalUsd: 10000,
          riskPct: suggestedRiskCap,
        })
      : null;

  const horizonOutlooks = deriveHorizonOutlooks({
    marketOutlook,
    secFundamentals,
    tradingviewConsensus,
    forecastEngine,
  });

  const fmtCappedPos = (sz: ReturnType<typeof calcStrategyPositionSizing>) =>
    sz.isExposureCapped
      ? `**${sz.cappedPositionSizePct.toFixed(1)}% portfolija** *(cap 25% vs risk-based ${sz.riskBasedSizePct.toFixed(1)}% · planirani rizik ${sz.effectiveRiskPct.toFixed(2)}%)*`
      : `**${sz.cappedPositionSizePct.toFixed(1)}% kapitala** *(planirani rizik ${sz.effectiveRiskPct.toFixed(2)}%)*`;

  const futuresExecutionBlock =
    isCommodityFutures && futuresContract && futuresSpotRisk
      ? `\n- **Izvršivost ugovora (${futuresContract.ticker} · primer kapitala $10,000, ${suggestedRiskCap}% budžet = $${Math.round(futuresSpotRisk.allowed_risk_usd)}):** 1 standardni ugovor (${futuresContract.contract_size.toLocaleString('en-US')} ${futuresContract.contract_unit}, nominala ~$${Math.round(futuresSpotRisk.one_contract_notional_usd).toLocaleString('en-US')}) nosi Spot SL rizik od **~$${Math.round(futuresSpotRisk.risk_per_contract_usd).toLocaleString('en-US')}** (${futuresSpotRisk.exceeds_risk_budget ? `⚠️ ${futuresSpotRisk.warning_note}` : `izvršivo ${futuresSpotRisk.executable_contracts} ugovor(a)`}).`
      : '';

  const sizingRule = isIndexClass
    ? `**N/A — indeks (${ticker}) nije direktno trgovljiv instrument.** Teorijski indeksni nivoi i R:R služe za procenu smera (**Market Bias: ${marketOutlook}**); za izvršenje koristiti likvidni proxy (**${assetClassProfile.indexProxyHint}**), uz proračun veličine pozicije i rizika direktno na ceni proxy ETF-a ili fjučers ugovora.`
    : `**Final Notional Exposure = MIN(Risk-Based Size, ${MAX_EXPOSURE_CAP_PCT}% Exposure Cap)** uz planirani maksimalni rizik do Stop-Loss nivoa od **${suggestedRiskCap}% kapitala** *(kod SHORT pozicija procenat označava nominalnu izloženost i zavisi od margine; stvarni gubitak može premašiti planirani SL rizik u slučaju overnight gap-a)*: Spot (${spotSizing.stopDistancePct.toFixed(2)}% SL do ${fmtDollar(setup.stop_loss)}) → ${fmtCappedPos(spotSizing)}${pbSizing && boSizing ? ` | Strategija A (${pbSizing.stopDistancePct.toFixed(2)}% SL) → ${fmtCappedPos(pbSizing)} | Strategija B (${boSizing.stopDistancePct.toFixed(2)}% SL) → ${fmtCappedPos(boSizing)}` : ''}.${futuresExecutionBlock}`;

  const sizingTableRows: string[] = [
    `| **Spot Referenca** | ${fmtDollar(price)} | ${fmtDollar(setup.stop_loss)} | ${spotSizing.stopDistancePct.toFixed(2)}% | ${spotSizing.riskBasedSizePct.toFixed(1)}% | ${MAX_EXPOSURE_CAP_PCT}% | **${spotSizing.cappedPositionSizePct.toFixed(1)}%** | ${spotSizing.effectiveRiskPct.toFixed(2)}% |`,
  ];
  if (pb && pbSizing) {
    sizingTableRows.push(
      `| **Strategija A (Pullback)** | ${fmtDollar(pb.entry_low)}–${fmtDollar(pb.entry_high)} | ${fmtDollar(pb.stop_loss)} | ${pbSizing.stopDistancePct.toFixed(2)}% | ${pbSizing.riskBasedSizePct.toFixed(1)}% | ${MAX_EXPOSURE_CAP_PCT}% | **${pbSizing.cappedPositionSizePct.toFixed(1)}%** | ${pbSizing.effectiveRiskPct.toFixed(2)}% |`
    );
  }
  if (bo && boSizing) {
    sizingTableRows.push(
      `| **Strategija B (Breakout)** | ${fmtDollar(bo.entry_low)}–${fmtDollar(bo.entry_high)} | ${fmtDollar(bo.stop_loss)} | ${boSizing.stopDistancePct.toFixed(2)}% | ${boSizing.riskBasedSizePct.toFixed(1)}% | ${MAX_EXPOSURE_CAP_PCT}% | **${boSizing.cappedPositionSizePct.toFixed(1)}%** | ${boSizing.effectiveRiskPct.toFixed(2)}% |`
    );
  }
  const sizingTable = isIndexClass
    ? `| Analitički sloj | Status izvršivosti | Preporučeni Proxy / Instrument | Napomena |\n|---|---|---|---|\n| **Spot Indeks (${ticker})** | **N/A (Direktno netrgovljiv)** | ${assetClassProfile.indexProxyHint} | Koristiti teorijske indeksne nivoe samo kao orijentir; rizik i % portfolija računati na proxy ETF/fjučersu. |`
    : `| Pristup | Ulazna zona | Stop-Loss | SL Distanca | Risk-Based (${suggestedRiskCap}%) | Cap | Nominalna izloženost | Planirani rizik (SL) |\n|---|---|---:|---:|---:|---:|---:|---:|\n${sizingTableRows.join('\n')}`;

  const cleanPoly = String(poly || '').trim();
  const polyLine =
    cleanPoly && !cleanPoly.includes('Nema dostupnih') && !cleanPoly.includes('Nema aktivnih')
      ? cleanPoly
      : 'Nema aktivnih relevantnih Polymarket tržišta za ovaj instrument.';

  const hasAiEnrichment = Boolean(
    narrativeEnrichment &&
      (narrativeEnrichment.daily_driver_summary ||
        narrativeEnrichment.anomaly_commentary ||
        narrativeEnrichment.signal_conflict_synthesis ||
        narrativeEnrichment.key_news_catalysts.length > 0)
  );
  const cleanAiModel = typeof aiModel === 'string' && aiModel.trim() ? aiModel.trim() : null;
  const aiHeaderSuffix = hasAiEnrichment && cleanAiModel ? ` | **AI obrada:** ${cleanAiModel}` : '';

  const SELF_CHECK_TOKEN = '__SELF_CHECK_STATUS__';
  const dataHeaderLine = dataQuality
    ? `**Datum generisanja:** ${today} | **As-Of:** ${dataQuality.as_of_label} (${dataQuality.session}) | **Kvalitet podataka:** ${dataQuality.status} (${dataQuality.bars_count} sveća) | **Quant Engine:** v2.1 | **Self-Check:** ${SELF_CHECK_TOKEN}`
    : `**Datum analize:** ${today} | **Tip:** ${assetType.toUpperCase()} | **Quant Engine:** v2.1 | **Self-Check:** ${SELF_CHECK_TOKEN}`;

  const execS1 = `${instrumentName} (${ticker}) [${assetClassProfile.badgeLabel}] zaključio je na **${fmtDollar(price)}** (${change >= 0 ? '+' : ''}${change.toFixed(2)}%) unutar **${trendRegime}** režima.`;
  const execSessionNote = dataQuality?.stale_market_note
    ? `> *Napomena sesije: ${dataQuality.stale_market_note}*\n>\n`
    : '';
  const execS2 = isIndexClass
    ? `Kratkoročni **Market Bias** je **${horizonOutlooks.shortTermTechnical}** (Teorijski scenario: **${setup.direction}**, Setup Status: **${setupStatus}**, Indikativni R:R: **1:${setup.risk_reward}**; Portfolio Action: **${portfolioActionNote}**). Statistički Forecast signal: **${horizonOutlooks.statisticalForecast}**.`
    : `Kratkoročni **Market Bias** je **${horizonOutlooks.shortTermTechnical}** (Trade Action: **${tradeAction}**, Setup Status: **${setupStatus}**, Spot R:R: **1:${setup.risk_reward}** · *${portfolioActionNote}*)${horizonOutlooks.longTermFundamental !== 'N/A' ? `, dok dugoročni fundamentalni profil ostaje **${horizonOutlooks.longTermFundamental}** (${horizonOutlooks.longTermFundamentalReason})` : ''}. Statistički Forecast signal: **${horizonOutlooks.statisticalForecast}**.`;
  const execS3 =
    isIndexClass
      ? `**Zaključak:** Ovo je referentni indeks — nivoi su analitički orijentir; za eventualno izvršenje pratiti proxy instrumente (**${assetClassProfile.indexProxyHint}**).`
      : tradeAction === 'BUY'
        ? `**Zaključak:** Fokus je na kontrolisanom ulazu u zoni ${fmtDollar(setup.entry_low)}–${fmtDollar(setup.entry_high)} uz Stop-Loss na ${fmtDollar(setup.stop_loss)} i Target 1 na ${fmtDollar(setup.target_1)} (${t1Atr.toFixed(2)}×ATR).`
        : tradeAction === 'SELL' || tradeAction === 'REDUCE'
          ? `**Zaključak:** Prioritet je defanziva ili smanjenje postojeće pozicije (${tradeAction}; N/A ako nema pozicije) dok se cena ne stabilizuje iznad ${fmtDollar(setup.stop_loss)}.`
          : pb && bo
            ? `**Zaključak:** Aktivne odluke čekaju potvrdu — Pullback zona ${fmtDollar(pb.entry_low)}–${fmtDollar(pb.entry_high)} (R:R 1:${pb.risk_reward}) ili potvrđen Breakout iznad ${fmtDollar(setup.resistance_level)} (R:R 1:${bo.risk_reward}).`
            : `**Zaključak:** Strpljivo čekanje (**${tradeAction}**) do povoljnijeg odnosa rizika i nagrade.`;

  // Shared 5-Question Summary Table for Section 0
  const fiveQuestionsTable = `### Market Intelligence Summary (5 pitanja)

| Dimenzija | Pitanje | Zapažanje (DATA) | Procena (INTERPRETATION) |
|---|---|---|---|
${synthesis.fiveQuestions
  .map(
    (q) =>
      `| **${q.pillar}** | ${q.question} | ${q.observation} | ${q.statusLabel ? `*${q.statusLabel}* — ` : ''}${q.conclusion} |`
  )
  .join('\n')}`;

  // Key Conflicts & Market Nuances Section
  const conflictsSection =
    synthesis.conflicts.length > 0
      ? `### Ključni konflikti i tržišne nijanse

| Konflikt / Nijansa | Suprotstavljeni signali | Zašto se razilaze i šta rešava konflikt |
|---|---|---|
${synthesis.conflicts
  .map((c) => `| **${c.title}** | ${c.sideA} vs. ${c.sideB} | ${c.explanation} *Razrešenje:* ${c.resolution} |`)
  .join('\n')}`
      : `### Ključni konflikti i tržišne nijanse

- Posmatrane grupe indikatora trenutno su bez većih strukturnih konflikata; fokus ostaje na poštovanju ključnih nivoa podrške (${fmtDollar(setup.support_level)}) i otpora (${fmtDollar(setup.resistance_level)}).`;

  const strategiesBlock = pb && bo && pbSizing && boSizing
    ? `- **${pb.label} (${pb.status}):** Zona ulaza ${fmtDollar(pb.entry_low)} – ${fmtDollar(pb.entry_high)} | Stop-Loss ${fmtDollar(pb.stop_loss)} (SL ${pbSizing.stopDistancePct.toFixed(2)}% → Nominalna izloženost ${fmtCappedPos(pbSizing)}) | Target 1/2: ${fmtDollar(pb.target_1)} / ${fmtDollar(pb.target_2)} | Bruto R:R **1:${pb.risk_reward}** (neto 1:${pb.net_risk_reward})\n  - *Uslov:* ${pb.condition}\n  - *Invalidacija:* ${pb.invalidation}\n- **${bo.label} (${bo.status}):** Zona ulaza ${fmtDollar(bo.entry_low)} – ${fmtDollar(bo.entry_high)} | Stop-Loss ${fmtDollar(bo.stop_loss)} (SL ${boSizing.stopDistancePct.toFixed(2)}% → Nominalna izloženost ${fmtCappedPos(boSizing)}) | Target 1/2: ${fmtDollar(bo.target_1)} / ${fmtDollar(bo.target_2)} | Bruto R:R **1:${bo.risk_reward}** (neto 1:${bo.net_risk_reward})\n  - *Uslov:* ${bo.condition}\n  - *Invalidacija:* ${bo.invalidation}`
    : '';

  // Conditional Scenarios (shared from synthesis)
  const scenariosBlock = `#### Uslovni Scenariji (Market Intelligence)
${synthesis.scenarios
  .map((sc) => `- **${sc.title}** *(${sc.subtitle})*: ${sc.conditions.join(' ')} → *${sc.interpretation}*`)
  .join('\n')}`;

  const forecastBlock = (() => {
    if (!forecastEngine) return '';
    if (forecastEngine.status === 'INSUFFICIENT_HISTORY') {
      return `\n\n### Statistička prognoza (Forecast Engine v2)\n- **Status:** **INSUFFICIENT_HISTORY** (${forecastEngine.observations_count} opažanja < ${forecastEngine.min_experimental_observations} minimuma). ${forecastEngine.note}`;
    }
    if (forecastEngine.status === 'NOT_APPLICABLE' || forecastEngine.horizons.length === 0) {
      return '';
    }
    const modelScoreSummary = forecastEngine.model_scores
      .map((m) => `${m.label}: ${m.avg_mape_pct}%`)
      .join(' · ');
    const intervalScoreSummary =
      forecastEngine.interval_scores && forecastEngine.interval_scores.length > 0
        ? `\n- **Evaluacija intervalnih modela (Winkler / Pokrivenost):** ${forecastEngine.interval_scores
            .map(
              (im) =>
                `${im.label}: Score=${im.avg_interval_score}, Pokrivenost=${im.avg_coverage_pct !== null ? `${im.avg_coverage_pct}%` : 'N/A'} (${im.coverage_error_pp !== null ? `${im.coverage_error_pp >= 0 ? '+' : ''}${im.coverage_error_pp} pp` : 'N/A'}), Širina=${im.avg_width_pct}%`
            )
            .join(' | ')}`
        : '';
    const tableHeader = `| Horizont (${forecastEngine.calendar_label}) | Centralna cena | Promena | 80% opseg (P10–P90 · Širina) | MAPE / MAE | Pokrivenost & Winkler Score |\n|---|---:|---:|---:|---:|---:|`;
    const tableRows = forecastEngine.horizons
      .map((h) => {
        const widthTag = typeof h.interval_width_pct === 'number' ? ` (±${(h.interval_width_pct / 2).toFixed(1)}% / ${h.interval_width_pct}%)` : '';
        const covStr = h.empirical_coverage_pct !== null ? `${h.empirical_coverage_pct}%` : 'N/A';
        const nonOvStr =
          typeof h.non_overlapping_coverage_pct === 'number' && (h.non_overlapping_samples || 0) > 0
            ? ` · blok ${h.non_overlapping_coverage_pct}%`
            : '';
        const scoreStr = typeof h.interval_score === 'number' ? ` · IS=${h.interval_score}` : '';
        return `| **${h.horizon_days}D** | ${fmtDollar(h.expected_price)} | ${h.expected_change_pct >= 0 ? '+' : ''}${h.expected_change_pct}% | ${fmtDollar(h.interval_low)} – ${fmtDollar(h.interval_high)}${widthTag} | ${h.historical_mape_pct}% / ${fmtDollar(h.historical_mae)} | ${covStr} (n=${h.sample_count}${nonOvStr})${scoreStr} |`;
      })
      .join('\n');

    const underCoveredHorizons = forecastEngine.horizons.filter(
      (h) => typeof h.empirical_coverage_pct === 'number' && h.empirical_coverage_pct < h.nominal_coverage_pct - 5
    );
    const calibrationWarningBlock =
      underCoveredHorizons.length > 0
        ? `\n\n> ⚠️ **Forecast Calibration Warning:** Istorijska pokrivenost za ${underCoveredHorizons
            .map((h) => {
              const gap = (h.nominal_coverage_pct - (h.empirical_coverage_pct ?? 0)).toFixed(1);
              return `**${h.horizon_days}D** iznosi **${h.empirical_coverage_pct}%** (${gap} pp ispod nominalnih ${h.nominal_coverage_pct}%)`;
            })
            .join('; ')}. Interval je u istorijskoj evaluaciji imao slabiju pokrivenost od očekivane — tumačiti ga sa dodatnim oprezom.`
        : '';

    const h14 = forecastEngine.horizons.find((h) => h.horizon_days === 14) ?? forecastEngine.horizons[forecastEngine.horizons.length - 1];
    const t1OutsideInterval =
      h14 && (setup.target_1 < h14.interval_low || setup.target_1 > h14.interval_high);
    const t2OutsideInterval =
      h14 && (setup.target_2 < h14.interval_low || setup.target_2 > h14.interval_high);
    const atrDistanceSummary = `Spot Target 1 je udaljen **${t1Atr.toFixed(2)}×ATR** (${t1Pct >= 0 ? '+' : ''}${t1Pct.toFixed(2)}%), a Target 2 **${t2Atr.toFixed(2)}×ATR** (${t2Pct >= 0 ? '+' : ''}${t2Pct.toFixed(2)}%) od trenutne cene${t1Atr >= 3.5 || t2Atr >= 5 ? ' — višestruko ATR rastojanje zahteva snažan trend ili proboj' : ''}.`;
    const intervalAlignmentNote = h14
      ? t1OutsideInterval || t2OutsideInterval
        ? `Swing cilj${t1OutsideInterval ? ` Target 1 (${fmtDollar(setup.target_1)})` : ''}${t1OutsideInterval && t2OutsideInterval ? ' i' : ''}${t2OutsideInterval ? ` Target 2 (${fmtDollar(setup.target_2)})` : ''} nalazi se **van 80% empirijskog intervala (P10–P90: ${fmtDollar(h14.interval_low)}–${fmtDollar(h14.interval_high)})** za zatvaranje na dan ${h14.horizon_days}D — takav cilj zahteva repni pomak ili strukturni proboj. ${atrDistanceSummary}`
        : `Swing ciljevi (${fmtDollar(setup.target_1)} / ${fmtDollar(setup.target_2)}) nalaze se unutar 80% statističkog intervala za ${h14.horizon_days}D (${fmtDollar(h14.interval_low)}–${fmtDollar(h14.interval_high)}). ${atrDistanceSummary}`
      : atrDistanceSummary;

    const forecastVsSwingBlock = h14
      ? `\n\n### Forecast vs. Swing Ciljevi (Poređenje okvira)\n\n| Okvir analize | Centralna / Ciljna vrednost | Opseg / Granice | Šta meri & Verovatnoća |\n|---|---|---|---|\n| **Statistički Forecast (${h14.horizon_days}D)** | ${fmtDollar(h14.expected_price)} (${h14.expected_change_pct >= 0 ? '+' : ''}${h14.expected_change_pct}%) | P10–P90 (80%): ${fmtDollar(h14.interval_low)} – ${fmtDollar(h14.interval_high)} | Očekivana cena na **zatvaranju** horizonta (adaptivni interval) |\n| **Swing Setup (Spot)** | T1 ${fmtDollar(setup.target_1)} (${t1Atr.toFixed(2)}×ATR) / T2 ${fmtDollar(setup.target_2)} (${t2Atr.toFixed(2)}×ATR) | Stop-Loss: ${fmtDollar(setup.stop_loss)} | Tehnički **dodir nivoa (path-touch)** unutar ${setup.horizon} · Verovatnoća: **Nije procenjena** |\n\n*Napomena razdvajanja:* ${intervalAlignmentNote} Statistički interval i Swing ciljevi mere različite pojave (zatvaranje na kraju horizonta vs. tehnička reakcija na nivou).`
      : '';

    const pointLabel = forecastEngine.point_model_label || forecastEngine.model_label;
    const intervalLabel = forecastEngine.interval_model_label || 'Empirical Conformal';
    const ewmaVolInfo =
      typeof forecastEngine.ewma_daily_vol_pct === 'number'
        ? ` · EWMA dnevna vol (λ=${forecastEngine.ewma_lambda ?? 0.94}): **${forecastEngine.ewma_daily_vol_pct}%**`
        : '';

    return `\n\n### Statistička prognoza (Forecast Engine v2 · ${forecastEngine.status})\n- **Centralni model (Point):** **${pointLabel}** | **Intervalni model:** **${intervalLabel}** (${forecastEngine.observations_count} dnevnih opažanja, kalendar: ${forecastEngine.calendar_label}${ewmaVolInfo})\n- **Rolling evaluacija centralnih modela (MAPE):** ${modelScoreSummary}${intervalScoreSummary}\n\n${tableHeader}\n${tableRows}${calibrationWarningBlock}\n\n*${forecastEngine.note} Ova projekcija meri statističku distribuciju prinosâ i strogo je odvojena od Swing Target 1 / Stop-Loss nivoa.*${forecastVsSwingBlock}`;
  })();

  const catalystsEnrichBlock =
    narrativeEnrichment && narrativeEnrichment.key_news_catalysts.length > 0
      ? `\n\n**Sažetak ključnih katalizatora (AI):**\n\n${narrativeEnrichment.key_news_catalysts
          .map((c) => `- **${c.headline_topic}** [${c.impact}]: ${c.why_it_matters}`)
          .join('\n')}`
      : '';

  const techInsightsBlock =
    techInsights.length > 0
      ? techInsights.map((line) => `- ${line}`).join('\n')
      : '- Tehnički indikatori su trenutno bez izraženog usmerenja.';

  const contextInsightsBlock =
    contextInsights.length > 0
      ? contextInsights.map((line) => `- ${line}`).join('\n')
      : '- Tržišni tok je trenutno neutralan bez izraženih odstupanja u volumenu ili vestima.';

  const strategyStopsSummary =
    pb && bo
      ? `Strategija A (${fmtDollar(pb.stop_loss)}), Strategija B (${fmtDollar(bo.stop_loss)}), Spot referenca (${fmtDollar(setup.stop_loss)})`
      : fmtDollar(setup.stop_loss);

  const rawReport = `# Finansijski Izveštaj v2.1: ${instrumentName} (${ticker})

${dataHeaderLine} | **Trenutna/Referentna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)${aiHeaderSuffix}

## 0. Izvršni rezime

> **Pregled horizonata:** **Short-Term Technical Outlook:** ${horizonOutlooks.shortTermTechnical} | **Long-Term Fundamental Context:** ${horizonOutlooks.longTermFundamental} | **Statistical Forecast:** ${horizonOutlooks.statisticalForecast}
>
> **Izvršni rezime:** ${execS1}
>
${execSessionNote}> ${execS2}
>
> ${execS3}

${fiveQuestionsTable}

---

## 1. Tehnička analiza i Režim trenda (200D)

**DATA (Izmerene vrednosti):**
- **Strukturni režim:** ${structuralDetail} | ${shortTermLabel}
- **ADX (14) & Smer:** ADX=${adx14 ?? 'N/A'} | +DI=${plusDi ?? 'N/A'} / -DI=${minusDi ?? 'N/A'}
- **SMA_20 / SMA_50 / SMA_200:** ${fmtDollar(ind.SMA_20)} / ${fmtDollar(ind.SMA_50)} (nagib ${sma50Slope ?? 'N/A'}%) / ${fmtDollar(ind.SMA_200)} (nagib ${sma200Slope ?? 'N/A'}%)
- **52W Opseg (High / Low):** ${fmtDollar(high52)} / ${fmtDollar(low52)}${pos52 !== null ? ` (trenutno na ${pos52}% opsega)` : ''}
- **Volumen & Tok:** RVOL (20D${rvolAdjTag})=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'} | OBV (10D, ±12% prag)=${obvTrend}
- **ATR (14):** ${fmtDollar(ind.ATR_14)} (${fmtOsc(atrPct, 2)}%) | **RSI_14:** ${fmtOsc(ind.RSI_14)} (${rsiLabel}${rsiChange5d !== null ? `, 5DΔ ${rsiChange5d >= 0 ? '+' : ''}${rsiChange5d}` : ''})
- **MACD:** ${fmtPrice(ind.MACD)} | **Signal:** ${fmtPrice(ind.MACD_signal)} | **Histogram:** ${fmtPrice(ind.MACD_histogram)} (3D: ${macdHistDir})
- **Bollinger Bands:** Gornja ${fmtDollar(bbUp)} | Srednja ${fmtDollar(bbMid)} | Donja ${fmtDollar(bbLow)}
- **Stochastic K/D:** ${fmtOsc(ind.Stochastic_K)} / ${fmtOsc(ind.Stochastic_D)} (${describeStochasticZone(stochK)}) | **Williams %R:** ${fmtOsc(ind.Williams_R)} (${describeWilliamsRZone(willR)}) | **Divergencija (25D pivot):** ${divergence}
- **Poslednjih 10 perioda:** ${seriesFormatted}

**INTERPRETATION (Šta govore indikatori):**

${techInsightsBlock}

**${instrumentName} se nalazi u režimu ${trendRegime}${trendRegime === 'RANGE' && sma200 !== null && price < sma200 * 0.95 ? ' (bočna konsolidacija ispod opadajućeg SMA_200)' : ''} (${shortTermLabel}), sa momentum potvrdom ${momConf} i ATR volatilnošću od ${fmtOsc(atrPct, 2)}%.**

## 2. Fundamentalni kontekst, Likvidnost i Benchmark

**DATA & Činjenice:**
${rsLine}
${etfProfileBlock}${futuresContractBlock}${secLine ? `${secLine}\n` : ''}${tvConsensusLine ? `${tvConsensusLine}\n` : ''}${macroContext ? `- **Makro kontekst (DXY & US 10Y Prinos — korelacija):** ${macroContext.summary}\n` : ''}${futures ? `- **Binance Futures:** Funding ${futures.funding_rate_pct >= 0 ? '+' : ''}${futures.funding_rate_pct.toFixed(4)}% | Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})\n` : ''}${optionsContext ? `- **Opcijski kontekst (${optionsContext.source}):** ${optionsContext.summary} *(${optionsContext.hedging_note})*\n` : ''}${liquidityLine}
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}${isNewsMostlyStale ? ' *(napomena: većina vesti je starija od 14 dana — pozadinski kontekst)*' : ''}${news.earnings_alert ? ` ⚠️ KATALIZATOR / EARNINGS U VESTIMA${news.earnings_headline ? ` (*${news.earnings_headline.slice(0, 90)}*)` : ''}` : ''}
- **Polymarket:** ${polyLine}

**INTERPRETATION (Analiza konteksta):**

${contextInsightsBlock}

**Izdvojeni naslovi i SEC prijave:**

${headsBlock}${catalystsEnrichBlock}

${conflictsSection}

**Uz ${news.sentiment_category || 'NEUTRAL'} sentiment vesti${isNewsMostlyStale ? ' (starije vesti >14d)' : ''}, OBV ${obvTrend} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'})${secFundamentals ? ' i zvanične SEC EDGAR brojeve' : ''}, širi kontekst podržava ${tradeAction === 'BUY' ? 'usmeren ulaz' : 'oprezan pristup'} u skladu sa ${tradeAction} odlukom.**

## 3. ${isIndexClass ? 'Teorijski Indeksni Scenario' : 'Swing Plan'}, Scenariji & Statistička prognoza (${setup.horizon})

**CALCULATED (Referentni nivoi i strategije):**
- **Tip postavke:** ${setupType} *(Ocena: ${setupQualityLabel})*
- **Horizont & Verovatnoća:** ${setup.horizon} | Verovatnoća: **Nije procenjena** *(model koristi konfluenciju indikatora bez istorijske kalibracije)*
- **Strukturna Podrška / Otpor:** ${fmtDollar(setup.support_level)} (${setup.dist_to_support_atr ?? 'N/A'}×ATR ispod) / Najbliži pivot ${fmtDollar(setup.resistance_level)} (${setup.dist_to_resistance_atr ?? 'N/A'}×ATR iznad)${bbUp !== null || high52 !== null ? ` · Glavna zona otpora: ${[bbUp !== null ? `BB ${fmtDollar(bbUp)}` : '', high52 !== null ? `52W vrh ${fmtDollar(high52)}` : ''].filter(Boolean).join(' / ')}` : ''}${setup.breakout_confirmed ? ' · ✅ Proboj potvrđen' : ''}
- **${isIndexClass ? 'Teorijski Indeksni Scenario' : 'Strukturni Spot Setup'} (${fmtDollar(price)}):** Stop-Loss ${fmtDollar(setup.stop_loss)} (${slPct.toFixed(2)}%) · Target 1 / Target 2: **${fmtDollar(setup.target_1)}** (${t1Pct >= 0 ? '+' : ''}${t1Pct.toFixed(2)}% · ${t1Atr.toFixed(2)}×ATR) / **${fmtDollar(setup.target_2)}** (${t2Pct >= 0 ? '+' : ''}${t2Pct.toFixed(2)}% · ${t2Atr.toFixed(2)}×ATR) · **Indikativni Bruto R:R: 1:${setup.risk_reward}** (Neto: 1:${setup.net_risk_reward ?? setup.risk_reward})
${strategiesBlock ? `${strategiesBlock}\n` : ''}${rrQualityNote ? `- **Ocena R:R kvaliteta & Upozorenje:** ${rrQualityNote}\n` : ''}${floorCeilingNote ? `- **Test ključne 52W granice:** ${floorCeilingNote}\n` : ''}${high52 !== null && (setup.target_1 > high52 || (bo && bo.target_1 > high52)) ? `- **Napomena o novom rekordu:** Target 1 nivoi iznad ${fmtDollar(high52)} zahtevaju potvrđen proboj 52W maksimuma (Spot ciljevi polaze od trenutne cene, a Breakout ciljevi od zone proboja).\n` : ''}- **Okidač za ulaz:** ${triggerRule}${triggerNeedsTrailingNote ? ' (Breakout uslov RVOL ≥ 1.25x odnosi se na dnevno zatvaranje)' : ''}
- **Alternativni scenario:** ${altScenario}
- **Invalidacija:** ${invalidationRule}

${scenariosBlock}${forecastBlock}

**Ključni strukturni opseg je ${fmtDollar(setup.support_level)} – ${fmtDollar(setup.resistance_level)}; indikativni spot R:R iznosi 1:${setup.risk_reward}, dok razdvojene Pullback (1:${pb?.risk_reward ?? 'N/A'}) i Breakout (1:${bo?.risk_reward ?? 'N/A'}) strategije definišu nezavisne uslove ulaza, ciljeve i Stop-Loss nivoe.**

## 4. Preporuka, Rizik & Upravljanje pozicijom

- **Short-Term Technical Outlook (Market Bias):** **${horizonOutlooks.shortTermTechnical}** | **Long-Term Fundamental Context:** **${horizonOutlooks.longTermFundamental}**${horizonOutlooks.longTermFundamental !== 'N/A' ? ` *(${horizonOutlooks.longTermFundamentalReason})*` : ''} | **Statistical Forecast:** **${horizonOutlooks.statisticalForecast}**
- **Izvršna odluka (Razdvojeno):** **Market Bias:** **${marketOutlook}** | **Trade Action:** **${tradeAction}** | **Setup Status:** **${setupStatus}** | **Portfolio Action:** ${portfolioActionNote}
- **Razdvojene dimenzije rizika:**
  - *Tržišni / Trend rizik:* **${riskBreakdown?.market_trend_risk || trendRegime}**
  - *Rizik volatilnosti:* **${riskLevel}** (${riskReason})
  - *Rizik pozicije:* **${riskBreakdown?.position_risk || (isIndexClass ? `N/A na indeksu — računati rizik na proxy instrumentu (${assetClassProfile.indexProxyHint})` : `Ograničen (planirani rizik do ${suggestedRiskCap}% na SL · limit 25% portfolija)`)}**
- **Pravilo upravljanja pozicijom:** ${sizingRule}

${sizingTable}

## 5. Konačni zaključak

Tehnički režim za ${ticker} (${assetClassProfile.badgeLabel}) je **${trendRegime}** na ceni ${fmtDollar(price)}, sa najbližim otporom na ${fmtDollar(setup.resistance_level)} i podrškom na ${fmtDollar(setup.support_level)}. Razdvajanje kratkoročnog tehničkog pogleda (**${horizonOutlooks.shortTermTechnical}**), dugoročnog fundamentalnog konteksta (**${horizonOutlooks.longTermFundamental}**), statističke prognoze (**${horizonOutlooks.statisticalForecast}**) i izvršne akcije (**${tradeAction}**, status **${setupStatus}** · ${portfolioActionNote}) sprečava donošenje odluke na osnovu mešanja različitih vremenskih horizonata, dok odvajanje Pullback od Breakout strategije štiti kapital od ulaza sa slabim strukturnim R:R (1:${setup.risk_reward}).${narrativeEnrichment?.signal_conflict_synthesis ? `\n\n**Sinteza signala (AI):** ${narrativeEnrichment.signal_conflict_synthesis}` : ''}

${isIndexClass
  ? `Pošto indeks nije direktno trgovljiv, koristite teorijske nivoe invalidacije (${strategyStopsSummary}) kao orijentir za upravljanje izloženosti kroz proxy instrumente (${assetClassProfile.indexProxyHint}).`
  : `Disciplinovano poštujte zonu ulaza izabrane strategije i njen nezavisni Stop-Loss (${strategyStopsSummary}) uz planirani rizik do ${suggestedRiskCap}% kapitala na SL i maksimalnu nominalnu alokaciju do ${MAX_EXPOSURE_CAP_PCT}% portfolija po poziciji.`}`;

  const consistency = validateReportConsistency({
    reportText: rawReport,
    marketStructure,
    forecastEngine,
    secFundamentals,
    spotSizing,
    pbSizing,
    boSizing,
    pbStopLoss: pb?.stop_loss ?? null,
    boStopLoss: bo?.stop_loss ?? null,
    maxExposureCapPct: MAX_EXPOSURE_CAP_PCT,
  });

  const selfCheckSummary = consistency.passed
    ? `PASS (${consistency.checksPassed}/${consistency.checksTotal})`
    : `WARN (${consistency.checksPassed}/${consistency.checksTotal}: ${consistency.warnings.join('; ')})`;

  return rawReport.replace(SELF_CHECK_TOKEN, selfCheckSummary);
}
