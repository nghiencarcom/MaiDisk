import {
  Activity,
  Box,
  Cpu,
  Gauge,
  HardDrive,
  Layers,
  PieChart,
  ScrollText,
  Usb,
} from "lucide-react";
import { useAppSettings } from "../i18n";
import type { AppView, DiskInfo } from "../types";
import { formatBytes } from "../utils/format";

interface SidebarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  disks: DiskInfo[];
  selectedDiskNumber: number | null;
  onSelectDisk: (num: number) => void;
  osVersion: string;
}

function DiskIcon({ disk }: { disk: DiskInfo }) {
  const bus = disk.busType.toLowerCase();
  if (bus.includes("virtual") || bus.includes("file backed")) {
    return <Box className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />;
  }
  if (bus.includes("usb")) {
    return <Usb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  if (bus.includes("nvme")) {
    return <Cpu className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
  }
  return <HardDrive className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
}

export function Sidebar({
  activeView,
  onChangeView,
  disks,
  selectedDiskNumber,
  onSelectDisk,
  osVersion,
}: SidebarProps) {
  const { t } = useAppSettings();

  const navItems: {
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "partitions", label: t.navPartitions, icon: Layers },
    { id: "analyzer", label: t.navAnalyzer, icon: PieChart },
    { id: "benchmark", label: t.navBenchmark, icon: Gauge },
    { id: "health", label: t.navHealth, icon: Activity },
    { id: "vhdx", label: t.navVhdx, icon: Box },
    { id: "logs", label: t.navLogs, icon: ScrollText },
  ];

  return (
    <aside className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 flex flex-col justify-between overflow-hidden">
      <div className="flex flex-col min-h-0 flex-1">
        <div className="p-3 border-b border-slate-200/80 dark:border-slate-800/80 space-y-1">
          <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {t.tools}
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChangeView(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                  active
                    ? "bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30"
                    : "text-slate-700 hover:bg-slate-100 border border-transparent dark:text-slate-300 dark:hover:bg-slate-800/70"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-3 flex-1 overflow-y-auto space-y-2">
          <div className="px-2 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {t.disks} ({disks.length})
            </span>
          </div>

          {disks.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 border border-dashed border-slate-300 dark:border-slate-800 rounded-xl">
              {t.noDisksFound}
            </div>
          ) : (
            disks.map((disk) => {
              const selected = disk.number === selectedDiskNumber;
              const healthy = disk.healthStatus.toLowerCase() === "healthy";
              return (
                <button
                  key={disk.number}
                  onClick={() => {
                    onSelectDisk(disk.number);
                    onChangeView("partitions");
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                    selected
                      ? "bg-sky-50/70 border-sky-400 shadow-xs dark:bg-slate-800/90 dark:border-sky-500/60"
                      : "bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-slate-100/80 dark:bg-slate-900/70 dark:border-slate-800 dark:hover:border-slate-700 dark:hover:bg-slate-800/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <DiskIcon disk={disk} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          Disk {disk.number}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {disk.friendlyName}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        healthy ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                      title={`${t.healthLabel}: ${disk.healthStatus}`}
                    />
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px]">
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {formatBytes(disk.size, 1)}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200 dark:bg-slate-950/70 dark:text-slate-300 dark:border-slate-700/80 text-[10px]">
                        {disk.partitionStyle}
                      </span>
                      {disk.isSystem && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 border border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30 text-[10px]">
                          OS
                        </span>
                      )}
                      {disk.isOffline && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30 text-[10px]">
                          Offline
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-950/40 text-[11px] text-slate-500 truncate">
        {osVersion || "Windows"}
      </div>
    </aside>
  );
}
