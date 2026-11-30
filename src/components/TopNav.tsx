import React from 'react';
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
  return (
    <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab('studio')}
        className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 rounded"
      >
        تلگرافلو
      </button>

      {/* Zone 2: clean single-line text navigation links */}
      <nav aria-label="ناوبری اصلی" className="flex items-center gap-6 overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-14 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:text-sky-700 ${
                isActive ? 'text-slate-950' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-sky-600" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: repository state + 1 primary action */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => onSelectTab('connections')}
          title={repoName ? `مخزن متصل: ${repoName}` : 'هنوز مخزنی متصل نشده است'}
          className={`hidden md:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 ${
            repoName
              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100'
              : 'bg-slate-50 text-slate-500 ring-1 ring-slate-200 hover:bg-slate-100'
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2"
        >
          <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
          <span>استقرار روی کلودفلر</span>
        </button>
      </div>
    </header>
  );
};
