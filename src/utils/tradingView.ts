export function buildTradingViewUrl(
  ticker: string,
  assetType: string,
  assetId?: string
): string {
  const t = (ticker || '').trim().toUpperCase();
  const id = (assetId || '').trim().toLowerCase();
  const type = (assetType || '').trim().toLowerCase();

  let symbol = t || 'SPY';

  if (type === 'index') {
    if (t === 'SPX' || t === 'GSPC' || t === '^GSPC' || id === 's-p-500') {
      symbol = 'SP:SPX';
    } else if (t === 'NDX' || t === '^NDX' || t === 'IXIC' || t === '^IXIC' || id === 'nasdaq-100') {
      symbol = 'NASDAQ:NDX';
    } else if (t === 'DJI' || t === '^DJI' || id === 'dow-jones') {
      symbol = 'DJ:DJI';
    } else if (t === 'RUT' || t === '^RUT' || id === 'russell-2000') {
      symbol = 'TVC:RUT';
    } else if (t === 'VIX' || t === '^VIX') {
      symbol = 'CBOE:VIX';
    } else {
      symbol = t.replace(/^\^/, '');
    }
  } else if (type === 'commodity') {
    if (t === 'GC=F' || t === 'XAU' || t === 'GOLD' || t === 'XAUUSD' || id === 'gold') {
      symbol = 'COMEX:GC1!';
    } else if (t === 'SI=F' || t === 'XAG' || t === 'SILVER' || t === 'XAGUSD' || id === 'silver') {
      symbol = 'COMEX:SI1!';
    } else if (t === 'CL=F' || t === 'WTI' || id === 'wti-crude') {
      symbol = 'NYMEX:CL1!';
    } else if (t === 'BZ=F' || t === 'BRENT' || id === 'brent-crude') {
      symbol = 'ICEEUR:BRN1!';
    } else if (t === 'NG=F' || t === 'NATGAS' || id === 'natural-gas') {
      symbol = 'NYMEX:NG1!';
    } else if (t === 'HG=F' || t === 'COPPER' || id === 'copper') {
      symbol = 'COMEX:HG1!';
    } else {
      symbol = t.replace(/=F$/, '');
    }
  } else if (type === 'crypto') {
    const base = t.replace(/-(USD|USDT)$/i, '').replace(/USDT$/i, '') || t;
    if (['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDE', 'PYUSD'].includes(t)) {
      symbol = `CRYPTO:${t}USD`;
    } else {
      symbol = `BINANCE:${base}USDT`;
    }
  } else {
    symbol = t.replace(/^\^/, '');
  }

  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`;
}

export const RTH_ANALYZER_URL = 'https://rth-analyzer.vercel.app/';

export function getNewsImpactTag(item: {
  sentiment?: string;
  event_type?: string;
}): { label: string; toneClass: string } {
  const sent = (item.sentiment || '').trim().toLowerCase();
  const evt = (item.event_type || '').trim().toUpperCase();

  if (sent === 'positive' || sent === 'bullish') {
    return {
      label: 'Podrška ceni',
      toneClass: 'bg-green-400/10 text-green-400 border-green-400/20',
    };
  }
  if (sent === 'negative' || sent === 'bearish') {
    return {
      label: 'Pritisak na cenu',
      toneClass: 'bg-red-400/10 text-red-400 border-red-400/20',
    };
  }
  if (
    evt === 'EARNINGS' ||
    evt === 'GUIDANCE' ||
    evt === 'REGULATORY' ||
    evt === 'LITIGATION' ||
    evt === 'SEC_FILING'
  ) {
    return {
      label: 'Rizik iznenađenja',
      toneClass: 'bg-amber-400/10 text-amber-300 border-amber-400/25',
    };
  }
  return {
    label: 'Informativno',
    toneClass: 'bg-white/[0.04] text-slate-400 border-white/[0.08]',
  };
}
