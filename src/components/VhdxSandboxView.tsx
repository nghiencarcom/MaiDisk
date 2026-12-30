import { Box, Loader2, ShieldAlert, Unplug } from "lucide-react";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppSettings } from "../i18n";

export function VhdxSandboxView({
  isAdmin,
  onElevate,
  onRefreshDisks,
}: {
  isAdmin: boolean;
  onElevate: () => void;
  onRefreshDisks: () => void;
}) {
  const { t } = useAppSettings();
  const [path, setPath] = useState("C:\\Temp\\MaiDisk-Test.vhdx");
  const [sizeMb, setSizeMb] = useState(2048);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const handleCreate = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await invoke<string>("create_vhdx", { path, sizeMb });
      setMessage({ ok: true, text: t.vhdxCreatedMsg });
      onRefreshDisks();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleDismount = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await invoke<string>("dismount_vhdx", { path });
      setMessage({ ok: true, text: t.vhdxDetachedMsg.replace("{path}", path) });
      onRefreshDisks();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t.vhdxTitle}</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.vhdxSubtitle}</p>
      </div>

      {!isAdmin && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-500/15 dark:border-amber-500/35 p-3.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{t.vhdxAdminWarn}</span>
          </div>
          <button
            onClick={onElevate}
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-white dark:text-slate-950 font-semibold shrink-0 cursor-pointer"
          >
            {t.runAsAdmin}
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-5 space-y-4 shadow-xs">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.vhdxPathLabel}
          </label>
          <input
            type="text"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className="w-full rounded-lg bg-slate-50 border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-700 px-3 py-2 text-sm font-mono dark:text-white focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {t.vhdxSizeLabel}
          </label>
          <input
            type="number"
            min={128}
            max={102400}
            step={512}
            value={sizeMb}
            onChange={(e) => setSizeMb(Number(e.target.value) || 2048)}
            className="w-48 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-700 px-3 py-2 text-sm font-mono dark:text-white focus:outline-none focus:border-sky-500"
          />
          <p className="text-[11px] text-slate-500">{t.vhdxSizeHint}</p>
        </div>

        {message && (
          <div
            className={`rounded-xl p-3 text-xs border ${
              message.ok
                ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/35 dark:text-emerald-200"
                : "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-200"
            }`}
          >
            {message.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            onClick={handleCreate}
            disabled={busy || !isAdmin}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Box className="w-3.5 h-3.5" />}
            <span>{t.vhdxCreateBtn}</span>
          </button>

          <button
            onClick={handleDismount}
            disabled={busy || !isAdmin}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
          >
            <Unplug className="w-3.5 h-3.5" />
            <span>{t.vhdxDetachBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
