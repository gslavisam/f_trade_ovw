# Market Pulse AI

Multi-asset kvantitativna i AI analitička platforma za **kripto, akcije, indekse i robe** sa determinističkim swing setup engine-om, statističkim Forecast Engine-om (3D / 7D / 14D), integracijom SEC EDGAR i TradingView konsenzusa, praćenjem prognoza (Tracker) i arhivom Markdown izveštaja.

## Brzi start (lokalno)

**Preduslovi:** Node.js `v22.0.0+` (zbog ugrađenog `node:sqlite` modula) i `npm`.

```bash
npm install
cp .env.example .env
npm run dev
```

Aplikacija radi potpuno funkcionalno i **bez podešenih AI API ključeva** zahvaljujući ugrađenom determinističkom kvantitativnom enginu. Za AI narativno obogaćenje izveštaja, Swing pregled i Chat kopilot dodajte jedan ili više ključeva u `.env` (videti [.env.example](./.env.example)).

## Skripte

- `npm run dev` — lokalni razvojni server (Express API + Vite middleware, podrazumevano `http://localhost:3000`, podesivo preko `PORT`)
- `npm run lint` — TypeScript provera tipova (`tsc --noEmit`)
- `npm test` — deterministički unit testovi (`tsx --test server/tests/*.test.ts`)
- `npm run build` — produkcioni frontend build u `dist/`
- `npm start` — pokretanje produkcionog servera (uz `NODE_ENV=production` nakon `npm run build`)

## Dokumentacija

- [Arhitektura sistema](./docs/ARCHITECTURE.md)
- [API referenca](./docs/API_REFERENCE.md)
- [Izvori podataka i kvantitativna metodologija](./docs/DATA_SOURCES_AND_QUANT.md)
- [Instalacija, konfiguracija i Deployment](./docs/DEPLOYMENT.md)

