import React from 'react';
import { AlertCircle, CheckCircle2, Circle, ExternalLink, Github, Loader2 } from 'lucide-react';
import type { DeployStepResult } from './shared';

const STEP_ICON: Record<DeployStepResult['status'], React.ReactNode> = {
  ok: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />,
  error: <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />,
  running: <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-sky-400" />,
  pending: <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />,
};

interface DeployProgressProps {
  steps: DeployStepResult[];
  runUrl: string | null;
  running: boolean;
}

/**
 * Its own card with a reserved height, so appearing steps never move the primary
 * button. The run log lives here and nowhere else.
 */
export const DeployProgress: React.FC<DeployProgressProps> = ({ steps, runUrl, running }) => (
  <section className="rounded-2xl border border-white/[0.08] bg-[#12151D] p-5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-slate-100">گزارش گام‌به‌گام</h2>
      <span className="text-[11px] text-slate-500">
        {running ? 'در حال اجرا…' : steps.length > 0 ? `${steps.length} گام` : 'هنوز اجرایی ثبت نشده'}
      </span>
    </div>

    <div className="mt-3 min-h-[96px]">
      {steps.length === 0 ? (
        <p className="flex h-[96px] items-center justify-center rounded-lg border border-dashed border-white/[0.08] text-[11px] text-slate-500">
          پس از استقرار، مراحل و زمان هر گام اینجا نمایش داده می‌شود.
        </p>
      ) : (
        <div className="divide-y divide-white/[0.07] overflow-hidden rounded-lg border border-white/[0.08]">
          {steps.map((step, index) => (
            <div
              key={`${step.stage}-${index}`}
              className="flex items-center justify-between gap-3 bg-white/[0.02] px-3.5 py-2.5 text-xs"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                {STEP_ICON[step.status]}
                <div className="min-w-0">
                  <div className="font-medium text-slate-100">{step.labelFa}</div>
                  {step.detail ? (
                    <div className="truncate text-[11px] text-slate-500" title={step.detail}>
                      {step.detail}
                    </div>
                  ) : null}
                </div>
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500" dir="ltr">
                {step.durationMs}ms
              </span>
            </div>
          ))}
        </div>
      )}
    </div>

    {runUrl ? (
      <a
        href={runUrl}
        target="_blank"
        rel="noreferrer"
        className="mt-3 inline-flex min-h-[32px] items-center gap-1.5 text-[11px] font-medium text-sky-300 hover:text-sky-200"
      >
        <Github className="h-3.5 w-3.5" />
        <span>مشاهده لاگ اجرا</span>
        <ExternalLink className="h-3 w-3" />
      </a>
    ) : null}
  </section>
);
