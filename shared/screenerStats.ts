import type { AssetType, TrendRegime } from './types.ts';

export type ScreenerHeaderTone = 'positive' | 'negative' | 'neutral' | 'info';

export interface ScreenerHeaderCard {
  id: 'regime_200d' | 'top_mover' | 'best_rr' | 'crypto_global' | 'breadth_24h';
  title: string;
  value: string;
  subtitle: string;
  tone: ScreenerHeaderTone;
  targetAssetId?: string;
}

export interface ScreenerCardSourceItem {
  id: string;
  ticker: string;
  name: string;
  current_price: number;
  change_24h: number;
  isEtf?: boolean;
  screener?: {
    trend_regime: TrendRegime;
    direction: 'LONG' | 'SHORT' | 'NEUTRAL';
    risk_reward: number;
    in_entry_zone: boolean;
    is_stablecoin?: boolean;
  } | null;
}

export interface CryptoGlobalSummary {
  btcDominance?: number | null;
  fearGreedValue?: number | null;
  fearGreedLabel?: string | null;
}

export function computeScreenerHeaderCards(params: {
  assetType: AssetType | string;
  items: ScreenerCardSourceItem[];
  screenerLoading: boolean;
  scopeLabel?: string;
  cryptoGlobal?: CryptoGlobalSummary | null;
}): ScreenerHeaderCard[] {
  const { assetType, items, screenerLoading, scopeLabel, cryptoGlobal } = params;

  const nonStableItems = items.filter(
    (item) =>
      !item.screener?.is_stablecoin &&
      item.screener?.trend_regime !== 'STABLECOIN'
  );
  const pricedItems = nonStableItems.filter((item) => item.current_price > 0);
  const withScreener = nonStableItems.filter((item) => Boolean(item.screener));

  // 1. 200D Režim (% u UPTREND ili STRONG_UPTREND)
  let regimeCard: ScreenerHeaderCard;
  if (withScreener.length === 0) {
    regimeCard = {
      id: 'regime_200d',
      title: '200D Režim',
      value: screenerLoading ? 'Skenira...' : '—',
      subtitle: screenerLoading ? '200D trend analiza' : 'Nema skener podataka',
      tone: 'neutral',
    };
  } else {
    const uptrendCount = withScreener.filter(
      (item) =>
        item.screener?.trend_regime === 'UPTREND' ||
        item.screener?.trend_regime === 'STRONG_UPTREND'
    ).length;
    const pct = Math.round((uptrendCount / withScreener.length) * 100);
    const scopeSuffix = scopeLabel ? ` ${scopeLabel}` : '';
    regimeCard = {
      id: 'regime_200d',
      title: '200D Režim',
      value: `${pct}%`,
      subtitle: `${uptrendCount} od ${withScreener.length}${scopeSuffix} u uptrendu`,
      tone: pct >= 60 ? 'positive' : pct <= 35 ? 'negative' : 'neutral',
    };
  }

  // 2. Lider dana (najveći apsolutni 24h pokret)
  let leaderCard: ScreenerHeaderCard;
  if (pricedItems.length === 0) {
    leaderCard = {
      id: 'top_mover',
      title: 'Lider dana',
      value: '—',
      subtitle: 'Nema aktivnih cena',
      tone: 'neutral',
    };
  } else {
    let leader = pricedItems[0];
    for (let i = 1; i < pricedItems.length; i++) {
      if (Math.abs(pricedItems[i].change_24h || 0) > Math.abs(leader.change_24h || 0)) {
        leader = pricedItems[i];
      }
    }
    const chg = Number.isFinite(leader.change_24h) ? leader.change_24h : 0;
    leaderCard = {
      id: 'top_mover',
      title: 'Lider dana',
      value: `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
      subtitle: `${leader.ticker} · Najveći pokret`,
      tone: chg >= 0 ? 'positive' : 'negative',
      targetAssetId: leader.id,
    };
  }

  // 3. Najbolji R:R u trenutnoj korpi
  let bestRrCard: ScreenerHeaderCard;
  const rrCandidates = withScreener.filter(
    (item) =>
      item.screener &&
      Number.isFinite(item.screener.risk_reward) &&
      item.screener.risk_reward > 0
  );
  const directionalCandidates = rrCandidates.filter(
    (item) => item.screener?.direction === 'LONG' || item.screener?.direction === 'SHORT'
  );
  const pool = directionalCandidates.length > 0 ? directionalCandidates : rrCandidates;

  if (pool.length === 0) {
    bestRrCard = {
      id: 'best_rr',
      title: 'Najbolji R:R',
      value: screenerLoading && withScreener.length === 0 ? 'Skenira...' : '—',
      subtitle:
        screenerLoading && withScreener.length === 0
          ? 'Računanje R:R odnosa'
          : 'Nema aktivnog R:R',
      tone: 'neutral',
    };
  } else {
    let best = pool[0];
    for (let i = 1; i < pool.length; i++) {
      if ((pool[i].screener?.risk_reward || 0) > (best.screener?.risk_reward || 0)) {
        best = pool[i];
      }
    }
    const sc = best.screener!;
    const dirLabel =
      sc.direction === 'SHORT' ? 'SHORT' : sc.direction === 'LONG' ? 'LONG' : 'NEUTRAL';
    bestRrCard = {
      id: 'best_rr',
      title: 'Najbolji R:R',
      value: `1:${sc.risk_reward.toFixed(1)}`,
      subtitle: `${best.ticker} · ${dirLabel}${sc.in_entry_zone ? ' · Entry zona' : ''}`,
      tone: sc.risk_reward >= 2.0 ? 'positive' : 'neutral',
      targetAssetId: best.id,
    };
  }

  // 4. Za Kripto: BTC Dom & Fear & Greed; za ostale: 24h Širina korpe
  let fourthCard: ScreenerHeaderCard;
  const hasCryptoGlobal =
    assetType === 'crypto' &&
    cryptoGlobal &&
    ((cryptoGlobal.btcDominance != null && Number.isFinite(cryptoGlobal.btcDominance)) ||
      (cryptoGlobal.fearGreedValue != null && Number.isFinite(cryptoGlobal.fearGreedValue)));

  if (hasCryptoGlobal && cryptoGlobal) {
    const dom = cryptoGlobal.btcDominance;
    const fg = cryptoGlobal.fearGreedValue;
    const fgLabel = cryptoGlobal.fearGreedLabel || 'Neutral';
    const fgTone: ScreenerHeaderTone =
      fg != null && Number.isFinite(fg)
        ? fg > 50
          ? 'positive'
          : fg < 40
            ? 'negative'
            : 'neutral'
        : 'info';

    if (dom != null && Number.isFinite(dom)) {
      fourthCard = {
        id: 'crypto_global',
        title: 'BTC Dom & F&G',
        value: `${dom.toFixed(1)}%`,
        subtitle:
          fg != null && Number.isFinite(fg)
            ? `Fear & Greed: ${Math.round(fg)} · ${fgLabel}`
            : 'Globalna BTC dominanca',
        tone: fgTone,
      };
    } else {
      fourthCard = {
        id: 'crypto_global',
        title: 'Fear & Greed',
        value: `${Math.round(fg!)}`,
        subtitle: `${fgLabel} · Kripto sentiment`,
        tone: fgTone,
      };
    }
  } else if (pricedItems.length === 0) {
    fourthCard = {
      id: 'breadth_24h',
      title: '24h Širina korpe',
      value: '—',
      subtitle: 'Nema aktivnih cena',
      tone: 'neutral',
    };
  } else {
    const advancers = pricedItems.filter((item) => (item.change_24h || 0) >= 0).length;
    const decliners = pricedItems.length - advancers;
    const breadthPct = Math.round((advancers / pricedItems.length) * 100);
    fourthCard = {
      id: 'breadth_24h',
      title: '24h Širina korpe',
      value: `${breadthPct}%`,
      subtitle: `${advancers} u plusu · ${decliners} u minusu`,
      tone: breadthPct >= 60 ? 'positive' : breadthPct <= 40 ? 'negative' : 'neutral',
    };
  }

  return [regimeCard, leaderCard, bestRrCard, fourthCard];
}
