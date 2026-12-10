import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  CornerDownRight,
  ExternalLink,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ExplorePromptTrigger,
  MarketAsset,
  NewsHeadline,
} from '../types.ts';

interface ChatMessage {
  role: 'user' | 'assistant' | 'error';
  content: string;
  sources?: NewsHeadline[];
}

interface ExplorePanelProps {
  selectedAsset: MarketAsset | null;
  promptTrigger: ExplorePromptTrigger | null;
  isMobileView?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
}

export function ExplorePanel({
  selectedAsset,
  promptTrigger,
  isMobileView = false,
  isOpen = true,
  onClose,
}: ExplorePanelProps) {
  const [usePortfolio, setUsePortfolio] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [contextSources, setContextSources] = useState<NewsHeadline[]>([]);
  const [showAllSources, setShowAllSources] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastTriggerIdRef = useRef<number>(0);

  // Fetch contextual live news sources only when panel is open and active asset changes
  useEffect(() => {
    setShowAllSources(false);
    if (!selectedAsset || (!isMobileView && !isOpen)) {
      if (!selectedAsset) setContextSources([]);
      return;
    }
    let cancelled = false;
    const assetId = selectedAsset.id || selectedAsset.ticker;
    const assetType = selectedAsset.asset_type || 'crypto';
    fetch(
      `/api/asset/${encodeURIComponent(assetId)}/telemetry?asset_type=${encodeURIComponent(
        assetType
      )}&name=${encodeURIComponent(selectedAsset.name)}&ticker=${encodeURIComponent(selectedAsset.ticker)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.headlines) {
          setContextSources(
            (data.headlines as NewsHeadline[]).filter((h) => Boolean(h.link)).slice(0, 6)
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedAsset?.id, selectedAsset?.asset_type, isOpen, isMobileView]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  async function submitQuestion(rawQuestion: string) {
    const q = rawQuestion.trim();
    if (!q || sending) return;

    setInput('');
    const nextMessages: ChatMessage[] = [...messages, { role: 'user', content: q }];
    setMessages(nextMessages);
    setSending(true);

    try {
      const apiMessages = nextMessages
        .filter((m) => m.role !== 'error')
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: apiMessages,
          use_portfolio_context: usePortfolio,
          asset_context: selectedAsset
            ? {
                id: selectedAsset.id,
                name: selectedAsset.name,
                ticker: selectedAsset.ticker,
                asset_type: selectedAsset.asset_type,
                current_price: selectedAsset.current_price,
                change_24h: selectedAsset.change_24h,
              }
            : undefined,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { response?: string; sources?: NewsHeadline[] };
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.response || '',
            sources: data.sources,
          },
        ]);
      } else {
        const err = await res.json().catch(() => ({}));
        setMessages((prev) => [
          ...prev,
          { role: 'error', content: err.detail || 'Greška na serveru.' },
        ]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'error', content: `Greška: ${err instanceof Error ? err.message : String(err)}` },
      ]);
    } finally {
      setSending(false);
    }
  }

  // Handle external prompt trigger (e.g. from "Istraži detaljnije" banner)
  useEffect(() => {
    if (promptTrigger && promptTrigger.id !== lastTriggerIdRef.current) {
      lastTriggerIdRef.current = promptTrigger.id;
      void submitQuestion(promptTrigger.prompt);
    }
  }, [promptTrigger]);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitQuestion(input);
  }

  const visibleMessages = messages;
  const ticker = selectedAsset ? selectedAsset.ticker.toUpperCase() : '';
  const chg = selectedAsset ? selectedAsset.change_24h || 0 : 0;

  const suggestedPrompts = selectedAsset
    ? [
        `Zašto se cena za ${ticker} pomerila ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% danas?`,
        `Analiziraj tehničke indikatore i podršku/otpor za ${ticker}`,
        `Šta kažu najnovije vesti i Polymarket za ${selectedAsset.name}?`,
        `Uporedi 7D rizik i scenario za ${ticker}`,
      ]
    : [
        'Koji su glavni pokretači na kripto i berzanskom tržištu danas?',
        'Napravi pregled mog praćenog portfolija iz Trackera',
        'Koji instrumenti pokazuju najjači momentum danas?',
      ];

  const displayedSources = showAllSources ? contextSources : contextSources.slice(0, 3);

  return (
    <section
      className={
        isMobileView
          ? 'flex flex-col h-[calc(100dvh-8.25rem-env(safe-area-inset-bottom))] min-h-[320px] rounded-xl bg-[#10141c] border border-white/[0.08] overflow-hidden'
          : 'flex flex-col w-[360px] shrink-0 border-l border-white/[0.08] bg-[#10141c] h-[calc(100dvh-56px)] sticky top-14'
      }
    >
      {/* Panel Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
            <h2 className="text-sm font-bold text-white truncate">Istražite (AI)</h2>
          </div>
          <p className="text-[11px] text-slate-400 truncate mt-0.5">
            {selectedAsset
              ? `${selectedAsset.name} · ${ticker}`
              : 'Globalni tržišni kontekst'}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMessages([])}
            title="Resetuj razgovor"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          {onClose && !isMobileView && (
            <button
              type="button"
              onClick={onClose}
              title="Zatvori AI panel"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Portfolio Context Switch */}
      <div className="px-4 py-2 border-b border-white/[0.06] flex items-center justify-between">
        <span className="text-xs text-slate-300">Uključi moj Tracker portfolio</span>
        <button
          type="button"
          role="switch"
          aria-checked={usePortfolio}
          onClick={() => setUsePortfolio((v) => !v)}
          className={`relative w-9 h-5 rounded-full transition-colors ${
            usePortfolio ? 'bg-blue-600' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
              usePortfolio ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Scrollable Body */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {/* Conversation Messages */}
        {visibleMessages.length > 0 && (
          <div className="space-y-3">
            {visibleMessages.map((msg, idx) => {
              if (msg.role === 'user') {
                return (
                  <div key={idx} className="flex justify-end">
                    <div className="max-w-[88%] bg-blue-600/90 text-white text-xs px-3 py-2 rounded-xl whitespace-pre-wrap leading-relaxed">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              if (msg.role === 'error') {
                return (
                  <div key={idx} className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                    {msg.content}
                  </div>
                );
              }
              return (
                <div key={idx} className="space-y-2 min-w-0">
                  <div className="bg-[#161b26] border border-white/[0.06] text-slate-200 text-xs px-3.5 py-2.5 rounded-xl markdown-body overflow-x-auto break-words">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                  </div>
                </div>
              );
            })}
            {sending && (
              <div className="text-xs text-slate-400 flex items-center gap-2 py-1">
                <span className="w-3.5 h-3.5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                <span>Analiziram žive podatke...</span>
              </div>
            )}
          </div>
        )}

        {/* Clickable Follow-up Suggestions */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Predložena pitanja
          </div>
          <div className="space-y-1">
            {suggestedPrompts.map((promptText, idx) => (
              <button
                key={idx}
                type="button"
                disabled={sending}
                onClick={() => submitQuestion(promptText)}
                className="w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-white/[0.05] disabled:opacity-50 transition-colors"
              >
                <CornerDownRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span className="leading-snug">{promptText}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Live Clickable News Sources */}
        {displayedSources.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Izvori vesti
            </div>
            <div className="space-y-1.5">
              {displayedSources.map((src, idx) => (
                <a
                  key={idx}
                  href={src.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block p-2.5 rounded-lg bg-[#151a24] hover:bg-[#1a202c] border border-white/[0.07] transition-colors group"
                >
                  <div className="text-xs font-medium text-slate-200 group-hover:text-blue-300 line-clamp-2 leading-snug">
                    {src.text}
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                    <span className="truncate">
                      {src.source || 'Google News'}
                      {src.age_label ? ` · ${src.age_label}` : ''}
                    </span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-slate-500 group-hover:text-blue-300" />
                  </div>
                </a>
              ))}
            </div>
            {contextSources.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllSources((v) => !v)}
                className="w-full py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-300 transition-colors"
              >
                {showAllSources ? 'Prikaži manje' : `Prikaži sve (${contextSources.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Input */}
      <div className="p-2.5 sm:p-3 border-t border-white/[0.08] bg-[#10141c] shrink-0">
        <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              selectedAsset
                ? `Pitajte za ${ticker}...`
                : 'Postavite dodatno pitanje...'
            }
            className="flex-1 min-w-0 bg-[#161b26] border border-white/[0.1] rounded-xl px-3.5 py-2 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-400"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            title="Pošalji"
            className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
        <p className="text-[10px] text-slate-500 mt-1.5 leading-tight">
          Kvantitativni i AI odgovori služe u informativne svrhe i nisu finansijski savet.
        </p>
      </div>
    </section>
  );
}
