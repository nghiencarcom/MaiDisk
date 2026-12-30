import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { useAppSettings } from "../i18n";
import type { AuditLogEntry } from "../types";

export function AuditLogView({
  logs,
  logPath,
  onRefresh,
}: {
  logs: AuditLogEntry[];
  logPath: string;
  onRefresh: () => void;
}) {
  const { t } = useAppSettings();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t.logsTitle}</h2>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">{logPath}</p>
        </div>
        <button
          onClick={onRefresh}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 text-xs font-medium dark:text-slate-200 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{t.reload}</span>
        </button>
      </div>

      {logs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
          {t.noLogs}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800/80 shadow-xs">
          {logs.map((entry, idx) => (
            <div key={idx} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                {entry.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {entry.description}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px] break-words">
                    {entry.message}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0 space-y-0.5">
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {entry.timestamp}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  {entry.operation}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
