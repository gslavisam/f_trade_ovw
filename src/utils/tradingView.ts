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
    if (t === 'SPX' || t === 'GSPC' || t === '^GSPC' || id === '^gspc' || id === 's-p-500') {
      symbol = 'SP:SPX';
    } else if (t === 'IXIC' || t === '^IXIC' || id === '^ixic') {
      symbol = 'NASDAQ:IXIC';
    } else if (t === 'NDX' || t === '^NDX' || id === '^ndx' || id === 'nasdaq-100') {
      symbol = 'NASDAQ:NDX';
    } else if (t === 'DJI' || t === '^DJI' || id === '^dji' || id === 'dow-jones') {
      symbol = 'DJ:DJI';
    } else if (t === 'RUT' || t === '^RUT' || id === '^rut' || id === 'russell-2000') {
      symbol = 'TVC:RUT';
    } else if (t === 'SOX' || t === '^SOX' || id === '^sox') {
      symbol = 'NASDAQ:SOX';
    } else if (t === 'VIX' || t === '^VIX' || id === '^vix') {
      symbol = 'CBOE:VIX';
    } else if (t === 'VXN' || t === '^VXN' || id === '^vxn') {
      symbol = 'CBOE:VXN';
    } else if (t === 'GDAXI' || t === '^GDAXI' || t === 'DAX' || id === '^gdaxi') {
      symbol = 'XETR:DAX';
    } else if (t === 'FTSE' || t === '^FTSE' || t === 'UKX' || id === '^ftse') {
      symbol = 'FTSE:UKX';
    } else if (t === 'FCHI' || t === '^FCHI' || t === 'CAC40' || id === '^fchi') {
      symbol = 'EURONEXT:PX1';
    } else if (t === 'STOXX50E' || t === '^STOXX50E' || t === 'SX5E' || id === '^stoxx50e') {
      symbol = 'TVC:SX5E';
    } else if (t === 'N225' || t === '^N225' || t === 'NI225' || id === '^n225') {
      symbol = 'TVC:NI225';
    } else if (t === 'HSI' || t === '^HSI' || id === '^hsi') {
      symbol = 'HSI:HSI';
    } else {
      symbol = t.replace(/^\^/, '');
    }
  } else if (type === 'commodity') {
    if (t === 'GC=F' || t === 'XAU' || t === 'GOLD' || t === 'XAUUSD' || id === 'gold') {
      symbol = 'COMEX:GC1!';
    } else if (t === 'SI=F' || t === 'XAG' || t === 'SILVER' || t === 'XAGUSD' || id === 'silver') {
      symbol = 'COMEX:SI1!';
    } else if (t === 'PL=F' || id === 'platinum') {
      symbol = 'NYMEX:PL1!';
    } else if (t === 'PA=F' || id === 'palladium') {
      symbol = 'NYMEX:PA1!';
    } else if (t === 'CL=F' || t === 'WTI' || id === 'wti-crude') {
      symbol = 'NYMEX:CL1!';
    } else if (t === 'BZ=F' || t === 'BRENT' || id === 'brent-crude') {
      symbol = 'ICEEUR:BRN1!';
    } else if (t === 'NG=F' || t === 'NATGAS' || id === 'natural-gas') {
      symbol = 'NYMEX:NG1!';
    } else if (t === 'HG=F' || t === 'COPPER' || id === 'copper') {
      symbol = 'COMEX:HG1!';
    } else if (t === 'ZW=F') {
      symbol = 'CBOT:ZW1!';
    } else if (t === 'ZC=F') {
      symbol = 'CBOT:ZC1!';
    } else if (t === 'ZS=F') {
      symbol = 'CBOT:ZS1!';
    } else if (t === 'KC=F') {
      symbol = 'ICEUS:KC1!';
    } else if (t === 'CC=F') {
      symbol = 'ICEUS:CC1!';
    } else if (t === 'SB=F') {
      symbol = 'ICEUS:SB1!';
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

export interface ExternalResearchLink {
  id: 'google_finance' | 'perplexity_finance' | 'yahoo_finance' | 'finviz' | 'coinglass' | 'binance';
  label: string;
  subtitle: string;
  url: string;
}

export function buildExternalResearchLinks(
  ticker: string,
  assetType: string,
  assetId?: string
): ExternalResearchLink[] {
  const t = (ticker || '').trim().toUpperCase();
  const idRaw = (assetId || '').trim();
  const id = idRaw.toLowerCase();
  const type = (assetType || 'crypto').trim().toLowerCase();
  const cleanStockTicker = t.replace(/^\^/, '') || 'AAPL';
  const cryptoBase = t.replace(/-(USD|USDT)$/i, '').replace(/USDT$/i, '') || t || 'BTC';
  const isStable = ['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDE', 'PYUSD'].includes(cryptoBase);

  // Google Finance URL
  let googleUrl = 'https://www.google.com/finance/';
  if (type === 'crypto') {
    googleUrl = `https://www.google.com/finance/quote/${encodeURIComponent(cryptoBase)}-USD`;
  } else if (type === 'index') {
    if (t === 'SPX' || t === 'GSPC' || t === '^GSPC' || id === '^gspc' || id === 's-p-500') {
      googleUrl = 'https://www.google.com/finance/quote/.INX:INDEXSP';
    } else if (t === 'NDX' || t === '^NDX' || t === 'IXIC' || t === '^IXIC' || id === '^ixic' || id === 'nasdaq-100') {
      googleUrl = 'https://www.google.com/finance/quote/.IXIC:INDEXNASDAQ';
    } else if (t === 'DJI' || t === '^DJI' || id === '^dji' || id === 'dow-jones') {
      googleUrl = 'https://www.google.com/finance/quote/.DJI:INDEXDJX';
    } else if (t === 'RUT' || t === '^RUT' || id === '^rut' || id === 'russell-2000') {
      googleUrl = 'https://www.google.com/finance/quote/RUT:INDEXRUSSELL';
    } else if (t === 'SOX' || t === '^SOX' || id === '^sox') {
      googleUrl = 'https://www.google.com/finance/quote/SOX:INDEXNASDAQ';
    } else if (t === 'VIX' || t === '^VIX' || id === '^vix') {
      googleUrl = 'https://www.google.com/finance/quote/VIX:INDEXCBOE';
    } else if (t === 'VXN' || t === '^VXN' || id === '^vxn') {
      googleUrl = 'https://www.google.com/finance/quote/VXN:INDEXCBOE';
    } else if (t === 'GDAXI' || t === '^GDAXI' || id === '^gdaxi') {
      googleUrl = 'https://www.google.com/finance/quote/DAX:INDEXDB';
    } else if (t === 'FTSE' || t === '^FTSE' || id === '^ftse') {
      googleUrl = 'https://www.google.com/finance/quote/UKX:INDEXFTSE';
    } else if (t === 'N225' || t === '^N225' || id === '^n225') {
      googleUrl = 'https://www.google.com/finance/quote/NI225:INDEXNIKKEI';
    }
  } else if (type === 'stock') {
    googleUrl = `https://www.google.com/finance/?q=${encodeURIComponent(cleanStockTicker)}`;
  }

  // Perplexity Finance URL
  let perplexityUrl = 'https://www.perplexity.ai/finance';
  if (type === 'stock') {
    perplexityUrl = `https://www.perplexity.ai/finance/${encodeURIComponent(cleanStockTicker)}`;
  } else if (type === 'crypto' && !isStable) {
    perplexityUrl = `https://www.perplexity.ai/finance/${encodeURIComponent(cryptoBase)}-USD`;
  }

  // Yahoo Finance URL
  let yahooSymbol = cleanStockTicker;
  if (type === 'crypto') {
    yahooSymbol = `${cryptoBase}-USD`;
  } else if (type === 'index') {
    if (idRaw.startsWith('^')) yahooSymbol = idRaw.toUpperCase();
    else if (t === 'SPX' || id === 's-p-500') yahooSymbol = '^GSPC';
    else if (t === 'NDX' || id === 'nasdaq-100') yahooSymbol = '^NDX';
    else if (t === 'DJI' || id === 'dow-jones') yahooSymbol = '^DJI';
    else if (t === 'RUT' || id === 'russell-2000') yahooSymbol = '^RUT';
    else yahooSymbol = t.startsWith('^') ? t : `^${t}`;
  } else if (type === 'commodity') {
    if (idRaw.toUpperCase().includes('=F')) yahooSymbol = idRaw.toUpperCase();
    else if (t.includes('=F')) yahooSymbol = t;
    else if (t === 'GOLD' || t === 'XAU' || id === 'gold') yahooSymbol = 'GC=F';
    else if (t === 'SILVER' || t === 'XAG' || id === 'silver') yahooSymbol = 'SI=F';
    else if (t === 'WTI' || id === 'wti-crude') yahooSymbol = 'CL=F';
    else if (t === 'BRENT' || id === 'brent-crude') yahooSymbol = 'BZ=F';
    else if (t === 'NATGAS' || id === 'natural-gas') yahooSymbol = 'NG=F';
    else if (t === 'COPPER' || id === 'copper') yahooSymbol = 'HG=F';
    else yahooSymbol = t;
  }
  const yahooUrl = `https://finance.yahoo.com/quote/${encodeURIComponent(yahooSymbol)}`;

  const links: ExternalResearchLink[] = [
    {
      id: 'google_finance',
      label: 'Google Finance',
      subtitle: 'Brza kvota, poređenje & vesti',
      url: googleUrl,
    },
    {
      id: 'perplexity_finance',
      label: 'Perplexity Finance',
      subtitle: 'AI finansijski rezime & zarade',
      url: perplexityUrl,
    },
    {
      id: 'yahoo_finance',
      label: 'Yahoo Finance',
      subtitle: 'Procene analitičara, opcije & kalendar',
      url: yahooUrl,
    },
  ];

  if (type === 'stock') {
    links.push({
      id: 'finviz',
      label: 'Finviz',
      subtitle: 'Short float, insideri & multiplikatori',
      url: `https://finviz.com/quote.ashx?t=${encodeURIComponent(cleanStockTicker)}`,
    });
  } else if (type === 'crypto' && !isStable) {
    links.push(
      {
        id: 'binance',
        label: 'Binance',
        subtitle: 'Spot grafikon, L2 knjiga & trgovanje',
        url: `https://www.binance.com/en/trade/${encodeURIComponent(cryptoBase)}_USDT?type=spot`,
      },
      {
        id: 'coinglass',
        label: 'CoinGlass',
        subtitle: 'Likvidacije, OI & funding heatmapa',
        url: `https://www.coinglass.com/currencies/${encodeURIComponent(cryptoBase)}`,
      }
    );
  }

  return links;
}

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
