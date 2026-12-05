# Market Pulse AI — Swing Trading & Research Copilot

**Market Pulse AI** je full-stack finansijska istraživačka i analitička platforma fokusirana na **swing trading (horizont 3–14 dana)** za **4 klase instrumenata**: kriptovalute (`crypto`), akcije (`stock`), berzanske indekse (`index`) i robe/futures ugovore (`commodity`).

Kombinuje žive tržišne podatke iz više javnih izvora, server-side kvantitativnu obradu (200D istorija, `ATR(14)`, `RVOL`, `OBV`, L2 dubina, Futures derivati, Relativna snaga), multi-provider AI sintezu sa determinističkim kvantitativnim fallback-om i **SQLite** praćenje uspešnosti prognoza u realnom vremenu.

---

## Dokumentacija po oblastima

| Dokument | Sadržaj |
| :--- | :--- |
| **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | Sistemska arhitektura, trokolonski interfejs, lokalni server vs Vercel serverless, SQLite šema i keširanje |
| **[docs/DATA_SOURCES_AND_QUANT.md](docs/DATA_SOURCES_AND_QUANT.md)** | Živi izvori podataka, 200D tehnički indikatori, L2 zone, derivati, RSS svežina i AI mehanizam pouzdanosti |
| **[docs/API_REFERENCE.md](docs/API_REFERENCE.md)** | Kompletna specifikacija svih REST API ruta (`/api/*`), parametara i primera odgovora |
| **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** | Lokalno pokretanje, konfiguracija AI ključeva (`.env`), produkcioni build i Vercel deploy |

---

## Ključne funkcionalnosti

### 1. Trokolonski istraživački workspace (`Tržište` & `Detalji`)
- **Leva kolona (`SidebarWatchlist`)**: Brzo prebacivanje klasa imovine (`Kripto`, `Akcije`, `Indeksi`, `Robe`) i pregled aktivnih pozicija iz Trackera.
- **Centralni prikaz (`DashboardTab` & `DetailsView`)**:
  - Globalne kartice tržišta (Market Cap, 24h Volume, BTC dominacija, Fear & Greed indeks; za akcije/indekse/robe: koncentracija, breadth, leader move i momentum).
  - **Interaktivni SVG grafikon (`PriceChart`)**: Preklopnik **Svećice (OHLC) / Linija**, periodi `7D / 1M / 3M / 6M / 1Y`, slojevi `SMA(20)`, `Bollinger Bands`, volumen i horizontalni nivoi **Stop-Loss** i **Target 1**.
  - **Swing Trade Plan (3–14 dana)**: Automatski proračun ulazne zone, `Stop-Loss (1.5×ATR)`, `Target 1`, `Target 2` i `Risk/Reward` odnosa + interaktivni **Kalkulator veličine pozicije** po kapitalu i procentu rizika (`0.5%`, `1%`, `2%`).
  - **Pod-tab `Indikatori & L2`**: 200D `Trend Režim`, `SMA(50) / SMA(200)`, `RVOL`, `OBV Tok (10D)`, `52W Opseg`, `RS vs Benchmark (S&P 500 / BTC)`, `RSI(14)`, `ATR(14)`, `MACD`, `Bollinger`, kumulativni **Binance L2 Order Book (`±2%` i `±5%` USD dubina + Imbalans)** i **Binance Futures (`Funding Rate` & `Open Interest`)**.
  - **Pod-tab `Vesti & Polymarket`**: Agregirani RSS naslovi (Google News, Yahoo Finance Ticker RSS za akcije/indekse/robe, CoinDesk, TheBlock, CoinTelegraph) sa oznakom starosti (`pre 3h`), ponderisanim sentimentom, upozorenjem na `Earnings prozor (<72h)` i filtriranim **Polymarket** opkladama.
- **Desna kolona (`ExplorePanel` — `Istražite`)**: Kontekstualni AI kopilot koji automatski čita telemetriju trenutno otvorenog instrumenta, opcionalno uključuje praćeni Tracker portfolio i navodi klikabilne izvore vesti.

### 2. `Tracker` (Praćenje tačnosti i P&L u realnom vremenu)
- Čuva snapshot-e swing setup-a (ulazna cena, `Target 1`, `Stop-Loss`, `Bull/Bear`, `R:R`, stav i pouzdanost) u lokalnu **SQLite** bazu (`data/market_pulse.db`).
- Ruta `/api/tracker/live` paralelno povlači trenutne cene, računa usmereni prinos (`%`), ukupni **Win-Rate** i automatski dodeljuje status: `Cilj dostignut`, `U pravom smeru`, `Suprotan smer` ili `Stop-Loss probijen`.

### 3. `Izveštaji` (Financial Agent + Markdown/JSON izvoz)
- Generiše dubinske analitičke izveštaje na srpskom jeziku na osnovu 200D istorije, RVOL/OBV signala, relativne snage, L2/derivata i vesti.
- Podržava automatsko nastavljanje predugih LLM odgovora (`finish_reason === 'length'`), čuvanje u SQLite bazi i eksport kao `.md` ili `.json`.

---

## Tehnološki stek

| Sloj | Tehnologija |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `react-markdown` + `remark-gfm` |
| **Backend** | Node.js v22+, Express 5, `tsx`, OpenAI SDK (multi-provider adapter) |
| **Baza podataka** | Nativni `node:sqlite` (`DatabaseSync` u WAL modu, bez eksternih nativnih drajvera) |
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

### Provera tipova i produkcioni build

```bash
npm run lint     # TypeScript provera (tsc --noEmit)
npm run build    # Vite produkcioni bundle -> dist/
npm start        # Produkcijsko pokretanje (NODE_ENV=production ili preko server.ts)
```

---

## Struktura projekta

```text
market-pulse-ai/
├── api/
│   └── index.ts                 # Vercel Serverless ulazna tačka (exportuje Express app)
├── docs/
│   ├── ARCHITECTURE.md          # Arhitektura sistema, SQLite i keširanje
│   ├── DATA_SOURCES_AND_QUANT.md# Izvori podataka, indikatori i AI fallback lanac
│   ├── API_REFERENCE.md         # Dokumentacija svih /api/* ruta
│   └── DEPLOYMENT.md            # Lokalni setup, .env i Vercel uputstvo
├── server/
│   ├── apiApp.ts                # Zajednički Express Router za sve /api/* rute
│   ├── cacheManager.ts          # SmartCache (in-memory TTL + bucketed AI ključ)
│   ├── externalApis.ts          # Svi eksterni API klijenti, indikatori, swing math i AI servisi
│   └── store.ts                 # node:sqlite perzistencija + in-memory vremenski keš
├── src/
│   ├── components/
│   │   ├── DashboardTab.tsx     # Početna tabla sa globalnim statistikama i listom instrumenata
│   │   ├── DetailsView.tsx      # Detaljan swing prikaz, kalkulator rizika, indikatori, L2, vesti
│   │   ├── ExplorePanel.tsx     # Kontekstualni desni AI panel ("Istražite")
│   │   ├── PriceChart.tsx       # Interaktivni SVG grafikon (Svećice/Linija + SL/TP1 overlay)
│   │   ├── ReportsTab.tsx       # Pregled, generisanje i eksport Markdown izveštaja
│   │   ├── SidebarWatchlist.tsx # Leva bočna lista instrumenata i praćenih pozicija
│   │   └── TrackerTab.tsx       # Praćenje uspešnosti i live P&L
│   ├── App.tsx                  # Trokolonski layout, globalna pretraga i navigacija
│   ├── types.ts                 # Zajednički TypeScript interfejsi
│   ├── index.css                # Tailwind CSS v4 i stilovi za Markdown izveštaje
│   └── main.tsx                 # React ulazna tačka
├── .env.example                 # Šablon za AI i SQLite promenljive okruženja
├── server.ts                    # Glavni Node.js/Express server (port 3000)
├── vercel.json                  # Pravila rutiranja za Vercel build i /api/* funkcije
└── package.json
```

---

## Odricanje od odgovornosti

Aplikacija **Market Pulse AI** namenjena je isključivo za istraživačke, edukativne i analitičke svrhe. Prikazani tehnički signali, AI sinteze, nivoi Stop-Loss/Target i 7D projekcije nisu finansijski ni investicioni savet.
