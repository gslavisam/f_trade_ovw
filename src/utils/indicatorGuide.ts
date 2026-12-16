import type {
  AssetTelemetry,
  BinanceFuturesMetrics,
  MacroContextInfo,
  MarketStructureInfo,
  OrderBookZones,
  RelativeStrengthInfo,
  TrendRegime,
} from '../types.ts';

import {
  buildMarketIntelligenceSynthesis as buildSharedMarketIntelligenceSynthesis,
  INDICATOR_COMBINATION_RULES,
  type CombinationRule,
  type ConditionalScenario,
  type ConflictItem,
  type FiveQuestionItem,
  type GuideTone,
  type MarketIntelligenceSynthesis,
} from '../../shared/marketIntelligence.ts';

export type {
  CombinationRule,
  ConditionalScenario,
  ConflictItem,
  FiveQuestionItem,
  GuideTone,
  MarketIntelligenceSynthesis,
};
export { INDICATOR_COMBINATION_RULES };

export type IndicatorGuideId =
  | 'trend_regime'
  | 'adx'
  | 'sma_50_200'
  | 'sma_ema_20'
  | 'market_structure'
  | 'range_52w'
  | 'momentum_conf'
  | 'rsi'
  | 'macd'
  | 'stoch_williams'
  | 'relative_strength'
  | 'rvol'
  | 'obv'
  | 'atr'
  | 'bollinger'
  | 'macro_dxy'
  | 'macro_us10y'
  | 'macro_vix'
  | 'l2_orderbook'
  | 'binance_futures';

export interface GuideLiveContext {
  ticker: string;
  assetName: string;
  assetType: string;
  currentPrice: number;
  indicators: Record<string, number | null>;
  telemetry?: AssetTelemetry | null;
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

export interface IndicatorGuideDetail {
  id: IndicatorGuideId;
  title: string;
  group: 'Trend & Struktura' | 'Momentum & Relativna snaga' | 'Volumen & Volatilnost' | 'Makro & Tokovi';
  whatItMeasures: string;
  howCalculated: string;
  thresholds: Array<{ zone: string; meaning: string }>;
  limitations: string[];
  combinationTips: string;
  evaluate: (ctx: GuideLiveContext) => {
    currentValue: string;
    summary: string;
    tone: GuideTone;
  };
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

export const INDICATOR_GUIDE_CATALOG: Record<IndicatorGuideId, IndicatorGuideDetail> = {
  trend_regime: {
    id: 'trend_regime',
    title: 'Trend Režim (200D)',
    group: 'Trend & Struktura',
    whatItMeasures:
      'Određuje širu tržišnu fazu instrumenta: da li se nalazi u stabilnom uzlaznom trendu, silaznom trendu, fazi prelaza ili bočnom kretanju.',
    howCalculated:
      'Market Pulse ne posmatra samo odnos Cena vs SMA(200), već kombinuje SMA(50), SMA(200), nagib oba proseka (±0.25%), ADX(14) i odnos +DI / -DI. Na primer, STRONG_UPTREND zahteva cenu iznad SMA(50) i SMA(200), ADX ≥ 24, +DI ≥ -DI i rastući SMA(50); TRANSITION nastaje kada je cena između SMA(50) i SMA(200) ili kada dugoročni prosek još uvek ide suprotno od cene.',
    thresholds: [
      { zone: 'STRONG_UPTREND / UPTREND', meaning: 'Cena je iznad ključnih proseka sa konstruktivnom strukturom.' },
      { zone: 'TRANSITION', meaning: 'Cena i proseci su u raskoraku — moguća promena faze ili retest.' },
      { zone: 'RANGE', meaning: 'ADX < 18 i ravni proseci — tržište bez jasnog smera.' },
      { zone: 'DOWNTREND / STRONG_DOWNTREND', meaning: 'Cena je ispod SMA(50) i SMA(200) uz dominaciju prodavaca.' },
    ],
    limitations: [
      'Pokretni proseci kasne za naglim promenama cene, pa se preokret uvek vidi na ceni pre nego što se režim zvanično promeni.',
      'Oznaka DOWNTREND opisuje trenutno stanje strukture, a ne garanciju da će pad trajati zauvek.',
    ],
    combinationTips:
      'Uvek čitaj zajedno sa ADX(14) i odnosom SMA(50)/SMA(200) kako bi prepoznao da li je trend zreo, u nastajanju ili u tranziciji.',
    evaluate: (ctx) => {
      const regime = ctx.trendRegime || 'RANGE';
      const dist = num(ctx.indicators.Dist_SMA200_pct);
      const distText =
        dist !== null
          ? `Cena je ${Math.abs(dist).toFixed(1)}% ${dist >= 0 ? 'iznad' : 'ispod'} SMA(200).`
          : 'Udaljenost od 200D proseka se procenjuje na osnovu kraće istorije.';
      const tone: GuideTone =
        regime === 'STRONG_UPTREND' || regime === 'UPTREND'
          ? 'bull'
          : regime === 'STRONG_DOWNTREND' || regime === 'DOWNTREND'
            ? 'bear'
            : regime === 'TRANSITION'
              ? 'warn'
              : 'neutral';
      return {
        currentValue: regime,
        summary: `${distText} Trenutna klasifikacija (${regime}) služi kao osnovni filter smera pre gledanja ulaznih oscilatora.`,
        tone,
      };
    },
  },

  adx: {
    id: 'adx',
    title: 'ADX (14) & +DI / -DI',
    group: 'Trend & Struktura',
    whatItMeasures:
      'ADX meri isključivo jačinu trenda (bez obzira na smer), dok +DI i -DI pokazuju da li trenutno dominiraju kupci ili prodavci.',
    howCalculated:
      'Izračunava se na 14 dnevnih sveća preko usmerenog kretanja (+DM i -DM), normalizovanog kroz True Range. ADX je izglađeni prosek razlike između +DI i -DI.',
    thresholds: [
      { zone: '0 – 20', meaning: 'Slab trend ili bočna konsolidacija (oscilatori rade bolje od trend strategija).' },
      { zone: '20 – 25', meaning: 'Trend počinje da dobija zamah — prelazna zona.' },
      { zone: '25 – 40', meaning: 'Jasno definisan i aktivan trend u smeru jačeg DI.' },
      { zone: '> 40', meaning: 'Veoma snažan trend, ali i povišen rizik od kratkoročnog zamora.' },
    ],
    limitations: [
      'Visok ADX ne znači rast — može značiti jednako snažan pad ako je -DI > +DI.',
      'Samo na osnovu jedne vrednosti ADX-a ne znamo da li trend ubrzava ili već slabi.',
    ],
    combinationTips:
      'Kombinuj ADX sa ±DI linijama za smer i RVOL-om da potvrdiš da li jačanje trenda prati i pojačan promet.',
    evaluate: (ctx) => {
      const adx = num(ctx.indicators.ADX_14);
      const plus = num(ctx.indicators.Plus_DI_14);
      const minus = num(ctx.indicators.Minus_DI_14);
      if (adx === null) {
        return { currentValue: 'N/A', summary: 'Nedovoljno istorijskih sveća za ADX(14).', tone: 'neutral' };
      }
      const dir =
        plus !== null && minus !== null
          ? plus > minus
            ? 'kupci dominiraju (+DI > -DI)'
            : 'prodavci dominiraju (-DI > +DI)'
          : 'smer je neutralan';
      const strength =
        adx >= 25
          ? 'izražen aktivan trend'
          : adx >= 20
            ? 'trend u razvoju blizu praga od 25'
            : 'odsustvo snažnog trenda (range)';
      const tone: GuideTone =
        adx < 20 ? 'neutral' : plus !== null && minus !== null && minus > plus ? 'bear' : 'bull';
      return {
        currentValue: `ADX ${adx.toFixed(1)} (+${plus?.toFixed(0) ?? 'N/A'} / -${minus?.toFixed(0) ?? 'N/A'})`,
        summary: `ADX od ${adx.toFixed(1)} ukazuje na ${strength}, pri čemu ${dir}.`,
        tone,
      };
    },
  },

  sma_50_200: {
    id: 'sma_50_200',
    title: 'SMA (50) / SMA (200)',
    group: 'Trend & Struktura',
    whatItMeasures:
      'Poredi srednjoročni (50 trgovačkih dana) i dugoročni (200 trgovačkih dana) prosek cene kako bi ocenio dublju strukturu tržišta.',
    howCalculated:
      'Jednostavan aritmetički prosek cena zatvaranja tokom poslednjih 50 i 200 perioda. Dodatno pratimo i nagib SMA(50) tokom poslednjih sesija.',
    thresholds: [
      { zone: 'SMA(50) > SMA(200)', meaning: 'Istorijski pozitivna struktura (često nakon Golden Cross-a).' },
      { zone: 'SMA(50) < SMA(200)', meaning: 'Istorijski negativna struktura (nakon Death Cross-a).' },
      { zone: 'Cena < SMA(200) dok SMA(50) > SMA(200)', meaning: 'Raskorak: cena slabi pre sporih proseka.' },
    ],
    limitations: [
      'Cross signali su spori indikatori i često se dešavaju kada je značajan deo pokreta već prošao.',
      'U bočnim tržištima SMA(50) i SMA(200) se mogu više puta ukrstiti bez pravog trenda.',
    ],
    combinationTips:
      'Proveri da li je trenutna cena sa iste strane SMA(200) kao i SMA(50); raskorak je rani znak pogoršanja ili oporavka strukture.',
    evaluate: (ctx) => {
      const sma50 = num(ctx.indicators.SMA_50);
      const sma200 = num(ctx.indicators.SMA_200);
      if (sma50 === null || sma200 === null) {
        return { currentValue: 'N/A', summary: 'Nedovoljno 200D podataka za poređenje proseka.', tone: 'neutral' };
      }
      const spreadPct = ((sma50 - sma200) / sma200) * 100;
      const conflictBelow = sma50 >= sma200 && ctx.currentPrice < sma200;
      const conflictAbove = sma50 < sma200 && ctx.currentPrice > sma200;
      if (conflictBelow) {
        return {
          currentValue: `${fmtPx(sma50, ctx.assetType)} / ${fmtPx(sma200, ctx.assetType)}`,
          summary: `SMA(50) je +${spreadPct.toFixed(2)}% iznad SMA(200), ali se trenutna cena već spustila ispod dugoročnog proseka — srednjoročna struktura slabi pre potvrde sporih proseka.`,
          tone: 'warn',
        };
      }
      if (conflictAbove) {
        return {
          currentValue: `${fmtPx(sma50, ctx.assetType)} / ${fmtPx(sma200, ctx.assetType)}`,
          summary: `SMA(50) je još ${spreadPct.toFixed(2)}% ispod SMA(200), ali cena je probila iznad dugoročnog proseka — potencijalna rana faza oporavka.`,
          tone: 'warn',
        };
      }
      const bull = sma50 >= sma200;
      return {
        currentValue: `${fmtPx(sma50, ctx.assetType)} / ${fmtPx(sma200, ctx.assetType)}`,
        summary: `SMA(50) je ${Math.abs(spreadPct).toFixed(2)}% ${bull ? 'iznad' : 'ispod'} SMA(200), što je usklađeno sa pozicijom cene.`,
        tone: bull ? 'bull' : 'bear',
      };
    },
  },

  sma_ema_20: {
    id: 'sma_ema_20',
    title: 'SMA (20) / EMA (20)',
    group: 'Trend & Struktura',
    whatItMeasures:
      'Meri kratkoročni swing trend (oko 3–4 nedelje na akcijama ili 20 dana u kriptu) i služi kao dinamička zona povlačenja.',
    howCalculated:
      'SMA(20) daje jednaku težinu svakom od poslednjih 20 zatvaranja, dok EMA(20) daje eksponencijalno veću težinu najskorijim cenama pa brže reaguje.',
    thresholds: [
      { zone: 'Cena > SMA(20) i EMA(20)', meaning: 'Kratkoročni zamah je pozitivan; EMA(20) često deluje kao podrška.' },
      { zone: 'Cena < SMA(20) i EMA(20)', meaning: 'Kratkoročni pritisak je negativan; 20D zona često deluje kao otpor.' },
      { zone: 'EMA(20) iznad/ispod SMA(20)', meaning: 'Pokazuje da li su najskorije sesije jače ili slabije od 20-dnevnog proseka.' },
    ],
    limitations: [
      'Samo ukrštanje EMA(20) i SMA(20) nije dovoljno za ulaz bez konteksta većeg trenda i podrške/otpora.',
    ],
    combinationTips:
      'Koristi odnos cene i EMA(20) u paru sa RSI(14) i Market Structure nivoima za praćenje povlačenja unutar trenda.',
    evaluate: (ctx) => {
      const sma20 = num(ctx.indicators.SMA_20);
      const ema20 = num(ctx.indicators.EMA_20);
      if (sma20 === null || ema20 === null) {
        return { currentValue: 'N/A', summary: 'Nedovoljno podataka za 20-dnevne proseke.', tone: 'neutral' };
      }
      const above = ctx.currentPrice >= sma20 && ctx.currentPrice >= ema20;
      const below = ctx.currentPrice < sma20 && ctx.currentPrice < ema20;
      const emaRelation =
        ema20 >= sma20
          ? 'EMA(20) je iznad SMA(20)'
          : 'EMA(20) je već pala ispod SMA(20)';
      return {
        currentValue: `${fmtPx(sma20, ctx.assetType)} / ${fmtPx(ema20, ctx.assetType)}`,
        summary: `${emaRelation}, dok se cena nalazi ${above ? 'iznad oba 20D proseka (kratkoročna prednost kupaca)' : below ? 'ispod oba 20D proseka (kratkoročna slabost)' : 'između SMA(20) i EMA(20) (zona odluke)'}.`,
        tone: above ? 'bull' : below ? 'bear' : 'warn',
      };
    },
  },

  market_structure: {
    id: 'market_structure',
    title: 'Struktura (Podrška / Otpor)',
    group: 'Trend & Struktura',
    whatItMeasures:
      'Identifikuje najbliže značajne cenovne zone gde su ranije reagovali kupci (podrška) ili prodavci (otpor), i meri udaljenost u ATR jedinicama.',
    howCalculated:
      'Market Pulse pronalazi lokalne swing ekstreme (pivot tačke) i grupiše istorijske nivoe, zatim računa udaljenost u % i u umnošcima ATR(14) kako bi uračunao volatilnost tog instrumenta.',
    thresholds: [
      { zone: '< 0.5 × ATR od otpora', meaning: 'Cena je neposredno ispod otpora — oprez za novi Long bez potvrđenog proboja.' },
      { zone: '< 0.5 × ATR od podrške', meaning: 'Cena testira zonu podrške — ključan test da li kupci brane nivo.' },
      { zone: 'Proboj uz RVOL > 1.2x', meaning: 'Veća verovatnoća da je proboj strukture validan.' },
    ],
    limitations: [
      'Podrška i otpor su cenovne zone, ne precizne linije u cent — nisu neprobojni zidovi.',
    ],
    combinationTips:
      'Uvek posmatraj udaljenost do podrške/otpora zajedno sa RVOL-om i ATR%-om pre procene R:R odnosa.',
    evaluate: (ctx) => {
      const ms = ctx.marketStructure;
      if (!ms) {
        return { currentValue: 'N/A', summary: 'Nivoi strukture nisu izračunati.', tone: 'neutral' };
      }
      const cautionNote = ms.entry_caution
        ? 'Cena je neposredno ispod otpora, pa prostor za dalji rast do barijere traži potvrdu proboja.'
        : ms.breakout_confirmed
          ? 'Strukturni proboj je tehnički potvrđen.'
          : 'Cena se kreće između najbliže podrške i otpora.';
      return {
        currentValue: `${fmtPx(ms.nearest_support, ctx.assetType)} / ${fmtPx(ms.nearest_resistance, ctx.assetType)}`,
        summary: `Podrška je na -${ms.dist_to_support_atr}×ATR, a otpor na +${ms.dist_to_resistance_atr}×ATR. ${cautionNote}`,
        tone: ms.entry_caution ? 'warn' : ms.breakout_confirmed ? 'bull' : 'neutral',
      };
    },
  },

  range_52w: {
    id: 'range_52w',
    title: '52W Opseg (Low – High)',
    group: 'Trend & Struktura',
    whatItMeasures:
      'Pokazuje najnižu i najvišu cenu tokom poslednje 52 nedelje (1 godina) i gde se trenutna cena nalazi unutar tog raspona (0%–100%).',
    howCalculated:
      'Pozicija (%) = (Trenutna cena − 52W Min) / (52W Max − 52W Min) × 100.',
    thresholds: [
      { zone: '0% – 30%', meaning: 'Donja trećina godišnjeg raspona — blizina godišnjeg dna.' },
      { zone: '30% – 70%', meaning: 'Sredina godišnjeg opsega.' },
      { zone: '70% – 100%', meaning: 'Gornja zona — snaga trenda ili test višegodišnjeg vrha.' },
    ],
    limitations: [
      'Blizina 52W minimuma NE znači automatski da je instrument "jeftin", kao što ni blizina 52W maksimuma ne znači da je "skup".',
    ],
    combinationTips:
      'Kombinuj 52W poziciju sa 1Y Max Drawdown-om i dugoročnim Trend Režimom za širi kontekst ciklusa.',
    evaluate: (ctx) => {
      const low52 = num(ctx.indicators.Low_52W);
      const high52 = num(ctx.indicators.High_52W);
      if (low52 === null || high52 === null || high52 <= low52) {
        return { currentValue: 'N/A', summary: 'Godišnji raspon nije dostupan.', tone: 'neutral' };
      }
      const pos = Math.max(0, Math.min(100, Math.round(((ctx.currentPrice - low52) / (high52 - low52)) * 100)));
      const zoneDesc =
        pos <= 35
          ? 'u donjem delu godišnjeg raspona (bliže godišnjem minimumu)'
          : pos >= 70
            ? 'u gornjoj zoni godišnjeg raspona (blizu maksimuma)'
            : 'u srednjem delu godišnjeg raspona';
      return {
        currentValue: `${pos}% (${fmtPx(low52, ctx.assetType)} – ${fmtPx(high52, ctx.assetType)})`,
        summary: `Trenutna cena je na ${pos}% godišnjeg raspona, odnosno ${zoneDesc}.`,
        tone: pos >= 70 ? 'bull' : pos <= 30 ? 'bear' : 'neutral',
      };
    },
  },

  momentum_conf: {
    id: 'momentum_conf',
    title: 'Momentum & Divergencija (25D)',
    group: 'Momentum & Relativna snaga',
    whatItMeasures:
      'Sažima usklađenost između kratkoročnog zamaha (RSI, 5D promena RSI), smera MACD histograma i detekcije klasičnih 25-dnevnih divergencija.',
    howCalculated:
      'CONFIRMED_BULL: RSI ≥ 52, MACD histogram > 0 i (histogram raste ili RSI 5D raste). CONFIRMED_BEAR: RSI ≤ 48, MACD histogram < 0 i (histogram pada ili RSI 5D pada). DIVERGENT se javlja isključivo kada 25D divergencija cene i RSI-a ide suprotno od glavnog trend režima.',
    thresholds: [
      { zone: 'CONFIRMED_BULL', meaning: 'RSI, MACD histogram i zamah potvrđuju rastući pritisak.' },
      { zone: 'CONFIRMED_BEAR', meaning: 'Potvrđen negativan zamah — nije isto što i klasična divergencija.' },
      { zone: 'DIVERGENT', meaning: 'Cena i RSI prave suprotne ekstreme u poslednjih 25 dana — upozorenje za trend.' },
      { zone: 'PARTIAL / WEAK', meaning: 'Signali nisu ujednačeni ili su blizu neutralne zone.' },
    ],
    limitations: [
      'CONFIRMED_BEAR označava potvrđenu slabost zamaha, a ne nužno da postoji bearish divergencija.',
    ],
    combinationTips:
      'Koristi zajedno sa Trend Režimom: kada su Trend i Momentum potvrda u istom smeru, struktura je doslednija nego kada su u konfliktu.',
    evaluate: (ctx) => {
      const conf = ctx.momentumConf || 'PARTIAL';
      const div = ctx.divergence || 'NONE';
      const histDir = ctx.macdHistDir || 'UNKNOWN';
      const tone: GuideTone =
        conf === 'CONFIRMED_BULL'
          ? 'bull'
          : conf === 'CONFIRMED_BEAR'
            ? 'bear'
            : conf === 'DIVERGENT'
              ? 'warn'
              : 'neutral';
      return {
        currentValue: `${conf}${div !== 'NONE' ? ` · DIV ${div}` : ''}`,
        summary: `Status ${conf} (MACD histogram: ${histDir}, 25D divergencija: ${div}). ${conf === 'CONFIRMED_BEAR' ? 'Ovo znači potvrđen negativan momentum po RSI+MACD pravilima, odvojeno od klasične divergencije.' : ''}`.trim(),
        tone,
      };
    },
  },

  rsi: {
    id: 'rsi',
    title: 'RSI (14)',
    group: 'Momentum & Relativna snaga',
    whatItMeasures:
      'Meri relativni odnos nedavnih dobitaka i gubitaka cene na skali od 0 do 100 kako bi ocenio snagu trenutnog zamaha.',
    howCalculated:
      'Wilder-ov izglađeni prosek pozitivnih i negativnih dnevnih zatvaranja tokom poslednjih 14 perioda.',
    thresholds: [
      { zone: '> 70', meaning: 'Prekupljenost — snažan zamah, ali raste rizik kratke korekcije.' },
      { zone: '50 – 70', meaning: 'Pozitivan, konstruktivan momentum.' },
      { zone: '30 – 50', meaning: 'Negativan ili oslabljen momentum.' },
      { zone: '< 30', meaning: 'Preprodatost — ekstremna slabost sa mogućnošću tehničkog odbitka.' },
    ],
    limitations: [
      'RSI ispod 30 NIJE automatski signal za kupovinu — u jakim silaznim trendovima RSI može nedeljama ostati između 20 i 35.',
    ],
    combinationTips:
      'Prati smer RSI-a (5D promenu) zajedno sa zonama podrške/otpora i MACD histogramom.',
    evaluate: (ctx) => {
      const rsi = num(ctx.indicators.RSI_14);
      const rsi5d = num(ctx.indicators.RSI_5d_change);
      if (rsi === null) {
        return { currentValue: 'N/A', summary: 'RSI(14) nije dostupan.', tone: 'neutral' };
      }
      const trendText =
        rsi > 70
          ? 'u zoni prekupljenosti (>70)'
          : rsi < 30
            ? 'u zoni preprodatosti (<30) — moguć kratkoročni odbitak, ali bez potvrde ne menja trend'
            : rsi >= 50
              ? 'u pozitivnoj zoni (50–70)'
              : 'u negativnoj zoni (30–50) i traži stabilizaciju';
      const deltaText = rsi5d !== null ? ` (5D promena: ${rsi5d >= 0 ? '+' : ''}${rsi5d.toFixed(1)})` : '';
      return {
        currentValue: rsi.toFixed(2),
        summary: `RSI(14) iznosi ${rsi.toFixed(2)}${deltaText} i nalazi se ${trendText}.`,
        tone: rsi >= 55 ? 'bull' : rsi <= 40 ? 'bear' : 'neutral',
      };
    },
  },

  macd: {
    id: 'macd',
    title: 'MACD (12, 26, 9)',
    group: 'Momentum & Relativna snaga',
    whatItMeasures:
      'Prati konvergenciju i divergenciju dve eksponencijalne prosečne vrednosti cene i pokazuje promenu zamaha.',
    howCalculated:
      'MACD linija = EMA(12) − EMA(26). Signal linija = EMA(9) same MACD linije. Histogram = MACD − Signal.',
    thresholds: [
      { zone: 'MACD > Signal', meaning: 'Kratkoročni zamah je snažniji od svog 9-dnevnog proseka.' },
      { zone: 'MACD < Signal', meaning: 'Negativan ili slabeći zamah.' },
      { zone: 'Histogram RISING / FALLING', meaning: 'Pokazuje da li se pritisak ubrzava ili već popušta pre samog ukrštanja.' },
    ],
    limitations: [
      'Apsolutna vrednost MACD-a zavisi od cene instrumenta (ne može se direktno porediti između akcije od $50 i indeksa od 50,000).',
      'U bočnom kretanju daje kasne signale.',
    ],
    combinationTips:
      'Prati smer histograma (da li postaje manje negativan) u paru sa ADX-om i cenom oko SMA(20).',
    evaluate: (ctx) => {
      const macd = num(ctx.indicators.MACD);
      const sig = num(ctx.indicators.MACD_signal);
      const hist = num(ctx.indicators.MACD_histogram);
      if (macd === null || sig === null) {
        return { currentValue: 'N/A', summary: 'MACD podaci nisu dostupni.', tone: 'neutral' };
      }
      const aboveSig = macd >= sig;
      return {
        currentValue: `${macd.toFixed(2)} (Sig ${sig.toFixed(2)})`,
        summary: `MACD je ${aboveSig ? 'iznad' : 'ispod'} signalne linije${hist !== null ? ` (Histogram ${hist.toFixed(2)}, pravac ${ctx.macdHistDir || 'FLAT'})` : ''}, što ukazuje na ${aboveSig ? 'pozitivan' : 'negativan'} kratkoročni momentum.`,
        tone: aboveSig ? 'bull' : 'bear',
      };
    },
  },

  stoch_williams: {
    id: 'stoch_williams',
    title: 'Stochastic K / Williams %R',
    group: 'Momentum & Relativna snaga',
    whatItMeasures:
      'Dva brza oscilatora koja porede trenutnu cenu zatvaranja sa ukupnim rasponom (High–Low) tokom poslednjih 14 sesija.',
    howCalculated:
      'Stochastic %K ide od 0 do 100 (>80 prekupljeno, <20 preprodato). Williams %R ide od -100 do 0 (>-20 prekupljeno, <-80 preprodato) i matematički je komplementaran sa %K.',
    thresholds: [
      { zone: 'Stoch < 20 / W%R < -80', meaning: 'Cena zatvara blizu samog dna 14-dnevnog opsega (ekstremna slabost / mogući odbitak).' },
      { zone: '20 – 80 / -80 do -20', meaning: 'Neutralan kratkoročni tajming.' },
      { zone: 'Stoch > 80 / W%R > -20', meaning: 'Cena zatvara blizu samog vrha 14-dnevnog opsega (kratkoročno pregrejano).' },
    ],
    limitations: [
      'Kod snažnog trenda ovi oscilatori mogu ostati zalepljeni blizu 0 ili 100 više dana uzastopno — ekstremna vrednost sama po sebi nije okidač za suprotnu poziciju.',
    ],
    combinationTips:
      'Koristi isključivo za fini tajming ulaza tek nakon što Trend Režim i Podrška/Otpor definišu kontekst.',
    evaluate: (ctx) => {
      const k = num(ctx.indicators.Stochastic_K);
      const w = num(ctx.indicators.Williams_R);
      if (k === null || w === null) {
        return { currentValue: 'N/A', summary: 'Brzi oscilatori nisu dostupni.', tone: 'neutral' };
      }
      if (k < 20) {
        return {
          currentValue: `${k.toFixed(1)} / ${w.toFixed(1)}`,
          summary: `Oba oscilatora su u zoni ekstremne kratkoročne slabosti (<20 / <-80). To često prethodi tehničkom odbitku, ali bez stabilizacije cene nije pouzdan signal kupovine.`,
          tone: 'warn',
        };
      }
      if (k > 80) {
        return {
          currentValue: `${k.toFixed(1)} / ${w.toFixed(1)}`,
          summary: `Oba oscilatora su u zoni kratkoročne prekupljenosti (>80 / >-20) — cena zatvara blizu vrha dvonedeljnog raspona.`,
          tone: 'warn',
        };
      }
      return {
        currentValue: `${k.toFixed(1)} / ${w.toFixed(1)}`,
        summary: 'Brzi oscilatori su u uravnoteženoj zoni bez kratkoročnog ekstrema.',
        tone: 'neutral',
      };
    },
  },

  relative_strength: {
    id: 'relative_strength',
    title: 'Relativna snaga (RS), Spread, Beta & 1Y Rizik',
    group: 'Momentum & Relativna snaga',
    whatItMeasures:
      'Poredi učinak instrumenta sa referentnim tržištem (S&P 500 ili BTC za altkoine), uz istorijsku osetljivost (Beta), realizovanu volatilnost i 1Y Max Drawdown.',
    howCalculated:
      'RS Spread = prinos instrumenta − prinos benchmarka u procentnim poenima (30D za kripto, 21 trgovački dan za TradFi). Prag ±2.0 pp deli OUTPERFORM, INLINE i UNDERPERFORM. Beta(1Y), realizovana volatilnost (annualizovana √252 ili √365) i Max Drawdown računaju se na poslednjih 12 meseci.',
    thresholds: [
      { zone: 'Spread ≥ +2.0 pp (OUTPERFORM)', meaning: 'Instrument jasno nadmašuje benchmark.' },
      { zone: '-2.0 do +2.0 pp (INLINE)', meaning: 'Kreće se približno u skladu sa benchmarkom.' },
      { zone: 'Spread ≤ -2.0 pp (UNDERPERFORM)', meaning: 'Zaostaje za tržištem.' },
    ],
    limitations: [
      'Pozitivan RS spread ne znači pozitivan prinos — instrument može pasti -5% i imati RS +1 pp ako je S&P 500 pao -6%.',
      'Beta, volatilnost i Max Drawdown su istorijske mere rizika, ne prognoze.',
    ],
    combinationTips:
      'Uporedi 5D i 60D spread: ako je 60D pozitivan a 5D negativan, instrument možda tek počinje kratkoročno da gubi relativno vođstvo.',
    evaluate: (ctx) => {
      const rs = ctx.relStrength;
      if (!rs) {
        return {
          currentValue: 'N/A',
          summary: 'Relativna snaga nije primenljiva ili benchmark podaci nisu učitani (npr. sam S&P 500).',
          tone: 'neutral',
        };
      }
      const bothNegPositiveSpread = rs.asset_return_30d < 0 && rs.spread_pct > 0;
      return {
        currentValue: `${rs.spread_pct >= 0 ? '+' : ''}${rs.spread_pct}% vs ${rs.benchmark} (${rs.status})`,
        summary: `${ctx.ticker} je ostvario ${rs.asset_return_30d}% u 30D naspram ${rs.benchmark} (${rs.benchmark_return_30d}%). ${bothNegPositiveSpread ? 'Uprkos negativnom apsolutnom prinosu, instrument pada sporije od benchmarka (relativna otpornost).' : ''} Beta 1Y: ${rs.beta_1y ?? 'N/A'}, Max Drawdown 1Y: ${rs.max_drawdown_1y_pct ?? 'N/A'}%.`.trim(),
        tone: rs.status === 'OUTPERFORM' ? 'bull' : rs.status === 'UNDERPERFORM' ? 'bear' : 'neutral',
      };
    },
  },

  rvol: {
    id: 'rvol',
    title: 'Relativni Volumen (RVOL)',
    group: 'Volumen & Volatilnost',
    whatItMeasures:
      'Meri koliko je trenutni obim trgovanja intenzivan u poređenju sa 20-dnevnim prosečnim volumenom.',
    howCalculated:
      'RVOL = Trenutni volumen / Prosečni volumen (20D). Tokom otvorene američke berzanske sesije, Market Pulse proporcijalno prilagođava RVOL proteklom delu dana kako rani sati ne bi izgledali veštački nisko.',
    thresholds: [
      { zone: '< 0.80x', meaning: 'Ispodprosečna aktivnost — cenovni pomak nema jaku potvrdu prometa.' },
      { zone: '0.80x – 1.20x', meaning: 'Uobičajen dnevni promet.' },
      { zone: '1.20x – 1.50x', meaning: 'Pojačano interesovanje učesnika.' },
      { zone: '> 1.50x', meaning: 'Izrazito visok volumen — često prati proboje ili kapitulacije.' },
    ],
    limitations: [
      'RVOL pokazuje ukupnu aktivnost, ali sam po sebi ne kaže da li preovlađuju kupci ili prodavci.',
    ],
    combinationTips:
      'Posmatraj RVOL zajedno sa OBV(10D) tokom i reakcijom cene na ključnim nivoima podrške/otpora.',
    evaluate: (ctx) => {
      const rvol = num(ctx.rvol ?? ctx.indicators.RVOL);
      if (rvol === null) {
        return { currentValue: 'N/A', summary: 'Podaci o relativnom volumenu nisu dostupni.', tone: 'neutral' };
      }
      const desc =
        rvol >= 1.5
          ? 'značajno povišen promet koji snažno potvrđuje tekući pomak'
          : rvol >= 1.1
            ? 'blago pojačanu aktivnost tržišta'
            : rvol < 0.8
              ? 'ispodprosečno trgovanje — kretanje cene nema široku podršku obima'
              : 'uobičajen obim trgovanja u okviru proseka';
      return {
        currentValue: `${rvol.toFixed(2)}x`,
        summary: `RVOL od ${rvol.toFixed(2)}x označava ${desc}.`,
        tone: rvol >= 1.2 ? 'bull' : rvol < 0.8 ? 'warn' : 'neutral',
      };
    },
  },

  obv: {
    id: 'obv',
    title: 'OBV Tok (10D, ±12%)',
    group: 'Volumen & Volatilnost',
    whatItMeasures:
      'Ocenjuje da li je u poslednjih 10 sesija više volumena bilo koncentrisano u danima rasta (akumulacija) ili danima pada (distribucija).',
    howCalculated:
      'Market Pulse ne koristi procentualnu promenu kumulativnog OBV-a (koja može biti nestabilna oko nule), već računa neto usmereni 10D odnos volumena: (Σ volumen dana rasta − Σ volumen dana pada) / ukupan 10D volumen × 100. Vrednost je uvek između -100% i +100%.',
    thresholds: [
      { zone: '≥ +12% (AKUMULACIJA)', meaning: 'Veći deo volumena u poslednjih 10 dana ostvario se tokom dana rasta.' },
      { zone: '-12% do +12% (NEUTRALNO)', meaning: 'Uravnotežen tok kupovnog i prodajnog volumena.' },
      { zone: '≤ -12% (DISTRIBUCIJA)', meaning: 'Prodajni pritisak dominira u raspodeli 10-dnevnog volumena.' },
    ],
    limitations: [
      'Pokazuje strukturu toka u poslednjih 10 dana, ali uz nizak RVOL negativan OBV ne mora značiti paničnu rasprodaju.',
    ],
    combinationTips:
      'Kada je OBV u DISTRIBUCIJI, a RVOL visok (>1.2x), prodajni pritisak je znatno snažniji nego kada je RVOL ispod proseka.',
    evaluate: (ctx) => {
      const trend = ctx.obvTrend || 'NEUTRALNO';
      const pct = num(ctx.telemetry?.obv_trend_pct ?? ctx.indicators.OBV_trend_pct);
      const pctStr = pct !== null ? ` (${pct >= 0 ? '+' : ''}${pct}%)` : '';
      return {
        currentValue: `${trend}${pctStr}`,
        summary:
          trend === 'AKUMULACIJA'
            ? `Neto 10D volumenski tok${pctStr} prelazi prag od +12%, što podržava hipotezu o kupovnoj akumulaciji.`
            : trend === 'DISTRIBUCIJA'
              ? `Neto 10D volumenski tok${pctStr} je ispod praga od -12%, što potvrđuje da je veći deo skorašnjeg prometa bio na danima pada.`
              : `Neto 10D volumenski tok${pctStr} ostaje unutar ±12% praga bez jasne dominacije kupaca ili prodavaca.`,
        tone: trend === 'AKUMULACIJA' ? 'bull' : trend === 'DISTRIBUCIJA' ? 'bear' : 'neutral',
      };
    },
  },

  atr: {
    id: 'atr',
    title: 'ATR (14)',
    group: 'Volumen & Volatilnost',
    whatItMeasures:
      'Meri prosečan stvarni dnevni raspon cene (uključujući i gapove), pokazujući tipičnu volatilnost bez pokazivanja smera.',
    howCalculated:
      '14-dnevni prosek True Range-a (najveće od: High−Low, |High−PrevClose|, |Low−PrevClose|). ATR% = (ATR(14) / trenutna cena) × 100.',
    thresholds: [
      { zone: 'ATR% < 1.8%', meaning: 'Relativno mirna dnevna amplituda cene.' },
      { zone: '1.8% – 4.5%', meaning: 'Umeren raspon pogodan za standardni swing.' },
      { zone: '> 4.5%', meaning: 'Povišene dnevne oscilacije — traži širi Stop i manju poziciju.' },
    ],
    limitations: [
      'ATR ne govori da li će cena ići gore ili dole, već koliko daleko u proseku može da osciluje u jednom danu.',
    ],
    combinationTips:
      'U Market Pulse-u ATR služi za merenje udaljenosti do podrške/otpora i kalibraciju Stop-Loss nivoa van uobičajenog dnevnog šuma.',
    evaluate: (ctx) => {
      const atr = num(ctx.indicators.ATR_14);
      const atrPct = num(ctx.indicators.ATR_pct);
      if (atr === null) {
        return { currentValue: 'N/A', summary: 'ATR(14) nije dostupan.', tone: 'neutral' };
      }
      const pctText = atrPct !== null ? `${atrPct.toFixed(2)}%` : 'N/A';
      return {
        currentValue: `${fmtPx(atr, ctx.assetType)} (${pctText})`,
        summary: `Tipičan dnevni raspon iznosi oko ${fmtPx(atr, ctx.assetType)} (${pctText} cene), pa udaljenost od 1.5×ATR iznosi ${fmtPx(atr * 1.5, ctx.assetType)}.`,
        tone: atrPct !== null && atrPct > 4.5 ? 'warn' : 'neutral',
      };
    },
  },

  bollinger: {
    id: 'bollinger',
    title: 'Bollinger opseg (20, 2σ)',
    group: 'Volumen & Volatilnost',
    whatItMeasures:
      'Statistički koridor volatilnosti oko 20-dnevnog proseka cene.',
    howCalculated:
      'Srednja linija = SMA(20). Gornja granica = SMA(20) + 2 standardne devijacije. Donja granica = SMA(20) − 2 standardne devijacije.',
    thresholds: [
      { zone: 'Cena uz gornju granicu', meaning: 'Visok uzlazni zamah ili kratkoročno zategnuta cena.' },
      { zone: 'Unutar opsega', meaning: 'Normalna raspodela cene oko 20D proseka.' },
      { zone: 'Cena uz donju granicu', meaning: 'Jak prodajni pritisak ili statistički niska tačka blizu kratkoročnog ekstrema.' },
    ],
    limitations: [
      'Dodir donje Bollinger granice nije automatski "buy" signal — u trendu cena može "šetati uz donju traku" danima.',
    ],
    combinationTips:
      'Uporedi širinu Bollinger opsega sa ADX-om i RSI-jem da razlikuješ početak trenda od povratka ka SMA(20).',
    evaluate: (ctx) => {
      const low = num(ctx.indicators.BB_lower);
      const up = num(ctx.indicators.BB_upper);
      if (low === null || up === null) {
        return { currentValue: 'N/A', summary: 'Bollinger granice nisu dostupne.', tone: 'neutral' };
      }
      const nearHigh = ctx.currentPrice >= up * 0.99;
      const nearLow = ctx.currentPrice <= low * 1.01;
      return {
        currentValue: `${fmtPx(low, ctx.assetType)} – ${fmtPx(up, ctx.assetType)}`,
        summary: nearHigh
          ? 'Cena se nalazi uz gornju Bollinger granicu — visok zamah uz moguću kratku pauzu.'
          : nearLow
            ? 'Cena je uz donju Bollinger granicu — snažan pritisak prodaje ili potencijalna zona povratka ka SMA(20).'
            : 'Cena se kreće unutar standardnog 2σ opsega volatilnosti.',
        tone: nearHigh || nearLow ? 'warn' : 'neutral',
      };
    },
  },

  macro_dxy: {
    id: 'macro_dxy',
    title: 'US Dollar Index (DXY)',
    group: 'Makro & Tokovi',
    whatItMeasures:
      'Prati snagu američkog dolara u odnosu na korpu glavnih svetskih valuta.',
    howCalculated:
      'Dnevno zatvaranje DXY indeksa (Yahoo Finance 1D podaci) sa 1D i 20D procentualnom promenom.',
    thresholds: [
      { zone: 'DXY jača (20D > +1.5%)', meaning: 'Često stvara pritisak na zlato, robe i rizične aktive.' },
      { zone: 'DXY slabi (20D < -1.5%)', meaning: 'Povlačenje dolara obično olakšava likvidnost za akcije i sirovine.' },
    ],
    limitations: [
      'Veza sa dolarom nije uvek linearna i može varirati u zavisnosti od makro režima.',
    ],
    combinationTips:
      'Posmatraj DXY zajedno sa US 10Y prinosom i VIX-om kao kontekst šireg tržišta, ne kao okidač za pojedinačnu akciju.',
    evaluate: (ctx) => {
      const dxy = ctx.macroContext?.dxy;
      if (!dxy) return { currentValue: 'N/A', summary: 'DXY podaci nisu učitani.', tone: 'neutral' };
      return {
        currentValue: `${dxy.value.toFixed(2)} (20D ${dxy.change_20d_pct >= 0 ? '+' : ''}${dxy.change_20d_pct.toFixed(2)}%)`,
        summary:
          dxy.change_20d_pct >= 1
            ? 'Dolar je ojačao u poslednjih 20 dana, što može predstavljati makro vetar u prsa za rizične aktive i robe u USD.'
            : dxy.change_20d_pct <= -1
              ? 'Slabljenje dolara tokom 20D daje povoljniju makro pozadinu.'
              : 'Dolar se kreće u relativno stabilnom opsegu bez jakog makro pritiska.',
        tone: dxy.change_20d_pct >= 1.5 ? 'warn' : dxy.change_20d_pct <= -1.5 ? 'bull' : 'neutral',
      };
    },
  },

  macro_us10y: {
    id: 'macro_us10y',
    title: 'US 10Y Prinos',
    group: 'Makro & Tokovi',
    whatItMeasures:
      'Prinos na 10-godišnje američke državne obveznice — ključna svetska referenca za cenu kapitala i diskontne stope.',
    howCalculated:
      'Nivo prinosa u procentima (npr. 4.35%) uz relativnu promenu indeksa tokom 1D i 20D.',
    thresholds: [
      { zone: 'Brz rast prinosa', meaning: 'Veći pritisak na valuacije tehnoloških akcija i rastućih sektora.' },
      { zone: 'Pad ili stabilizacija prinosa', meaning: 'Rasterećenje uslova finansiranja i podrška akcijama/zlatu.' },
    ],
    limitations: [
      'Promena prinosa u procentima (npr. -5% relativno na prinos) nije isto što i promena u procentnim poenima / baznim poenima.',
    ],
    combinationTips:
      'Prati zajedno sa DXY i relativnom snagom sektora.',
    evaluate: (ctx) => {
      const y = ctx.macroContext?.us10y;
      if (!y) return { currentValue: 'N/A', summary: 'US 10Y prinos nije učitan.', tone: 'neutral' };
      return {
        currentValue: `${y.value.toFixed(2)}% (20D ${y.change_20d_pct >= 0 ? '+' : ''}${y.change_20d_pct.toFixed(2)}%)`,
        summary: `Desetogodišnji prinos stoji na ${y.value.toFixed(2)}%. ${y.change_20d_pct < 0 ? 'Pad prinosa u poslednjih 20 dana ublažava pritisak na vrednovanja.' : 'Rast prinosa povećava oprez kod kamatno osetljivih sektora.'}`,
        tone: y.change_20d_pct > 5 ? 'warn' : y.change_20d_pct < -5 ? 'bull' : 'neutral',
      };
    },
  },

  macro_vix: {
    id: 'macro_vix',
    title: 'VIX Volatilnost',
    group: 'Makro & Tokovi',
    whatItMeasures:
      'Tržišno očekivanje 30-dnevne volatilnosti S&P 500 indeksa izvedeno iz cena opcija.',
    howCalculated:
      'Zvanični CBOE VIX indeks sa dnevnom i 20-dnevnom promenom.',
    thresholds: [
      { zone: '< 15', meaning: 'Mirno tržišno okruženje (niska očekivana volatilnost).' },
      { zone: '15 – 20', meaning: 'Umerena, normalna očekivana volatilnost.' },
      { zone: '20 – 30', meaning: 'Povišena očekivana volatilnost i nervoza tržišta.' },
      { zone: '> 30', meaning: 'Izrazito turbulentno tržište — oprez sa veličinom pozicija.' },
    ],
    limitations: [
      'VIX meri očekivanu amplitudu oscilacija, a ne garantovan pad cene.',
    ],
    combinationTips:
      'Kada je VIX > 20, očekuj šire dnevne skokove i na pojedinačnim akcijama i drži disciplinovan ATR Stop.',
    evaluate: (ctx) => {
      const vix = ctx.macroContext?.vix;
      if (!vix) return { currentValue: 'N/A', summary: 'VIX podaci nisu učitani.', tone: 'neutral' };
      return {
        currentValue: `${vix.value.toFixed(2)}`,
        summary:
          vix.value >= 25
            ? 'VIX iznad 25 signalizira visoku očekivanu volatilnost na tržištu akcija.'
            : vix.value >= 20
              ? 'VIX između 20 i 25 ukazuje na povišenu tržišnu osetljivost.'
              : 'VIX ispod 20 ukazuje na relativno mirnije opšte uslove.',
        tone: vix.value >= 25 ? 'bear' : vix.value >= 20 ? 'warn' : 'bull',
      };
    },
  },

  l2_orderbook: {
    id: 'l2_orderbook',
    title: 'Kumulativni L2 Order Book',
    group: 'Makro & Tokovi',
    whatItMeasures:
      'Meri dubinu aktivnih limit kupovnih (Bid) i prodajnih (Ask) naloga u zoni ±2% i ±5% oko trenutne cene na Binance spot knjizi.',
    howCalculated:
      'Imbalans ±2% = (Bid USD − Ask USD) / (Bid USD + Ask USD) × 100. Takođe izdvaja najveći koncentrisani zid podrške i otpora.',
    thresholds: [
      { zone: 'Imbalans > +15%', meaning: 'Vidljivo veća pasivna kupovna likvidnost ispod cene.' },
      { zone: '-15% do +15%', meaning: 'Uravnotežena dubina knjige naloga.' },
      { zone: 'Imbalans < -15%', meaning: 'Veća ponuda prodajnih zidova iznad trenutne cene.' },
    ],
    limitations: [
      'Veliki limit zidovi mogu biti povučeni ili premešteni pre samog izvršenja (tzv. spoofing).',
    ],
    combinationTips:
      'Proveri da li se L2 zidovi poklapaju sa tehničkim nivoima podrške i otpora iz strukture cene.',
    evaluate: (ctx) => {
      const l2 = ctx.l2Zones;
      if (!l2) {
        return { currentValue: 'N/A', summary: 'L2 order book je dostupan za kripto parove.', tone: 'neutral' };
      }
      return {
        currentValue: `Imbalans ${l2.imbalance_2pct >= 0 ? '+' : ''}${l2.imbalance_2pct}%`,
        summary: `U ±2% zoni Bid dubina iznosi $${(l2.bid_usd_2pct / 1e6).toFixed(2)}M naspram Ask $${(l2.ask_usd_2pct / 1e6).toFixed(2)}M.`,
        tone: l2.imbalance_2pct > 15 ? 'bull' : l2.imbalance_2pct < -15 ? 'bear' : 'neutral',
      };
    },
  },

  binance_futures: {
    id: 'binance_futures',
    title: 'Binance Futures (Funding & Open Interest)',
    group: 'Makro & Tokovi',
    whatItMeasures:
      'Prati cenu finansiranja leverage pozicija (Funding Rate 8h) i ukupan kapital vezan u otvorenim fjučers ugovorima (Open Interest).',
    howCalculated:
      'Pozitivan Funding znači da long trejderi plaćaju short trejderima; ekstreman Funding (> +0.04%) upozorava na pretrpanost long strane.',
    thresholds: [
      { zone: 'Funding > +0.04%', meaning: 'Pregrejane long pozicije — povišen rizik od long squeeze korekcije.' },
      { zone: '-0.02% do +0.04%', meaning: 'Balansirano tržište derivata.' },
      { zone: 'Funding < -0.02%', meaning: 'Short pritisak — moguć short squeeze pri proboju otpora.' },
    ],
    limitations: [
      'Ekstreman Funding je upozorenje na pozicioniranje, a ne neposredan tajming preokreta.',
    ],
    combinationTips:
      'Uporedi Funding bias sa OBV tokom i cenom oko najbližeg otpora/podrške.',
    evaluate: (ctx) => {
      const fut = ctx.futures;
      if (!fut) {
        return { currentValue: 'N/A', summary: 'Derivatni podaci su dostupni za kripto parove.', tone: 'neutral' };
      }
      return {
        currentValue: `${fut.funding_rate_pct >= 0 ? '+' : ''}${fut.funding_rate_pct.toFixed(4)}%`,
        summary: `Status derivata je ${fut.bias === 'LONG_CROWDED' ? 'Pregrejan Long' : fut.bias === 'SHORT_CROWDED' ? 'Short Pritisak' : 'Balansiran'}.`,
        tone: fut.bias === 'LONG_CROWDED' ? 'warn' : fut.bias === 'SHORT_CROWDED' ? 'bull' : 'neutral',
      };
    },
  },
};

export function buildMarketIntelligenceSynthesis(ctx: GuideLiveContext): MarketIntelligenceSynthesis {
  return buildSharedMarketIntelligenceSynthesis({
    ...ctx,
    obvTrendPct: ctx.telemetry?.obv_trend_pct ?? null,
  });
}
