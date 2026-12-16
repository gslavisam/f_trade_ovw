import type {
  BinanceFuturesMetrics,
  MacroContextInfo,
  MarketStructureInfo,
  OrderBookZones,
  RelativeStrengthInfo,
  TrendRegime,
} from './types.ts';

export type GuideTone = 'bull' | 'bear' | 'warn' | 'neutral';

export interface GuideLiveContext {
  ticker: string;
  assetName: string;
  assetType: string;
  currentPrice: number;
  indicators: Record<string, number | null>;
  obvTrendPct?: number | null;
  trendRegime?: TrendRegime;
  momentumConf?: string;
  divergence?: 'BULLISH' | 'BEARISH' | 'NONE';
  macdHistDir?: 'RISING' | 'FALLING' | 'FLAT' | 'UNKNOWN';
  rvol?: number | null;
  obvTrend?: 'AKUMULACIJA' | 'DISTRIBUCIJA' | 'NEUTRALNO';
  marketStructure?: MarketStructureInfo | null;
  relStrength?: RelativeStrengthInfo | null;
  macroContext?: MacroContextInfo | null;
  l2Zones?: OrderBookZones | null;
  futures?: BinanceFuturesMetrics | null;
}

export interface FiveQuestionItem {
  pillar: 'Pravac' | 'Snaga' | 'Potvrda' | 'Rizik' | 'Kontekst';
  question: string;
  observation: string;
  conclusion: string;
  statusLabel?: string;
  tone: GuideTone;
}

export interface ConditionalScenario {
  id: 'A' | 'B' | 'C';
  title: string;
  subtitle: string;
  conditions: string[];
  interpretation: string;
  tone: GuideTone;
}

export interface ConflictItem {
  id: string;
  title: string;
  sideA: string;
  sideB: string;
  explanation: string;
  resolution: string;
  tone: GuideTone;
}

export interface CombinationRule {
  title: string;
  indicators: string;
  meaning: string;
  caution: string;
}

export interface MarketIntelligenceSynthesis {
  fiveQuestions: FiveQuestionItem[];
  conflicts: ConflictItem[];
  takeaways: Array<{ title: string; detail: string; tone: GuideTone }>;
  scenarios: ConditionalScenario[];
}

function fmtPx(v: number | null | undefined, assetType = 'stock'): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 'N/A';
  const dec = v < 1 ? 4 : 2;
  const formatted = v.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
  return assetType === 'index' ? formatted : `$${formatted}`;
}

function num(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export const INDICATOR_COMBINATION_RULES: CombinationRule[] = [
  {
    title: 'RSI + MACD + ADX (Trend vs. Zamah)',
    indicators: 'RSI(14) + MACD Histogram + ADX(14) & ±DI',
    meaning:
      'Kada je RSI ispod 45, MACD ispod signalne linije, a ADX raste iznad 20–25 uz dominaciju -DI, silazni pritisak ima strukturnu potvrdu na više slojeva.',
    caution:
      'Ako ADX pada ispod 18 dok RSI oscilira oko 45–55, tržište prelazi u bočno kretanje (RANGE) i ukrštanja MACD-a daju više lažnih signala.',
  },
  {
    title: 'SMA(50) / SMA(200) u raskoraku sa trenutnom cenom',
    indicators: 'SMA(50) vs SMA(200) + Cena vs SMA(200)',
    meaning:
      'Kada je SMA(50) još uvek iznad SMA(200), a cena već padne ispod oba proseka, to znači da se kratkoročna struktura pokvarila pre nego što su spori proseci stigli da reaguju.',
    caution:
      'Oslanjanje samo na "Golden Cross" od pre nekoliko nedelja može sakriti aktuelno slabljenje cene.',
  },
  {
    title: 'Ekstremni oscilatori u jakom trendu',
    indicators: 'Stochastic K (<20) / Williams %R (<-80) + Trend Režim',
    meaning:
      'Ekstremno niski oscilatori pokazuju kratkoročnu preopterećenost prodajom, ali u DOWNTREND režimu to najčešće donosi kratak tehnički odbitak do EMA(20), ne nužno promenu trenda.',
    caution:
      'Sam pad Stochastic-a ispod 20 ili Williams %R ispod -80 nikada nije dovoljan signal za kupovinu bez zadržane podrške i rasta volumena.',
  },
  {
    title: 'Intenzitet prometa vs. smer volumena',
    indicators: 'RVOL + OBV Tok (10D)',
    meaning:
      'RVOL meri koliko je današnji promet velik u odnosu na 20-dnevni prosek, dok OBV(10D) pokazuje da li su dani rasta ili pada nosili većinu tog prometa.',
    caution:
      'DISTRIBUCIJA na OBV uz nizak RVOL (<0.85x) znači da prodavci imaju blagu prednost u raspodeli 10-dnevnog prometa, bez panične kapitulacije ili neuobičajeno visokog volumena.',
  },
  {
    title: 'Relativna snaga vs. apsolutni prinos',
    indicators: 'RS Spread (30D / 5D / 60D) + Prinos instrumenta',
    meaning:
      'Instrument može biti u minusu (-5%) i dalje imati pozitivan RS (+1 pp) ako je benchmark pao više (-6%). To ukazuje na relativnu otpornost unutar slabog tržišta.',
    caution:
      'Pozitivan RS tokom pada celog tržišta ne garantuje pozitivan apsolutni prinos sve dok se širi trend ne stabilizuje.',
  },
  {
    title: 'Volatilnost, ATR udaljenost i pozicioniranje',
    indicators: 'ATR(14)% + Struktura (Podrška / Otpor)',
    meaning:
      'Izražavanje udaljenosti do podrške i otpora u ATR jedinicama pokazuje koliko je nivo realno blizu u odnosu na uobičajene dnevne oscilacije (±0.5×ATR je nadohvat jednog dana).',
    caution:
      'Stop-Loss uži od 1.0–1.5×ATR često bude pogođen običnim dnevnim šumom, čak i kada je dugoročna procena smera tačna.',
  },
];

export function buildMarketIntelligenceSynthesis(ctx: GuideLiveContext): MarketIntelligenceSynthesis {
  const regime = ctx.trendRegime || 'RANGE';
  const isBearish = regime === 'DOWNTREND' || regime === 'STRONG_DOWNTREND';
  const isBullish = regime === 'UPTREND' || regime === 'STRONG_UPTREND';

  const sma20 = num(ctx.indicators.SMA_20);
  const sma50 = num(ctx.indicators.SMA_50);
  const sma200 = num(ctx.indicators.SMA_200);
  const dist200 = num(ctx.indicators.Dist_SMA200_pct);
  const adx = num(ctx.indicators.ADX_14);
  const plusDi = num(ctx.indicators.Plus_DI_14);
  const minusDi = num(ctx.indicators.Minus_DI_14);
  const rsi = num(ctx.indicators.RSI_14);
  const rsi5d = num(ctx.indicators.RSI_5d_change);
  const macd = num(ctx.indicators.MACD);
  const macdSig = num(ctx.indicators.MACD_signal);
  const macdHist = num(ctx.indicators.MACD_histogram);
  const stochK = num(ctx.indicators.Stochastic_K);
  const willR = num(ctx.indicators.Williams_R);
  const rvol = num(ctx.rvol ?? ctx.indicators.RVOL);
  const obvTrend = ctx.obvTrend || 'NEUTRALNO';
  const obvPct = num(ctx.obvTrendPct ?? ctx.indicators.OBV_trend_pct);
  const atr = num(ctx.indicators.ATR_14);
  const atrPct = num(ctx.indicators.ATR_pct);
  const bbLow = num(ctx.indicators.BB_lower);
  const bbUp = num(ctx.indicators.BB_upper);
  const low52 = num(ctx.indicators.Low_52W);
  const high52 = num(ctx.indicators.High_52W);
  const ms = ctx.marketStructure;
  const rs = ctx.relStrength;
  const macro = ctx.macroContext;

  const pos52w =
    low52 !== null && high52 !== null && high52 > low52
      ? Math.max(0, Math.min(100, Math.round(((ctx.currentPrice - low52) / (high52 - low52)) * 100)))
      : null;

  // 1. Direction
  const dirTone: GuideTone = isBullish ? 'bull' : isBearish ? 'bear' : 'warn';
  const dirObsParts: string[] = [`Režim ${regime}`];
  if (dist200 !== null) {
    dirObsParts.push(`${dist200 >= 0 ? '+' : ''}${dist200.toFixed(1)}% vs SMA(200)`);
  }
  if (sma50 !== null && sma200 !== null) {
    dirObsParts.push(sma50 >= sma200 ? 'SMA(50) > SMA(200)' : 'SMA(50) < SMA(200)');
  }
  let dirConclusion = 'Struktura je u fazi prelaza ili konsolidacije bez čiste dominacije jednog smera.';
  if (isBearish) {
    dirConclusion =
      sma50 !== null && sma200 !== null && sma50 >= sma200
        ? 'Cena je ispod dugoročnog proseka (negativan smer), iako spori proseci još pokazuju stari raskorak.'
        : 'Negativan pravac je usklađen: cena i ključni proseci ukazuju na silazni pritisak.';
  } else if (isBullish) {
    dirConclusion = 'Uzlazni pravac ima podršku ključnih pokretnih proseka.';
  }

  // 2. Strength (Phase 1 ADX nuance)
  const strObsParts: string[] = [];
  if (adx !== null) {
    strObsParts.push(
      `ADX ${adx.toFixed(1)}${plusDi !== null && minusDi !== null ? ` (+${plusDi.toFixed(0)} / -${minusDi.toFixed(0)})` : ''}`
    );
  }
  if (rsi !== null) strObsParts.push(`RSI ${rsi.toFixed(1)}`);
  if (macd !== null && macdSig !== null) {
    strObsParts.push(macd >= macdSig ? 'MACD > Signal' : 'MACD < Signal');
  }
  const diBear = plusDi !== null && minusDi !== null && minusDi > plusDi;
  const diBull = plusDi !== null && minusDi !== null && plusDi > minusDi;
  const strTone: GuideTone =
    adx !== null && adx < 18
      ? 'neutral'
      : diBear && (rsi ?? 50) < 50
        ? 'bear'
        : diBull && (rsi ?? 50) > 50
          ? 'bull'
          : 'warn';
  let strConclusion = 'Snaga trenda i momentum su umereni ili pomešani.';
  if (adx !== null && adx < 18) {
    strConclusion = 'ADX ispod 18 ukazuje na slabu snagu trenda i uslove bliže bočnom kretanju.';
  } else if (diBear && (rsi ?? 50) <= 45) {
    strConclusion =
      adx !== null && adx < 25
        ? `Negativno usmereno kretanje dominira (-DI > +DI). ADX ${adx.toFixed(1)} ukazuje na trend u razvoju, blizu uobičajenog praga od 25; za potvrdu jačanja potrebno je pratiti promenu ADX-a kroz vreme.`
        : 'Izražen silazni zamah podržan je i smerom (-DI > +DI) i slabim RSI/MACD vrednostima.';
  } else if (diBull && (rsi ?? 50) >= 55) {
    strConclusion =
      adx !== null && adx < 25
        ? `Pozitivno usmereno kretanje dominira (+DI > -DI). ADX ${adx.toFixed(1)} ukazuje na trend u razvoju blizu praga od 25; nastavak rasta ADX-a potvrdio bi jačanje trenda.`
        : 'Kupovni zamah i pozitivno usmerenje (+DI > -DI) daju stabilnu podršku trendu.';
  }

  // 3. Confirmation (Volume & Flow)
  const confObsParts: string[] = [
    rvol !== null ? `RVOL ${rvol.toFixed(2)}x` : 'RVOL N/A',
    `OBV ${obvTrend}${obvPct !== null ? ` (${obvPct >= 0 ? '+' : ''}${obvPct}%)` : ''}`,
  ];
  const confTone: GuideTone =
    rvol !== null && rvol >= 1.2 && obvTrend === 'AKUMULACIJA'
      ? 'bull'
      : rvol !== null && rvol >= 1.2 && obvTrend === 'DISTRIBUCIJA'
        ? 'bear'
        : rvol !== null && rvol < 0.85
          ? 'warn'
          : 'neutral';
  let confConclusion = 'Volumenska aktivnost je uravnotežena bez izraženog ekstrema.';
  if (rvol !== null && rvol < 0.85) {
    confConclusion = `Ukupan promet je ispodprosečan (${rvol.toFixed(2)}x), pa kretanje cene nema široku potvrdu volumena${obvTrend === 'DISTRIBUCIJA' ? ', dok OBV beleži neto odliv u poslednjih 10 dana' : ''}.`;
  } else if (obvTrend === 'AKUMULACIJA') {
    confConclusion = 'Volumenski tok podržava kupovnu stranu (veći promet na danima rasta).';
  } else if (obvTrend === 'DISTRIBUCIJA') {
    confConclusion = 'Volumenski obrazac ukazuje na distribuciju i prodajni pritisak u poslednjih 10 sesija.';
  }

  // 4. Risk & Levels (Phase 1 structural risk label + v2.1 exact support/resistance comparison)
  const riskObsParts: string[] = [];
  if (atrPct !== null) riskObsParts.push(`ATR ${atrPct.toFixed(2)}%`);
  if (ms) riskObsParts.push(`Podrška -${ms.dist_to_support_atr}×ATR / Otpor +${ms.dist_to_resistance_atr}×ATR`);
  if (pos52w !== null) riskObsParts.push(`52W ${pos52w}%`);
  const isNearSupport = Boolean(ms && ms.dist_to_support_atr <= 0.75);
  const isNearResistance = Boolean(ms && ms.dist_to_resistance_atr < 0.5 && !ms.breakout_confirmed);
  const supportCloserThanResistance = Boolean(ms && ms.dist_to_support_atr <= ms.dist_to_resistance_atr);
  const riskTone: GuideTone =
    ms?.entry_caution || isNearSupport || (atrPct !== null && atrPct > 4.5)
      ? 'warn'
      : 'neutral';
  let riskStatusLabel = 'Volatilnost i nivoi: umereni';
  let riskConclusion = 'Volatilnost i udaljenost od strukturnih nivoa su umereni.';
  if (ms && ((ms.entry_caution && supportCloserThanResistance) || (isNearSupport && !isNearResistance))) {
    riskStatusLabel = 'Strukturni rizik: neposredno iznad podrške';
    riskConclusion = `Cena je neposredno iznad podrške (${fmtPx(ms.nearest_support, ctx.assetType)}), udaljene samo ${ms.dist_to_support_atr.toFixed(2)}×ATR. Najbliži otpor nalazi se na ${fmtPx(ms.nearest_resistance, ctx.assetType)} (+${ms.dist_to_resistance_atr.toFixed(2)}×ATR iznad trenutne cene).`;
  } else if (ms && (isNearResistance || (ms.entry_caution && !supportCloserThanResistance))) {
    riskStatusLabel = 'Strukturni rizik: neposredno ispod otpora';
    riskConclusion = `Cena je neposredno ispod otpora (${fmtPx(ms.nearest_resistance, ctx.assetType)}, +${ms.dist_to_resistance_atr.toFixed(2)}×ATR), dok je najbliža podrška na ${fmtPx(ms.nearest_support, ctx.assetType)} (-${ms.dist_to_support_atr.toFixed(2)}×ATR) — ograničen prostor pre eventualnog proboja.`;
  } else if (atrPct !== null && atrPct > 4.5) {
    riskStatusLabel = 'Povišen rizik volatilnosti';
    riskConclusion = 'Povišena dnevna volatilnost zahteva širi Stop i pažljivo dimenzionisanje rizika.';
  }

  // 5. Context (Relative Strength & Macro / Derivatives)
  const ctxObsParts: string[] = [];
  if (rs) ctxObsParts.push(`RS ${rs.spread_pct >= 0 ? '+' : ''}${rs.spread_pct}pp vs ${rs.benchmark}`);
  if (ctx.assetType !== 'crypto' && macro) {
    if (macro.dxy) ctxObsParts.push(`DXY ${macro.dxy.value.toFixed(1)}`);
    if (macro.vix) ctxObsParts.push(`VIX ${macro.vix.value.toFixed(1)}`);
  } else if (ctx.futures) {
    ctxObsParts.push(`Funding ${ctx.futures.funding_rate_pct >= 0 ? '+' : ''}${ctx.futures.funding_rate_pct.toFixed(3)}%`);
  }
  const ctxTone: GuideTone =
    rs?.status === 'OUTPERFORM'
      ? 'bull'
      : rs?.status === 'UNDERPERFORM'
        ? 'bear'
        : macro?.risk_mood === 'RISK_OFF'
          ? 'warn'
          : 'neutral';
  let ctxConclusion = 'Instrument se kreće u skladu sa širim tržišnim okruženjem.';
  if (rs && rs.asset_return_30d < 0 && rs.spread_pct > 0) {
    ctxConclusion = `Iako je 30D prinos negativan (${rs.asset_return_30d}%), relativna slika prema ${rs.benchmark} je bolja (+${rs.spread_pct} pp).`;
  } else if (rs?.status === 'OUTPERFORM') {
    ctxConclusion = `Instrument nadmašuje ${rs.benchmark} (+${rs.spread_pct} pp u 30D).`;
  } else if (rs?.status === 'UNDERPERFORM') {
    ctxConclusion = `Instrument zaostaje za ${rs.benchmark} (${rs.spread_pct} pp u 30D)${macro?.risk_mood === 'RISK_OFF' ? ' uz oprezniji makro ambijent' : ''}.`;
  } else if (macro?.risk_mood === 'RISK_OFF') {
    ctxConclusion = 'Širi makro uslovi (DXY/prinosi/VIX) trenutno su oprezniji za rizičnu aktivu.';
  }

  const fiveQuestions: FiveQuestionItem[] = [
    {
      pillar: 'Pravac',
      question: 'U kom pravcu se tržište kreće?',
      observation: dirObsParts.join(' · '),
      conclusion: dirConclusion,
      tone: dirTone,
    },
    {
      pillar: 'Snaga',
      question: 'Koliko je snažno trenutno kretanje?',
      observation: strObsParts.join(' · ') || 'Podaci o snazi se učitavaju',
      conclusion: strConclusion,
      tone: strTone,
    },
    {
      pillar: 'Potvrda',
      question: 'Da li volumen potvrđuje kretanje?',
      observation: confObsParts.join(' · '),
      conclusion: confConclusion,
      tone: confTone,
    },
    {
      pillar: 'Rizik',
      question: 'Kolika je volatilnost i gde su ključni nivoi?',
      observation: riskObsParts.join(' · ') || 'Strukturni nivoi u pripremi',
      conclusion: riskConclusion,
      statusLabel: riskStatusLabel,
      tone: riskTone,
    },
    {
      pillar: 'Kontekst',
      question: 'Kako se ponaša u odnosu na tržište i makro?',
      observation: ctxObsParts.join(' · ') || 'Tržišni kontekst',
      conclusion: ctxConclusion,
      tone: ctxTone,
    },
  ];

  // Key Conflicts & Market Nuances (Shared structured detector)
  const conflicts: ConflictItem[] = [];

  if (sma50 !== null && sma200 !== null && sma50 >= sma200 && ctx.currentPrice < sma200) {
    conflicts.push({
      id: 'sma50_200_price',
      title: 'Raskorak između istorijskih proseka i trenutne cene',
      sideA: `SMA(50) ${fmtPx(sma50, ctx.assetType)} > SMA(200) ${fmtPx(sma200, ctx.assetType)}`,
      sideB: `Cena ${fmtPx(ctx.currentPrice, ctx.assetType)} ispod oba proseka`,
      explanation:
        'Spori pokretni proseci i dalje reflektuju prethodnu pozitivnu fazu, dok se trenutna cena već spustila ispod dugoročnog proseka.',
      resolution: `Povratak iznad SMA(200) (${fmtPx(sma200, ctx.assetType)}) smanjuje raskorak; ostanak ispod ubrzava silazno ukrštanje proseka.`,
      tone: 'warn',
    });
  } else if (sma50 !== null && sma200 !== null && sma50 < sma200 && ctx.currentPrice > sma200) {
    conflicts.push({
      id: 'sma50_200_recovery',
      title: 'Cena ispred sporih proseka (rana tranzicija)',
      sideA: `Cena ${fmtPx(ctx.currentPrice, ctx.assetType)} > SMA(200) ${fmtPx(sma200, ctx.assetType)}`,
      sideB: `SMA(50) ${fmtPx(sma50, ctx.assetType)} još ispod SMA(200)`,
      explanation:
        'Cena je već probila iznad dugoročnog proseka pre nego što je SMA(50) stigao da se okrene naviše.',
      resolution: `Zadržavanje iznad SMA(200) (${fmtPx(sma200, ctx.assetType)}) uz rastući SMA(50) potvrđuje prelazak u uzlazni režim.`,
      tone: 'warn',
    });
  }

  if (macd !== null && macdHist !== null && macd < 0 && macdHist > 0) {
    conflicts.push({
      id: 'macd_hist_conflict',
      title: 'Kratkoročni MACD histogram pozitivan unutar negativnog MACD-a',
      sideA: `MACD Histogram pozitivan (+${macdHist.toFixed(2)}, 3D smer ${ctx.macdHistDir || 'FLAT'})`,
      sideB: `MACD linija ostaje negativna (${macd.toFixed(2)})`,
      explanation:
        ctx.macdHistDir === 'FALLING'
          ? 'Nedavni kratkoročni odbitak je podigao histogram iznad nule, ali njegov 3D pad pokazuje da zamah oporavka već slabi.'
          : 'Kratkoročni pritisak pada popušta iako šira linija momentuma još nije prešla u pozitivnu teritoriju.',
      resolution: 'Prelazak MACD linije iznad nule potvrđuje promenu momentuma; povratak histograma u minus vraća silazni pritisak.',
      tone: 'warn',
    });
  }

  if (stochK !== null && stochK < 20 && (isBearish || (rsi !== null && rsi < 40))) {
    conflicts.push({
      id: 'oversold_osc_vs_trend',
      title: 'Ekstremna kratkoročna slabost bez potvrđenog preokreta',
      sideA: `Stochastic K ${stochK.toFixed(1)}${willR !== null ? ` / Williams %R ${willR.toFixed(1)}` : ''}`,
      sideB: `Trend režim ${regime}`,
      explanation:
        'Brzi oscilatori pokazuju preopterećenost prodajom u 14-dnevnom rasponu, ali to u silaznom trendu najčešće daje samo kratak tehnički odbitak.',
      resolution: `Odbrana podrške (${fmtPx(ms?.nearest_support, ctx.assetType)}) i izlazak Stochastic-a iznad 20 otvaraju prostor za odbitak; suprotno vodi u nastavak pritiska.`,
      tone: 'warn',
    });
  }

  if (rvol !== null && rvol < 0.85) {
    conflicts.push({
      id: 'low_rvol_vs_flow',
      title: 'Kretanje bez snažne potvrde volumena',
      sideA: `RVOL ${rvol.toFixed(2)}x (ispod 20D proseka)`,
      sideB: `OBV ${obvTrend}${obvPct !== null ? ` (${obvPct >= 0 ? '+' : ''}${obvPct}%)` : ''}`,
      explanation:
        obvTrend === 'DISTRIBUCIJA'
          ? 'OBV beleži neto prodajni tok u poslednjih 10 dana, ali ukupan dnevni promet ostaje ispod proseka bez paničnog volumenskog šoka.'
          : 'Kretanje cene nema široko učešće tržišta jer je ukupan obim ispod 20-dnevnog proseka.',
      resolution: 'Rast RVOL-a iznad 1.20x–1.25x na danu proboja daje pouzdaniju potvrdu smera.',
      tone: 'neutral',
    });
  }

  if (rs && rs.asset_return_30d < 0 && rs.spread_pct > 0) {
    conflicts.push({
      id: 'rs_vs_abs_return',
      title: 'Relativna otpornost uprkos negativnom prinosu',
      sideA: `RS Spread +${rs.spread_pct} pp vs ${rs.benchmark}`,
      sideB: `Apsolutni 30D prinos ${rs.asset_return_30d}%`,
      explanation: `Instrument beleži pad u apsolutnom iznosu (${rs.asset_return_30d}%), ali manji od ${rs.benchmark} (${rs.benchmark_return_30d}%).`,
      resolution: 'Relativna otpornost ne garantuje pozitivan apsolutni prinos sve dok se širi benchmark ne stabilizuje.',
      tone: 'neutral',
    });
  } else if (rs && rs.asset_return_30d > 0 && rs.spread_pct <= -2) {
    conflicts.push({
      id: 'rs_lag_in_up_market',
      title: 'Pozitivan prinos uz zaostajanje za tržištem',
      sideA: `Apsolutni 30D prinos +${rs.asset_return_30d}%`,
      sideB: `RS Spread ${rs.spread_pct} pp vs ${rs.benchmark}`,
      explanation: `Instrument raste sporije od referentnog tržišta (${rs.benchmark}: ${rs.benchmark_return_30d}%), pa kapital preferira jače lidere.`,
      resolution: 'Jačanje 5D/30D RS spreada ka nuli ili pozitivnoj zoni vratilo bi relativno vođstvo.',
      tone: 'neutral',
    });
  }

  if (bbLow !== null && ctx.currentPrice <= bbLow * 1.01) {
    conflicts.push({
      id: 'bb_lower_test',
      title: 'Cena uz donju Bollinger granicu',
      sideA: `Cena blizu donje BB (${fmtPx(bbLow, ctx.assetType)})`,
      sideB: `Srednja linija SMA(20) na ${fmtPx(sma20, ctx.assetType)}`,
      explanation:
        'Cena testira donju granicu volatilnosti (2σ), što ukazuje na zategnut kratkoročni zamah gde je moguć tehnički povratak ka SMA(20) samo uz očuvanu podršku.',
      resolution: `Odbitak iznad ${fmtPx(ms?.nearest_support, ctx.assetType)} vraća fokus na SMA(20); zatvaranje ispod podrške poništava odbitak.`,
      tone: 'warn',
    });
  } else if (bbUp !== null && ctx.currentPrice >= bbUp * 0.99) {
    conflicts.push({
      id: 'bb_upper_test',
      title: 'Cena uz gornju Bollinger granicu',
      sideA: `Cena uz gornju BB (${fmtPx(bbUp, ctx.assetType)})`,
      sideB: `Rizik kratke konsolidacije / otpora`,
      explanation:
        'Cena se kreće duž gornje granice volatilnosti (2σ) — snažan kratkoročni impuls, ali na tački gde često dolazi do pauze ili retesta EMA(20).',
      resolution: 'Zatvaranje iznad otpora uz RVOL ≥ 1.2x nastavlja impuls; suprotno vodi ka hlađenju.',
      tone: 'warn',
    });
  }

  const takeaways: Array<{ title: string; detail: string; tone: GuideTone }> = conflicts.map((c) => ({
    title: c.title,
    detail: `${c.explanation} ${c.resolution}`,
    tone: c.tone,
  }));

  if (takeaways.length === 0) {
    takeaways.push({
      title: isBullish
        ? 'Usklađena pozitivna struktura'
        : isBearish
          ? 'Dominira silazna struktura na više nivoa'
          : 'Mešoviti signali u zoni ravnoteže',
      detail: isBullish
        ? `Većina posmatranih grupa indikatora podržava uzlazni režim, uz praćenje otpora na ${fmtPx(ms?.nearest_resistance, ctx.assetType)} i rizika volatilnosti (ATR ${atrPct !== null ? `${atrPct.toFixed(2)}%` : 'N/A'}).`
        : isBearish
          ? `Cena ispod ključnih proseka i negativan momentum traže oprez dok se podrška na ${fmtPx(ms?.nearest_support, ctx.assetType)} ne stabilizuje.`
          : `Tržište čeka jasan izlaz iz opsega između podrške (${fmtPx(ms?.nearest_support, ctx.assetType)}) i otpora (${fmtPx(ms?.nearest_resistance, ctx.assetType)}).`,
      tone: isBullish ? 'bull' : isBearish ? 'bear' : 'neutral',
    });
  }

  // 3 Conditional Scenarios with actual price levels (Phase 1 Fixes applied!)
  const supLabel = fmtPx(ms?.nearest_support, ctx.assetType);
  const resLabel = fmtPx(ms?.nearest_resistance, ctx.assetType);
  const sma20Label = fmtPx(sma20, ctx.assetType);
  const atrLabel = atr !== null ? fmtPx(atr, ctx.assetType) : '1×ATR';

  const rsi5dText = rsi5d !== null ? `5D promena ${rsi5d >= 0 ? '+' : ''}${rsi5d.toFixed(1)}` : 'negativan smer';

  const scenarios: ConditionalScenario[] = isBullish
    ? [
        {
          id: 'A',
          title: 'Scenario A: Nastavak uzlaznog trenda',
          subtitle: 'Uslovi koji podržavaju nastavak rasta',
          conditions: [
            `Cena zadržava podršku iznad ${supLabel} i kratkoročni prosek SMA(20) (${sma20Label}).`,
            `Proboj iznad otpora na ${resLabel} uz RVOL ≥ 1.2x.`,
            '+DI ostaje iznad -DI uz stabilan ili rastući ADX kroz više perioda.',
            'MACD histogram ostaje pozitivan bez bearish divergencije.',
          ],
          interpretation: 'Uzlazni trend dobija potvrdu prometa i prostora za sledeći zamah.',
          tone: 'bull',
        },
        {
          id: 'B',
          title: 'Scenario B: Kratkoročno hlađenje / Pullback',
          subtitle: 'Uslovi za kontrolisano povlačenje ka podršci',
          conditions: [
            `Cena nailazi na odbijanje kod otpora (${resLabel}) bez rasta volumena.`,
            'RSI(14) i brzi oscilatori izlaze iz povišene zone nadole.',
            `Povlačenje ostaje ograničeno oko ${sma20Label} ili podrške ${supLabel} (unutar 1–1.5×ATR ≈ ${atrLabel}).`,
          ],
          interpretation: 'Zdrava korekcija unutar trenda koja ne ruši dugoročnu strukturu.',
          tone: 'warn',
        },
        {
          id: 'C',
          title: 'Scenario C: Gubitak zamaha i prelaz u Range',
          subtitle: 'Uslovi koji menjaju režim u bočno kretanje',
          conditions: [
            `Cena probija ispod ${supLabel} uz pojačan prodajni volumen.`,
            'ADX slabi ispod 20 i razlika +DI / -DI se topi.',
            'OBV(10D) prelazi u negativan tok.',
          ],
          interpretation: 'Trend gubi zamah i prelazi u fazu konsolidacije ili šire korekcije.',
          tone: 'bear',
        },
      ]
    : [
        {
          id: 'A',
          title: 'Scenario A: Nastavak silaznog pritiska',
          subtitle: 'Uslovi koji potvrđuju dalju slabost',
          conditions: [
            `Cena probija i zatvara ispod podrške od ${supLabel}.`,
            '-DI ostaje iznad +DI uz rast ADX-a kroz više perioda (potvrda jačanja trenda).',
            'MACD histogram nastavlja da slabi ili ostaje negativan.',
            `RSI(14) ostaje ispod 45 bez bikovske divergencije (${rsi !== null ? `trenutno RSI ${rsi.toFixed(1)}, ${rsi5dText}` : 'slab RSI'}).`,
            'RVOL raste iznad 1.2x tokom dana pada uz OBV distribuciju.',
          ],
          interpretation: 'Negativan trend dobija dodatnu strukturnu i volumensku potvrdu.',
          tone: 'bear',
        },
        {
          id: 'B',
          title: 'Scenario B: Kratkoročni tehnički oporavak',
          subtitle: 'Uslovi koji podržavaju odbitak ka otporu',
          conditions: [
            `Cena brani zonu podrške oko ${supLabel}.`,
            'RSI počinje da jača iz niske zone, a Stochastic izlazi iznad 20.',
            'MACD histogram postaje manje negativan (slabi prodajni pritisak).',
            `Rana potvrda: Proboj najbližeg otpora (${resLabel}).`,
            `Snažnija potvrda: Povratak i zadržavanje iznad kratkoročnog proseka SMA(20) (${sma20Label}).`,
          ],
          interpretation: 'Moguć je kratkoročni oporavak unutar šire oprezne strukture.',
          tone: 'bull',
        },
        {
          id: 'C',
          title: 'Scenario C: Stabilizacija i konsolidacija',
          subtitle: 'Uslovi za prelazak u bočni opseg',
          conditions: [
            `Cena ostaje zatvorena između podrške (${supLabel}) i otpora (${resLabel}).`,
            'ADX slabi prema zoni ispod 18–20.',
            'RVOL ostaje nizak (<1.0x) bez novih volumenskih šokova.',
            'Momentum prestaje da se pogoršava i osciluje oko sredine.',
          ],
          interpretation: 'Tržište prelazi iz direkcionog pritiska u fazu smirivanja i traženja ravnoteže.',
          tone: 'neutral',
        },
      ];

  return { fiveQuestions, conflicts, takeaways, scenarios };
}
