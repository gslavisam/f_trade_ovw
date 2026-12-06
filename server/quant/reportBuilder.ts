import {
  formatCompactUsd,
  type BinanceFuturesMetrics,
  type MacroContextInfo,
  type OrderBookZones,
  type RelativeStrengthInfo,
  type RssHeadlineItem,
  type SwingTradeSetup,
} from '../types.ts';
import { buildQuantitativeAnalysis } from './calculator.ts';

export function buildQuantitativeReport(params: {
  instrumentName: string;
  ticker: string;
  assetType: string;
  price: number;
  change: number;
  series: number[];
  ind: Record<string, number | null>;
  trendRegime: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  rvol: number | null;
  obvTrend: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  relativeStrength: RelativeStrengthInfo | null;
  futures: BinanceFuturesMetrics | null;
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
    orderBookZones,
    l2Summary,
    news,
    poly,
    macroContext,
  } = params;
  const now = new Date();
  const today = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}.`;

  const pDec = price > 0 && price < 1 ? 4 : 2;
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
    fullIndicators: ind,
    trendRegime,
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
  });

  const setup = quant.trade_setup as SwingTradeSetup;
  const forecast = quant.forecast as { expected: number; bull: number; bear: number; confidence: number };
  const recommendation = String(quant.recommendation || 'HOLD');
  const stance = String(quant.stance || 'NEUTRAL');
  const riskLevel = String(quant.risk_level || 'MEDIUM');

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
  const low52 = typeof ind.Low_52W === 'number' ? ind.Low_52W : null;
  const high52 = typeof ind.High_52W === 'number' ? ind.High_52W : null;
  const pos52 =
    typeof ind.Pos_52W_pct === 'number'
      ? ind.Pos_52W_pct
      : low52 !== null && high52 !== null && high52 > low52
        ? Number((((price - low52) / (high52 - low52)) * 100).toFixed(1))
        : null;
  const latestDollarVol = typeof ind.Latest_Dollar_Vol === 'number' ? ind.Latest_Dollar_Vol : null;

  let structuralDetail = `**${trendRegime}**`;
  if (trendRegime === 'SIDEWAYS' && sma50 !== null && sma200 !== null && price > 0) {
    const dist200Pct = ((price - sma200) / sma200) * 100;
    if (price < sma50 && sma50 > sma200) {
      if (Math.abs(dist200Pct) <= 3.5) {
        structuralDetail = `**SIDEWAYS / KOREKCIJA** (cena je pala ispod SMA_20 i SMA_50 i trenutno testira ključnu SMA_200 podršku na ${fmtDollar(sma200)})`;
      } else if (price < sma200) {
        structuralDetail = `**SIDEWAYS → SLABLJENJE** (cena je probila ispod SMA_50 i SMA_200; potrebna je brza stabilizacija iznad ${fmtDollar(sma200)})`;
      } else {
        structuralDetail = `**SIDEWAYS** (korekcija ispod SMA_20 i SMA_50, i dalje iznad dugoročne SMA_200 na ${fmtDollar(sma200)})`;
      }
    } else if (price > sma50 && sma50 < sma200) {
      structuralDetail = `**SIDEWAYS / OPORAVAK** (kratkoročno iznad SMA_50, otpor dugoročne SMA_200 na ${fmtDollar(sma200)})`;
    }
  } else if (trendRegime === 'UPTREND') {
    structuralDetail = `**UPTREND** (cena se drži iznad SMA_50 i dugoročne strukture)`;
  } else if (trendRegime === 'DOWNTREND') {
    structuralDetail = `**DOWNTREND** (cena ispod ključnih pokretnih proseka; prodavci kontrolišu momentum)`;
  }

  const shortTermLabel =
    sma20 !== null
      ? price >= sma20
        ? 'kratkoročno iznad SMA_20 (aktivna podrška)'
        : 'kratkoročno ispod SMA_20 (kratkoročni otpor)'
      : 'nedovoljno podataka za SMA_20';

  const rsiLabel =
    rsi > 70
      ? 'prekupljeno (>70) — rizik korekcije'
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
    const d200 = ((price - sma200) / sma200) * 100;
    techInsights.push(
      `Cena (${fmtDollar(price)}) se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na SMA_20 i **${d200 >= 0 ? '+' : ''}${d200.toFixed(1)}%** u odnosu na dugoročnu SMA_200 (${fmtDollar(sma200)}).`
    );
  } else if (sma20 !== null && price > 0) {
    const d20 = ((price - sma20) / sma20) * 100;
    techInsights.push(
      `Cena se nalazi **${d20 >= 0 ? '+' : ''}${d20.toFixed(1)}%** u odnosu na 20-dnevni prosek (${fmtDollar(sma20)}).`
    );
  }

  if (macd !== null && macdSig !== null && macdHist !== null) {
    if (macd < 0 && macdHist > 0) {
      techInsights.push(
        `Iako je MACD duboko u negativnoj teritoriji (${fmtPrice(macd)}), pozitivan Histogram (+${fmtPrice(macdHist)}) pokazuje da je došlo do kratkoročnog preseka iznad signalne linije — pritisak pada privremeno popušta, ali još nema potvrde promene trenda.`
      );
    } else if (macd < 0 && macdHist <= 0) {
      techInsights.push(
        `MACD (${fmtPrice(macd)}) je ispod signalne linije uz negativan Histogram (${fmtPrice(macdHist)}), što potvrđuje da medveđi momentum još uvek nije iscrpljen.`
      );
    } else if (macd > 0 && macdHist > 0) {
      techInsights.push(
        `MACD (${fmtPrice(macd)}) i rastući Histogram (+${fmtPrice(macdHist)}) potvrđuju pozitivan srednjoročni zamah.`
      );
    } else {
      techInsights.push(
        `MACD je u pozitivnoj zoni (${fmtPrice(macd)}), ali slabljenje Histograma (${fmtPrice(macdHist)}) upozorava na hlađenje rasta.`
      );
    }
  }

  if (bbLow !== null && bbMid !== null && bbUp !== null && price > 0) {
    const bbPos =
      price <= bbLow
        ? `ispod donjeg Bollinger pojasa (${fmtDollar(bbLow)}), što ukazuje na prenagljen pad`
        : price < bbMid
          ? `u donjoj polovini Bollinger kanala (${fmtDollar(bbLow)} – ${fmtDollar(bbMid)}), bliže zoni podrške`
          : price <= bbUp
            ? `u gornjoj polovini Bollinger kanala (${fmtDollar(bbMid)} – ${fmtDollar(bbUp)})`
            : `iznad gornjeg Bollinger pojasa (${fmtDollar(bbUp)}), što signalizira kratkoročno pregrevanje`;
    let oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stochastic ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u neutralnom rasponu i čekaju jasan impuls za ulaz.`;
    if (rsi < 30 || stochK < 20 || willR <= -85) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su već u zoni preprodanosti, što povećava verovatnoću tehničkog odbitka.`;
    } else if (rsi > 70 || stochK > 80 || willR >= -15) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stoch ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u zoni prekupljenosti — oprez od povlačenja.`;
    } else if (trendRegime === 'UPTREND' && rsi >= 45 && rsi <= 65) {
      oscNote = `Oscilatori (RSI ${fmtOsc(rsi)}, Stochastic ${fmtOsc(stochK)}, W%R ${fmtOsc(willR)}) su u neutralnoj zoni sredine — kratkoročno hlađenje unutar uzlaznog trenda bez ekstrema.`;
    } else if (trendRegime === 'DOWNTREND' || rsi < 42) {
      oscNote = `Oscilatori (Stochastic ${fmtOsc(stochK)}, Williams %R ${fmtOsc(willR)}) ukazuju na slabiji momentum bez potvrđene kapitulacije ili dna.`;
    }
    techInsights.push(`Bollinger pokazuje da je cena ${bbPos}. ${oscNote}`);
  }

  if (atrPct !== null && (atrPct >= 5 || maxDailyMove10d >= 10)) {
    techInsights.push(
      `Izuzetno visok ATR (${fmtOsc(atrPct, 2)}% dnevno${maxDailyMove10d >= 10 ? `, uz maksimalni dnevni skok od ~${maxDailyMove10d.toFixed(0)}% u poslednjih 10 sesija` : ''}) ukazuje na ekstremnu volatilnost koja automatski širi ciljeve i Stop-Loss.`
    );
  }

  const validHeads = (news.headlines || []).filter(
    (h) => h.text && !h.text.startsWith('Nema pronađenih')
  );
  const headsBlock =
    validHeads.length > 0
      ? validHeads
          .slice(0, 6)
          .map((h) => `- ${h.text}${h.age_label ? ` (${h.age_label})` : ''}`)
          .join('\n')
      : '- Nema izdvojenih aktuelnih vesti za ovaj instrument.';

  const headTextAll = validHeads.map((h) => h.text).join(' ').toLowerCase();
  const newsThemes: string[] = [];
  if (/\b(10-q|10-k|delay|delays|delayed|sec|lawsuit|investigation|antitrust)\b/i.test(headTextAll)) {
    newsThemes.push('pravni ili izveštajni rizik (kašnjenje dokumentacije / istrage)');
  }
  if (/\b(warns|rules|regulation|regulatory|fda|usda|tariff|tariffs|ban|restriction)\b/i.test(headTextAll)) {
    newsThemes.push('regulatorni pritisak (nova pravila, tarife ili upozorenja kompanije)');
  }
  if (/\b(earnings|quarterly|guidance|revenue|eps)\b/i.test(headTextAll)) {
    newsThemes.push('post-earnings preispitivanje očekivanja i profitnih marži');
  }
  if (/\b(breaks support|sell-off|selloff|crash|worst week|down \d+%|down almost \d+%|off its all-time high|from (?:its )?peak)\b/i.test(headTextAll)) {
    newsThemes.push('dugoročniji pritisak prodavaca ili zaostatak u odnosu na istorijski maksimum');
  }
  if (/\b(deal|partnership|upgrade|buyback|worth buying|no-brainer buy|recovery)\b/i.test(headTextAll)) {
    newsThemes.push('pojava prvih ocena da pad stvara dugoročniju priliku za kupovinu');
  }

  const contextInsights: string[] = [];
  if (relativeStrength) {
    const absSpread = Math.abs(relativeStrength.spread_pct).toFixed(2);
    if (relativeStrength.status === 'UNDERPERFORM') {
      contextInsights.push(
        `U poslednjih 30 dana ${ticker} zaostaje za ${relativeStrength.benchmark} za **${absSpread} procentnih poena**, što znači da slabost nije samo posledica opšteg tržišta već specifičnog pritiska na ovaj instrument.`
      );
    } else if (relativeStrength.status === 'OUTPERFORM') {
      contextInsights.push(
        `Relativna snaga (+${absSpread}% u odnosu na ${relativeStrength.benchmark}) pokazuje da kupci brane ovaj instrument bolje od ostatka tržišta.`
      );
    } else {
      contextInsights.push(
        `Kretanje u poslednjih 30 dana prati opšti trend benchmarka (${relativeStrength.benchmark}).`
      );
    }
  }
  if (rvol !== null) {
    if (rvol < 1.0 && obvTrend === 'DISTRIBUCIJA') {
      contextInsights.push(
        `Relativni volumen (${rvol.toFixed(2)}x) je ispod 20-dnevnog proseka — pad se odvija bez panične kapitulacije, ali 10D OBV ostaje u distribuciji (neto odliv kapitala).`
      );
    } else if (rvol >= 1.25 && obvTrend === 'DISTRIBUCIJA') {
      contextInsights.push(
        `Povišen volumen (${rvol.toFixed(2)}x) uz OBV distribuciju potvrđuje snažno institucionalno smanjenje pozicija.`
      );
    } else if (rvol >= 1.25 && obvTrend === 'AKUMULACIJA') {
      contextInsights.push(
        `Visok volumen (${rvol.toFixed(2)}x) prati OBV akumulaciju, što daje kredibilitet kupovnom pritisku.`
      );
    }
  }
  if (pos52 !== null) {
    if (pos52 <= 18) {
      contextInsights.push(
        `Instrument se nalazi na svega **${pos52}%** svog 52-nedeljnog opsega, tik iznad godišnjeg dna (${fmtDollar(low52)}) koje predstavlja kritičnu psihološku granicu.`
      );
    } else if (pos52 >= 85) {
      contextInsights.push(
        `Cena je blizu godišnjeg maksimuma (**${pos52}%** 52W opsega), gde je prostor za grešku manji bez svežeg katalizatora.`
      );
    }
  }
  if (macroContext) {
    contextInsights.push(`Makro kontekst: ${macroContext.summary}`);
  }
  if (newsThemes.length > 0) {
    contextInsights.push(`Dominantne teme u vestima uključuju: ${newsThemes.join('; ')}.`);
  }

  const liquidityLine =
    assetType === 'crypto'
      ? `- **Dubina tržišta / L2:** ${l2Summary}`
      : `- **Likvidnost & 52W pozicija:** ${latestDollarVol ? `Dnevni promet ~${formatCompactUsd(latestDollarVol)} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'})` : `RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}`}${pos52 !== null ? ` · Cena je na **${pos52}%** 52W opsega (${fmtDollar(low52)} – ${fmtDollar(high52)})` : ''}`;

  const rsLine = relativeStrength
    ? `- **Relativna snaga (30D):** ${ticker} ${relativeStrength.asset_return_30d >= 0 ? '+' : ''}${relativeStrength.asset_return_30d}% vs ${relativeStrength.benchmark} ${relativeStrength.benchmark_return_30d >= 0 ? '+' : ''}${relativeStrength.benchmark_return_30d}% (spread ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% — ${relativeStrength.status === 'OUTPERFORM' ? 'nadmašuje benchmark' : relativeStrength.status === 'UNDERPERFORM' ? 'zaostaje za benchmarkom' : 'u liniji sa benchmarkom'})`
    : '- **Relativna snaga (30D):** N/A';

  const expPct = price > 0 ? ((forecast.expected - price) / price) * 100 : 0;
  const t1Pct = price > 0 ? ((setup.target_1 - price) / price) * 100 : 0;
  const slPct = price > 0 ? ((setup.stop_loss - price) / price) * 100 : 0;

  const pbFloor = Math.max(setup.support_level, bbLow ?? setup.support_level);
  const pbAnchor =
    sma50 !== null && sma50 < price && sma50 >= setup.support_level * 0.98
      ? sma50
      : pbFloor;
  const pbCeil =
    sma20 !== null && sma20 < price && sma20 > pbAnchor
      ? sma20
      : Math.min(price * 0.985, pbAnchor * 1.02);
  const pbLow = Math.min(pbAnchor, pbCeil);
  const pbHigh = Math.max(pbAnchor, pbCeil);
  const pbEntryMid = (pbLow + pbHigh) / 2;
  const pbStopBase = Math.min(setup.support_level, setup.stop_loss) * 0.99;
  const pbRisk = Math.max(0.01, pbEntryMid - pbStopBase);
  const pbReward = Math.max(0, setup.target_1 - pbEntryMid);
  const pbRR = Number((pbReward / pbRisk).toFixed(1));

  let setupType = 'Čekanje potvrde (bez ulaza na trenutnoj ceni)';
  let entryZoneDisplay = `${fmtDollar(setup.entry_low)} – ${fmtDollar(setup.entry_high)}`;
  let triggerRule = `Scenario A (Pullback): povratak u zonu podrške ${fmtDollar(pbLow)} – ${fmtDollar(pbHigh)} uz držanje ${fmtDollar(setup.support_level)} (R:R ~1:${Math.max(1.8, pbRR)}). Scenario B (Breakout): dnevno zatvaranje iznad 20D otpora ${fmtDollar(setup.resistance_level)} uz RVOL > 1.2x.`;
  let invalidationRule =
    setup.stop_loss < setup.support_level
      ? `Dnevno zatvaranje ispod 20D podrške (${fmtDollar(setup.support_level)}) poništava scenario oporavka i otvara rizik spuštanja ka Stop-Loss nivou (${fmtDollar(setup.stop_loss)}).`
      : `Dnevno zatvaranje ispod 20D podrške (${fmtDollar(setup.support_level)}) poništava strukturu oporavka (zaštitni Stop-Loss za aktivnu poziciju je na ${fmtDollar(setup.stop_loss)}).`;
  let floorCeilingNote = '';
  let rrQualityNote = '';

  if (recommendation === 'BUY') {
    setupType = 'Trend-following LONG';
    triggerRule = `Održavanje iznad zone ulaza (${fmtDollar(setup.entry_low)} – ${fmtDollar(setup.entry_high)}) uz pozitivan momentum.`;
    invalidationRule = `Proboj ispod ${fmtDollar(setup.stop_loss)} (1.5×ATR) aktivira izlaz iz pozicije.`;
    if (setup.structural_blocker) {
      floorCeilingNote = `Prva velika prepreka na putu ka Target 1 je ${setup.structural_blocker_label || '52W maksimum'} na **${fmtDollar(setup.structural_blocker)}** (realni R:R do prvog zida je **1:${setup.structural_rr}**; puni ATR Target 1 ${fmtDollar(setup.target_1)} otvara se tek po proboju).`;
    } else if (high52 !== null && setup.target_1 > high52) {
      floorCeilingNote = `Prva velika prepreka na putu ka Target 1 je 52W maksimum na **${fmtDollar(high52)}** — tu je realno očekivati delimično uzimanje profita pre nastavka ka ${fmtDollar(setup.target_1)}.`;
    }
  } else if (recommendation === 'SELL') {
    setupType = 'Defanzivni SHORT / Smanjenje izloženosti';
    triggerRule = `Odbijanje od otpora ${fmtDollar(setup.entry_high)} ili nastavak slabosti ispod 20D podrške (${fmtDollar(setup.support_level)}).`;
    invalidationRule = `Povratak i zatvaranje iznad ${fmtDollar(setup.stop_loss)} poništava medveđi scenario.`;
    if (setup.structural_blocker) {
      floorCeilingNote = `Iako ATR projekcija spušta Target 1 do ${fmtDollar(setup.target_1)}, između trenutne cene i tog cilja stoji **${setup.structural_blocker_label || '52W dno'} (${fmtDollar(setup.structural_blocker)})**. Realni R:R do prvog zida iznosi samo **1:${setup.structural_rr}**, dok se puni cilj ${fmtDollar(setup.target_1)} otvara tek po probijanju tog dna.`;
    } else if (low52 !== null && setup.target_1 < low52) {
      floorCeilingNote = `Iako ATR projekcija spušta Target 1 do ${fmtDollar(setup.target_1)}, između trenutne cene i tog cilja stoji **kritično 52W dno (${fmtDollar(low52)} – ${fmtDollar(setup.support_level)})**. Kupci često brane ovu zonu, pa je ${fmtDollar(low52)} prvi realni nivo za proveru pre daljeg pada.`;
    }
  } else if (rsi < 30) {
    setupType = 'Mean-reversion oprez (preprodato kod podrške)';
    triggerRule =
      sma200 !== null && price >= sma200 * 0.97
        ? `Potvrda odbrane SMA_200 (${fmtDollar(sma200)}) i povratak RSI iznad 30 uz RVOL > 1.1x pre ulaska u long.`
        : `Stabilizacija cene i zatvaranje iznad ${fmtDollar(setup.entry_high)} pre hvatanja tehničkog odbitka.`;
    invalidationRule = `Gubitak podrške na ${fmtDollar(setup.support_level)} poništava mean-reversion odbitak (Stop-Loss ${fmtDollar(setup.stop_loss)}).`;
  } else if (pbLow < setup.entry_low) {
    entryZoneDisplay = `${fmtDollar(pbLow)} – ${fmtDollar(pbHigh)} (pullback zona; iznad ${fmtDollar(setup.resistance_level)} tek po breakout potvrdi)`;
  }

  if (setup.risk_reward < 2.0 && recommendation !== 'BUY') {
    rrQualityNote = `R:R sa trenutne cene (1:${setup.risk_reward}) je marginalan za ${riskLevel} rizik — povoljniji odnos (1:2.0+) dobija se tek na pullbacku u zonu ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili nakon proboja otpora ${fmtDollar(setup.resistance_level)}.`;
  }

  const altScenario =
    recommendation === 'SELL'
      ? `Ako zona ${fmtDollar(low52 ?? setup.support_level)} izdrži pritisak i cena se vrati iznad ${fmtDollar(setup.entry_high)}, moguć je brz kratkoročni odbitak ka ${fmtDollar(sma20 ?? setup.resistance_level)} (short-covering).`
      : recommendation === 'BUY'
        ? `Ukoliko kupci ne uspeju da održe ${fmtDollar(setup.entry_low)}, cena može testirati nižu podršku na ${fmtDollar(setup.support_level)}.`
        : `Proboj iznad ${fmtDollar(setup.resistance_level)} uz jak volumen otvara prostor ka ${fmtDollar(setup.target_1)}, dok gubitak ${fmtDollar(setup.support_level)} prebacuje kontrolu prodavcima.`;

  const riskFactors: string[] = [];
  if (atrPct !== null && atrPct > 2.2) {
    riskFactors.push(`povišen dnevni raspon ATR ${fmtOsc(atrPct, 2)}%`);
  }
  if (relativeStrength && relativeStrength.spread_pct <= -8) {
    riskFactors.push(`izražen 30D podbačaj vs ${relativeStrength.benchmark} od ${relativeStrength.spread_pct}%`);
  }
  if ((news.sentiment_category || '').toUpperCase() === 'NEGATIVE') {
    riskFactors.push('negativan medijski sentiment');
  }
  if (obvTrend === 'DISTRIBUCIJA') {
    riskFactors.push('10D distribucija volumena OBV');
  }
  if (news.earnings_alert) {
    riskFactors.push('katalizator rezultata / izveštaja u vestima');
  }
  const riskReason =
    riskFactors.length > 0 ? riskFactors.join(', ') : 'umerena volatilnost i neutralan protok kapitala';

  const regimeShort = trendRegime === 'SIDEWAYS' && sma50 !== null && price < sma50 ? 'KOREKCIJA ispod SMA_50' : trendRegime;
  let recReason = `Neutralan odnos signala (${stance}) bez jasne potvrde za ulaz na trenutnoj ceni.`;
  if (recommendation === 'BUY') {
    recReason = `Usklađen trend (${regimeShort}), pozitivan zamah i povoljan odnos prinosa i rizika (1:${setup.risk_reward}).`;
  } else if (recommendation === 'SELL') {
    recReason = `Strukturna slabost (${regimeShort}), negativan momentum i pritisak prodavaca — ${riskReason}.`;
  } else if (rsi < 30 && sma200 !== null && Math.abs((price - sma200) / sma200) <= 0.04) {
    recReason = `Instrument je tehnički preprodan (RSI ${fmtOsc(rsi)}) neposredno uz SMA_200 (${fmtDollar(sma200)}), ali 30D slabost i ${obvTrend.toLowerCase()} zahtevaju potvrdu pre ulaska.`;
  } else if (trendRegime === 'UPTREND' && ((macdHist !== null && macdHist < 0) || (news.sentiment_category || '').toUpperCase() === 'NEGATIVE')) {
    recReason = `Dugoročni trend jeste UPTREND, ali slabljenje kratkoročnog momentuma, negativne vesti i marginalan R:R (1:${setup.risk_reward}) u gornjoj zoni kanala ne daju BUY prednost — čekati pullback ili breakout iznad ${fmtDollar(setup.resistance_level)}.`;
  } else if (obvTrend === 'DISTRIBUCIJA' || (news.sentiment_category || '').toUpperCase() === 'NEGATIVE') {
    recReason = `Kratkoročna slabost i pritisak prodavaca sprečavaju BUY signal; sačekati stabilizaciju iznad podrške.`;
  }

  const stopDistPctAbs = Math.max(0.1, Math.abs(slPct));
  const suggestedRiskCap = atrPct !== null && atrPct >= 6 ? 0.5 : riskLevel === 'HIGH' ? 0.5 : 1.0;
  const impliedExposurePct = Number(((suggestedRiskCap / stopDistPctAbs) * 100).toFixed(1));
  const sizingRule =
    atrPct !== null && atrPct >= 6
      ? `Zbog izuzetno visokog ATR-a (${fmtOsc(atrPct, 2)}%), ograničiti maksimalni rizik na **0.5% kapitala** do Stop-Loss-a (${fmtDollar(setup.stop_loss)}, udaljen ${stopDistPctAbs.toFixed(1)}%), što odgovara nominalnoj veličini pozicije od **~${impliedExposurePct}% kapitala**.`
      : riskLevel === 'HIGH' || (atrPct !== null && atrPct >= 2.8)
        ? `Zbog ${riskLevel} rizika (ATR ${fmtOsc(atrPct, 2)}%), ograničiti rizik na **${suggestedRiskCap}% kapitala** po trejdu (nominalna alokacija **~${impliedExposurePct}% kapitala** uz Stop-Loss na ${stopDistPctAbs.toFixed(1)}%) i ne ulaziti punom alokacijom pre potvrde u zoni ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili iznad ${fmtDollar(setup.resistance_level)}.`
        : recommendation === 'HOLD'
          ? `Ne žuriti sa ulazom dok cena ne potvrdi odbitak iznad ${fmtDollar(setup.resistance_level)} ili pullback ka ${fmtDollar(pbHigh)}; strogo poštovati invalidaciju na ${fmtDollar(setup.support_level)}.`
          : `Rizik po trejdu ograničiti na **1.0% kapitala** (nominalna pozicija ~${impliedExposurePct}% kapitala uz obavezni Stop-Loss na ${fmtDollar(setup.stop_loss)}).`;

  const cleanPoly = String(poly || '').trim();
  const polyLine =
    cleanPoly && !cleanPoly.includes('Nema dostupnih') && !cleanPoly.includes('Nema aktivnih')
      ? cleanPoly
      : 'Nema aktivnih relevantnih Polymarket tržišta za ovaj instrument.';

  const techMomentumPhrase =
    macd !== null && macdHist !== null
      ? macd > 0 && macdHist > 0
        ? 'MACD i pozitivan histogram potvrđuju aktivan uzlazni zamah'
        : macd > 0 && macdHist <= 0
          ? 'negativan MACD histogram upozorava na kratkoročno hlađenje unutar uzlaznog trenda'
          : macd < 0 && macdHist > 0
            ? 'iako je MACD negativan, pozitivan histogram nagoveštava usporavanje pada'
            : 'negativan MACD i histogram potvrđuju kontrolu prodavaca'
      : 'indikatori momentuma su u neutralnoj fazi';

  const techSectionSummary = `**Rezime tehničke slike:** ${instrumentName} se nalazi u režimu **${regimeShort}** (${shortTermLabel}), ali ${techMomentumPhrase}, dok ATR od ${fmtOsc(atrPct, 2)}% drži dnevnu volatilnost ${atrPct !== null && atrPct >= 2.8 ? 'povišenom' : 'pod kontrolom'}.`;

  const newsCatUpper = (news.sentiment_category || 'NEUTRAL').toUpperCase();
  const rsPhrase = relativeStrength
    ? relativeStrength.status === 'OUTPERFORM'
      ? `30D snaga nadmašuje ${relativeStrength.benchmark} (+${relativeStrength.spread_pct}%)`
      : relativeStrength.status === 'UNDERPERFORM'
        ? `30D učinak zaostaje za ${relativeStrength.benchmark} (${relativeStrength.spread_pct}%)`
        : `30D učinak prati ${relativeStrength.benchmark} (${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}%)`
    : 'bez izrazitog 30D odstupanja od benchmarka';

  let fundRelation = 'daje mešovitu i neutralnu potvrdu tehničkoj slici';
  if (trendRegime === 'UPTREND') {
    if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA' || relativeStrength?.status === 'UNDERPERFORM') {
      fundRelation = 'delimično **protivreči** tehničkom UPTREND-u i zahteva potvrdu kupaca pre ulaska';
    } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA' || relativeStrength?.status === 'OUTPERFORM') {
      fundRelation = '**potvrđuje** tehnički UPTREND stabilnim tokom kapitala i interesovanjem kupaca';
    }
  } else if (trendRegime === 'DOWNTREND') {
    if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA' || relativeStrength?.status === 'UNDERPERFORM') {
      fundRelation = '**potvrđuje** tehničku slabost jer nema institucionalne akumulacije niti pozitivnog katalizatora';
    } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA') {
      fundRelation = 'delimično **protivreči** silaznom trendu i stvara prostor za tehnički odbitak ako podrška izdrži';
    }
  } else if (newsCatUpper === 'NEGATIVE' || obvTrend === 'DISTRIBUCIJA') {
    fundRelation = 'naginje defanzivi i usporava eventualni proboj iz bočnog opsega';
  } else if (newsCatUpper === 'POSITIVE' || obvTrend === 'AKUMULACIJA') {
    fundRelation = 'blago podržava pokušaj stabilizacije iznad ključne podrške';
  }

  const fundSectionSummary = `**Rezime fundamentalnog konteksta:** Uz ${newsCatUpper} sentiment vesti, OBV ${obvTrend} (RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}) i činjenicu da ${rsPhrase}, šira slika ${fundRelation}.`;

  const swingSectionSummary =
    recommendation === 'HOLD' && pbLow < setup.entry_low
      ? `**Rezime swing plana:** Sa trenutne cene R:R je marginalan (1:${setup.risk_reward}), pa je disciplinovan plan čekanje pullbacka u zonu ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili breakout potvrde iznad ${fmtDollar(setup.resistance_level)} ka Target 1 (${fmtDollar(setup.target_1)}) i Target 2 (${fmtDollar(setup.target_2)}), uz Stop-Loss na ${fmtDollar(setup.stop_loss)}.`
      : `**Rezime swing plana:** Ključni opseg odluke je ${fmtDollar(setup.support_level)} – ${fmtDollar(setup.resistance_level)}, sa preferiranom zonom ${entryZoneDisplay}, ciljevima ${fmtDollar(setup.target_1)} / ${fmtDollar(setup.target_2)}, Stop-Loss-om na ${fmtDollar(setup.stop_loss)} i odnosom R:R 1:${setup.risk_reward}.`;

  const execS1 = `${instrumentName} (${ticker}) se trguje na **${fmtDollar(price)}** (${change >= 0 ? '+' : ''}${change.toFixed(2)}%) u okviru režima **${regimeShort}**${relativeStrength ? `, uz 30D relativnu snagu od ${relativeStrength.spread_pct >= 0 ? '+' : ''}${relativeStrength.spread_pct}% u odnosu na ${relativeStrength.benchmark}` : ''}.`;
  const execS2 =
    macd !== null && macd < 0 && macdHist !== null && macdHist > 0
      ? `Momentum ostaje slab (RSI ${fmtOsc(rsi)}, OBV ${obvTrend}), iako pozitivan MACD histogram (+${fmtPrice(macdHist)}) nagoveštava kratkoročno usporavanje pada u blizini zone ${fmtDollar(low52 ?? setup.support_level)}.`
      : rsi < 30
        ? `Oscilatori su u ekstremno preprodanoj zoni (RSI ${fmtOsc(rsi)}), što povećava rizik naglog tehničkog odbitka uprkos pritisku prodavaca.`
        : `Indikatori (RSI ${fmtOsc(rsi)}, OBV ${obvTrend}, ATR ${fmtOsc(atrPct, 2)}%) i tok vesti (${news.sentiment_category || 'NEUTRAL'}) trenutno daju **${stance}** sliku.`;
  const keyDecisionRange =
    recommendation === 'HOLD' && rsi >= 30
      ? `${fmtDollar(setup.support_level)} (podrška) – ${fmtDollar(setup.resistance_level)} (breakout otpor)`
      : `${fmtDollar(setup.support_level)} – ${fmtDollar(setup.entry_high)}`;
  const execS3 = `Kvantitativni model daje preporuku **${recommendation}** (rizik **${riskLevel}**), pri čemu je ključna zona odluke **${keyDecisionRange}**.`;
  const execS4 =
    recommendation === 'BUY'
      ? `Trader može tražiti kontrolisani ulaz u zoni ${fmtDollar(setup.entry_low)}–${fmtDollar(setup.entry_high)} uz Stop-Loss na ${fmtDollar(setup.stop_loss)} i cilj ${fmtDollar(setup.target_1)}.`
      : recommendation === 'SELL'
        ? `Trader treba da izbegava nove long pozicije i zaštiti kapital dok se cena ne stabilizuje iznad ${fmtDollar(setup.stop_loss)}.`
        : `Trader ne treba da juri cenu u sredini opsega, već da sačeka pullback ka ${fmtDollar(pbLow)}–${fmtDollar(pbHigh)} ili potvrđen breakout iznad ${fmtDollar(setup.resistance_level)}.`;

  const conclusionS1 = `Tehnički gledano, ${ticker} je u režimu **${regimeShort}** (${fmtDollar(price)}), gde cena ${sma20 !== null && price >= sma20 ? `drži kratkoročnu SMA_20 podršku (${fmtDollar(sma20)})` : `ostaje pod pritiskom ispod SMA_20 (${fmtDollar(sma20)})`} uz RSI ${fmtOsc(rsi)} i dnevni ATR od ${fmtOsc(atrPct, 2)}%.`;
  const conclusionS2 = `Fundamentalni i volumenski kontekst (${newsCatUpper} vesti, OBV ${obvTrend}, RVOL ${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'}) ${fundRelation}.`;
  const conclusionS3 = `Swing prognoza za narednih 3–14 dana projektuje referentni opseg ${fmtDollar(forecast.bear)} – ${fmtDollar(forecast.bull)} prema Target 1 na ${fmtDollar(setup.target_1)}, uz R:R sa trenutne cene od 1:${setup.risk_reward}.`;
  const conclusionS4 =
    recommendation === 'BUY'
      ? `Preporuka je **BUY** (${riskLevel} rizik): fokus je na održavanju iznad ${fmtDollar(setup.entry_low)} uz strogi Stop-Loss na ${fmtDollar(setup.stop_loss)} i ograničenje rizika kapitala prema ATR volatilnosti.`
      : recommendation === 'SELL'
        ? `Preporuka je **SELL** (${riskLevel} rizik): prioritet je defanziva ili smanjenje izloženosti dok se ne vrati kontrola kupaca iznad ${fmtDollar(setup.stop_loss)}.`
        : `Zbog toga je najrazumnija odluka **HOLD** (${riskLevel} rizik): sačuvajte kapital dok cena ne pruži bolji ulaz na pullbacku (${fmtDollar(pbLow)}–${fmtDollar(pbHigh)}) ili ne potvrdi snagu zatvaranjem iznad ${fmtDollar(setup.resistance_level)} uz pojačan volumen.`;

  return `# Finansijski Izveštaj: ${instrumentName} (${ticker})

**Datum analize:** ${today} | **Tip:** ${assetType.toUpperCase()} | **Trenutna cena:** ${fmtDollar(price)} (${change >= 0 ? '+' : ''}${change.toFixed(2)}%)

> **Izvršni rezime:** ${execS1} ${execS2} ${execS3} ${execS4}

---

## 1. Tehnička analiza i Režim trenda (200D)
- **Strukturni režim:** ${structuralDetail} | ${shortTermLabel}
- **SMA_20 / SMA_50 / SMA_200:** ${fmtDollar(ind.SMA_20)} / ${fmtDollar(ind.SMA_50)} / ${fmtDollar(ind.SMA_200)}
- **52W Opseg (High / Low):** ${fmtDollar(high52)} / ${fmtDollar(low52)}${pos52 !== null ? ` (trenutno na ${pos52}% opsega)` : ''}
- **Volumen & Tok:** RVOL (20D)=${rvol !== null ? `${rvol.toFixed(2)}x` : 'N/A'} | OBV (10D)=${obvTrend}
- **ATR (14):** ${fmtDollar(ind.ATR_14)} (${fmtOsc(atrPct, 2)}%) | **RSI_14:** ${fmtOsc(ind.RSI_14)} (${rsiLabel})
- **MACD:** ${fmtPrice(ind.MACD)} | **Signal:** ${fmtPrice(ind.MACD_signal)} | **Histogram:** ${fmtPrice(ind.MACD_histogram)}
- **Bollinger Bands:** Gornja ${fmtDollar(bbUp)} | Srednja ${fmtDollar(bbMid)} | Donja ${fmtDollar(bbLow)}
- **Stochastic K/D:** ${fmtOsc(ind.Stochastic_K)} / ${fmtOsc(ind.Stochastic_D)} | **Williams %R:** ${fmtOsc(ind.Williams_R)}
- **Poslednjih 10 perioda:** ${seriesFormatted}

**Šta govore indikatori (Tumačenje):**
${techInsights.join(' ')}

${techSectionSummary}

## 2. Fundamentalni kontekst, Likvidnost i Benchmark
${rsLine}
${macroContext ? `- **Makro kontekst (DXY & US 10Y Prinos):** ${macroContext.summary}\n` : ''}${futures ? `- **Binance Futures:** Funding ${futures.funding_rate_pct >= 0 ? '+' : ''}${futures.funding_rate_pct.toFixed(4)}% | Open Interest ${formatCompactUsd(futures.open_interest_usd)} (${futures.bias})\n` : ''}${liquidityLine}
- **Sentiment vesti:** ${news.sentiment_category || 'NEUTRAL'}${news.earnings_alert ? ` ⚠️ KATALIZATOR / EARNINGS U VESTIMA${news.earnings_headline ? ` (*${news.earnings_headline.slice(0, 90)}*)` : ''}` : ''}
- **Polymarket:** ${polyLine}

**Analiza konteksta i vesti:**
${contextInsights.length > 0 ? contextInsights.join(' ') : 'Tržišni tok je trenutno neutralan bez izraženih odstupanja u volumenu ili vestima.'}

**Izdvojeni naslovi:**
${headsBlock}

${fundSectionSummary}

## 3. Swing Prognoza (3–14 dana)
- **Tip postavke:** ${setupType}
- **Podrška / Otpor (20D):** ${fmtDollar(setup.support_level)} / ${fmtDollar(setup.resistance_level)}
- **Preferirana zona ulaza:** ${entryZoneDisplay}
- **7D Statistički raspon (ATR model):** ${fmtDollar(forecast.expected)} (${expPct >= 0 ? '+' : ''}${expPct.toFixed(2)}%) · Raspon ${fmtDollar(forecast.bear)} – ${fmtDollar(forecast.bull)} (konfluencija indikatora: ${forecast.confidence}% — usklađenost trenda, momentuma, volumena i vesti)
- **Target 1 / Target 2:** ${fmtDollar(setup.target_1)} (${t1Pct >= 0 ? '+' : ''}${t1Pct.toFixed(2)}%) / ${fmtDollar(setup.target_2)}
- **Stop-Loss (1.5×ATR):** ${fmtDollar(setup.stop_loss)} (${slPct.toFixed(2)}%) | **R:R (sa trenutne cene):** 1:${setup.risk_reward}${setup.rr_entry_low !== undefined && setup.rr_entry_high !== undefined ? ` (sa ivica zone ulaza: 1:${setup.rr_entry_low} – 1:${setup.rr_entry_high})` : ''}
${rrQualityNote ? `- **Ocena R:R kvaliteta:** ${rrQualityNote}\n` : ''}${floorCeilingNote ? `- **Test ključne 52W granice:** ${floorCeilingNote}\n` : ''}- **Okidač za ulaz:** ${triggerRule}
- **Alternativni scenario:** ${altScenario}
- **Invalidacija:** ${invalidationRule}

${swingSectionSummary}

## 4. Preporuka i nivo rizika
- **Kvantitativni signal:** **${recommendation}** (Stav: ${stance}) — ${recReason}
- **Nivo rizika:** **${riskLevel}** (${riskReason})
- **Pravilo upravljanja pozicijom:** ${sizingRule}

## 5. Konačni zaključak
${conclusionS1} ${conclusionS2} ${conclusionS3} ${conclusionS4}`;
}
