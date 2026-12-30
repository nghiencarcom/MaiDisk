import {
  Activity,
  CheckCircle2,
  Clock,
  Gauge,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppSettings } from "../i18n";
import type { DiskHealthMetrics, DiskInfo, VolumeCheckResult } from "../types";
import { formatBytes } from "../utils/format";

export function HealthView({
  disks,
  isAdmin,
}: {
  disks: DiskInfo[];
  isAdmin: boolean;
}) {
  const { t } = useAppSettings();
  const [busyLetter, setBusyLetter] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, VolumeCheckResult>>({});
  const [metrics, setMetrics] = useState<DiskHealthMetrics[]>([]);
  const [loadingSmart, setLoadingSmart] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSmart = useCallback(async () => {
    setLoadingSmart(true);
    try {
      const data = await invoke<DiskHealthMetrics[]>("get_disk_health_metrics");
      setMetrics(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingSmart(false);
    }
  }, []);

  useEffect(() => {
    loadSmart();
  }, [loadSmart]);

  const volumes = disks.flatMap((d) =>
    d.segments
      .filter((s) => s.kind === "partition" && s.driveLetter)
      .map((s) => ({ disk: d, part: s.kind === "partition" ? s : null! }))
  );

  const runCheck = async (driveLetter: string, repair: boolean) => {
    setBusyLetter(`${driveLetter}-${repair ? "fix" : "scan"}`);
    setError(null);
    try {
      const res = await invoke<VolumeCheckResult>("scan_volume", {
        driveLetter,
        repair,
      });
      setResults((prev) => ({ ...prev, [driveLetter]: res }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyLetter(null);
    }
  };

  const anyNullSensors = metrics.some(
    (m) => m.temperatureC == null && m.wearPercent == null && m.powerOnHours == null
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t.healthTitle}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.healthSubtitle}</p>
        </div>
        <button
          onClick={loadSmart}
          disabled={loadingSmart}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingSmart ? "animate-spin" : ""}`} />
          <span>{t.refreshSmart}</span>
        </button>
      </div>

      {!isAdmin && anyNullSensors && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-center gap-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{t.smartAdminHint}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Disk SMART Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {disks.map((d) => {
          const m = metrics.find((x) => x.diskNumber === d.number);
          const healthy = d.healthStatus.toLowerCase() === "healthy";
          const temp = m?.temperatureC ?? null;
          const wear = m?.wearPercent ?? null;
          const lifeLeft = wear != null ? Math.max(0, Math.min(100, 100 - wear)) : null;
          const poh = m?.powerOnHours ?? null;
          const tempClass =
            temp == null
              ? "text-slate-400"
              : temp >= 65
              ? "text-rose-600 dark:text-rose-400"
              : temp >= 50
              ? "text-amber-600 dark:text-amber-300"
              : "text-emerald-600 dark:text-emerald-300";

          return (
            <div
              key={d.number}
              className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-4 space-y-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Activity
                      className={`w-4 h-4 ${
                        healthy
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    />
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      Disk {d.number}: {d.friendlyName}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {formatBytes(d.size, 1)} • {d.busType} • {d.mediaType} • {d.partitionStyle}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border shrink-0 ${
                    healthy
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30"
                      : "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30"
                  }`}
                >
                  {d.healthStatus}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800/80 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Thermometer className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>{t.temperature}</span>
                  </div>
                  <div className={`text-base font-mono font-semibold ${tempClass}`}>
                    {temp != null ? `${temp} °C` : "—"}
                  </div>
                  {m?.temperatureMaxC != null && (
                    <div className="text-[10px] text-slate-500">
                      {t.tempMax}: {m.temperatureMaxC} °C
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800/80 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Clock className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>{t.powerOnHours}</span>
                  </div>
                  <div className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {poh != null ? `${poh.toLocaleString()} h` : "—"}
                  </div>
                  {poh != null && (
                    <div className="text-[10px] text-slate-500">
                      {t.daysApprox.replace("{d}", String(Math.floor(poh / 24)))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800/80 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Gauge className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{t.rwErrors}</span>
                  </div>
                  <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {m?.readErrorsTotal != null || m?.writeErrorsTotal != null
                      ? `${m?.readErrorsTotal ?? 0} / ${m?.writeErrorsTotal ?? 0}`
                      : "—"}
                  </div>
                  {m?.flushLatencyMaxMs != null && (
                    <div className="text-[10px] text-slate-500">
                      {t.flushMax}: {m.flushLatencyMaxMs} ms
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">{t.ssdLifeLabel}</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {lifeLeft != null
                      ? t.ssdWearDetail
                          .replace("{life}", String(lifeLeft))
                          .replace("{wear}", String(wear))
                      : t.noSensorData}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {lifeLeft != null && (
                    <div
                      className={`h-full rounded-full transition-all ${
                        lifeLeft >= 60
                          ? "bg-emerald-500"
                          : lifeLeft >= 30
                          ? "bg-amber-400"
                          : "bg-rose-500"
                      }`}
                      style={{ width: `${lifeLeft}%` }}
                    />
                  )}
                </div>
              </div>

              {(m?.readLatencyMaxMs != null || m?.writeLatencyMaxMs != null) && (
                <div className="flex items-center gap-4 text-[11px] text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800/60">
                  <span>
                    {t.readLatencyMax}:{" "}
                    <strong className="text-slate-800 dark:text-slate-300 font-mono">
                      {m?.readLatencyMaxMs ?? "—"} ms
                    </strong>
                  </span>
                  <span>
                    {t.writeLatencyMax}:{" "}
                    <strong className="text-slate-800 dark:text-slate-300 font-mono">
                      {m?.writeLatencyMaxMs ?? "—"} ms
                    </strong>
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Volume scan table */}
      <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300">
          {t.checkVolumesTitle}
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {volumes.map(({ disk, part }) => {
            const letter = part.driveLetter!;
            const res = results[letter];
            const isScanning = busyLetter === `${letter}-scan`;
            const isFixing = busyLetter === `${letter}-fix`;
            return (
              <div
                key={`${disk.number}-${part.partitionNumber}`}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {letter}: {part.label ? `(${part.label})` : ""}{" "}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      • Disk {disk.number} • {part.fileSystem || "RAW"} • {formatBytes(part.size, 1)}
                    </span>
                  </div>
                  {res && (
                    <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {t.resultLabel}: {res.status}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => runCheck(letter, false)}
                    disabled={busyLetter !== null}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 text-xs font-medium dark:text-slate-200 cursor-pointer disabled:opacity-50"
                  >
                    {isScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    )}
                    <span>{t.scanBtn}</span>
                  </button>
                  <button
                    onClick={() => runCheck(letter, true)}
                    disabled={busyLetter !== null || !isAdmin}
                    title={isAdmin ? t.spotFixTip : t.needAdminTip}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:border-amber-500/35 text-xs font-medium dark:text-amber-300 cursor-pointer disabled:opacity-40"
                  >
                    {isFixing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wrench className="w-3.5 h-3.5" />
                    )}
                    <span>{t.spotFixBtn}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
