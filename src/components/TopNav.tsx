import React, { useEffect, useRef } from 'react';
import { GitBranch, Rocket } from 'lucide-react';

export type WorkspaceTab =
  | 'studio'
  | 'simulator'
  | 'deploy'
  | 'connections'
  | 'quotas'
  | 'json';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenDeploy: () => void;
  repoName?: string | null;
}

const NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
  { id: 'studio', label: 'استودیو' },
  { id: 'simulator', label: 'آزمایشگاه' },
  { id: 'deploy', label: 'استقرار' },
  { id: 'connections', label: 'اتصال‌ها' },
  { id: 'quotas', label: 'سهمیه‌ها' },
  { id: 'json', label: 'خروجی JSON' },
];

export const TopNav: React.FC<TopNavProps> = ({ activeTab, onSelectTab, onOpenDeploy, repoName }) => {
  const navRef = useRef<HTMLElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Keep the active tab visible when the nav scrolls horizontally (mobile).
  useEffect(() => {
    const btn = buttonRefs.current[activeTab];
    try {
      btn?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    } catch {
      // ignore
    }
  }, [activeTab]);

  return (
    <header className="h-14 bg-[#0B0D12]/95 backdrop-blur border-b border-white/[0.07] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-8 shrink-0">
      {/* Zone 1: Wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab('studio')}
        className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 ring-1 ring-sky-400/30">
          <span className="block h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
        </span>
        <span className="text-base font-bold tracking-tight text-white">تلگرافلو</span>
      </button>

      {/* Zone 2: Navigation */}
      <nav ref={navRef} aria-label="ناوبری اصلی" className="flex min-w-0 items-center gap-0.5 sm:gap-1 overflow-x-auto -mx-1 px-1 scrollbar-none [mask-image:linear-gradient(to_left,transparent,black_20px,black_calc(100%-20px),transparent)] md:[mask-image:none]">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              ref={(el) => {
                buttonRefs.current[item.id] = el;
              }}
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-14 px-2 sm:px-3.5 text-[12px] sm:text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:text-sky-300 ${
                isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute inset-x-2.5 bottom-0 h-0.5 rounded-full bg-sky-400" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Repo state + primary action */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => onSelectTab('connections')}
          title={repoName ? `مخزن متصل: ${repoName}` : 'هنوز مخزنی متصل نشده است'}
          className={`hidden md:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            repoName
              ? 'bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-400/25 hover:bg-emerald-500/20'
              : 'bg-white/[0.04] text-slate-400 ring-1 ring-white/10 hover:bg-white/[0.08]'
          }`}
        >
          <GitBranch className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
          <span className="max-w-[11rem] truncate" dir="ltr">
            {repoName ?? 'بدون مخزن'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenDeploy}
          aria-label="استقرار روی کلودفلر"
          className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0D12] active:scale-[0.98]"
        >
          <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline" aria-hidden="true">استقرار روی کلودفلر</span>
        </button>
      </div>
    </header>
  );
};
