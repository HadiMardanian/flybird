import React, { useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Rocket, RotateCcw } from 'lucide-react';
import type { DeploymentRecord } from './shared';

const StatusChip: React.FC<{ status: DeploymentRecord['status'] }> = ({ status }) => {
  if (status === 'healthy') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" />
        <span>سالم</span>
      </span>
    );
  }
  if (status === 'drifted') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-300">
        <AlertCircle className="h-3.5 w-3.5" />
        <span>Drift</span>
      </span>
    );
  }
  return <span className="text-[11px] font-medium text-amber-300">تأییدنشده</span>;
};

interface DeploymentHistoryProps {
  deployments: DeploymentRecord[];
  checkingHealthId: string | null;
  onCheckHealth: (dep: DeploymentRecord) => void;
  onRollback: (dep: DeploymentRecord) => void;
  onStartDryRun: () => void;
}

export const DeploymentHistory: React.FC<DeploymentHistoryProps> = ({
  deployments,
  checkingHealthId,
  onCheckHealth,
  onRollback,
  onStartDryRun,
}) => {
  const focusRef = useRef<HTMLTableRowElement | null>(null);
  const previousTopId = useRef<string | null>(deployments[0]?.id ?? null);
  const topId = deployments[0]?.id ?? null;
  const isNewTop = Boolean(topId && topId !== previousTopId.current);

  useEffect(() => {
    const fresh = topId !== null && topId !== previousTopId.current;
    if (fresh) focusRef.current?.focus();
    previousTopId.current = topId;
  }, [topId]);

  return (
    <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#12151D] shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">تاریخچه استقرارها</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">بررسی سلامت و بازگشت یک‌کلیک، بدون تغییر Webhook</p>
        </div>
        <span className="text-[11px] tabular-nums text-slate-500">{deployments.length} استقرار</span>
      </div>

      {deployments.length === 0 ? (
        <div className="flex flex-col items-center gap-3 p-8 text-center text-xs text-slate-500">
          <span>هنوز استقراری انجام نشده است.</span>
          <button
            type="button"
            onClick={onStartDryRun}
            className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07]"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>اجرای آزمایشی استقرار</span>
          </button>
        </div>
      ) : (
        <>
          <div className="hidden md:block">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-white/[0.07] bg-white/[0.03] text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">اسکریپت / ربات</th>
                  <th className="px-4 py-2.5 font-medium">Endpoint</th>
                  <th className="px-4 py-2.5 font-medium">Build Hash</th>
                  <th className="px-4 py-2.5 font-medium">وضعیت</th>
                  <th className="px-4 py-2.5 text-left font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {deployments.map((dep, index) => (
                  <tr
                    key={dep.id}
                    ref={index === 0 ? focusRef : undefined}
                    tabIndex={-1}
                    className={`outline-none transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.04] ${
                      index === 0 && isNewTop ? 'tf-row-in' : ''
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono font-medium text-slate-100" dir="ltr">
                        {dep.scriptName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        <span className="font-mono" dir="ltr">@{dep.botUsername}</span>
                        {' · '}
                        {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-300" dir="ltr">
                      {dep.url}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-slate-400" dir="ltr">
                      {dep.buildHash}
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip status={dep.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={checkingHealthId === dep.id}
                          onClick={() => onCheckHealth(dep)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${checkingHealthId === dep.id ? 'animate-spin' : ''}`}
                          />
                          <span>بررسی سلامت</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRollback(dep)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-sky-400/30 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-400/10"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>بازگشت</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 p-3 md:hidden">
            {deployments.map((dep, index) => (
              <div
                key={dep.id}
                className={`space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 ${
                  index === 0 && isNewTop ? 'tf-row-in' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-medium text-slate-100" dir="ltr">
                      {dep.scriptName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      <span className="font-mono" dir="ltr">@{dep.botUsername}</span>
                      {' · '}
                      {dep.mode === 'live' ? 'واقعی' : 'آزمایشی'}
                    </div>
                  </div>
                  <StatusChip status={dep.status} />
                </div>
                <div className="truncate font-mono text-[11px] text-slate-300" dir="ltr">
                  {dep.url}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500" dir="ltr">
                  {dep.buildHash}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={checkingHealthId === dep.id}
                    onClick={() => onCheckHealth(dep)}
                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-md border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${checkingHealthId === dep.id ? 'animate-spin' : ''}`} />
                    <span>بررسی سلامت</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRollback(dep)}
                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-md border border-sky-400/30 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-400/10"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>بازگشت</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
};
