import readmeMd from '../../readme.md?raw';
import dataSourcesMd from '../../docs/DATA_SOURCES_AND_QUANT.md?raw';
import architectureMd from '../../docs/ARCHITECTURE.md?raw';
import apiReferenceMd from '../../docs/API_REFERENCE.md?raw';
import deploymentMd from '../../docs/DEPLOYMENT.md?raw';

export type AppDocId = 'readme' | 'quant' | 'architecture' | 'api' | 'deployment';

export interface AppDocEntry {
  id: AppDocId;
  title: string;
  shortTitle: string;
  fileName: string;
  subtitle: string;
  content: string;
}

export const APP_DOCS: AppDocEntry[] = [
  {
    id: 'readme',
    title: 'Pregled aplikacije (README)',
    shortTitle: 'Pregled',
    fileName: 'readme.md',
    subtitle: 'Uvod, ključne mogućnosti, brzi start i skripte',
    content: readmeMd,
  },
  {
    id: 'quant',
    title: 'Izvori podataka i kvantitativna metodologija',
    shortTitle: 'Metodologija',
    fileName: 'docs/DATA_SOURCES_AND_QUANT.md',
    subtitle: 'Živi izvori, Asset-Class Rules v2.1, Forecast v2 i Report v2.1',
    content: dataSourcesMd,
  },
  {
    id: 'architecture',
    title: 'Arhitektura sistema',
    shortTitle: 'Arhitektura',
    fileName: 'docs/ARCHITECTURE.md',
    subtitle: 'Struktura direktorijuma, tok podataka, keširanje i sigurnosni sloj',
    content: architectureMd,
  },
  {
    id: 'api',
    title: 'API referenca',
    shortTitle: 'API Referenca',
    fileName: 'docs/API_REFERENCE.md',
    subtitle: 'REST endpointi, parametri, payload formati i Self-Check odgovor',
    content: apiReferenceMd,
  },
  {
    id: 'deployment',
    title: 'Instalacija, konfiguracija i Deployment',
    shortTitle: 'Deployment',
    fileName: 'docs/DEPLOYMENT.md',
    subtitle: 'Environment varijable, multi-provider AI podešavanje i produkcija',
    content: deploymentMd,
  },
];

export function resolveDocLinkTarget(href: string): AppDocId | null {
  const clean = href.trim().toLowerCase();
  if (clean.includes('data_sources_and_quant.md')) return 'quant';
  if (clean.includes('architecture.md')) return 'architecture';
  if (clean.includes('api_reference.md')) return 'api';
  if (clean.includes('deployment.md') || clean.includes('.env.example')) return 'deployment';
  if (clean.endsWith('readme.md')) return 'readme';
  return null;
}
