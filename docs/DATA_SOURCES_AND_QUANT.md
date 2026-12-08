# Izvori podataka, kvantitativni model i AI mehanizam

Ovaj dokument detaljno objašnjava koje žive izvore podataka **Market Pulse AI** koristi, kako se sirovi podaci pretvaraju u tehničke i strukturne swing parametre, kako rade **SEC EDGAR**, **TradingView Konsenzus**, **Forecast Engine v1** i **Opcija 1** za izveštaje.

---

## 1. Živi izvori podataka (bez lažnih/mock podataka)

| Izvor | Tip podataka | Gde se koristi | Napomena |
| :--- | :--- | :--- | :--- |
| **CoinGecko REST API (`/api/v3`)** | Cene, Market Cap, 24h volumen, BTC dominacija, pretraga kripta, discovery (`trending`, `volume_desc`) | Kripto lista, globalne kartice, pretraga, discovery | Automatski prelazi na Binance 24hr ticker ako CoinGecko vrati rate limit |
| **Binance Spot REST (`/api/v3/klines`)** | Dnevni i 4h OHLCV podaci (do 750 svećica) | Grafikon svećica, 200D+ indikatori, Forecast Engine v1 | Perzistira se u SQLite (`daily_price_bars`) uz delta sync |
| **Binance L2 Order Book (`/api/v3/depth?limit=200`)** | 200 nivoa bid/ask knjige naloga | `Indikatori & L2`, AI analiza, Chat, Izveštaji | Računa kumulativnu `±2%` i `±5%` USD dubinu i grupisane zidove |
| **Binance Futures (`fapi.binance.com`)** | `premiumIndex` (Funding Rate, Mark Price) i `openInterest` | `Indikatori & L2`, AI analiza, Izveštaji | Otkriva pregrejane long/short pozicije |
| **Yahoo Finance Chart & Screener (`v8/chart`, `v1/screener`, `v1/trending`)** | Dnevni OHLCV podaci (do `750` dana, `1y` strogi 52W prozor), trenutna cena, volumen, market movers | Akcije, indeksi, robe, S&P 500 (`^GSPC`) benchmark, Swing Screener, Forecast Engine | Radi bez API ključa; koristi delta sync (30D) i split-detection reset |
| **Yahoo Finance Makro (`DX-Y.NYB`, `^TNX`)** | Živa vrednost US Dollar Index-a i US 10Y prinosa (1D i 20D promena) | Akcije, indeksi i robe (`Indikatori & L2`, quant scoring, izveštaji) | Keširano 10 min; opisuje se isključivo kao korelacija |
| **Yahoo Finance Search (`v1/finance/search`)** | Pretraga tikera po imenu ili simbolu | Globalna pretraga i `InstrumentPickerModal` | Kombinuje se sa CoinGecko pretragom |
| **SEC EDGAR (`data.sec.gov`)** | Zvanični XBRL `companyfacts` i `submissions` (`10-K`, `10-Q`, `8-K`, `20-F`, `40-F`, `6-K`) | Akcije (`stock`): `DetailsView`, AI analiza, Izveštaji | Godišnji, **TTM** (prihod, EBIT, neto dobit, OCF, CapEx, FCF), poslednji kvartal, `P/S`, `EV/EBIT`, `FCF Yield`, detekcija jednokratnih dobitaka i provera datuma prijava |
| **TradingView Scanner (`scanner.tradingview.com`)** | Tehnički konsenzus (MA + Oscilatori), Wall Street Analyst Rating (`1.0–5.0` skala), distribucija analitičara i 1Y ciljne cene | `DetailsView`, telemetrija, Izveštaji | Bira primarnu US berzu (`NYSE`/`NASDAQ`/`AMEX`), keširano 15 min |
| **Yahoo Finance Ticker RSS & Google News RSS** | Vesti za ticker i šire tržišne naslove | `Vesti & Polymarket`, ponderisani sentiment, `Earnings prozor (<72h)` | Filtrira quote-page spam i klasifikuje 12 tipova događaja |
| **CoinDesk / TheBlock / CoinTelegraph RSS** | Specijalizovane kripto vesti | Vesti i katalizatori za kripto | Filtrira naslove koji pominju izabrani kripto instrument |
| **Polymarket CLOB (`clob.polymarket.com/markets`)** | Tržišta predikcija i verovatnoće | `Vesti & Polymarket`, AI analiza, Izveštaji | Automatski izbacuje sportske/irelevantne/istekle opklade i boduje finansijske |
| **Alternative.me (`api.alternative.me/fng/`)** | Fear & Greed indeks (0–100) | Kripto globalni pregled | Mera tržišnog raspoloženja |

---

## 2. Normalizacija, Data Quality Gate & Delta Sync

- **Alijasi (`MultiAssetDataProvider.resolveAsset`)**: Predefinisani alijasi (npr. `btc -> crypto/bitcoin`, `zlato / gold -> commodity/GC=F`, `nafta / oil -> commodity/CL=F`, `sp500 -> index/^GSPC`, `nvda -> stock/NVDA`), plus prefiks `^` za indekse i sufiks `=F` za robe.
- **Data Quality Gate (`evaluateDataQuality`)**:
  - Određuje sesiju tržišta (`REGULAR`, `PRE`, `POST`, `CLOSED`, `24/7`) bez nepoznatih stanja za US berze.
  - Ako nedostaje cena, `< 50` svećica ili `< 200` dana za `SMA_200`, postavlja `status: 'INSUFFICIENT_DATA'` i blokira `BUY`/`SELL` signale.
- **Trajni SQLite Delta Sync (`syncDailyHistoryWithMeta`)**: Prvi put povlači `750` dana, zatim u okviru `3 min` TTL-a ne zove mrežu, a nakon toga vuče samo `30D` delta svećice. Ukoliko detektuje neslaganje razmere cena (npr. stock split), automatski resetuje i povlači punih `750` dana.

---

## 3. Kvantitativna obrada (`server/quant/calculator.ts`)

Pre poziva AI sloja, backend računa kompletnu matricu indikatora u `computeFullIndicators`:

### Trend i 7 strukturnih režima (`deriveMarketRegimeContext`)
- **`SMA_20`, `EMA_20`, `SMA_50`, `SMA_200`** uz **20D nagibe (`SMA_50_slope_pct`, `SMA_200_slope_pct`)** i udaljenost od `SMA_200`.
- **`ADX(14)`, `+DI(14)`, `-DI(14)`** (Wilder smoothing) za merenje jačine trenda.
- **7 režima (`TrendRegime`)**:
  - `STRONG_UPTREND`: cena iznad `SMA_50` i `SMA_200`, poravnati proseci, `ADX >= 24`, `+DI >= -DI` i rastući `SMA_50`.
  - `UPTREND`: cena iznad `SMA_50` i `SMA_200` bez punog poravnanja/ADX praga.
  - `TRANSITION`: cena između `SMA_50` i `SMA_200`, ili suprotstavljeni nagibi (`SMA_200` opada iznad sebe) / slaba potvrda uz `ADX < 18–22`.
  - `RANGE`: bočna konsolidacija (`ADX < 18` bez jasne diverzije proseka).
  - `DOWNTREND` / `STRONG_DOWNTREND`: silazna struktura ispod `SMA_50` i `SMA_200`.
  - `STABLECOIN`: aktivira se za USD-pegged parove (`USDT`, `USDC` itd.) i isključuje smerni swing trejding.
- **`High_52W` / `Low_52W` / `Pos_52W_pct`**: Računa se strogo na poslednjoj **1Y (252 trgovačka / 365 kalendarskih dana)** podseriji (`sliceTrailingOneYear`), čak i kada istorija ima `750` dana za Forecast Engine.

### Momentum, volatilnost i tok novca
- **`RSI_14` i `RSI_5d_change`**: Wilder RSI sa strogim pragovima (`< 30` oversold, `30–70` neutralno/slabije/jače, `> 70` overbought; u `STRONG_UPTREND` vrednost `> 70` ne aktivira automatski bearish kaznu).
- **`MACD (12, 26, 9)` & `MACD_hist_dir_code`**: Meri vrednost histograma i 3-dnevni smer (`RISING`, `FALLING`, `FLAT`) kako bi razlikovao aktivni pad od popuštanja pritiska pada.
- **`Stochastic %K/%D (14)`** (`< 20` oversold, `> 80` overbought), **`Williams %R (14)`** (`< -80` oversold, `> -20` overbought) i **25D pivot divergencija** (`BULLISH` / `BEARISH` / `NONE`).
- **`ATR(14)` i `ATR %`**: Prosečni dnevni raspon volatilnosti.
- **`RVOL` (intraday normalizovan)**: Tokom aktivne US regularne sesije (`getUsRegularSessionProgress`), delimični dnevni volumen se skalira proteklim delom sesije (`RVOL_intraday_adjusted = 1`) umesto da lažno prikazuje nizak RVOL.
- **`OBV Tok (10D, ±12% prag)`**: `AKUMULACIJA`, `DISTRIBUCIJA` ili `NEUTRALNO`.

### Relativna snaga, Vesti i SEC EDGAR
1. **Relativna snaga (`5D / 30D / 60D` + 1Y profil rizika)**: Za altkoine vs **BTC**, za ostale instrumente vs **S&P 500 (`^GSPC`)**, uključujući `1Y Beta`, realizovanu volatilnost i `1Y Max Drawdown`.
2. **Klasifikacija vesti (`classifyNewsEventType`)**: Svaki naslov dobija starost (`age_label`), težinu (`<24h` = `2.0x`, `24–72h` = `1.2x`, `>72h` = `0.5x`) i preciznu kategoriju: `EARNINGS`, `GUIDANCE`, `REGULATORY`, `LITIGATION`, `MA_DEAL` (samo pravi M&A termini, ne opšta reč `deal`), `ANALYST`, `DIVIDEND` (odvojeno od analitičara i isključeno iz gap upozorenja), `CORPORATE`, `SEC_FILING`, `MACRO`, `MARKET_MOVE`, `GENERAL`.
3. **SEC EDGAR (`secEdgarProvider.ts`)**:
   - Računa **TTM** (poslednja 4 uzastopna kvartala) za prihod, `EBIT`, `NetIncomeLoss`, `Operating CF`, `CapEx` i `FCF`, uz poslednji samostalni kvartal (`latest_quarter`) i eksplicitnu `FCF Yield` formulu.
   - **`one_time_gain_anomaly`**: Automatski upozorava ako neto dobit prelazi `EBIT` za `> 5%` u TTM/FY (ili `> 35%` u poslednjem kvartalu), što ukazuje na jednokratne neoperativne dobitke.
   - **`filing_date_check`**: Proverava datume svih SEC prijava (`days_ago`, `is_future_dated`) u kodu zaključno sa današnjim danom.

---

## 4. Strukturni Swing Plan, R:R i Pravila odluke

Funkcija `calcSwingTradeSetup` i `buildQuantitativeAnalysis` (`server/quant/calculator.ts`) zamenile su fiksne ATR umnoške stvarnom tržišnom strukturom:

- **Strukturni Stop-Loss & Ciljevi (`Target 1 / Target 2`)**:
  - `computeMarketStructure` izvlači najbliže swing pivote iz poslednjih 90 svećica, `SMA_50`, `SMA_200`, `High_52W` i `Low_52W`.
  - **Stop-Loss**: Sidri se iza najbliže strukturne podrške (za `LONG`) ili otpora (za `SHORT`, uključujući `SMA_20`), uz `0.35×ATR` bafer i bezbedne granice (`0.85×ATR` do `2.6×ATR`).
  - **Target 1 / Target 2**: Vezuju se direktno za najbliži sledeći strukturni otpor / podršku (`>= 0.85×ATR` udaljen, uključujući `52W High/Low` i `SMA_200`), tako da je `R:R` realna mera tržišnog prostora (ne fiksna konstanta). ATR projekcija se koristi samo kada nema prepreka (npr. proboj iznad `52W` maksimuma).
- **Razdvojene Strategije A i B (`Pullback` vs `Breakout`)**:
  - **Strategija A (Pullback)**: Široka minimalno `0.45×ATR` na zoni podrške/otpora, sa nezavisnim `stop_loss`, `target_1/2`, `stop_distance_pct` i `position_size_pct`.
  - **Strategija B (Breakout / Breakdown)**: Aktivira se tek po potvrđenom dnevnom zatvaranju izvan otpora/podrške uz `RVOL >= 1.25x`.
  - Invalidacije su strogo jednosmerne (invalidacija `LONG` pozicije znači izlaz, nikad automatski `SHORT`).
- **Pravila odluke (bez kontradikcija)**:
  - `Market Outlook` (`BULLISH | NEUTRAL | BEARISH`), `Trade Action` (`BUY | WAIT | HOLD | REDUCE | SELL`) i `Setup Status` (`CONFIRMED | CONDITIONAL | INVALIDATED | INSUFFICIENT_DATA`) su strogo razdvojeni.
  - **Zaštita u `TRANSITION`**: Ako je režim `TRANSITION`, cena iznad `SMA_200`, a kratkoročni momentum raste (`RSI_5d_change >= 3` i `MACD_hist` raste ili snažan dnevni rast), outlook ne može biti `BEARISH`.
  - **Zabrana `BUY`/`SELL` + `CONDITIONAL` kontradikcije**: `BUY` ili `SELL` se izdaju samo kada su ispunjeni svi uslovi i `R:R >= 1.5` bez `ENTRY_CAUTION` (`Setup Status = CONFIRMED`); u `RANGE` režimu, pri `RSI < 30` za short ili kod slabog strukturnog `R:R (< 1.5)`, sistem spušta akciju na `HOLD`, `WAIT` ili `REDUCE` (`CONDITIONAL`).

---

## 5. Statistički Forecast Engine v1 (`server/quant/forecastEngine.ts`)

Potpuno odvojen od Swing Target nivoa, **Forecast Engine v1** koristi `simple-statistics` za rolling out-of-sample evaluaciju na `200+` (`EXPERIMENTAL`) odnosno `500+` (`FULL`) dnevnih opažanja:
- Poredi 3 modela: `RANDOM_WALK`, `EXPONENTIAL_SMOOTHING (SES α=0.25)` i `REGULARIZED_TREND_REGRESSION (Damped)` na osnovu istorijske `MAPE` greške.
- Daje projekciju za **3D, 7D i 14D** (trgovački ili kalendarski dani), uz empirijski **80% opseg (`P10–P90`)** i stvarnu izmerenu istorijsku pokrivenost intervala.

---

## 6. Opcija 1 za Izveštaje & Multi-Provider AI lanac

### Arhitektura izveštaja (Opcija 1)
Umesto prepuštanja celog Markdown teksta i odluka LLM-u:
1. **Deterministički sloj (`buildQuantitativeReport`)** uvek generiše kompletan Markdown izveštaj (`0–5` + **Forecast Engine v1** tabela), garantujući 100% poklapanje brojeva, zona, R:R i preporuke, na čistoj ekavici.
2. **Uski JSON AI sloj (`buildReportNarrativeEnrichmentMessages`)** poziva se opciono (kada postoje AI ključevi i podaci su validni) samo za strukturisano obogaćenje (`daily_driver_summary`, `anomaly_commentary`, `signal_conflict_synthesis`, `key_news_catalysts`).
3. **`sanitizeNarrativeEnrichment` i `normalizeEkavicaText`** validiraju JSON odgovor u kodu, uklanjaju ijekavske oblike i odbacuju eventualne halucinirane tvrdnje o budućim SEC datumima.

### Multi-Provider AI lanac (`server/ai/llmRouter.ts`)
`getProviderCandidates()` gradi prioritetni lanac iz `ACTIVE_AI_PROVIDER` / `AI_PROVIDER_ORDER` i dostupnih ključeva (podrazumevani redosled):
1. **Anthropic** (`ANTHROPIC_MODEL`, podrazumevano `claude-haiku-5-5` → `claude-sonnet-5-5` → `claude-haiku-4-5-20251001`, direktno na `/v1/messages`)
2. **OpenRouter** (`OPENROUTER_MODEL`, podrazumevano `nvidia/nemotron-3.5-super-vl:free` → `nvidia/nemotron-3.5-lightning:free` → `openrouter/free`, uz `reasoning: { enabled: false }` za JSON/chat pozive)
3. **Groq** (`GROQ_MODEL`, podrazumevano `openai/gpt-oss-120b` → `llama-3.3-70b-versatile`)
4. **Google Gemini** (`gemini-2.5-flash`)
5. **OpenAI** (`gpt-4o-mini`)
6. **Z.AI** (`glm-4-flash`)
7. **LM Studio** (lokalni offline server na `LMSTUDIO_BASE_URL`)

Klijenti koriste `maxRetries: 0` i timeout `AI_REQUEST_TIMEOUT_MS` (podrazumevano `45000 ms` lokalno, `22000 ms` na Vercelu). Ako nijedan provajder nije podešen ili ne vrati validan JSON, `buildQuantitativeReport` automatski isporučuje kompletan izveštaj bez AI zavisnosti.
