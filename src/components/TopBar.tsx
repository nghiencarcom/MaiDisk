import {
  Check,
  HardDrive,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  Undo2,
} from "lucide-react";
import { useAppSettings } from "../i18n";

interface TopBarProps {
  isAdmin: boolean;
  loading: boolean;
  pendingCount: number;
  onRefresh: () => void;
  onElevate: () => void;
  onUndo: () => void;
  onClearPending: () => void;
  onApply: () => void;
}

export function TopBar({
  isAdmin,
  loading,
  pendingCount,
  onRefresh,
  onElevate,
  onUndo,
  onClearPending,
  onApply,
}: TopBarProps) {
  const { lang, setLang, theme, setTheme, t } = useAppSettings();

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 backdrop-blur px-4 flex items-center justify-between gap-4 shadow-xs">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 via-cyan-500 to-emerald-500 flex items-center justify-center shadow-md shadow-sky-500/20">
          <HardDrive className="w-5 h-5 text-white stroke-[2.2]" />
        </div>
        <div className="leading-tight">
          <div className="flex items-center gap-2">
            <h1 className="font-semibold text-base tracking-tight text-slate-900 dark:text-white">
              Mai Disk
            </h1>
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30">
              All-in-One
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.appSubtitle}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {/* Language Toggle */}
        <div className="flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 text-[11px] font-semibold">
          <button
            onClick={() => setLang("vi")}
            className={`px-2 py-1 rounded-md transition cursor-pointer ${
              lang === "vi"
                ? "bg-white text-sky-700 shadow-xs dark:bg-slate-900 dark:text-sky-300"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            VI
          </button>
          <button
            onClick={() => setLang("en")}
            className={`px-2 py-1 rounded-md transition cursor-pointer ${
              lang === "en"
                ? "bg-white text-sky-700 shadow-xs dark:bg-slate-900 dark:text-sky-300"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            EN
          </button>
        </div>

        {/* Light / Dark Toggle */}
        <button
          onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 transition cursor-pointer"
          title={theme === "light" ? t.switchToDark : t.switchToLight}
        >
          {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>

        {isAdmin ? (
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300 text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t.adminBadge}</span>
          </div>
        ) : (
          <button
            onClick={onElevate}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:border-amber-500/35 dark:text-amber-300 text-xs font-medium transition cursor-pointer"
            title={t.runAsAdminTooltip}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{t.runAsAdmin}</span>
          </button>
        )}

        <button
          onClick={onRefresh}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer disabled:opacity-50"
          title={t.refreshTooltip}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t.refresh}</span>
        </button>

        {pendingCount > 0 && (
          <div className="flex items-center gap-1 pl-2 ml-1 border-l border-slate-200 dark:border-slate-700">
            <button
              onClick={onUndo}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer"
              title={t.undoTooltip}
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>{t.undo}</span>
            </button>
            <button
              onClick={onClearPending}
              className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 text-slate-600 hover:text-rose-600 dark:bg-slate-800 dark:hover:bg-rose-500/20 dark:border-slate-700 dark:hover:border-rose-500/40 dark:text-slate-300 dark:hover:text-rose-300 transition cursor-pointer"
              title={t.clearQueueTooltip}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button
          onClick={onApply}
          disabled={pendingCount === 0}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
            pendingCount > 0
              ? "bg-sky-600 hover:bg-sky-500 text-white shadow-sm shadow-sky-600/25 dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-slate-950 cursor-pointer"
              : "bg-slate-100 text-slate-400 border border-slate-200 dark:bg-slate-800/60 dark:text-slate-500 dark:border-slate-800 cursor-not-allowed"
          }`}
        >
          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>{t.apply}</span>
          {pendingCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-white/25 text-white dark:bg-slate-950/20 dark:text-slate-950 text-[10px] font-bold">
              {pendingCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
