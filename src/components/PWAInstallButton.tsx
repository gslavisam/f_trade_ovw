import { useEffect, useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'mobile-banner';
  onInstalled?: () => void;
}

const DISMISS_KEY = 'mp_pwa_banner_dismissed_v1';

export function PWAInstallButton({
  variant = 'header',
  onInstalled,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) {
    return null;
  }

  const canShowInstallAction = isInstallable || isIOS;
  if (!canShowInstallAction) {
    return null;
  }

  async function handleAction() {
    if (isInstallable) {
      const ok = await install();
      if (ok && onInstalled) onInstalled();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  }

  function dismissBanner() {
    setBannerDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }

  const iosModal = showIOSGuide && (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ios-pwa-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-[#131720] border border-white/[0.12] p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-400/30 flex items-center justify-center text-blue-400 shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 id="ios-pwa-title" className="text-sm font-bold text-white">
                Instaliraj na iPhone / iPad
              </h3>
              <p className="text-[11px] text-slate-400">
                Dodaj Market Pulse na početni ekran kao aplikaciju
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            aria-label="Zatvori uputstvo"
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-2.5 text-xs text-slate-200">
          <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#0d1016] border border-white/[0.06]">
            <Share className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <span>
              1. U <strong>Safari</strong> traci dodirnite dugme <strong>Share (Deli)</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#0d1016] border border-white/[0.06]">
            <PlusSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              2. Skrolujte naniže i izaberite <strong>Add to Home Screen</strong> (Dodaj na početni ekran).
            </span>
          </li>
          <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#0d1016] border border-white/[0.06]">
            <Download className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
            <span>
              3. Dodirnite <strong>Add</strong> u gornjem uglu — ikonica aplikacije će se pojaviti na telefonu.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
        >
          Razumem
        </button>
      </div>
    </div>
  );

  if (variant === 'mobile-banner') {
    if (bannerDismissed) {
      return iosModal;
    }

    return (
      <>
        <div className="lg:hidden fixed bottom-[calc(3.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-30 rounded-xl bg-[#151a24]/95 backdrop-blur-md border border-blue-400/25 px-3 py-2.5 shadow-2xl flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Market Pulse"
              className="w-8 h-8 rounded-lg shrink-0 border border-white/10"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                Instaliraj Market Pulse
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                Brži pristup sa početnog ekrana telefona
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleAction()}
              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold text-white whitespace-nowrap transition-colors"
            >
              {isInstallable ? 'Instaliraj' : 'Kako?'}
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Sakrij obaveštenje za instalaciju"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        {iosModal}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleAction()}
        title={isInstallable ? 'Instaliraj aplikaciju na uređaj' : 'Uputstvo za instalaciju na iPhone/iPad'}
        className="inline-flex items-center justify-center gap-1.5 px-2.5 h-9 sm:h-8 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border border-blue-400/30 bg-blue-500/15 text-blue-300 hover:bg-blue-500/25 transition-colors"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">{isInstallable ? 'Instaliraj' : 'Na telefon'}</span>
      </button>
      {iosModal}
    </>
  );
}
