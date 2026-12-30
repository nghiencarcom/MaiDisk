import { Check, ListOrdered, X } from "lucide-react";
import { useAppSettings } from "../i18n";
import type { PendingOperation } from "../types";
import { describeOperation, isDestructiveOp } from "../utils/format";

export function PendingQueuePanel({
  operations,
  onRemove,
  onApply,
}: {
  operations: PendingOperation[];
  onRemove: (index: number) => void;
  onApply: () => void;
}) {
  const { lang, t } = useAppSettings();
  if (operations.length === 0) return null;

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50/80 dark:border-sky-500/30 dark:bg-sky-950/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
      <div className="space-y-1.5 min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
          <ListOrdered className="w-3.5 h-3.5 shrink-0" />
          <span>
            {t.pendingQueueTitle} ({operations.length}) — {t.pendingQueueSubtitle}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {operations.map((op, i) => {
            const destructive = isDestructiveOp(op);
            return (
              <div
                key={i}
                className={`flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg border text-[11px] ${
                  destructive
                    ? "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-500/15 dark:border-rose-500/35 dark:text-rose-200"
                    : "bg-white border-slate-200 text-slate-800 dark:bg-slate-900/90 dark:border-slate-700 dark:text-slate-200"
                }`}
              >
                <span className="font-mono text-slate-400">#{i + 1}</span>
                <span>{describeOperation(op, lang)}</span>
                <button
                  onClick={() => onRemove(i)}
                  className="p-0.5 rounded hover:bg-slate-200/80 text-slate-500 hover:text-slate-800 dark:hover:bg-slate-700/80 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  title={t.removeOpTooltip}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <button
        onClick={onApply}
        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-sm shadow-sky-600/20 dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-slate-950 cursor-pointer shrink-0"
      >
        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
        <span>
          {t.apply} ({operations.length})
        </span>
      </button>
    </div>
  );
}
