import {
  formatCompactUsd,
  type BinanceFuturesMetrics,
  type MacroContextInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type SwingTradeSetup,
} from '../types.ts';

export function getAssetClassPromptGuidelines(assetType: string, ticker: string, assetId: string): string {
  const norm = (assetType || 'crypto').toLowerCase();
  const tUpper = (ticker || '').trim().toUpperCase();
  const idLower = (assetId || '').trim().toLowerCase();
  const isBtc = norm === 'crypto' && (tUpper === 'BTC' || idLower === 'bitcoin' || idLower === 'btc');
  const isSp500 = norm === 'index' && (tUpper === '^GSPC' || tUpper === 'SPX' || idLower === '^gspc');

  if (norm === 'crypto') {
    return `**Specifične smernice za KRIPTO:**
- Obavezno protumači Binance Futures Funding Rate i Open Interest (proceni rizik od long/short squeeze-a; visok pozitivan funding uz rast cene = rizik od long squeeze-a, negativan funding = potencijal za short squeeze — nemoj samo prepisati brojke).
- Iskoristi L2 dubinu knjige naloga (bid/ask zidove) da potvrdiš zone podrške/otpora i upozori na 24/7 vikend volatilnost i šire ATR raspone.
- ${isBtc ? 'Za BTC tumači relativnu snagu u odnosu na šire rizično tržište (S&P 500) i institucionalni tok kapitala.' : 'Za altcoine tumači relativnu snagu u odnosu na BTC (dominacija Bitcoina i rotacija kapitala).'}`;
  }

  if (norm === 'index') {
    return `**Specifične smernice za INDEKSE:**
- Fokusiraj fundamentalnu sekciju na makro okruženje (kamatne stope, inflacija, prinosi obveznica, likvidnost i risk-on/risk-off sentiment), a ne na vesti pojedinačnih kompanija.
- ${isSp500 ? 'Ovo je referentni indeks (S&P 500) — oceni ukupnu širinu i zdravlje tržišta.' : 'Uporedi 30D relativnu snagu u odnosu na S&P 500 kako bi video da li ovaj indeks prednjači ili zaostaje globalno.'}
- Indeksi imaju niži ATR i manji šum od pojedinačnih akcija — probijanje SMA_50 ili SMA_200 tretiraj kao snažan sistemski signal za celo tržište i prilagodi veličinu pozicije.`;
  }

  if (norm === 'commodity' || norm === 'futures') {
    return `**Specifične smernice za ROBE / FUTURES:**
- Poveži kretanje cene sa snagom američkog dolara (DXY), realnim prinosima (posebno za zlato/metale), zalihama, sezonalnošću, OPEC/proizvodnim kvotama i geopolitičkim rizicima iz vesti.
- U sekciji o riziku obavezno naglasi prirodu futures ugovora (ugrađena poluga / leverage, rollover rizik i osetljivost na nagle makro i geopolitičke vesti).`;
  }

  return `**Specifične smernice za AKCIJE:**
- Proveri da li je detektovan earnings izveštaj ili važan korporativni događaj; ako jeste, obavezno upozori na **overnight gap rizik** (gde Stop-Loss može biti preskočen na otvaranju berze) i preporuči manju poziciju.
- Tumači fundamente iz vesti (marže, smernice/guidance, regulativa) zajedno sa 30D relativnom snagom u odnosu na S&P 500 kako bi razdvojio opšti pad/rast tržišta od specifične slabosti/snage same kompanije.`;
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
  regime: { trend_regime: string; rvol: number | null; obv_trend: string };
  baseSetup: SwingTradeSetup;
  quantBase: Record<string, unknown>;
  relativeStrength: RelativeStrengthInfo | null;
  l2Zones: OrderBookZones | null;
  futures: BinanceFuturesMetrics | null;
  newsSentimentData: {
    sentiment_category: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
    headlines: Array<{ age_label?: string; text: string }>;
  };
  polymarketOdds: string;
  macroContext?: MacroContextInfo | null;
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
  } = params;

  const indSummaryParts = [
    `Trend=${regime.trend_regime}`,
    `RSI(14)=${fullIndicators.RSI_14 ?? 'N/A'}`,
    `SMA(20)=${fullIndicators.SMA_20 ?? 'N/A'}`,
    `SMA(50)=${fullIndicators.SMA_50 ?? 'N/A'}`,
    `SMA(200)=${fullIndicators.SMA_200 ?? 'N/A'}`,
    `ATR(14)=${fullIndicators.ATR_14 ?? 'N/A'} (${fullIndicators.ATR_pct ?? 'N/A'}%)`,
    `RVOL=${regime.rvol !== null ? `${regime.rvol}x` : 'N/A'}`,
    `OBV=${regime.obv_trend}`,
    `MACD=${fullIndicators.MACD ?? 'N/A'}`,
  ];
  const newsHeadlinesStr = newsSentimentData.headlines
    .slice(0, 4)
    .map((h) => `[${h.age_label || 'sveže'}] ${h.text.slice(0, 80)}`)
    .join('; ');
  const assetGuidelines = getAssetClassPromptGuidelines(assetType, ticker, assetId);
  const forecastBase = quantBase.forecast as { expected: number; bull: number; bear: number; confidence: number };

  return [
    {
      role: 'system',
      content: `Kvantni swing-trading analitičar (horizont 3-14 dana). DANAŠNJI DATUM: ${trenutniDatum}.
Analiziraš ISKLJUČIVO sredstvo: ${assetName} (${ticker}).
Sintetiši podatke i vrati ISKLJUČIVO čisti JSON bez markdown formata.

VAŽNO: Trenutna cena je TAČNO $${effectivePrice}. 7D Forecast mora biti realna projekcija usklađena sa ATR(14) i tehničkim Target 1 ($${baseSetup.target_1}) / Stop-Loss ($${baseSetup.stop_loss}) nivoima.
Dozvoljeni opseg: expected/bull/bear MORA biti između ${(effectivePrice * 0.7).toFixed(2)} i ${(effectivePrice * 1.5).toFixed(2)}.
Katalizatori moraju biti specifični za ${assetName}.

Struktura JSON odgovora:
{
"news_sentiment": {"score": "BULLISH/BEARISH/NEUTRAL", "headline": "Najvažnija vest o ${assetName} u jednoj rečenici"},
"stance": "${String(quantBase.stance || 'NEUTRAL')}",
"summary": "Kratka swing sinteza za ${assetName}.",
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
Trend(10d): ${JSON.stringify(priceTrend)}
Indikatori (200D): ${indSummaryParts.join(', ')}
52W opseg: $${fullIndicators.Low_52W ?? 'N/A'} – $${fullIndicators.High_52W ?? 'N/A'}
Swing sidro (ATR): Support=$${baseSetup.support_level}, Resistance=$${baseSetup.resistance_level}, Target1=$${baseSetup.target_1}, StopLoss=$${baseSetup.stop_loss}
${relativeStrength ? `Relativna snaga (30D): ${ticker} ${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d}% (${relativeStrength.status})` : ''}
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
  regime: { trend_regime: string; rvol: number | null; obv_trend: string };
  relativeStrength: RelativeStrengthInfo | null;
  l2Zones: OrderBookZones | null;
  futures: BinanceFuturesMetrics | null;
  quantAnchor: Record<string, unknown>;
  quantSetup: SwingTradeSetup;
  quantForecast: { expected: number; bull: number; bear: number; confidence: number };
  latestDollarVol: number | null;
  newsResult: {
    sentiment_category?: string;
    earnings_alert?: boolean;
    earnings_headline?: string;
  };
  heads: string[];
  polyResult: string;
  macroContext?: MacroContextInfo | null;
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
    quantForecast,
    latestDollarVol,
    newsResult,
    heads,
    polyResult,
    macroContext,
  } = params;

  const typeLabelMap: Record<string, string> = {
    stock: 'akcija',
    index: 'indeks',
    commodity: 'roba/futures',
    crypto: 'kriptovaluta',
  };
  const typeLabel = typeLabelMap[assetType] || 'instrument';
  const pDec = price > 0 && price < 1 ? 4 : 2;
  const fmt = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(pDec) : 'N/A');

  const systemMsg =
    'Ti si iskusan institucionalni swing analitičar sa 20 godina iskustva koji piše izveštaj kolegi traderu. Piši isključivo na književnom srpskom jeziku (ekavica) koristeći standardnu berzansku terminologiju (akcije, podrška, otpor, ciljna cena, obim prometa; izbegavaj nepostojeće reči poput „delice“ ili „cilat“). Tumači šta brojke znače u praksi i kako se uklapaju u širu sliku; izbegavaj sirova nabrajanja bez tumačenja, izbegavaj kontradikcije između režima i oscilatora, i uvek jasno upozori ako je odnos rizika i prinosa (R:R) sa trenutne cene marginalan (manji od 1:2.0). Nikada ne procenjuj R:R odnose odokativno — koristi isključivo egzaktne vrednosti iz referentnih kvantitativnih oslonaca i precizno naglasi koji deo zone ulaza ispunjava kriterijum 1:2.0.';

  const userMsg = `Napiši detaljan finansijski izveštaj za sledeći instrument:

**Instrument:** ${instrumentName} (${ticker}) — ${typeLabel}
**Datum analize:** ${today}
**Trenutna cena:** $${price.toLocaleString('en-US', { minimumFractionDigits: pDec, maximumFractionDigits: pDec })}
**Promena (24h/dan):** ${change >= 0 ? '+' : ''}${change.toFixed(2)}%
**Trend cene (posledn. 10 perioda):** ${JSON.stringify(series.map((v) => Number(v.toFixed(pDec))))}

**Tehnički indikatori (200D):**
- Trend Režim: ${regime.trend_regime}
- SMA_20 / SMA_50 / SMA_200: ${fmt(ind.SMA_20)} / ${fmt(ind.SMA_50)} / ${fmt(ind.SMA_200)}
- 52W High / Low: ${fmt(ind.High_52W)} / ${fmt(ind.Low_52W)} (pozicija u opsegu: ${ind.Pos_52W_pct ?? 'N/A'}%)
- Dnevni promet: ${latestDollarVol ? formatCompactUsd(latestDollarVol) : 'N/A'} | RVOL: ${regime.rvol ?? 'N/A'}x | OBV (10D): ${regime.obv_trend}
- ATR_14: ${fmt(ind.ATR_14)} (${typeof ind.ATR_pct === 'number' ? ind.ATR_pct.toFixed(2) : 'N/A'}%) | RSI_14: ${typeof ind.RSI_14 === 'number' ? ind.RSI_14.toFixed(1) : 'N/A'}
- MACD: ${fmt(ind.MACD)} | Signal: ${fmt(ind.MACD_signal)} | Histogram: ${fmt(ind.MACD_histogram)}
- Bollinger: Gornja ${fmt(ind.BB_upper)} | Srednja ${fmt(ind.BB_middle)} | Donja ${fmt(ind.BB_lower)}
- Stochastic K/D: ${typeof ind.Stochastic_K === 'number' ? ind.Stochastic_K.toFixed(1) : 'N/A'} / ${typeof ind.Stochastic_D === 'number' ? ind.Stochastic_D.toFixed(1) : 'N/A'} | Williams %R: ${typeof ind.Williams_R === 'number' ? ind.Williams_R.toFixed(1) : 'N/A'}
${relativeStrength ? `- Relativna snaga (30D): ${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status})` : ''}
${macroContext ? `- Makro kontekst (DXY & US 10Y Prinos, živo): ${macroContext.summary}` : ''}
${l2Zones ? `- L2 Dubina: ${l2Zones.summary}` : ''}
${futures ? `- Binance Futures: Funding ${futures.funding_rate_pct}%, Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})` : ''}

**Referentni kvantitativni oslonci (za matematičku konzistentnost nivoa):**
- Kvantitativni signal: ${quantAnchor.recommendation} (Stav: ${quantAnchor.stance}, Rizik: ${quantAnchor.risk_level})
- 20D Podrška / Otpor: $${fmt(quantSetup.support_level)} / $${fmt(quantSetup.resistance_level)}
- Referentna zona ulaza: $${fmt(quantSetup.entry_low)} – $${fmt(quantSetup.entry_high)}
- Stop-Loss (1.5×ATR): $${fmt(quantSetup.stop_loss)} | Target 1 / Target 2: $${fmt(quantSetup.target_1)} / $${fmt(quantSetup.target_2)}${quantSetup.soft_invalidation ? ` | Meka invalidacija (MA/struktura): $${fmt(quantSetup.soft_invalidation)}` : ''}
- R:R sa trenutne cene: 1:${quantSetup.risk_reward} | R:R sa ivica referentne zone ulaza: 1:${quantSetup.rr_entry_low ?? quantSetup.risk_reward} (donja ivica $${fmt(quantSetup.entry_low)}) – 1:${quantSetup.rr_entry_high ?? quantSetup.risk_reward} (gornja ivica $${fmt(quantSetup.entry_high)})
- 7D ATR Statistički raspon: $${fmt(quantForecast.bear)} – $${fmt(quantForecast.bull)} (očekivano $${fmt(quantForecast.expected)}, konfluencija indikatora ${quantForecast.confidence}%)

**Sentiment vesti:** ${newsResult.sentiment_category || 'NEUTRAL'}${newsResult.earnings_alert ? ` (EARNINGS / KATALIZATOR U VESTIMA: ${newsResult.earnings_headline || 'detektovan'})` : ''}
**Relevantne vesti:** ${JSON.stringify(heads)}
**Polymarket:** ${polyResult}

${getAssetClassPromptGuidelines(resolvedAssetType, ticker, resolvedAssetId)}

Struktura izveštaja (koristi tačno ovu 0–5 numeraciju i Markdown naslove):
0. **Izvršni rezime** (3–4 rečenice na vrhu — šta se dešava, zašto, i šta trader treba da uradi)
1. **Tehnička analiza i Režim trenda (200D)** — prikaži ključne vrednosti i obavezno dodaj tumačenje odnosa SMA/MACD/Bollinger/RSI/ATR. Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) koji sažima šta svi tehnički indikatori zajedno govore.
2. **Fundamentalni kontekst, Likvidnost i Benchmark** — uključi sažetak tema iz vesti, relativne snage i toka volumena (OBV/RVOL). Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) koji sažima fundamentalnu sliku i da li potvrđuje ili protivreči tehničkoj analizi.
3. **Swing Prognoza (3–14 dana)** — podrška/otpor, zona ulaza (kod HOLD jasno razdvojiti pullback zonu vs breakout ulaz), Target 1/2 (uz napomenu ako 52W High/Low stoji na putu), Stop-Loss, okidač za ulaz, alternativni scenario i invalidacija (ne mešaj Stop-Loss i zonu invalidacije nelogično). Na KRAJU ove sekcije obavezno dodaj **boldovani rezime sekcije** (1–2 rečenice) sa konkretnim nivoima i R:R odnosom.
4. **Preporuka i nivo rizika** — signal (BUY/SELL/HOLD), nivo rizika (LOW/MEDIUM/HIGH) i pravilo veličine pozicije prema ATR volatilnosti (npr. 0.5%–1.0% rizika kapitala kod povišenog ATR / HIGH rizika).
5. **Konačni zaključak** (obavezno na kraju) — 3–4 rečenice koje povezuju sve sekcije u jedinstvenu priču: tehnički + fundamentalni + predikcija → preporuka. Ovo mora biti najjasniji deo izveštaja koji trader čita ako nema vremena za sve ostalo.

Stil: piši kao iskusan analitičar koji objašnjava kolegi traderu — ne samo brojke, već šta one znače u praksi i kako se uklapaju u širu sliku. Izbegavaj sirova nabrajanja bez tumačenja.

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
