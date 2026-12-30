import { Gauge, Loader2, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppSettings } from "../i18n";
import type { BenchmarkResult, DiskInfo } from "../types";
import { formatBytes, ONE_MIB } from "../utils/format";

export function BenchmarkView({ disks }: { disks: DiskInfo[] }) {
  const { lang, t } = useAppSettings();
  const driveLetters = disks.flatMap((d) =>
    d.segments
      .filter((s) => s.kind === "partition" && s.driveLetter)
      .map((s) =>
        s.kind === "partition"
          ? {
              letter: s.driveLetter!,
              label: s.label,
              diskName: d.friendlyName,
              freeBytes: s.freeBytes,
            }
          : null!
      )
  );

  const [selectedDrive, setSelectedDrive] = useState(driveLetters[0]?.letter || "C");
  const [testSizeMb, setTestSizeMb] = useState(64);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (
      driveLetters.length > 0 &&
      !driveLetters.some((d) => d.letter.toUpperCase() === selectedDrive.toUpperCase())
    ) {
      setSelectedDrive(driveLetters[0].letter);
    }
  }, [driveLetters, selectedDrive]);

  const runBench = async () => {
    const info = driveLetters.find(
      (d) => d.letter.toUpperCase() === selectedDrive.toUpperCase()
    );
    const minFree = (testSizeMb + 128) * ONE_MIB;
    if (info?.freeBytes != null && info.freeBytes < minFree) {
      setError(
        lang === "en"
          ? `Drive ${selectedDrive}: needs at least ${formatBytes(minFree, 0)} free space to run this benchmark.`
          : `Ổ ${selectedDrive}: cần trống tối thiểu ${formatBytes(minFree, 0)} để chạy bài đo này.`
      );
      return;
    }

    setRunning(true);
    setError(null);
    try {
      const res = await invoke<BenchmarkResult>("run_disk_benchmark", {
        driveLetter: selectedDrive,
        testSizeMb,
      });
      setResult(res);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  };

  const maxSeq = Math.max(100, result?.seqReadMbps ?? 0, result?.seqWriteMbps ?? 0);
  const maxRand = Math.max(10, result?.rand4kReadMbps ?? 0, result?.rand4kWriteMbps ?? 0);

  return (
    <div className="space-y-4 max-w-3xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t.benchTitle}</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{t.benchSubtitle}</p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          {driveLetters.map((d) => (
            <button
              key={d.letter}
              onClick={() => setSelectedDrive(d.letter)}
              disabled={running}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                selectedDrive === d.letter
                  ? "bg-sky-600 text-white border-sky-600"
                  : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
              }`}
            >
              {d.letter}: {d.label ? `(${d.label})` : ""}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">{t.benchTestSize}:</span>
          <select
            value={testSizeMb}
            onChange={(e) => setTestSizeMb(Number(e.target.value))}
            disabled={running}
            className="h-8 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-700 dark:text-white px-2 text-xs"
          >
            <option value={64}>64 MB</option>
            <option value={128}>128 MB</option>
            <option value={256}>256 MB</option>
          </select>

          <button
            onClick={runBench}
            disabled={running || !selectedDrive}
            className="flex items-center gap-1.5 px-4 py-1.5 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{running ? t.benchRunning : t.benchRunBtn}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-200">
          {error}
        </div>
      )}

      {!running && !result && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-12 text-center space-y-2">
          <Gauge className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-xs text-slate-500">{t.benchHint}</p>
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 space-y-2 shadow-xs">
              <div className="text-xs text-slate-500">{t.benchSeqRead}</div>
              <div className="text-2xl font-mono font-bold text-sky-700 dark:text-sky-300">
                {result.seqReadMbps.toLocaleString()} <span className="text-xs font-normal">MB/s</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-sky-500"
                  style={{ width: `${Math.min(100, (result.seqReadMbps / maxSeq) * 100)}%` }}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 space-y-2 shadow-xs">
              <div className="text-xs text-slate-500">{t.benchSeqWrite}</div>
              <div className="text-2xl font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {result.seqWriteMbps.toLocaleString()} <span className="text-xs font-normal">MB/s</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${Math.min(100, (result.seqWriteMbps / maxSeq) * 100)}%` }}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 space-y-2 shadow-xs">
              <div className="text-xs text-slate-500">{t.benchRandRead}</div>
              <div className="text-2xl font-mono font-bold text-violet-700 dark:text-violet-300">
                {result.rand4kReadMbps.toLocaleString()} <span className="text-xs font-normal">MB/s</span>
              </div>
              <div className="text-xs font-mono text-slate-500">
                {result.rand4kReadIops.toLocaleString()} IOPS
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-violet-500"
                  style={{ width: `${Math.min(100, (result.rand4kReadMbps / maxRand) * 100)}%` }}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 space-y-2 shadow-xs">
              <div className="text-xs text-slate-500">{t.benchRandWrite}</div>
              <div className="text-2xl font-mono font-bold text-amber-700 dark:text-amber-300">
                {result.rand4kWriteMbps.toLocaleString()} <span className="text-xs font-normal">MB/s</span>
              </div>
              <div className="text-xs font-mono text-slate-500">
                {result.rand4kWriteIops.toLocaleString()} IOPS
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-amber-500"
                  style={{ width: `${Math.min(100, (result.rand4kWriteMbps / maxRand) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 text-right">
            {t.benchElapsed}: {(result.elapsedMs / 1000).toFixed(2)} s • {result.driveLetter}: ({result.testSizeMb} MB)
          </div>
        </div>
      )}
    </div>
  );
}
