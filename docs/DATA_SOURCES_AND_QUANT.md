# Izvori podataka, kvantitativni model i AI mehanizam

Ovaj dokument detaljno objašnjava koje žive izvore podataka **Market Pulse AI** koristi, kako se sirovi podaci pretvaraju u tehničke i swing parametre, kako se računaju R:R ivice i meka invalidacija i kako funkcioniše otporni AI lanac.

---

## 1. Živi izvori podataka (bez lažnih/mock podataka)

| Izvor | Tip podataka | Gde se koristi | Napomena |
| :--- | :--- | :--- | :--- |
| **CoinGecko REST API (`/api/v3`)** | Cene, Market Cap, 24h volumen, BTC dominacija, pretraga kripta, discovery (`trending`, `volume_desc`) | Kripto lista, globalne kartice, pretraga, discovery | Automatski prelazi na Binance 24hr ticker ako CoinGecko vrati rate limit |
| **Binance Spot REST (`/api/v3/klines`)** | Dnevni i 4h OHLCV podaci (do 365 svećica) | Grafikon svećica i 200D indikatori za kripto | Primarni izvor za svećice i volumene kripto parova |
| **Binance L2 Order Book (`/api/v3/depth?limit=200`)** | 200 nivoa bid/ask knjige naloga | `Indikatori & L2`, AI analiza, Chat | Računa kumulativnu `±2%` i `±5%` USD dubinu i grupisane zidove |
| **Binance Futures (`fapi.binance.com`)** | `premiumIndex` (Funding Rate, Mark Price) i `openInterest` | `Indikatori & L2`, AI analiza, Izveštaji | Otkriva pregrejane long/short pozicije |
| **Yahoo Finance Chart & Screener (`v8/chart`, `v1/screener`, `v1/trending`)** | Dnevni OHLCV podaci do 1 godine (`range=1y`), trenutna cena, volumen, market movers | Akcije, indeksi, robe, S&P 500 (`^GSPC`) benchmark, Swing Screener | Radi bez API ključa; koristi se za 200D proseke i `52W High/Low` |
| **Yahoo Finance Makro (`DX-Y.NYB`, `^TNX`)** | Živa vrednost US Dollar Index-a i US 10Y prinosa (1D i 20D promena) | Indeksi i robe (`Indikatori & L2`, quant scoring, AI promptovi i izveštaji) | Keširano 10 min; sprečava nagađanje modela o makro okruženju |
| **Yahoo Finance Search (`v1/finance/search`)** | Pretraga tikera po imenu ili simbolu | Globalna pretraga i `InstrumentPickerModal` | Kombinuje se sa CoinGecko pretragom |
| **Yahoo Finance Ticker RSS (`feeds.finance.yahoo.com`)** | Vesti vezane direktno za ticker akcije/indeksa/robe | Vesti, ponderisani sentiment, Earnings prozor | Spaja se sa Google News RSS-om i deduplira |
| **Google News RSS (`news.google.com/rss`)** | Široki tržišni naslovi prilagođeni klasi imovine | Sve klase imovine | Upit se automatski prilagođava (`cryptocurrency price`, `stock earnings market`, `stock market index`, `commodity futures price`) |
| **CoinDesk / TheBlock / CoinTelegraph RSS** | Specijalizovane kripto vesti | Vesti i katalizatori za kripto | Filtrira naslove koji pominju izabrani kripto instrument |
| **Polymarket CLOB (`clob.polymarket.com/markets`)** | Tržišta predikcija i verovatnoće | `Vesti & Polymarket`, AI analiza | Automatski izbacuje sportske/irelevantne/istekle opklade i boduje finansijske |
| **Alternative.me (`api.alternative.me/fng/`)** | Fear & Greed indeks (0–100) | Kripto globalni pregled | Mera tržišnog raspoloženja |

---

## 2. Normalizacija i alijasi (`MultiAssetDataProvider.resolveAsset`)

Korisnički upiti i simboli se automatski mapiraju u standardizovane parove i klase (`server/providers/marketDataProvider.ts`):
- Predefinisani alijasi (npr. `btc -> crypto/bitcoin`, `zlato / gold -> commodity/GC=F`, `nafta / oil -> commodity/CL=F`, `sp500 -> index/^GSPC`, `nvda -> stock/NVDA`).
- Pravila po prefiksu/sufiksu: simboli koji počinju sa `^` tretiraju se kao `index`, simboli sa `=F` kao `commodity`.
- Za kripto istoriju i L2 dubinu koristi se `BINANCE_COIN_MAP` (npr. `bitcoin -> BTCUSDT`, `solana -> SOLUSDT`, `ripple -> XRPUSDT`) ili fallback `${ASSET}USDT`.

---

## 3. Kvantitativna obrada (200D horizont)

Pre poziva bilo kog AI modela, backend računa kompletnu matricu indikatora u `computeFullIndicators` (`server/quant/calculator.ts`):

### Trend i struktura (200D)
- **`SMA_20`, `EMA_20`**: Kratkoročni trend i dinamička podrška/otpor.
- **`SMA_50`, `SMA_200`**: Srednjoročni i dugoročni trend na osnovu 200+ dnevnih svećica (`1y` na Yahoo Finance, do `365d` na Binance-u).
- **`Trend Režim` (`UPTREND | DOWNTREND | SIDEWAYS`)**:
  - `UPTREND`: Cena iznad `SMA_50` i `SMA_50 >= SMA_200 * 0.99`.
  - `DOWNTREND`: Cena ispod `SMA_50` i `SMA_50 <= SMA_200 * 1.01`.
  - `SIDEWAYS`: Konsolidacija ili presek proseka.
- **`High_52W` / `Low_52W` / `Pos_52W_pct`**: Godišnji maksimum, minimum i procentualna pozicija cene unutar godišnjeg raspona.

### Momentum, volatilnost i volumen
- **`RSI_14`**: 14-periodni Relative Strength Index (Wilder smoothing).
- **`MACD (12, 26, 9)`**: `MACD`, `MACD_signal` i `MACD_histogram`.
- **`Bollinger Bands (20, 2σ)`**: `BB_upper`, `BB_middle`, `BB_lower`.
- **`Stochastic %K / %D (14)`** i **`Williams %R (14)`**.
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
   - Naslovi iz više izvora se dedupliraju i filtriraju od spama/klikbejta.
   - Za akcije (`stock`), sveži naslovi mlađi od 72h koji pominju `earnings`, `quarterly results`, `Q1-Q4`, `EPS` ili `guidance` aktiviraju **`earnings_alert: true`** baner u interfejsu i podižu nivo rizika.

---

## 4. Swing Trade Plan, R:R ivice & Meka invalidacija

Funkcija `calcSwingTradeSetup` (`server/quant/calculator.ts`) izračunava plan trgovanja za horizont **3–14 dana**:
- **Podrška / Otpor (20D)**: Prosek 20-dnevnog swing ekstrema i Bollinger granice.
- **Zona ulaza i MA poravnanje (`soft_invalidation`)**:
  - Osnovna zona oko trenutne cene (`-0.35×ATR` do `+0.15×ATR` za `LONG`, obrnuto za `SHORT`).
  - **Meka invalidacija**: Najbliži pokretni prosek (`SMA_20` / `SMA_50`) između trenutne cene i Stop-Loss-a uzima se kao nivo meke invalidacije strukture.
  - **Klemovanje ivica zone ulaza**: Kod `SHORT` setup-a gornja granica ulaza (`entry_high`) se automatski ograničava ispod otpora meke invalidacije (`< soft_invalidation`), a kod `LONG` setup-a donja granica ulaza (`entry_low`) ostaje iznad podrške meke invalidacije (`> soft_invalidation`) kako zona ulaza nikada ne bi presekla nivo koji poništava scenario.
- **Stop-Loss**: `1.5 × ATR(14)` od referentne cene.
- **Target 1 / Target 2**: `2.4 × ATR(14)` i `3.8 × ATR(14)`.
- **Deterministički R:R na svim tačkama ulaza**:
  - `risk_reward`: R:R sa trenutne cene (osnovno `1:1.6` pri baznom ATR-u).
  - `rr_entry_low` i `rr_entry_high`: Egzaktni R:R izračunat na donjoj i gornjoj ivici referentne zone ulaza i prosleđen direktno u AI promptove kako model ne bi odokativno procenjivao R:R aritmetiku.
  - `structural_blocker` & `structural_rr`: Automatski detektuje ako `52W dno` (za `SHORT`) ili `52W maksimum` (za `LONG`) leži između trenutne cene i ATR `Target 1`, računajući stvarni R:R do prvog zida u UI-ju i u izveštajima (uz eksplicitno poređenje Stop-Loss-a sa `SMA_20/50/200` i razdvajanje rizika po trejdu od nominalne veličine pozicije).
- **Kalkulator pozicije (u UI-ju)**: Za uneti kapital (`$`) i rizik (`0.5% / 1% / 2%`) izračunava tačan broj jedinica/akcija:
  $$\text{Veličina pozicije} = \frac{\text{Kapital} \times \text{Rizik\%}}{|\text{Ulaz} - \text{StopLoss}|}$$

Da se `7D Projekcija cene` i `Swing Trade Plan` nikada ne bi međusobno kontradiktovali, `reconcileForecastWithSetup` usklađuje očekivanu 7D cenu sa pravcem stava (`stance`) i `Target 1 / Stop-Loss` sidrima i ograničava je unutar `[0.65×cena, 1.55×cena]`.

---

## 5. Dinamičke AI smernice po klasi imovine (`promptBuilder.ts`)

I Swing Pregled (`buildMarketAnalysisMessages`) i Finansijski Izveštaj (`buildFinancialReportPrompts`) ubacuju specifični blok instrukcija (`getAssetClassPromptGuidelines`) u zavisnosti od klase instrumenta:

- **Kripto (`crypto`)**: Obavezno tumačenje Binance Futures `Funding Rate` i `Open Interest` (procena *long/short squeeze* rizika), analiza L2 zidova likvidnosti, upozorenje na 24/7 volatilnost, kao i različit benchmark za **BTC** (S&P 500 / makro rizik) vs **altkoine** (rotacija kapitala u odnosu na BTC).
- **Akcije (`stock`)**: Obavezna provera `earnings` / korporativnog prozora uz upozorenje na **overnight gap rizik** na otvaranju berze, plus razdvajanje kompanijskih fundamenata (marže, smernice) od opšteg kretanja preko 30D relativne snage vs S&P 500.
- **Indeksi (`index`)**: Fokus na makro režim (kamate, inflacija, prinosi, likvidnost, risk-on/risk-off), niži ATR i tretiranje proboja `SMA_50`/`SMA_200` kao sistemskog tržišnog signala.
- **Robe / Futures (`commodity`)**: Korelacija sa američkim dolarom (`DXY`) i realnim prinosima, zalihe/sezonalnost/geopolitika i naglasak na ugrađenu polugu (*leverage*) i *rollover* rizik futures ugovora.

---

## 6. Multi-Provider AI lanac, validacija i Kvantitativni Fallback

`getProviderCandidates()` u `server/ai/llmRouter.ts` dinamički gradi prioritetnu listu provajdera na osnovu `ACTIVE_AI_PROVIDER` i dostupnih ključeva:

1. **OpenRouter** (`baidu/ernie-5.5-flash-preview:free` → `nvidia/nemotron-3.5-super-vl:free` → `openrouter/free`, ili lista iz `OPENROUTER_MODEL`) sa `reasoning: { effort: 'low' }` kako modeli sa razmišljanjem ne bi potrošili budžet tokena pre završetka izveštaja
2. **Groq** (`GROQ_MODEL` ili `groq/compound`, npr. `openai/gpt-oss-120b`)
3. **Google Gemini** (`gemini-2.5-flash` preko OpenAI-kompatibilnog endpointa)
4. **OpenAI** (`gpt-4o-mini`)
5. **Z.AI** (`glm-4-flash`)
6. **LM Studio** (lokalni offline server na `LMSTUDIO_BASE_URL`)

### Otpornost na prekide i skraćene izveštaje
- **Timeout & brzi fallback**: Klijenti koriste `maxRetries: 0` i vremensko ograničenje `AI_REQUEST_TIMEOUT_MS` (podrazumevano `35s` lokalno, `22s` na Vercel-u).
- **Auto-nastavljanje i provera kompletnosti (`isCompleteReport`)**: Izveštaji se traže sa `max_tokens: 8192`; ako model vrati `finish_reason === 'length'`, router automatski nastavlja generisanje do 4 koraka. Pre prihvatanja izveštaja, `isCompleteReport()` proverava minimalnu dužinu (`>= 1200` karaktera) i prisustvo sekcija `3`, `4` i `5. Konačni zaključak` — nepotpuni fragmenti se odbacuju i odmah se pokušava sledeći model/provajder.
- **Deterministički fallback**: Ako nijedan AI ključ nije podešen ili svi provajderi otkažu, sistem **bez pada aplikacije** generiše kompletan odgovor preko `buildQuantitativeAnalysis`, `buildQuantitativeReport` (sve sekcije `0–5` sa boldovanim rezimeima) i živog kvantitativnog chat engine-a.
