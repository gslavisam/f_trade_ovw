# Izvori podataka, kvantitativni model i AI mehanizam

Ovaj dokument detaljno objašnjava koje žive izvore podataka **Market Pulse AI** koristi, kako se sirovi podaci pretvaraju u tehničke i swing parametre i kako funkcioniše otporni AI lanac.

---

## 1. Živi izvori podataka (bez lažnih/mock podataka)

| Izvor | Tip podataka | Gde se koristi | Napomena |
| :--- | :--- | :--- | :--- |
| **CoinGecko REST API (`/api/v3`)** | Cene, Market Cap, 24h volumen, BTC dominacija, pretraga kripta, fallback istorija | Kripto lista, globalne kartice, pretraga | Automatski prelazi na Binance 24hr ticker ako CoinGecko vrati rate limit |
| **Binance Spot REST (`/api/v3/klines`)** | Dnevni i 4h OHLCV podaci (do 250 svećica) | Grafikon svećica i 200D indikatori za kripto | Primarni izvor za svećice i volumene kripto parova |
| **Binance L2 Order Book (`/api/v3/depth?limit=200`)** | 200 nivoa bid/ask knjige naloga | `Indikatori & L2`, AI analiza, Chat | Računa kumulativnu `±2%` i `±5%` USD dubinu i grupisane zidove |
| **Binance Futures (`fapi.binance.com`)** | `premiumIndex` (Funding Rate, Mark Price) i `openInterest` | `Indikatori & L2`, AI analiza, Izveštaji | Otkriva pregrejane long/short pozicije |
| **Yahoo Finance Chart API (`v8/finance/chart`)** | Dnevni OHLCV podaci do 1 godine (`range=1y`), trenutna cena, volumen | Akcije, indeksi, robe, S&P 500 (`^GSPC`) benchmark | Radi bez API ključa; koristi se za 200D proseke i `52W High/Low` |
| **Yahoo Finance Search (`v1/finance/search`)** | Pretraga tikera po imenu ili simbolu | Globalna pretraga u zaglavlju | Kombinuje se sa CoinGecko pretragom |
| **Yahoo Finance Ticker RSS (`feeds.finance.yahoo.com`)** | Vesti vezane direktno za ticker akcije/indeksa/robe | Vesti, ponderisani sentiment, Earnings prozor | Spaja se sa Google News RSS-om i deduplira |
| **Google News RSS (`news.google.com/rss`)** | Široki tržišni naslovi prilagođeni klasi imovine | Sve klase imovine | Upit se automatski prilagođava (`cryptocurrency price`, `stock earnings market`, `stock market index`, `commodity futures price`) |
| **CoinDesk / TheBlock / CoinTelegraph RSS** | Specijalizovane kripto vesti | Vesti i katalizatori za kripto | Filtrira naslove koji pominju izabrani kripto instrument |
| **Polymarket CLOB (`clob.polymarket.com/markets`)** | Tržišta predikcija i verovatnoće | `Vesti & Polymarket`, AI analiza | Automatski izbacuje sportske/irelevantne opklade i boduje finansijske po aktivnosti i volumenu |
| **Alternative.me (`api.alternative.me/fng/`)** | Fear & Greed indeks (0–100) | Kripto globalni pregled | Mera tržišnog raspoloženja |

---

## 2. Normalizacija i alijasi (`MultiAssetDataProvider.resolveAsset`)

Korisnički upiti i simboli se automatski mapiraju u standardizovane parove i klase:
- Predefinisani alijasi (npr. `btc -> crypto/bitcoin`, `zlato / gold -> commodity/GC=F`, `nafta / oil -> commodity/CL=F`, `sp500 -> index/^GSPC`, `nvda -> stock/NVDA`).
- Pravila po prefiksu/sufiksu: simboli koji počinju sa `^` tretiraju se kao `index`, simboli sa `=F` kao `commodity`.
- Za kripto istoriju i L2 dubinu koristi se `BINANCE_COIN_MAP` (npr. `bitcoin -> BTCUSDT`, `solana -> SOLUSDT`, `ripple -> XRPUSDT`) ili fallback `${ASSET}USDT`.

---

## 3. Kvantitativna obrada (200D horizont)

Pre poziva bilo kog AI modela, backend računa kompletnu matricu indikatora u `computeFullIndicators` (`server/externalApis.ts`):

### Trend i struktura (200D)
- **`SMA_20`, `EMA_20`**: Kratkoročni trend i dinamička podrška/otpor.
- **`SMA_50`, `SMA_200`**: Srednjoročni i dugoročni trend na osnovu 200+ dnevnih svećica (`1y` na Yahoo Finance, `limit=250` na Binance-u).
- **`Trend Režim` (`UPTREND | DOWNTREND | SIDEWAYS`)**:
  - `UPTREND`: Cena iznad `SMA_50` i `SMA_50 >= SMA_200 * 0.99`.
  - `DOWNTREND`: Cena ispod `SMA_50` i `SMA_50 <= SMA_200 * 1.01`.
  - `SIDEWAYS`: Konsolidacija ili presek proseka.
- **`High_52W` / `Low_52W`**: Godišnji maksimum i minimum iz pune serije.

### Momentum, volatilnost i volumen
- **`RSI_14`**: 14-periodni Relative Strength Index (Wilder smoothing).
- **`MACD (12, 26, 9)`**: `MACD`, `MACD_signal` i `MACD_histogram`.
- **`Bollinger Bands (20, 2σ)`**: `BB_upper`, `BB_middle`, `BB_lower`.
- **`Stochastic %K (14)`** i **`Williams %R (14)`**.
- **`ATR(14)` i `ATR %`**: Prosečni dnevni raspon volatilnosti za postavljanje realnih Stop-Loss i Target nivoa.
- **`RVOL` (Relative Volume)**: Odnos poslednjeg dnevnog volumena prema 20-dnevnom proseku (`>= 1.25x` potvrđuje snagu pokreta).
- **`OBV Tok (10D)`**: Neto usmereni volumen u poslednjih 10 dana (`> +12%` = `AKUMULACIJA`, `< -12%` = `DISTRIBUCIJA`, inače `NEUTRALNO`).

### Specifični tržišni signali
1. **Kumulativne L2 zone (`getOrderBookZones`)**:
   - Sabira USD vrednost naloga unutar `±2%` i `±5%` od mid cene.
   - Računa **`imbalance_2pct`** (`(Bid_2% - Ask_2%) / (Bid_2% + Ask_2%) * 100`).
   - Grupisanjem cena u zone od `0.5%` pronalazi najjači **Support zid** i **Resistance zid** u USD vrednosti.
2. **Binance Futures (`getBinanceFuturesMetrics`)**:
   - Meri 8-časovni **Funding Rate (%)** i **Open Interest (USD)**.
   - Označava pregrejanost (`LONG_CROWDED` ako je funding `>= +0.04%`, `SHORT_CROWDED` ako je `<= -0.02%`, inače `NEUTRAL`).
3. **Relativna snaga 30D (`getRelativeStrength`)**:
   - Za altkoine meri 30-dnevni prinos naspram **BTC**.
   - Za akcije, robe, BTC i ostale indekse meri 21-trgovački / 30-kalendarski prinos naspram **S&P 500 (`^GSPC`)**.
   - Označava status: `OUTPERFORM` (spread `>= +2%`), `UNDERPERFORM` (`<= -2%`) ili `INLINE`.
4. **Vesti: svežina i Earnings upozorenje (`getNewsAndSentiment`)**:
   - Svaka vest dobija starost (`age_label`, npr. `pre 3h`) iz XML `<pubDate>` polja.
   - Težina vesti u proračunu sentimenta opada sa starošću: `<24h` = `2.0x`, `24–72h` = `1.2x`, `>72h` = `0.5x`.
   - Naslovi iz više izvora se dedupliraju.
   - Za akcije (`stock`), sveži naslovi mlađi od 72h koji pominju `earnings`, `quarterly results`, `Q1-Q4`, `EPS` ili `guidance` aktiviraju **`earnings_alert: true`** baner u interfejsu i podižu nivo rizika.

---

## 4. Swing Trade Plan & Usaglašenost sa 7D prognozom

Funkcija `calcSwingTradeSetup` izračunava plan trgovanja za horizont **3–14 dana**:
- **Podrška / Otpor (20D)**: Prosek 20-dnevnog swing ekstrema i Bollinger granice.
- **Zona ulaza**: Oko trenutne cene (`-0.35×ATR` do `+0.15×ATR` za `LONG`, obrnuto za `SHORT`).
- **Stop-Loss**: `1.5 × ATR(14)` od referentne cene.
- **Target 1 / Target 2**: `2.4 × ATR(14)` (`R:R = 1:1.6`) i `3.8 × ATR(14)`.
- **Kalkulator pozicije (u UI-ju)**: Za uneti kapital (`$`) i rizik (`0.5% / 1% / 2%`) izračunava tačan broj jedinica/akcija:
  $$\text{Veličina pozicije} = \frac{\text{Kapital} \times \text{Rizik\%}}{|\text{Ulaz} - \text{StopLoss}|}$$

Da se `7D Projekcija cene` i `Swing Trade Plan` nikada ne bi međusobno kontradiktovali, `reconcileForecastWithSetup` usklađuje očekivanu 7D cenu sa pravcem stava (`stance`) i `Target 1 / Stop-Loss` sidrima i ograničava je unutar `[0.65×cena, 1.55×cena]`.

---

## 5. Multi-Provider AI lanac i Kvantitativni Fallback

`getProviderCandidates()` u `server/externalApis.ts` dinamički gradi prioritetnu listu provajdera na osnovu `ACTIVE_AI_PROVIDER` i dostupnih ključeva:

1. **OpenRouter** (`openrouter/free` → `meta-llama/llama-3-8b-instruct:free` → `google/gemma-2-9b-it:free`)
2. **Groq** (`GROQ_MODEL` ili `groq/compound`)
3. **Google Gemini** (`gemini-2.5-flash` preko OpenAI-kompatibilnog endpointa)
4. **OpenAI** (`gpt-4o-mini`)
5. **Z.AI** (`glm-4-flash`)
6. **LM Studio** (lokalni offline server na `LMSTUDIO_BASE_URL`)

Ako je model dostupan, prima strukturisani prompt sa svim živim brojevima (nikada ne pogađa cene iz trening podataka). Ako ni jedan AI ključ nije podešen ili svi provajderi otkažu/prebace limit, sistem **bez pada aplikacije** generiše kompletan odgovor preko `buildQuantitativeAnalysis`, `buildQuantitativeReport` i živog kvantitativnog chat engine-a.
