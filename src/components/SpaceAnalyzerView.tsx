import { ArrowUp, File, Folder, Loader2, PieChart, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppSettings } from "../i18n";
import type { DiskInfo, SpaceAnalysisResult } from "../types";
import { formatBytes } from "../utils/format";

export function SpaceAnalyzerView({ disks }: { disks: DiskInfo[] }) {
  const { t } = useAppSettings();
  const driveLetters = disks.flatMap((d) =>
    d.segments
      .filter((s) => s.kind === "partition" && s.driveLetter)
      .map((s) => (s.kind === "partition" ? { letter: s.driveLetter!, label: s.label, size: s.size } : null!))
  );

  const [currentPath, setCurrentPath] = useState<string>(
    driveLetters[0] ? `${driveLetters[0].letter}:\\` : ""
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SpaceAnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = useCallback(async (path: string) => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<SpaceAnalysisResult>("analyze_directory", { path });
      setResult(res);
      setCurrentPath(res.rootPath);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!currentPath && driveLetters[0]) {
      setCurrentPath(`${driveLetters[0].letter}:\\`);
    }
  }, [currentPath, driveLetters]);

  const goUp = () => {
    const clean = currentPath.replace(/\\+$/, "");
    const idx = clean.lastIndexOf("\\");
    if (idx <= 2) {
      const root = `${clean.slice(0, 2)}\\`;
      if (root !== currentPath) scan(root);
    } else {
      scan(clean.slice(0, idx));
    }
  };

  const canGoUp = currentPath.replace(/\\+$/, "").length > 2;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            {t.analyzerTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t.analyzerSubtitle}
          </p>
        </div>

        <button
          onClick={() => scan(currentPath)}
          disabled={loading || !currentPath}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>{t.analyzerScanBtn}</span>
        </button>
      </div>

      {/* Drive selector & path bar */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-3 flex flex-wrap items-center gap-2 shadow-xs">
        {driveLetters.map((d) => {
          const isCur = currentPath.toUpperCase().startsWith(`${d.letter.toUpperCase()}:`);
          return (
            <button
              key={d.letter}
              onClick={() => scan(`${d.letter}:\\`)}
              disabled={loading}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                isCur
                  ? "bg-sky-600 text-white border-sky-600"
                  : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
              }`}
            >
              {d.letter}: {d.label ? `(${d.label})` : ""}
            </button>
          );
        })}

        <div className="flex items-center gap-1.5 flex-1 min-w-[200px] ml-auto">
          <button
            onClick={goUp}
            disabled={!canGoUp || loading}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-xs disabled:opacity-40 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            <span>{t.analyzerUpBtn}</span>
          </button>
          <div className="flex-1 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
            {currentPath || "—"}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-12 flex flex-col items-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
          <span>{t.analyzerScanning}</span>
        </div>
      )}

      {!loading && !result && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-12 text-center space-y-2">
          <PieChart className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-xs text-slate-500">{t.analyzerHint}</p>
        </div>
      )}

      {!loading && result && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-500">{t.analyzerTotalScanned}</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {formatBytes(result.totalBytes, 2)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-500">{t.analyzerFiles}</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {result.totalFiles.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-500">{t.analyzerDirs}</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {result.totalDirs.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-3">
              <div className="text-[11px] text-slate-500">{t.analyzerTime}</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                {(result.elapsedMs / 1000).toFixed(2)} s
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Immediate Folders & Files */}
            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 overflow-hidden shadow-xs">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.analyzerFoldersTitle}
              </div>
              {result.items.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">{t.analyzerEmpty}</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
                  {result.items.map((item) => {
                    const pct =
                      result.totalBytes > 0
                        ? Math.round((item.sizeBytes / result.totalBytes) * 1000) / 10
                        : 0;
                    return (
                      <button
                        key={item.path}
                        onClick={() => item.isDir && scan(item.path)}
                        className={`w-full px-4 py-2.5 text-left space-y-1 transition ${
                          item.isDir
                            ? "hover:bg-sky-50/70 dark:hover:bg-slate-800/60 cursor-pointer"
                            : "cursor-default"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.isDir ? (
                              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            ) : (
                              <File className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span className="truncate">{item.name}</span>
                          </span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 shrink-0">
                            {formatBytes(item.sizeBytes, 1)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.isDir ? "bg-sky-500" : "bg-emerald-500"
                            }`}
                            style={{ width: `${Math.min(100, Math.max(1, pct))}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top 20 Largest Files */}
            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 overflow-hidden shadow-xs">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.analyzerLargestTitle}
              </div>
              {result.largestFiles.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">{t.analyzerEmpty}</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
                  {result.largestFiles.map((f) => (
                    <div
                      key={f.path}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {f.name}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">
                          {f.path}
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-rose-700 dark:text-rose-300 shrink-0">
                        {formatBytes(f.sizeBytes, 2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
