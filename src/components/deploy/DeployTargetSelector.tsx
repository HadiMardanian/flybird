import React from 'react';
import { FlaskConical, Github, KeyRound } from 'lucide-react';
import type { DeployTarget } from './shared';

interface Option {
  value: DeployTarget;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}

const OPTIONS: Option[] = [
  { value: 'dry_run', label: 'اجرای آزمایشی', hint: 'بدون حساب', icon: FlaskConical },
  { value: 'actions', label: 'Actions مخزن', hint: 'توکن‌ها در مخزن می‌مانند', icon: Github },
  { value: 'manual', label: 'دستی با توکن', hint: 'توکن‌ها در نشست این مرورگر', icon: KeyRound },
];

interface DeployTargetSelectorProps {
  value: DeployTarget;
  repoName: string | null;
  onChange: (target: DeployTarget) => void;
}

/**
 * One decision instead of two: dry run, repository Actions, or a manual deploy.
 * The Actions option is disabled until a repository is connected.
 */
export const DeployTargetSelector: React.FC<DeployTargetSelectorProps> = ({
  value,
  repoName,
  onChange,
}) => (
  <div
    role="group"
    aria-label="مسیر استقرار"
    className="grid w-full grid-cols-1 gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1 sm:grid-cols-3 lg:max-w-2xl"
  >
    {OPTIONS.map((option) => {
      const disabled = option.value === 'actions' && !repoName;
      const active = value === option.value;
      const Icon = option.icon;
      return (
        <button
          key={option.value}
          type="button"
          aria-pressed={active}
          disabled={disabled}
          title={disabled ? 'اول در تب «اتصال‌ها» مخزن را وصل کن' : undefined}
          onClick={() => onChange(option.value)}
          className={`flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-right transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
            active ? 'bg-sky-400/10 ring-1 ring-sky-400/30' : 'hover:bg-white/[0.05]'
          }`}
        >
          <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`} />
          <span className="min-w-0">
            <span
              className={`block truncate text-xs font-medium ${
                active ? 'text-sky-200' : 'text-slate-300'
              }`}
            >
              {option.label}
            </span>
            <span className="block truncate text-[10px] text-slate-500">{option.hint}</span>
          </span>
        </button>
      );
    })}
  </div>
);
