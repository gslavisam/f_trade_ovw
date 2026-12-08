# Market Pulse AI — Swing Trading & Research Copilot

**Market Pulse AI** je full-stack finansijska istraživačka i analitička platforma fokusirana na **swing trading (horizont 3–14 trgovačkih dana)** za **4 klase instrumenata**: kriptovalute (`crypto`), akcije (`stock`), berzanske indekse (`index`) i robe/futures ugovore (`commodity`).

Kombinuje žive tržišne podatke iz više javnih izvora, server-side kvantitativnu obradu (200D+ istorija, `ADX(14)`, `ATR(14)`, intraday-normalizovani `RVOL`, `OBV`, L2 dubina, Futures derivati, `5D/30D/60D` Relativna snaga + 1Y Beta/MaxDD, strukturni podrška/otpor pivoti, **SEC EDGAR XBRL** fundamenti sa TTM obračunom, **TradingView & Wall Street** konsenzus, **Forecast Engine v1** 3D/7D/14D statistička prognoza), hibridnu **Opciju 1** za generisanje izveštaja (deterministički kvantitativni šablon + opcioni strogi JSON AI sloj za sažetak vesti i anomalija), kao i **SQLite** (+ `localStorage` sync za serverless) praćenje istorije cena i uspešnosti prognoza.

---

## Dokumentacija po oblastima

| Dokument | Sadržaj |
| :--- | :--- |
| **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | Sistemska arhitektura, modularna backend struktura, trokolonski interfejs, lokalni server vs Vercel serverless, SQLite šema (5 tabela) i keširanje |
| **[docs/DATA_SOURCES_AND_QUANT.md](docs/DATA_SOURCES_AND_QUANT.md)** | Živi izvori podataka (uključujući SEC EDGAR i TradingView), 7 režima trenda, strukturni R:R i Strategije A/B, Forecast Engine v1 i Opcija 1 AI sloj |
| **[docs/API_REFERENCE.md](docs/API_REFERENCE.md)** | Kompletna specifikacija svih REST API ruta (`/api/*`), parametara i ažuriranih primera odgovora |
| **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** | Lokalno pokretanje, konfiguracija AI ključeva (`.env` uključujući Anthropic/OpenRouter/Groq), unit testovi, produkcioni build i Vercel deploy |

---

## Ključne funkcionalnosti

### 1. Trokolonski istraživački workspace (`Tržište` & `Detalji`)
- **Leva kolona (`SidebarWatchlist` + `InstrumentPickerModal`)**: Brzo prebacivanje klasa imovine (`Kripto`, `Akcije`, `Indeksi`, `Robe`), dodavanje/uklanjanje sopstvenih instrumenata u listu praćenja, otkrivanje tržišta (`Trending`, `Najtrgovaniji`, `Najveći pokreti`) i pregled aktivnih pozicija iz Trackera.
- **Centralni prikaz (`DashboardTab` & `DetailsView`)**:
  - **Swing Screener na početnoj tabli**: Brza deterministička ruta (`/api/market/screener`, bez trošenja AI tokena) ocenjuje instrumente po klasi (`market_outlook`, `trade_action`, `setup_status`, `setup_quality`, 7 režima trenda, `ADX(14)`, `RSI(14)` upozorenja `OVERSOLD_SELL` / `OVERBOUGHT_BUY`, `RVOL`, `OBV`, `ATR%`, udaljenost do zone ulaza, najbolji strukturni `R:R`), uz filtere, sortiranje i dodavanje u **Tracker** jednim klikom.
  - Globalne kartice tržišta (Market Cap, 24h Volume, BTC dominacija, Fear & Greed indeks; za akcije/indekse/robe: koncentracija, breadth, leader move i momentum).
  - **Interaktivni SVG grafikon (`PriceChart`)**: Preklopnik **Svećice (OHLC) / Linija**, periodi `7D / 1M / 3M / 6M / 1Y`, slojevi `SMA(20)`, `Bollinger Bands`, volumen, precizan X+Y crosshair sa živom cenom na osi i preklopnik `Swing Nivoi` (osenčena **Zona ulaza**, **Meka invalidacija**, **Stop-Loss** i **Target 1**).
  - **Strukturni Swing Trade Plan (3–14 dana) & Strategije A/B**:
    - `Stop-Loss` i `Target 1 / Target 2` se sidre na stvarnu tržišnu strukturu (`marketStructure` pivoti, `52W High/Low`, `SMA_20/50/200`) uz ATR bafer umesto fiksnih ATR umnožaka; `R:R` (bruto i neto sa slippage-om) se računa iz tih stvarnih nivoa.
    - Odvojene **Strategija A (Pullback)** i **Strategija B (Breakout)** sa nezavisnim zonama ulaza, stopom, SL distancom `%`, veličinom pozicije `%` i jednosmernom invalidacijom.
    - Zaštita za **stablecoine** (`USDT`/`USDC`): isključuje smerne BUY/SELL/R:R signale i prikazuje praćenje `$1.00` pega.
  - **Pod-tab `Indikatori & L2`**: 200D režim trenda (`ADX(14)`, `±DI`, nagibi `SMA-50/200`), intraday-normalizovani `RVOL`, `OBV Tok (10D)`, `52W Opseg` (strogi 1Y prozor), `5D/30D/60D` Relativna snaga + 1Y Beta/Vol/MaxDD, `RSI(14)` + 5DΔ, `MACD` + 3D smer, `Stochastic`, `Williams %R`, 25D pivot divergencija, **Binance L2 Order Book (`±2%` i `±5%`)**, **Binance Futures**, živi **Makro kontekst (`DXY` & `US 10Y`)**, **SEC EDGAR XBRL** (TTM + poslednji kvartal + provera jednokratnih dobitaka i datuma prijava), **TradingView & Wall Street Konsenzus**, **Forecast Engine v1** (3D/7D/14D sa 80% empirijskim P10–P90 opsegom) i spoljni istraživački linkovi.
  - **Pod-tab `Vesti & Polymarket`**: Agregirani RSS naslovi (Google News, Yahoo Finance Ticker RSS, CoinDesk, TheBlock, CoinTelegraph) sa filtriranjem quote-page spama, klasifikacijom tipa događaja (`EARNINGS`, `GUIDANCE`, `REGULATORY`, `LITIGATION`, `MA_DEAL`, `ANALYST`, `DIVIDEND`, `CORPORATE`, `SEC_FILING`, `MACRO`, `MARKET_MOVE`), ponderisanim sentimentom, upozorenjem na `Earnings prozor (<72h)` i filtriranim **Polymarket** tržištima.
- **Desna kolona (`ExplorePanel` — `Istražite`)**: Kontekstualni AI kopilot koji automatski čita telemetriju trenutno otvorenog instrumenta, opcionalno uključuje praćeni Tracker portfolio i navodi klikabilne izvore vesti.

### 2. `Tracker` (Praćenje tačnosti i P&L u realnom vremenu)
- Čuva snapshot-e swing setup-a u lokalnu **SQLite** bazu (`data/market_pulse.db`), uz automatsku `localStorage` sinhronizaciju kada radi u ephemeralnom Vercel serverless okruženju.
- Ruta `/api/tracker/live` paralelno povlači trenutne cene, računa usmereni prinos (`%`), ukupni **Win-Rate** i automatski dodeljuje status (`TARGET_HIT`, `ON_TRACK`, `OFF_TRACK`, `STOP_HIT`).

### 3. `Izveštaji` (Opcija 1: Deterministički engine + AI JSON obogaćenje)
- Generiše kompletan analitički izveštaj na književnom srpskom jeziku (ekavica, sekcije `0–5` + **Forecast Engine v1** tabela) deterministički preko `buildQuantitativeReport` (`server/quant/reportBuilder.ts`), čime su brojevi, nivoi, zone i odluka (`Market Outlook`, `Trade Action`, `Setup Status`) uvek 100% zaključani i međusobno usklađeni.
- Kada je podešen LLM provajder (Anthropic, OpenRouter, Groq, Gemini, OpenAI, Z.AI ili LM Studio), sistem radi isključivo uski, strogo proverljivi JSON poziv (`buildReportNarrativeEnrichmentMessages`) za sažetak pokretača dana iz vesti, komentar eventualnih fundamentalnih anomalija i sintezu sukoba signala, uz automatsku sanitizaciju ijekavice i zaštitu od haluciniranih datuma (`sanitizeNarrativeEnrichment`).

---

## Tehnološki stek

| Sloj | Tehnologija |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `react-markdown` + `remark-gfm` |
| **Backend** | Node.js v22+, Express 5, `tsx`, OpenAI SDK + Anthropic `/v1/messages` adapter, `simple-statistics` |
| **Baza podataka** | Nativni `node:sqlite` (`DatabaseSync` u WAL modu, 5 tabela uključujući trajni keš dnevnih svećica) + `localStorage` fallback sync |
| **Testovi** | Nativni Node test runner (`node:test` + `tsx --test server/tests/*.test.ts`) |
| **Deployment** | Jedinstveni proces na portu `3000` (dev/prod) + Vercel Serverless funkcija (`/api/index.ts`) |

---

## Brzo pokretanje (lokalno)

Zahteva **Node.js v22+** (zbog ugrađenog `node:sqlite` modula).

```bash
# 1. Instalacija zavisnosti
npm install

# 2. Konfiguracija okruženja (opciono za LLM — aplikacija radi i bez ključa uz kvantitativni engine)
cp .env.example .env

# 3. Pokretanje dev servera (Express API + Vite na portu 3000)
npm run dev
```

Aplikacija je dostupna na `http://localhost:3000`.

### Provera tipova, testovi i produkcioni build

```bash
npm run lint     # TypeScript provera (tsc --noEmit)
npm test         # Unit testovi (quant, R:R, režimi, SEC, TradingView, Forecast Engine, SQLite sync, Opcija 1)
npm run build    # Vite produkcioni bundle -> dist/
npm start        # Produkcijsko pokretanje (NODE_ENV=production ili preko server.ts)
```

---

## Struktura projekta

```text
market-pulse-ai/
├── api/
│   └── index.ts                         # Vercel Serverless ulazna tačka (exportuje Express app)
├── docs/
│   ├── ARCHITECTURE.md                  # Arhitektura sistema, SQLite šema, delta sync i keširanje
│   ├── DATA_SOURCES_AND_QUANT.md        # Izvori podataka, indikatori, strukturni swing math i Opcija 1 AI sloj
│   ├── API_REFERENCE.md                 # Dokumentacija svih /api/* ruta
│   └── DEPLOYMENT.md                    # Lokalni setup, .env, testovi i Vercel uputstvo
├── server/
│   ├── ai/
│   │   ├── llmRouter.ts                 # Multi-provider adapter (Anthropic, OpenRouter, Groq, Gemini, OpenAI, Z.AI, LM Studio)
│   │   └── promptBuilder.ts             # Smernice po klasi imovine, JSON enrichment i Swing promptovi
│   ├── providers/
│   │   ├── marketDataProvider.ts        # CoinGecko, Binance, Yahoo Finance, Data Quality Gate, delta sync, Makro
│   │   ├── newsAndSentiment.ts          # Binance L2/Futures, Polymarket, RSS sentiment & klasifikacija događaja
│   │   ├── secEdgarProvider.ts          # SEC EDGAR XBRL fundamenti (TTM, kvartal, anomalije, provera datuma)
│   │   └── tradingViewProvider.ts       # TradingView Scanner Technicals & Wall Street Analyst konsenzus
│   ├── quant/
│   │   ├── calculator.ts                # 200D indikatori, 7 režima trenda, marketStructure, strukturni R:R, Strategije A/B
│   │   ├── forecastEngine.ts            # Forecast Engine v1 (Random Walk, SES, Regularized Trend + 80% P10–P90)
│   │   └── reportBuilder.ts             # Deterministički 0–5 Markdown izveštaj + JSON enrichment sanitizacija
│   ├── services/
│   │   └── analysisOrchestrator.ts      # AIServiceProvider i FinancialAgentService orkestracija
│   ├── tests/
│   │   └── quantAndPrompts.test.ts      # Unit testovi za kvantitativni engine, providere, SQLite i izveštaje
│   ├── apiApp.ts                        # Zajednički Express Router za sve /api/* rute
│   ├── cacheManager.ts                  # SmartCache (in-memory TTL + bucketed AI ključ)
│   ├── externalApis.ts                  # Barrel re-export sloj za kompatibilnost importa
│   ├── store.ts                         # node:sqlite perzistencija (5 tabela) + in-memory vremenski keševi
│   └── types.ts                         # Zajednički backend interfejsi i formatiranje
├── src/
│   ├── components/
│   │   ├── DashboardTab.tsx             # Početna tabla sa globalnim statistikama, Screenerom i filterima
│   │   ├── DetailsView.tsx              # Detaljan swing prikaz, Strategije A/B, Forecast Engine, SEC, TV konsenzus, L2, vesti
│   │   ├── ExplorePanel.tsx             # Kontekstualni desni AI panel ("Istražite")
│   │   ├── InstrumentPickerModal.tsx    # Modal za pretragu, discovery i dodavanje instrumenata u listu
│   │   ├── PriceChart.tsx               # Interaktivni SVG grafikon (Svećice/Linija + SL/TP1 overlay)
│   │   ├── ReportsTab.tsx               # Pregled, generisanje i eksport Markdown izveštaja
│   │   ├── SidebarWatchlist.tsx         # Leva bočna lista instrumenata i praćenih pozicija
│   │   └── TrackerTab.tsx               # Praćenje uspešnosti i live P&L
│   ├── utils/
│   │   ├── localPersistence.ts          # localStorage sinhronizacija za ephemeralne serverless instance
│   │   └── tradingView.ts               # Linkovi ka eksternim istraživačkim alatima & tagovi uticaja vesti
│   ├── App.tsx                          # Trokolonski layout, globalna pretraga i navigacija
│   ├── types.ts                         # Zajednički frontend TypeScript interfejsi
│   ├── index.css                        # Tailwind CSS v4 i stilovi za Markdown izveštaje
│   └── main.tsx                         # React ulazna tačka
├── .env.example                         # Šablon za AI promenljive okruženja
├── server.ts                            # Glavni Node.js/Express server (port 3000)
├── vercel.json                          # Pravila rutiranja za Vercel build i /api/* funkcije
└── package.json
```

---

## Odricanje od odgovornosti

Aplikacija **Market Pulse AI** namenjena je isključivo za istraživačke, edukativne i analitičke svrhe. Prikazani tehnički signali, AI sinteze, nivoi Stop-Loss/Target i statističke projekcije nisu finansijski ni investicioni savet.
