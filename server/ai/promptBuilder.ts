import {
  formatCompactUsd,
  isEtfAsset,
  isStablecoinAsset,
  type BinanceFuturesMetrics,
  type DataQualityInfo,
  type ForecastEngineResult,
  type MacroContextInfo,
  type MarketStructureInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type SecEdgarFundamentals,
  type StablecoinMetrics,
  type SwingTradeSetup,
  type TradingViewConsensusInfo,
} from '../types.ts';
import { formatTradingViewLabel } from '../providers/tradingViewProvider.ts';
import {
  calcStrategyPositionSizing,
  describeStochasticZone,
  describeWilliamsRZone,
} from '../quant/calculator.ts';

export function getAssetClassPromptGuidelines(assetType: string, ticker: string, assetId: string): string {
  const norm = (assetType || 'crypto').toLowerCase();
  const tUpper = (ticker || '').trim().toUpperCase();
  const idLower = (assetId || '').trim().toLowerCase();
  const isBtc = norm === 'crypto' && (tUpper === 'BTC' || idLower === 'bitcoin' || idLower === 'btc');
  const isSp500 = norm === 'index' && (tUpper === '^GSPC' || tUpper === 'SPX' || idLower === '^gspc');
  const isStable = isStablecoinAsset(idLower, tUpper, '', norm);
  const isEtf = norm === 'stock' && isEtfAsset(tUpper, assetId, norm);

  if (isStable) {
    return `**Specifične smernice za STABLECOIN (${tUpper || 'USD-pegged'}):**
- OVO JE STABLECOIN vezan za $1.00 — ZABRANJENO je davati smerne swing BUY/SELL preporuke, Target 1/2 za rast cene ili R:R odnose.
- Fokusiraj se ISKLJUČIVO na stabilnost pega oko $1.00 (odstupanje u %), 24h likvidnost/obim, dubinu tržišta, regulatorne vesti i rizik izdavaoca/rezervi (depeg risk).`;
  }

  if (isEtf) {
    return `**Specifične smernice za SEKTORSKE I TEMATSKE ETF-OVE (${tUpper || 'ETF'}):**
- Ovo je ETF fond (diverzifikovana korpa sektora, obveznica ili roba) — nema pojedinačni korporativni earnings gap niti pojedinačni SEC 10-K bilans rizik.
- Fokusiraj analizu na **sektorsku rotaciju** (prelivanje kapitala između ciklika, tehnologije, energije, finansija, defanzive i obveznica), 5D/20D(30D)/60D relativnu snagu u odnosu na S&P 500, RVOL i OBV tok novca, kao i makro korelaciju sa DXY, US 10Y prinosom i VIX indeksom straha.`;
  }

  if (norm === 'crypto') {
    return `**Specifične smernice za KRIPTO:**
- Obavezno protumači Binance Futures Funding Rate i Open Interest (proceni rizik od long/short squeeze-a; visok pozitivan funding uz rast cene = rizik od long squeeze-a, negativan funding = potencijal za short squeeze — nemoj samo prepisati brojke).
- Iskoristi L2 dubinu knjige naloga (bid/ask zidove) da potvrdiš zone podrške/otpora i upozori na 24/7 vikend volatilnost i šire ATR raspone.
- ${isBtc ? 'Za BTC tumači relativnu snagu u odnosu na šire rizično tržište (S&P 500) i institucionalni tok kapitala.' : 'Za altcoine tumači relativnu snagu u odnosu na BTC (dominacija Bitcoina i rotacija kapitala).'}`;
  }

  if (norm === 'index') {
    return `**Specifične smernice za INDEKSE:**
- Fokusiraj fundamentalnu sekciju na makro kontekst (kamatne stope, inflacija, prinosi obveznica, likvidnost i risk-on/risk-off sentiment), bez tvrdnji o direktnoj uzročnosti — opiši korelaciju sa DXY i US 10Y prinosom.
- ${isSp500 ? 'Ovo je referentni indeks (S&P 500) — oceni ukupnu širinu i zdravlje tržišta.' : 'Uporedi 5D/20D(30D)/60D relativnu snagu i Beta u odnosu na S&P 500 kako bi video da li ovaj indeks prednjači ili zaostaje globalno.'}
- Indeksi imaju niži ATR i manji šum od pojedinačnih akcija — probijanje SMA_50 ili SMA_200 tretiraj kao snažan sistemski signal za celo tržište i prilagodi veličinu pozicije.`;
  }

  if (norm === 'commodity' || norm === 'futures') {
    return `**Specifične smernice za ROBE / FUTURES:**
- Poveži kretanje cene sa snagom američkog dolara (DXY) i realnim prinosima kao korelacionim makro kontekstom (izbegavaj kategorične uzročne tvrdnje), zalihama, sezonalnošću, OPEC/proizvodnim kvotama i geopolitičkim rizicima iz vesti.
- U sekciji o riziku obavezno naglasi prirodu futures ugovora (ugrađena poluga / leverage, rollover rizik i osetljivost na nagle makro i geopolitičke vesti).`;
  }

  return `**Specifične smernice za AKCIJE:**
- Proveri da li je detektovan earnings izveštaj ili važan korporativni događaj; ako jeste, obavezno upozori na **overnight gap rizik** (gde Stop-Loss može biti preskočen na otvaranju berze) i preporuči manju poziciju.
- Koristi isključivo dostavljene SEC EDGAR fundamente (razdvojeno TTM / poslednji kvartal / godišnji 10-K ili 40-F izveštaj, FCF Yield formulu, neto dug) i vesti, zajedno sa 5D/20D(30D)/60D relativnom snagom i Betom u odnosu na S&P 500; ako forward konsenzus nije dostupan, jasno navedi da nije uključen.`;
}

function fmtSecCompact(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'N/A';
  const sign = v < 0 ? '-' : '';
  return `${sign}${formatCompactUsd(Math.abs(v))}`;
}

export function buildMarketAnalysisMessages(params: {
  trenutniDatum: string;
  assetName: string;
  ticker: string;
  assetType: string;
  assetId: string;
  effectivePrice: number;
  promena: number;
  priceTrend: number[];
  fullIndicators: Record<string, number | null>;
  regime: {
    trend_regime: string;
    adx14?: number | null;
    plus_di?: number | null;
    minus_di?: number | null;
    sma200_slope_pct?: number | null;
    momentum_confirmation?: string;
    divergence?: string;
    rvol: number | null;
    obv_trend: string;
  };
  baseSetup: SwingTradeSetup;
  quantBase: Record<string, unknown>;
  relativeStrength: RelativeStrengthInfo | null;
  l2Zones: OrderBookZones | null;
  futures: BinanceFuturesMetrics | null;
  newsSentimentData: {
    sentiment_category: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
    headlines: Array<{ age_label?: string; text: string; event_type?: string }>;
  };
  polymarketOdds: string;
  macroContext?: MacroContextInfo | null;
  marketStructure?: MarketStructureInfo | null;
  dataQuality?: DataQualityInfo | null;
  secFundamentals?: SecEdgarFundamentals | null;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const {
    trenutniDatum,
    assetName,
    ticker,
    assetType,
    assetId,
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
    marketStructure,
    dataQuality,
    secFundamentals,
  } = params;

  const indSummaryParts = [
    `Trend=${regime.trend_regime}`,
    `ADX(14)=${regime.adx14 ?? fullIndicators.ADX_14 ?? 'N/A'}`,
    `+DI/-DI=${regime.plus_di ?? fullIndicators.Plus_DI_14 ?? 'N/A'}/${regime.minus_di ?? fullIndicators.Minus_DI_14 ?? 'N/A'}`,
    `RSI(14)=${fullIndicators.RSI_14 ?? 'N/A'} (5DΔ=${fullIndicators.RSI_5d_change ?? 'N/A'})`,
    `SMA(20)=${fullIndicators.SMA_20 ?? 'N/A'}`,
    `SMA(50)=${fullIndicators.SMA_50 ?? 'N/A'}`,
    `SMA(200)=${fullIndicators.SMA_200 ?? 'N/A'} (nagib=${fullIndicators.SMA_200_slope_pct ?? 'N/A'}%)`,
    `ATR(14)=${fullIndicators.ATR_14 ?? 'N/A'} (${fullIndicators.ATR_pct ?? 'N/A'}%)`,
    `RVOL(20D)=${regime.rvol !== null ? `${regime.rvol}x` : 'N/A'}`,
    `OBV=${regime.obv_trend}`,
    `MACD=${fullIndicators.MACD ?? 'N/A'}`,
  ];
  const newsHeadlinesStr = newsSentimentData.headlines
    .slice(0, 6)
    .map((h) => `[${h.event_type || 'NEWS'} · ${h.age_label || 'sveže'}] ${h.text.slice(0, 120)}`)
    .join('; ');
  const assetGuidelines = getAssetClassPromptGuidelines(assetType, ticker, assetId);
  const forecastBase = quantBase.forecast as { expected: number; bull: number; bear: number; confidence: number };

  return [
    {
      role: 'system',
      content: `Kvantni swing-trading analitičar (horizont 3–14 trgovačkih dana). DANAŠNJI DATUM: ${trenutniDatum}.
Analiziraš ISKLJUČIVO sredstvo: ${assetName} (${ticker}).
Sintetiši podatke i vrati ISKLJUČIVO čisti JSON bez markdown formata.

VAŽNO:
- Referentna cena je TAČNO $${effectivePrice}${dataQuality?.stale_market_note ? ` (${dataQuality.stale_market_note})` : ''}.
- Odluka je deterministička: outlook=${String(quantBase.market_outlook || quantBase.stance || 'NEUTRAL')}, akcija=${String(quantBase.trade_action || 'HOLD')}, status=${String(quantBase.setup_status || 'CONDITIONAL')}.
- Indikativni R:R sa trenutne cene je 1:${baseSetup.risk_reward} (neto 1:${baseSetup.net_risk_reward ?? baseSetup.risk_reward}); u summary polju NIKAD ne izmišljaj procente verovatnoće ni fiktivnu 7D prognozu cene.
- Katalizatori moraju biti bazirani ISKLJUČIVO na dostavljenim vestima, SEC podacima i indikatorima (bez izmišljanja).

Struktura JSON odgovora:
{
"news_sentiment": {"score": "BULLISH/BEARISH/NEUTRAL", "headline": "Najvažnija vest o ${assetName} u jednoj rečenici"},
"stance": "${String(quantBase.stance || 'NEUTRAL')}",
"summary": "Kratka swing sinteza za ${assetName} koja jasno poštuje trade_action (${String(quantBase.trade_action || 'HOLD')}) i strukturu otpora/podrške.",
"catalysts": ["katalizator 1", "katalizator 2", "katalizator 3"],
"recommendation": "${String(quantBase.recommendation || 'HOLD')}",
"risk_level": "${String(quantBase.risk_level || 'MEDIUM')}",
"forecast": {"expected": ${forecastBase.expected}, "bull": ${forecastBase.bull}, "bear": ${forecastBase.bear}, "confidence": ${forecastBase.confidence}}
}`,
    },
    {
      role: 'user',
      content: `Analiziraj: ${assetName} (${ticker}) [${assetType}]
Cena: $${effectivePrice}, Promena 24h: ${promena.toFixed(2)}%
${dataQuality ? `Kvalitet podataka: ${dataQuality.status} · As of: ${dataQuality.as_of_label} · Sesija: ${dataQuality.session} · Sveća: ${dataQuality.bars_count}` : ''}
Trend(10d): ${JSON.stringify(priceTrend)}
Indikatori: ${indSummaryParts.join(', ')} | Divergencija (25D pivot): ${regime.divergence || 'NONE'} | Momentum potvrda: ${regime.momentum_confirmation || 'PARTIAL'}
52W opseg: $${fullIndicators.Low_52W ?? 'N/A'} – $${fullIndicators.High_52W ?? 'N/A'}
${marketStructure ? `Struktura: Podrška $${marketStructure.nearest_support} (-${marketStructure.dist_to_support_pct}%, ${marketStructure.dist_to_support_atr}×ATR) · Otpor $${marketStructure.nearest_resistance} (+${marketStructure.dist_to_resistance_pct}%, ${marketStructure.dist_to_resistance_atr}×ATR) · Proboj potvrđen: ${marketStructure.breakout_confirmed ? 'DA' : 'NE'}${marketStructure.entry_caution ? ` · ENTRY_CAUTION: ${marketStructure.entry_caution_reason}` : ''}` : ''}
Swing sidro (ATR): Akcija=${String(quantBase.trade_action || 'HOLD')}, Kvalitet=${baseSetup.setup_quality || 'N/A'}, Target1=$${baseSetup.target_1}, StopLoss=$${baseSetup.stop_loss}, Indikativni Spot R:R=1:${baseSetup.risk_reward} (neto 1:${baseSetup.net_risk_reward ?? baseSetup.risk_reward})${baseSetup.structural_blocker ? ` (PAŽNJA: ${baseSetup.structural_blocker_label} $${baseSetup.structural_blocker} stoji pre Target1, strukturni R:R=1:${baseSetup.structural_rr})` : ''}
${relativeStrength ? `Relativna snaga vs ${relativeStrength.benchmark}: 5D=${relativeStrength.spread_5d ?? 'N/A'}%, 30D=${relativeStrength.spread_pct}%, 60D=${relativeStrength.spread_60d ?? 'N/A'}%, Beta=${relativeStrength.beta_1y ?? 'N/A'}, 1Y Vol=${relativeStrength.realized_vol_1y_pct ?? 'N/A'}%, MaxDD=${relativeStrength.max_drawdown_1y_pct ?? 'N/A'}%` : ''}
${secFundamentals ? `SEC EDGAR (${secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing'}): Revenue=${fmtSecCompact(secFundamentals.ttm_revenue ?? secFundamentals.revenue)}, EBIT=${fmtSecCompact(secFundamentals.ttm_operating_income ?? secFundamentals.operating_income)} (${secFundamentals.operating_margin_pct ?? 'N/A'}%), FCF=${fmtSecCompact(secFundamentals.ttm_free_cash_flow ?? secFundamentals.free_cash_flow)}, Neto dug=${fmtSecCompact(secFundamentals.net_debt)}, P/S=${secFundamentals.price_to_sales ?? 'N/A'}${secFundamentals.fcf_yield_formula ? `, FCF Yield=${secFundamentals.fcf_yield_pct}% (${secFundamentals.fcf_yield_formula})` : ''}` : ''}
${macroContext ? `Makro kontekst (živo): ${macroContext.summary}` : ''}
${l2Zones ? l2Zones.summary : ''}
${futures ? `Futures: Funding=${futures.funding_rate_pct}%, OI=${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})` : ''}
${newsSentimentData.earnings_alert ? `UPOZORENJE: Detektovane sveže earnings vesti (<72h): ${newsSentimentData.earnings_headline}` : ''}
News sentiment: ${newsSentimentData.sentiment_category} | ${newsHeadlinesStr}
Polymarket: ${polymarketOdds}

${assetGuidelines}`,
    },
  ];
}

export function buildFinancialReportPrompts(params: {
  instrumentName: string;
  ticker: string;
  assetType: string;
  resolvedAssetType: string;
  resolvedAssetId: string;
  today: string;
  price: number;
  change: number;
  series: number[];
  ind: Record<string, number | null>;
  regime: {
    trend_regime: string;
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
    rvol: number | null;
    obv_trend: string;
  };
  relativeStrength: RelativeStrengthInfo | null;
  l2Zones: OrderBookZones | null;
  futures: BinanceFuturesMetrics | null;
  quantAnchor: Record<string, unknown>;
  quantSetup: SwingTradeSetup;
  quantForecast?: { expected: number; bull: number; bear: number; confidence: number };
  latestDollarVol: number | null;
  newsResult: {
    sentiment_category?: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
  };
  heads: string[];
  polyResult: string;
  macroContext?: MacroContextInfo | null;
  marketStructure?: MarketStructureInfo | null;
  dataQuality?: DataQualityInfo | null;
  secFundamentals?: SecEdgarFundamentals | null;
  tradingviewConsensus?: TradingViewConsensusInfo | null;
  forecastEngine?: ForecastEngineResult | null;
  isStablecoin?: boolean;
  stablecoinMetrics?: StablecoinMetrics | null;
}): { systemMsg: string; userMsg: string } {
  const {
    instrumentName,
    ticker,
    assetType,
    resolvedAssetType,
    resolvedAssetId,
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
    latestDollarVol,
    newsResult,
    heads,
    polyResult,
    macroContext,
    marketStructure,
    dataQuality,
    secFundamentals,
    tradingviewConsensus,
    forecastEngine,
    isStablecoin: explicitStable,
    stablecoinMetrics,
  } = params;

  const isStable = explicitStable ?? isStablecoinAsset(resolvedAssetId, ticker, instrumentName, resolvedAssetType);

  const pDec = price > 0 && price < 1.5 ? 4 : 2;
  const fmt = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(pDec) : 'N/A');

  if (isStable) {
    const devPct =
      stablecoinMetrics?.peg_deviation_pct ??
      Number((((price - 1) / 1) * 100).toFixed(3));
    const pegStatus =
      stablecoinMetrics?.peg_status ??
      (Math.abs(devPct) <= 0.3 ? 'PEGGED' : Math.abs(devPct) <= 0.8 ? 'MINOR_DEPEG' : 'DEPEG_RISK');
    const volUsd = stablecoinMetrics?.volume_24h_usd ?? latestDollarVol ?? 0;

    const systemMsg =
      'Ti si institucionalni analitičar likvidnosti i tržišta digitalne imovine sa 20 godina iskustva. Piši isključivo na književnom srpskom jeziku (ekavica). OVO JE STABLECOIN vezan za $1.00 — STROGO JE ZABRANJENO davati directional swing BUY/SELL signale, Target 1/2 za rast cene, R:R odnose ili izmišljati procente verovatnoće. Analiziraj isključivo stabilnost pega oko $1.00, likvidnost, dubinu knjige naloga, vesti o rezervama/regulatorima i pragove zaštite od depega.';

    const userMsg = `Napiši izveštaj stabilnosti pega za sledeći STABLECOIN:

**Instrument:** ${instrumentName} (${ticker}) — STABLECOIN (USD-pegged)
**Datum generisanja:** ${today}
**Referentna cena:** $${fmt(price)} (24h promena: ${change >= 0 ? '+' : ''}${change.toFixed(2)}%)
${dataQuality ? `**Validacija podataka:** Status=${dataQuality.status} | As-Of=${dataQuality.as_of_label} | Sesija=${dataQuality.session} | Izvor=${dataQuality.source}` : ''}
**Peg Metrika:** Ciljni peg=$1.0000 | Odstupanje=${devPct >= 0 ? '+' : ''}${devPct}% | Status=${pegStatus} | 24h Likvidnost=${volUsd > 0 ? formatCompactUsd(volUsd) : 'N/A'}
${l2Zones ? `**L2 Dubina oko $1.00:** ${l2Zones.summary}` : ''}
**Poslednjih 10 cena:** ${JSON.stringify(series.map((v) => Number(v.toFixed(4))))}
**Sentiment vesti:** ${newsResult.sentiment_category || 'NEUTRAL'}
**Relevantne vesti:** ${JSON.stringify(heads)}
**Polymarket:** ${polyResult}

Struktura izveštaja (koristi tačno ovu 0–5 numeraciju i Markdown naslove, bez reči "Boldovani rezime"):
0. **Izvršni rezime** — sažmi da je ${ticker} stablecoin (ne daje se swing BUY/SELL/R:R), navedi tačnu cenu ($${fmt(price)}), odstupanje od $1.00 (${devPct >= 0 ? '+' : ''}${devPct}%) i status (${pegStatus}).
1. **Analiza stabilnosti pega ($1.00)** — analiziraj odstupanje od $1.00, mikro-volatilnost poslednjih 10 perioda i stabilnost oko pariteta ($0.9970–$1.0030).
2. **Likvidnost, dubina tržišta i rizik rezervi** — protumači 24h volumen, L2 knjigu naloga (ako postoji), vesti (strogo razdvoj činjenice od interpretacije) i rizik izdavaoca/rezervi.
3. **Pragovi depeg zaštite i operativna pravila** — definiši operativnu zonu ($0.9970–$1.0030), zonu ranog upozorenja (<$0.9950 ili >$1.0050) i granicu hitne diversifikacije (<$0.9900); bez Target 1/2 ili R:R.
4. **Preporuka i nivo rizika** — Market Outlook: **NEUTRAL**, Trade Action: **HOLD** (parking kapitala/likvidnost), Setup Status: **STABLECOIN_PEG**, nivo rizika (${pegStatus === 'PEGGED' ? 'LOW' : 'HIGH'}).
5. **Konačni zaključak** — 2–3 rečenice za čuvanje kapitala i praćenje depeg rizika.`;

    return { systemMsg, userMsg };
  }

  const typeLabelMap: Record<string, string> = {
    stock: 'akcija',
    index: 'indeks',
    commodity: 'roba/futures',
    crypto: 'kriptovaluta',
  };
  const typeLabel = typeLabelMap[assetType] || 'instrument';

  const rsiVal = typeof ind.RSI_14 === 'number' && Number.isFinite(ind.RSI_14) ? ind.RSI_14 : null;
  const rsiNote =
    rsiVal === null
      ? 'N/A'
      : rsiVal < 30
        ? 'preprodato (oversold < 30)'
        : rsiVal < 40
          ? 'slabiji momentum (NIJE još oversold jer je >= 30)'
          : rsiVal > 70
            ? 'prekupljeno (overbought > 70 — u jakom trendu ne znači automatski SELL)'
            : 'neutralan momentum (40–70)';

  const stochVal = typeof ind.Stochastic_K === 'number' && Number.isFinite(ind.Stochastic_K) ? ind.Stochastic_K : null;
  const stochDVal = typeof ind.Stochastic_D === 'number' && Number.isFinite(ind.Stochastic_D) ? ind.Stochastic_D : null;
  const willVal = typeof ind.Williams_R === 'number' && Number.isFinite(ind.Williams_R) ? ind.Williams_R : null;
  const stochZone = describeStochasticZone(stochVal);
  const willZone = describeWilliamsRZone(willVal);

  const stopCompareParts: string[] = [];
  for (const [label, maVal] of [
    ['SMA_20', ind.SMA_20],
    ['SMA_50', ind.SMA_50],
    ['SMA_200', ind.SMA_200],
  ] as const) {
    if (typeof maVal === 'number' && maVal > 0) {
      const diffPct = ((quantSetup.stop_loss - maVal) / maVal) * 100;
      stopCompareParts.push(
        `${diffPct >= 0 ? 'IZNAD' : 'ISPOD'} ${label} ($${fmt(maVal)}, ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%)`
      );
    }
  }
  const stopVsSmaLine =
    stopCompareParts.length > 0
      ? `Pozicija Stop-Loss-a ($${fmt(quantSetup.stop_loss)}): ${stopCompareParts.join(' | ')} — koristi ISKLJUČIVO ove tačne odnose!`
      : '';

  const stopDistUsd = price > 0 ? Math.abs(quantSetup.stop_loss - price) : quantSetup.atr14 * 1.5;
  const stopDistPct = price > 0 ? (stopDistUsd / price) * 100 : (quantSetup.atr_pct || 2.5) * 1.5;
  const riskCapPct = String(quantAnchor.risk_level || '') === 'HIGH' || quantSetup.atr_pct >= 5 ? 0.5 : 1.0;
  const impliedPosSizePct = stopDistPct > 0 ? (riskCapPct / stopDistPct) * 100 : 5;
  const recommendedCapNote =
    impliedPosSizePct > 25
      ? ` (napomena: koncentracioni limit za jednu poziciju treba ograničiti na ≤20–25% portfolija umesto punih ${impliedPosSizePct.toFixed(1)}%; dok je akcija WAIT/HOLD pozicija se ne otvara)`
      : '';

  const pb = quantSetup.pullback_strategy;
  const bo = quantSetup.breakout_strategy;
  const pbSizing = pb ? calcStrategyPositionSizing(pb.entry_low, pb.entry_high, pb.stop_loss, riskCapPct) : null;
  const boSizing = bo ? calcStrategyPositionSizing(bo.entry_low, bo.entry_high, bo.stop_loss, riskCapPct) : null;
  const fmtPosCap = (pct: number) =>
    pct > 25 ? `~${pct.toFixed(1)}% (ograničiti na ≤20–25% portfolija)` : `~${pct.toFixed(1)}% kapitala`;

  const strategiesSummary =
    pb && bo && pbSizing && boSizing
      ? `- ${pb.label} [${pb.status}]: Zona $${fmt(pb.entry_low)}–$${fmt(pb.entry_high)} | Stop $${fmt(pb.stop_loss)} (SL distanca ${pbSizing.stopDistancePct.toFixed(2)}% od sredine zone) | Pozicija (${riskCapPct.toFixed(1)}% rizika): ${fmtPosCap(pbSizing.positionSizePct)} | Target 1/2: $${fmt(pb.target_1)} / $${fmt(pb.target_2)} | Bruto R:R 1:${pb.risk_reward} (neto 1:${pb.net_risk_reward}) | Uslov: ${pb.condition} | Invalidacija: ${pb.invalidation}
- ${bo.label} [${bo.status}]: Zona $${fmt(bo.entry_low)}–$${fmt(bo.entry_high)} | Stop $${fmt(bo.stop_loss)} (SL distanca ${boSizing.stopDistancePct.toFixed(2)}% od sredine zone) | Pozicija (${riskCapPct.toFixed(1)}% rizika): ${fmtPosCap(boSizing.positionSizePct)} | Target 1/2: $${fmt(bo.target_1)} / $${fmt(bo.target_2)} | Bruto R:R 1:${bo.risk_reward} (neto 1:${bo.net_risk_reward}) | Uslov: ${bo.condition} (RVOL ≥ 1.25x na dnevnom zatvaranju) | Invalidacija: ${bo.invalidation}`
      : `- Referentna zona ulaza: $${fmt(quantSetup.entry_low)} – $${fmt(quantSetup.entry_high)} | Kvalitet: ${quantSetup.setup_quality || 'N/A'}`;

  const high52 = typeof ind.High_52W === 'number' && ind.High_52W > 0 ? ind.High_52W : null;
  const bbUp = typeof ind.BB_upper === 'number' && ind.BB_upper > 0 ? ind.BB_upper : null;
  const spotAbove52 = high52 !== null && quantSetup.target_1 > high52;
  const boAbove52 = high52 !== null && bo && bo.target_1 > high52;
  const targetAbove52Note =
    spotAbove52 || boAbove52
      ? `- ⚠️ CILJEVI IZNAD 52W MAKSIMUMA ($${fmt(high52)}): ${spotAbove52 ? `Spot Target 1 ($${fmt(quantSetup.target_1)})` : ''}${spotAbove52 && boAbove52 ? ' i ' : ''}${boAbove52 ? `Breakout Target 1 ($${fmt(bo!.target_1)})` : ''} zahtevaju probijanje u novu rekordnu zonu iznad 52W vrha (naglasi to u sekciji 3, i objasni da se Spot ciljevi računaju od trenutne cene a Breakout ciljevi od zone proboja).`
      : '';

  const majorResZoneParts: string[] = [];
  if (bbUp !== null) majorResZoneParts.push(`BB gornja $${fmt(bbUp)}`);
  if (high52 !== null) majorResZoneParts.push(`52W vrh $${fmt(high52)}`);
  const majorResLine =
    majorResZoneParts.length > 0
      ? ` | Glavna zona otpora: ${majorResZoneParts.join(' / ')}${marketStructure?.resistance_levels?.length ? ` (svi nivoi otpora: ${marketStructure.resistance_levels.map((v) => `$${fmt(v)}`).join(', ')})` : ''}`
      : '';

  const secRev = secFundamentals?.ttm_revenue ?? secFundamentals?.revenue;
  const secEbit = secFundamentals?.ttm_operating_income ?? secFundamentals?.operating_income;
  const secNet = secFundamentals?.ttm_net_income ?? secFundamentals?.net_income;
  const secOcf = secFundamentals?.operating_cash_flow;
  const secCapex = secFundamentals?.capex;
  const secFcf = secFundamentals?.ttm_free_cash_flow ?? secFundamentals?.free_cash_flow;
  const secQ = secFundamentals?.latest_quarter;

  let leverageContextNote = '';
  if (secFundamentals && typeof secFundamentals.net_debt === 'number') {
    const netDebtVal = secFundamentals.net_debt;
    const totDebt = secFundamentals.total_debt;
    const cashVal = secFundamentals.cash_and_equivalents;
    const cashCoverPct =
      typeof cashVal === 'number' && typeof totDebt === 'number' && totDebt > 0
        ? Math.round((cashVal / totDebt) * 100)
        : null;
    const ocfRatio = typeof secOcf === 'number' && secOcf > 0 ? netDebtVal / secOcf : null;
    const fcfRatio = typeof secFcf === 'number' && secFcf > 0 ? netDebtVal / secFcf : null;
    if (netDebtVal <= 0) {
      leverageContextNote = '\n- Kontekst zaduženosti: Neto gotovinska pozicija (gotovina > duga) — bilans stanja je izuzetno zdrav i likvidan; ne predstavljati dug kao pritisak.';
    } else if (fcfRatio !== null && fcfRatio < 1.0) {
      leverageContextNote = `\n- Kontekst zaduženosti: Nizak neto leveridž — neto dug (${fmtSecCompact(netDebtVal)}) iznosi samo ${fcfRatio.toFixed(2)}× godišnjeg FCF-a (${fmtSecCompact(secFcf)})${ocfRatio !== null ? ` i ${ocfRatio.toFixed(2)}× Operating CF-a (${fmtSecCompact(secOcf)})` : ''}${cashCoverPct !== null ? `, dok gotovina pokriva ~${cashCoverPct}% ukupnog duga` : ''}. Bilans je zdrav i likvidan; ne opisivati ga kao pritisak na kapitalnu strukturu.`;
    } else if (ocfRatio !== null && ocfRatio < 1.5) {
      leverageContextNote = `\n- Kontekst zaduženosti: Zdrav bilans u odnosu na novčani tok — neto dug (${fmtSecCompact(netDebtVal)}) iznosi ${ocfRatio.toFixed(2)}× godišnjeg Operating CF-a (${fmtSecCompact(secOcf)}, < 1.5× prag)${cashCoverPct !== null ? `, gotovina pokriva ~${cashCoverPct}% duga` : ''}. Čak i ako CapEx privremeno smanjuje FCF, bilans ostaje zdrav i likvidan (ne nazivati ga pritiskom na kapitalnu strukturu).`;
    } else if (cashCoverPct !== null) {
      leverageContextNote = `\n- Kontekst zaduženosti: Gotovina pokriva ~${cashCoverPct}% ukupnog duga (${fmtSecCompact(totDebt)})${ocfRatio !== null ? ` (${ocfRatio.toFixed(2)}× Operating CF)` : ''}.`;
    }
  }
  const marginCapexNote = secFundamentals
    ? `\n- Kontekst valuacije: Multiplikatore (P/S=${secFundamentals.price_to_sales ?? 'N/A'}x, EV/EBIT=${secFundamentals.ev_to_ebit ?? 'N/A'}x) uvek tumači kroz profitabilnost (EBIT marža ${secFundamentals.operating_margin_pct ?? 'N/A'}%) i investicioni CapEx ciklus (${fmtSecCompact(secCapex)}) i jasno razdvoj kratkoročni tehnički sentiment od dugoročnog fundamentalnog kvaliteta.`
    : '';

  const secSectionText = secFundamentals
    ? `**Zvanični SEC EDGAR Fundamenti (${secFundamentals.entity_name} · Baza: ${secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing'} · poslednja prijava ${secFundamentals.latest_form || 'N/A'} od ${secFundamentals.as_of_filing_date || 'N/A'}):**
- Prihod (${secFundamentals.valuation_basis || 'FILING'}): ${fmtSecCompact(secRev)} | Operativni profit (EBIT): ${fmtSecCompact(secEbit)} (marža ${secFundamentals.operating_margin_pct ?? 'N/A'}%) | Neto dobit: ${fmtSecCompact(secNet)} | EPS (diluted): ${secFundamentals.eps_diluted ?? 'N/A'}
- Cash: ${fmtSecCompact(secFundamentals.cash_and_equivalents)} | Ukupan dug: ${fmtSecCompact(secFundamentals.total_debt)} | Neto dug: ${fmtSecCompact(secFundamentals.net_debt)}
- Operativni CF: ${fmtSecCompact(secOcf)} | CapEx: ${fmtSecCompact(secCapex)} | Free Cash Flow (FCF): ${fmtSecCompact(secFcf)}
${secQ ? `- Poslednji samostalni kvartal (${secQ.form} kraj ${secQ.fiscal_period_end}): Prihod=${fmtSecCompact(secQ.revenue)}, EBIT=${fmtSecCompact(secQ.operating_income)} (${secQ.operating_margin_pct ?? 'N/A'}%), Neto dobit=${fmtSecCompact(secQ.net_income)}, FCF=${fmtSecCompact(secQ.free_cash_flow)}` : ''}
${secFundamentals.one_time_gain_anomaly?.detected ? `- ⚠️ ANOMALIJA JEDNOKRATNIH STAVKI (kod): ${secFundamentals.one_time_gain_anomaly.note}` : ''}
${secFundamentals.filing_date_check ? `- Provera datuma SEC prijava (kod): ${secFundamentals.filing_date_check.note}` : ''}
- Valuacija na osnovu cene: P/S=${secFundamentals.price_to_sales ?? 'N/A'}x | EV/EBIT=${secFundamentals.ev_to_ebit ?? 'N/A'}x | FCF Yield=${secFundamentals.fcf_yield_pct ?? 'N/A'}%${secFundamentals.fcf_yield_formula ? ` (Formula: ${secFundamentals.fcf_yield_formula})` : ''}${leverageContextNote}${marginCapexNote}
- Poslednje SEC prijave: ${secFundamentals.recent_filings.slice(0, 4).map((f) => `${f.form} (${f.filing_date})`).join(', ') || 'N/A'}`
    : '**SEC EDGAR Fundamenti:** Nije primenljivo ili nedostupno za ovaj instrument (bez izmišljanja fundamentalnih brojki).';

  const forecastSectionText = (() => {
    if (!forecastEngine) {
      return '**Statistički Forecast Engine v1:** Nije izračunat.';
    }
    if (forecastEngine.status === 'INSUFFICIENT_HISTORY') {
      return `**Statistički Forecast Engine v1:** Status=**INSUFFICIENT_HISTORY** (${forecastEngine.observations_count} opažanja < ${forecastEngine.min_experimental_observations} minimuma). ${forecastEngine.note} STROGO ZABRANJENO izmišljati statističku prognozu cene.`;
    }
    if (forecastEngine.status === 'NOT_APPLICABLE') {
      return `**Statistički Forecast Engine v1:** ${forecastEngine.note}`;
    }
    const modelScoreStr = forecastEngine.model_scores
      .map((m) => `${m.label}: MAPE=${m.avg_mape_pct}% (RMSE=${m.avg_rmse_pct}%)`)
      .join(' | ');
    const rows = forecastEngine.horizons
      .map(
        (h) =>
          `  - **${h.horizon_days} ${h.calendar_unit}:** Očekivana cena **$${fmt(h.expected_price)}** (${h.expected_change_pct >= 0 ? '+' : ''}${h.expected_change_pct}%) | Empirijski 80% opseg (P10–P90): **$${fmt(h.interval_low)} – $${fmt(h.interval_high)}** (${h.interval_pct_low >= 0 ? '+' : ''}${h.interval_pct_low}% do ${h.interval_pct_high >= 0 ? '+' : ''}${h.interval_pct_high}%) | Istorijska greška: MAPE=${h.historical_mape_pct}%, MAE=$${fmt(h.historical_mae)} | Izmerena pokrivenost 80% intervala: ${h.empirical_coverage_pct !== null ? `${h.empirical_coverage_pct}%` : 'N/A'} (n=${h.sample_count})`
      )
      .join('\n');
    return `**Statistički Forecast Engine v1 (TypeScript · Rolling Evaluacija · Kalendar: ${forecastEngine.calendar_label}):**
- Status: **${forecastEngine.status}** (${forecastEngine.observations_count} dnevnih opažanja) | Izabrani model (najmanji rolling MAPE): **${forecastEngine.model_label}**
- Poređenje modela (out-of-sample): ${modelScoreStr}
${rows}
- Napomena: ${forecastEngine.note} (Statistička prognoza je ODVOJENA od Swing Target 1 / Stop-Loss nivoa!)`;
  })();

  const rvolAdjustedNote = ind.RVOL_intraday_adjusted === 1 ? ' (intraday normalizovan za protekli deo sesije)' : '';

  const systemMsg =
    'Ti si iskusan institucionalni swing analitičar sa 20 godina iskustva koji piše izveštaj kolegi traderu. Piši isključivo na književnom srpskom jeziku (ekavica) koristeći standardnu berzansku terminologiju (akcije, podrška, otpor, ciljna cena, obim prometa; izbegavaj nepostojeće reči poput „delice“ ili „cilat“). Strogo razdvajaj ČINJENICE (izmereni indikatori, SEC EDGAR brojevi, tačni naslovi vesti sa datumom) od INTERPRETACIJE. NIKAD ne izmišljaj fundamentalne podatke (marže, P/E, forward procene, izjave) kojih nema u prosleđenim SEC ili news podacima, NIKAD ne mešaj $ i % jedinice, NIKAD ne piši da je Stop-Loss iznad nekog SMA ako je brojčano ispod njega, i nikad ne predstavljaj zatvorenu cenu od petka kao aktivnu sesiju ako je status sesije CLOSED. POŠTUJ TAČNE PRAGOVE OSCILATORA: RSI < 30 (oversold), Stoch < 20 (oversold), Williams %R < -80 (oversold) — vrednosti u neutralnom opsegu (RSI 30–70, Stoch 20–80, W%R -80 do -20) NIKAD ne nazivaj oversold/overbought! ZABRANJENO je izmišljati nekalibrisane procente verovatnoće za Swing Plan (za Swing Target 1/2 verovatnoća je „Nije procenjena“). Za statističku prognozu cene (3D/7D/14D) koristi ISKLJUČIVO prosleđene brojeve iz TypeScript Forecast Engine v1 (očekivana cena, 80% empirijski opseg P10–P90, izabrani model, istorijski MAPE i pokrivenost — ili INSUFFICIENT_HISTORY ako nema dovoljno podataka) i drži ih strogo odvojeno od Swing Target 1/2 nivoa. Pravila invalidacije moraju biti strogo jednosmerna (invalidacija LONG pozicije znači izlaz iz LONG-a, nikad otvaranje SHORT-a, i obrnuto).';

  const tvConsensusText = (() => {
    if (!tradingviewConsensus) return '';
    const parts = [
      `Technicals=${formatTradingViewLabel(tradingviewConsensus.technicals_label)} (skor ${tradingviewConsensus.technicals_score}; MA=${formatTradingViewLabel(tradingviewConsensus.ma_label)}, Oscilatori=${formatTradingViewLabel(tradingviewConsensus.oscillators_label)})`,
    ];
    if (tradingviewConsensus.analyst_rating_label && tradingviewConsensus.analyst_total) {
      const c = tradingviewConsensus.analyst_counts;
      const dist = c
        ? ` [Strong Buy ${c.strong_buy}, Buy ${c.buy}, Hold ${c.hold}, Underperform ${c.underperform}, Sell ${c.sell}]`
        : '';
      parts.push(
        `Wall Street Analyst Rating=${formatTradingViewLabel(tradingviewConsensus.analyst_rating_label)} (ocena=${tradingviewConsensus.analyst_rating_mark ?? 'N/A'}/5.0 gde je 1=Strong Buy a 5=Strong Sell, ${tradingviewConsensus.analyst_total} analitičara${dist})`
      );
    }
    if (tradingviewConsensus.price_target_avg) {
      const up =
        typeof tradingviewConsensus.price_target_upside_pct === 'number'
          ? ` (${tradingviewConsensus.price_target_upside_pct >= 0 ? '+' : ''}${tradingviewConsensus.price_target_upside_pct}% vs trenutna cena)`
          : '';
      parts.push(
        `1Y Price Target Prosek=$${fmt(tradingviewConsensus.price_target_avg)}${up} | Raspon=$${fmt(tradingviewConsensus.price_target_low)}–$${fmt(tradingviewConsensus.price_target_high)} (Medijana $${fmt(tradingviewConsensus.price_target_median)})`
      );
    }
    return `\n**TradingView Scanner & Wall Street Konsenzus (${tradingviewConsensus.symbol}):**\n- ${parts.join('\n- ')}\n- Napomena: 1Y ciljevi analitičara su dugoročna institucionalna procena (sekcija 2) i NE zamenjuju 3–14D Swing Target 1/2 nivoe (sekcija 3).`;
  })();

  const userMsg = `Napiši detaljan finansijski izveštaj za sledeći instrument:

**Instrument:** ${instrumentName} (${ticker}) — ${typeLabel}
**Datum generisanja:** ${today}
**Referentna cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: pDec, maximumFractionDigits: pDec })} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)
${dataQuality ? `**Validacija podataka (Data Quality Gate):** Status=${dataQuality.status} | As-Of=${dataQuality.as_of_label} | Sesija=${dataQuality.session} | Izvor=${dataQuality.source} (${dataQuality.adjustment}) | Istorija=${dataQuality.bars_count} dnevnih sveća${dataQuality.stale_market_note ? ` | NAPOMENA: ${dataQuality.stale_market_note}` : ''}` : ''}
**Trend cene (posledn. 10 perioda):** ${JSON.stringify(series.map((v) => Number(v.toFixed(pDec))))}

**Tehnički indikatori (Technical Engine v2):**
- Trend Režim: ${regime.trend_regime} (ADX_14: ${regime.adx14 ?? ind.ADX_14 ?? 'N/A'}, +DI: ${regime.plus_di ?? ind.Plus_DI_14 ?? 'N/A'}, -DI: ${regime.minus_di ?? ind.Minus_DI_14 ?? 'N/A'})
- SMA_20 / SMA_50 / SMA_200: ${fmt(ind.SMA_20)} / ${fmt(ind.SMA_50)} / ${fmt(ind.SMA_200)}
- Nagibi (Slopes) & Udaljenost: SMA_50 slope=${regime.sma50_slope_pct ?? ind.SMA_50_slope_pct ?? 'N/A'}% | SMA_200 slope=${regime.sma200_slope_pct ?? ind.SMA_200_slope_pct ?? 'N/A'}% | Dist od SMA_200=${regime.dist_sma200_pct ?? ind.Dist_SMA200_pct ?? 'N/A'}%
- 52W High / Low: ${fmt(ind.High_52W)} / ${fmt(ind.Low_52W)} (pozicija u opsegu: ${ind.Pos_52W_pct ?? 'N/A'}%)
- Dnevni promet: ${latestDollarVol ? formatCompactUsd(latestDollarVol) : 'N/A'} | RVOL (20D prosek${rvolAdjustedNote}): ${regime.rvol ?? 'N/A'}x | OBV (10D, ±12% prag): ${regime.obv_trend}
- ATR_14: ${fmt(ind.ATR_14)} (${typeof ind.ATR_pct === 'number' ? ind.ATR_pct.toFixed(2) : 'N/A'}%) | RSI_14: ${rsiVal !== null ? `${rsiVal.toFixed(1)} (${rsiNote})` : 'N/A'} (5D promena RSI: ${regime.rsi_change_5d ?? ind.RSI_5d_change ?? 'N/A'})
- MACD: ${fmt(ind.MACD)} | Signal: ${fmt(ind.MACD_signal)} | Histogram: ${fmt(ind.MACD_histogram)} (3D smer: ${regime.macd_hist_direction || 'UNKNOWN'})
- Divergencija (RSI, 25D pivot): ${regime.divergence || 'NONE'} | Momentum potvrda: ${regime.momentum_confirmation || 'PARTIAL'}
- Bollinger: Gornja ${fmt(ind.BB_upper)} | Srednja ${fmt(ind.BB_middle)} | Donja ${fmt(ind.BB_lower)}
- Stochastic K/D: ${stochVal !== null ? stochVal.toFixed(1) : 'N/A'} / ${stochDVal !== null ? stochDVal.toFixed(1) : 'N/A'} (${stochZone}) | Williams %R: ${willVal !== null ? willVal.toFixed(1) : 'N/A'} (${willZone})
${relativeStrength ? `- Relativna snaga & Rizik vs ${relativeStrength.benchmark}: 5D spread=${relativeStrength.spread_5d ?? 'N/A'}%, 20D/30D=${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status}), 60D spread=${relativeStrength.spread_60d ?? 'N/A'}%, 1Y Beta=${relativeStrength.beta_1y ?? 'N/A'}, 1Y Realizovana Vol=${relativeStrength.realized_vol_1y_pct ?? 'N/A'}%, 1Y Max Drawdown=${relativeStrength.max_drawdown_1y_pct ?? 'N/A'}%` : ''}
${macroContext ? `- Makro kontekst (DXY & US 10Y Prinos — korelacija, ne direktna uzročnost): ${macroContext.summary}` : ''}
${l2Zones ? `- L2 Dubina: ${l2Zones.summary}` : ''}
${futures ? `- Binance Futures: Funding ${futures.funding_rate_pct}%, OI=${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})` : ''}

**Struktura tržišta & Referentni kvantitativni oslonci:**
- Odluka modela (razdvojeno): Market Outlook=${String(quantAnchor.market_outlook || quantAnchor.stance || 'NEUTRAL')} | Trade Action=${String(quantAnchor.trade_action || quantAnchor.recommendation || 'HOLD')} | Setup Status=${String(quantAnchor.setup_status || 'CONDITIONAL')} | Rizik=${String(quantAnchor.risk_level || 'MEDIUM')}
${marketStructure ? `- Struktura podrške/otpora (pivoti): Najbliža podrška=$${fmt(marketStructure.nearest_support)} (-${marketStructure.dist_to_support_pct}%, ${marketStructure.dist_to_support_atr}×ATR) | Najbliži otpor (kratkoročni pivot)=$${fmt(marketStructure.nearest_resistance)} (+${marketStructure.dist_to_resistance_pct}%, ${marketStructure.dist_to_resistance_atr}×ATR)${majorResLine} | Proboj potvrđen=${marketStructure.breakout_confirmed ? 'DA' : 'NE'}${marketStructure.entry_caution ? ` | ⚠️ ENTRY_CAUTION: ${marketStructure.entry_caution_reason}` : ''}` : `- 20D Podrška / Otpor: $${fmt(quantSetup.support_level)} / $${fmt(quantSetup.resistance_level)}${majorResLine}`}
- Indikativni Spot Setup (sa trenutne cene $${fmt(price)}): Stop-Loss (1.5×ATR)=$${fmt(quantSetup.stop_loss)} (${stopDistPct.toFixed(1)}% udaljeno) | Target 1 / Target 2: $${fmt(quantSetup.target_1)} / $${fmt(quantSetup.target_2)}${quantSetup.soft_invalidation ? ` | Meka invalidacija (MA/struktura): $${fmt(quantSetup.soft_invalidation)}` : ''}
- Indikativni Bruto R:R sa trenutne cene: 1:${quantSetup.risk_reward} | Neto R:R (sa slippage-om): 1:${quantSetup.net_risk_reward ?? quantSetup.risk_reward} | R:R sa ivica referentne zone ulaza: 1:${quantSetup.rr_entry_low ?? quantSetup.risk_reward} (donja ivica $${fmt(quantSetup.entry_low)}) – 1:${quantSetup.rr_entry_high ?? quantSetup.risk_reward} (gornja ivica $${fmt(quantSetup.entry_high)})
- Razdvojene strategije ulaza (NE mešaj njihove nivoe!):
${strategiesSummary}
${stopVsSmaLine ? `- ${stopVsSmaLine}` : ''}
${quantSetup.structural_blocker ? `- ⚠️ STRUKTURNA PREPREKA PRE TARGET 1: ${quantSetup.structural_blocker_label} ($${fmt(quantSetup.structural_blocker)}) leži između trenutne cene ($${fmt(price)}) i ATR Target 1 ($${fmt(quantSetup.target_1)}) — realni R:R do prvog zida je samo 1:${quantSetup.structural_rr} (tek proboj tog nivoa otvara Target 1 uz R:R 1:${quantSetup.risk_reward})!` : ''}
${targetAbove52Note}
- Pravilo veličine pozicije: Maksimalni rizik kapitala po trejdu ${riskCapPct.toFixed(1)}% (gubitak na Stop-Lossu) → uz Spot Stop-Loss (${stopDistPct.toFixed(1)}%), nominalna veličina pozicije iznosi ~${impliedPosSizePct.toFixed(1)}% kapitala${recommendedCapNote}${pbSizing && boSizing ? ` | Strategija A (${pbSizing.stopDistancePct.toFixed(2)}% SL) → ${fmtPosCap(pbSizing.positionSizePct)} | Strategija B (${boSizing.stopDistancePct.toFixed(2)}% SL) → ${fmtPosCap(boSizing.positionSizePct)}` : ''}.
- Horizont & Verovatnoća (Swing Plan): ${quantSetup.horizon || '3–14 trgovačkih dana'} | Verovatnoća swing cilja: NIJE PROCENJENA (konfluencija indikatora bez istorijske kalibracije ciljeva).

${forecastSectionText}

${secSectionText}${tvConsensusText}

**Sentiment vesti:** ${newsResult.sentiment_category || 'NEUTRAL'}${newsResult.earnings_alert ? ` (EARNINGS / KATALIZATOR U VESTIMA: ${newsResult.earnings_headline || 'detektovan'})` : ''}
**Relevantne vesti (jedini dozvoljeni izvor vesti — klasifikovano po događaju):** ${JSON.stringify(heads)}
**Polymarket:** ${polyResult}

${getAssetClassPromptGuidelines(resolvedAssetType, ticker, resolvedAssetId)}

Struktura izveštaja (koristi tačno ovu 0–5 numeraciju i Markdown naslove; na kraju sekcija 1–3 dodaj po jednu zaključnu rečenicu u **bold** formatu BEZ ikakvog meta-naslova tipa "Boldovani rezime" ili "Rezime sekcije:"):
0. **Izvršni rezime** (3–4 rečenice na vrhu — obavezno navedi tačno vreme/sesiju cene (${dataQuality?.as_of_label || today}, ${dataQuality?.session || 'REGULAR'}), Market Outlook + Trade Action + Setup Status, Indikativni Spot R:R i šta trader konkretno čeka)
1. **Tehnička analiza i Režim trenda (200D)** — prikaži ključne vrednosti (uključujući ADX/±DI, nagibe SMA-50 i SMA-200, 5D RSI promenu, 3D MACD histogram i 25D pivot divergenciju) i protumači odnos (RSI 30–40, Stoch 20–80 i W%R -80..-20 NIKADA ne nazivaj oversold; za Stop-Loss koristi tačan odnos prema SMA_20/50/200; razdvoj najbliži kratkoročni pivot od glavne zone otpora na BB gornjoj / 52W vrhu).
2. **Fundamentalni kontekst, Likvidnost i Benchmark** — za vesti jasno razdvoj **Činjenice** (izvor + starost + tip događaja) od **Interpretacije**; koristi isključivo SEC EDGAR brojeve (razdvoji TTM od poslednjeg kvartala, navedi formulu za FCF Yield, tumači P/S i EV/EBIT kroz EBIT maržu i CapEx, i uporedi neto dug sa Operating CF i FCF) i dostavljene naslove bez izmišljanja forward procena; jasno odvoj kratkoročni tehnički sentiment od dugoročnog fundamentalnog kvaliteta; makro pominji isključivo kao korelaciju; analiziraj 5D/20D(30D)/60D relativnu snagu, 1Y Betu, realizovanu volatilnost, Max Drawdown, 20D RVOL i OBV (10D, ±12%).
3. **Swing Plan, Scenariji & Statistička prognoza (${quantSetup.horizon || '3–14 trgovačkih dana'})** — prikaži Target 1/2, Horizont i Verovatnoću swing cilja (**Nije procenjena**); jasno odvoj **Strategiju A (Pullback)** i **Strategiju B (Breakout)** sa njihovim nezavisnim zonama ulaza, Stop-Loss-om, zasebno izračunatom SL distancom % i veličinom pozicije %, Target-ima, R:R, napomenom za uslov RVOL ≥ 1.25x na dnevnom zatvaranju, i jednosmernom invalidacijom (invalidacija LONG-a = izlaz, nikad otvaranje SHORT-a). Ako Target 1 prelazi 52W maksimum, jasno istakni da traži proboj na novi godišnji rekord i objasni zašto se Spot i Breakout ciljevi razlikuju. Zatim u posebnom pododeljku/tabeli **Statistička prognoza (Forecast Engine v1)** prikaži tačne 3D / 7D / 14D projekcije iz Forecast Engine-a (očekivana cena, % promena, 80% empirijski opseg P10–P90, izabrani model, istorijska MAPE/MAE greška, pokrivenost 80% intervala i kalendar — ili **INSUFFICIENT_HISTORY** ako nema dovoljno istorije), uz naglasak da je to statistički opseg nezavisan od Swing Target nivoa.
4. **Preporuka i nivo rizika** — Market Outlook (${String(quantAnchor.market_outlook || quantAnchor.stance)}), Trade Action (${String(quantAnchor.trade_action || quantAnchor.recommendation)}), Setup Status (${String(quantAnchor.setup_status || 'CONDITIONAL')}), nivo rizika (${String(quantAnchor.risk_level)}) i jasno navedi **maksimalni rizik kapitala (${riskCapPct.toFixed(1)}%)** te **zasebne veličine pozicija** za Spot (~${impliedPosSizePct.toFixed(1)}%${impliedPosSizePct > 25 ? ' → limit ≤20–25%' : ''})${pbSizing && boSizing ? `, Strategiju A (${fmtPosCap(pbSizing.positionSizePct)}) i Strategiju B (${fmtPosCap(boSizing.positionSizePct)})` : ''} — bez mešanja $ i %.
5. **Konačni zaključak** (obavezno na kraju) — 3–4 rečenice koje povezuju sve sekcije u jedinstvenu priču.

Stil: piši kao iskusan analitičar koji objašnjava kolegi traderu — ne samo brojke, već šta one znače u praksi i kako se uklapaju u širu sliku.

Navedi konkretne cene, procente i nivoe podrške/otpora.`;

  return { systemMsg, userMsg };
}

export function isCompleteReport(text: string): boolean {
  const t = text.trim();
  if (t.length < 1200) return false;
  const hasS3 = /(?:^|\n)\s*#{0,4}\s*3\.\s+/m.test(t);
  const hasS4 = /(?:^|\n)\s*#{0,4}\s*4\.\s+/m.test(t);
  const hasS5 = /(?:^|\n)\s*#{0,4}\s*5\.\s+|Konačni zaključak/im.test(t);
  return hasS3 && hasS4 && hasS5;
}

export function buildReportNarrativeEnrichmentMessages(params: {
  instrumentName: string;
  ticker: string;
  assetType: string;
  today: string;
  price: number;
  change: number;
  trendRegime: string;
  marketOutlook: string;
  tradeAction: string;
  setupStatus: string;
  riskReward: number;
  heads: string[];
  newsSentimentCategory: string;
  secFundamentals?: SecEdgarFundamentals | null;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const {
    instrumentName,
    ticker,
    assetType,
    today,
    price,
    change,
    trendRegime,
    marketOutlook,
    tradeAction,
    setupStatus,
    riskReward,
    heads,
    newsSentimentCategory,
    secFundamentals,
  } = params;

  const secRev = secFundamentals?.ttm_revenue ?? secFundamentals?.revenue;
  const secEbit = secFundamentals?.ttm_operating_income ?? secFundamentals?.operating_income;
  const secNet = secFundamentals?.ttm_net_income ?? secFundamentals?.net_income;

  const systemMsg = `Ti si precizan kvantni analitičar. Današnji datum: ${today}.
Piši ISKLJUČIVO na književnom srpskom jeziku (ekavica — nikad ijekavica poput „cijena“, „dionica“, „prosječna“, „udjelom“, „promjena“).
Sve brojke, tehnički nivoi, R:R i odluka (${marketOutlook} / ${tradeAction} / ${setupStatus}) već su zaključani u kodu — NE menjaj ih i NE računaj nove.
Pravila:
1. Ne izmišljaj datume niti upozoravaj na "buduće" datume SEC prijava — datumi su već verifikovani u kodu. Ne pominji konkretan broj kvartala (npr. „četvrti kvartal“) ako nije izričito naveden u naslovu ili u SEC 10-Q periodu (${secFundamentals?.latest_quarter ? `poslednji 10-Q kraj ${secFundamentals.latest_quarter.fiscal_period_end}` : 'poslednji objavljeni kvartalni izveštaj'}).
2. Isplata ili najava dividende NIJE izvor gap rizika. Vesti starije od 2 nedelje nisu kratkoročni gap katalizator (navedi ih samo kao pozadinski kontekst).
3. Sve decimalne brojeve i procente piši sa tačkom (npr. $476.88, +3.99%, 1:0.41), u istom formatu kao tabele izveštaja.
4. Vrati ISKLJUČIVO čisti JSON bez markdown ograda sa sledećim poljima:
{
  "daily_driver_summary": "1–2 rečenice koje objašnjavaju glavni aktuelni pokretač iz dostavljenih vesti i dnevnog kretanja cene.",
  "anomaly_commentary": "1 rečenica o eventualnoj fundamentalnoj anomaliji (npr. kada je neto dobit veća od EBIT-a usled neposlovnih/investicionih dobitaka — naglasi da to podiže neto dobit iznad čiste operativne zarade) ili prazan string ako nema anomalije.",
  "signal_conflict_synthesis": "1–2 rečenice sinteze zašto je odluka ${marketOutlook}/${tradeAction} kada se tehnički i fundamentalni/news signali razilaze.",
  "key_news_catalysts": [
    {"headline_topic": "Kratka tema vesti", "impact": "BULLISH|BEARISH|NEUTRAL", "why_it_matters": "Jedna rečenica zašto je bitno za ${ticker}."}
  ]
}`;

  const secLine = secFundamentals
    ? `SEC EDGAR (${secFundamentals.valuation_period_label || secFundamentals.latest_form || 'filing'}): Prihod=${fmtSecCompact(secRev)}, EBIT=${fmtSecCompact(secEbit)}, Neto dobit=${fmtSecCompact(secNet)}${secFundamentals.one_time_gain_anomaly?.detected ? ` | ANOMALIJA: ${secFundamentals.one_time_gain_anomaly.note}` : ''}`
    : 'SEC EDGAR: N/A';

  const userMsg = `Instrument: ${instrumentName} (${ticker}, ${assetType})
Cena: $${price.toFixed(price < 1.5 ? 4 : 2)} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)
Zaključana odluka koda: Režim=${trendRegime} | Market Outlook=${marketOutlook} | Trade Action=${tradeAction} | Setup Status=${setupStatus} | Spot R:R=1:${riskReward}
${secLine}
Sentiment vesti: ${newsSentimentCategory}
Naslovi: ${JSON.stringify(heads.slice(0, 6))}`;

  return [
    { role: 'system', content: systemMsg },
    { role: 'user', content: userMsg },
  ];
}
