import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, HardDrive, Lock } from "lucide-react";
import { AppSettingsProvider, useAppSettings } from "./i18n";
import type {
  AppView,
  AuditLogEntry,
  DiskInfo,
  ExecutionReport,
  PartitionInfo,
  PendingOperation,
  SelectedTarget,
  SystemStatus,
} from "./types";
import { TopBar } from "./components/TopBar";
import { Sidebar } from "./components/Sidebar";
import { PartitionBar } from "./components/PartitionBar";
import { ActionToolbar } from "./components/ActionToolbar";
import { PendingQueuePanel } from "./components/PendingQueuePanel";
import { HealthView } from "./components/HealthView";
import { SpaceAnalyzerView } from "./components/SpaceAnalyzerView";
import { BenchmarkView } from "./components/BenchmarkView";
import { VhdxSandboxView } from "./components/VhdxSandboxView";
import { AuditLogView } from "./components/AuditLogView";
import { ContextMenu, type ContextMenuState } from "./components/ContextMenu";
import {
  AbsorbLeftModal,
  ApplyModal,
  ChangeLetterModal,
  CreatePartitionModal,
  DiskPropertiesModal,
  ExtendFromPartitionModal,
  ExtendFromRightModal,
  FormatModal,
  InitDiskModal,
  MergePartitionsModal,
  RenameModal,
  ResizeModal,
  SplitPartitionModal,
  WipePartitionModal,
} from "./components/OperationModals";
import { formatBytes, getRoleMeta, getTotalUnallocated, ONE_MIB } from "./utils/format";

type ActiveModal =
  | null
  | "resize"
  | "split"
  | "merge"
  | "absorbLeft"
  | "extendFrom"
  | "extendRight"
  | "wipe"
  | "create"
  | "format"
  | "letter"
  | "rename"
  | "init"
  | "properties"
  | "apply";

function findLeftExtendDonor(
  disk: DiskInfo | null,
  target: PartitionInfo | null
): PartitionInfo | null {
  if (!disk || !target) return null;
  if (target.isProtected || target.isReadonly) return null;
  if (disk.isReadonly || disk.isOffline) return null;
  if (!target.driveLetter || !target.fileSystem) return null;

  // Find partition immediately to the left of target (no unallocated gap)
  const idx = disk.segments.findIndex(
    (s) => s.kind === "partition" && s.partitionNumber === target.partitionNumber
  );
  if (idx <= 0) return null;
  const prev = disk.segments[idx - 1];
  if (!prev || prev.kind !== "partition") return null;
  if (prev.role === "efi" || prev.role === "msr" || prev.isReadonly) return null;
  if (!prev.driveLetter || !prev.fileSystem) return null;
  return prev;
}

function findLeftUnallocated(
  disk: DiskInfo | null,
  target: PartitionInfo | null
): { offset: number; size: number } | null {
  if (!disk || !target) return null;
  if (target.isProtected || target.isReadonly) return null;
  if (disk.isReadonly || disk.isOffline) return null;
  if (!target.driveLetter || !target.fileSystem) return null;

  const found = disk.segments.find(
    (s) =>
      s.kind === "unallocated" &&
      s.offset < target.offset &&
      target.offset - (s.offset + s.size) <= ONE_MIB
  );
  if (!found || found.kind !== "unallocated") return null;
  return { offset: found.offset, size: found.size };
}

function findMergeCandidate(disk: DiskInfo | null, target: PartitionInfo | null): PartitionInfo | null {
  if (!disk || !target) return null;
  if (target.role === "efi" || target.role === "msr") return null;
  if (!target.driveLetter || !target.fileSystem) return null;
  if (disk.isReadonly || target.isReadonly) return null;

  const rightPart = disk.segments.find(
    (s) => s.kind === "partition" && s.offset >= target.offset + target.size
  );
  if (!rightPart || rightPart.kind !== "partition") return null;
  if (rightPart.isProtected || rightPart.isReadonly) return null;
  if (!rightPart.driveLetter || !rightPart.fileSystem) return null;
  return rightPart;
}

function MaiDiskApp() {
  const { lang, t } = useAppSettings();
  const [status, setStatus] = useState<SystemStatus>({
    isAdmin: false,
    osVersion: "Windows",
    logPath: "",
  });
  const [disks, setDisks] = useState<DiskInfo[]>([]);
  const [simulatedDisks, setSimulatedDisks] = useState<DiskInfo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<AppView>("partitions");
  const [selectedDiskNumber, setSelectedDiskNumber] = useState<number | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<SelectedTarget>(null);

  const [pendingOps, setPendingOps] = useState<PendingOperation[]>([]);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [drawnCreateSize, setDrawnCreateSize] = useState<number | null>(null);
  const [showSystemParts, setShowSystemParts] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execReport, setExecReport] = useState<ExecutionReport | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const entries = await invoke<AuditLogEntry[]>("get_audit_logs");
      setLogs(entries);
    } catch {
      // ignore log read failure
    }
  }, []);

  const refreshDisks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sys, diskList] = await Promise.all([
        invoke<SystemStatus>("get_system_status"),
        invoke<DiskInfo[]>("list_disks"),
      ]);
      setStatus(sys);
      setDisks(diskList);
      setSelectedDiskNumber((prev) => {
        if (prev != null && diskList.some((d) => d.number === prev)) return prev;
        return diskList[0]?.number ?? null;
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshDisks();
    fetchLogs();
  }, [refreshDisks, fetchLogs]);

  useEffect(() => {
    if (pendingOps.length === 0) {
      setSimulatedDisks(null);
      return;
    }
    let active = true;
    invoke<DiskInfo[]>("simulate_operations", {
      disks,
      operations: pendingOps,
    })
      .then((sim) => {
        if (active) setSimulatedDisks(sim);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [disks, pendingOps]);

  const displayedDisks = useMemo(() => {
    if (pendingOps.length > 0 && simulatedDisks) {
      return simulatedDisks;
    }
    return disks;
  }, [disks, simulatedDisks, pendingOps.length]);

  const selectedDisk = useMemo(() => {
    return displayedDisks.find((d) => d.number === selectedDiskNumber) ?? displayedDisks[0] ?? null;
  }, [displayedDisks, selectedDiskNumber]);

  // Auto-select first primary/data partition so actions are immediately ready on launch
  useEffect(() => {
    if (selectedTarget != null || !selectedDisk) return;
    const firstMain = selectedDisk.segments.find(
      (s) => s.kind === "partition" && s.role !== "efi" && s.role !== "msr"
    );
    if (firstMain && firstMain.kind === "partition") {
      setSelectedTarget({
        type: "partition",
        diskNumber: selectedDisk.number,
        partitionNumber: firstMain.partitionNumber,
      });
    }
  }, [selectedDisk, selectedTarget]);

  const originalSelectedDisk = useMemo(() => {
    return disks.find((d) => d.number === selectedDisk?.number) ?? selectedDisk;
  }, [disks, selectedDisk]);

  const selectedPartition: PartitionInfo | null = useMemo(() => {
    if (!selectedDisk || selectedTarget?.type !== "partition") return null;
    if (selectedTarget.diskNumber !== selectedDisk.number) return null;
    const found = selectedDisk.segments.find(
      (s) => s.kind === "partition" && s.partitionNumber === selectedTarget.partitionNumber
    );
    return found && found.kind === "partition" ? found : null;
  }, [selectedDisk, selectedTarget]);

  const mergeCandidate = useMemo(
    () => findMergeCandidate(selectedDisk, selectedPartition),
    [selectedDisk, selectedPartition]
  );

  const leftUnallocated = useMemo(
    () => findLeftUnallocated(selectedDisk, selectedPartition),
    [selectedDisk, selectedPartition]
  );

  const leftExtendDonor = useMemo(
    () => findLeftExtendDonor(selectedDisk, selectedPartition),
    [selectedDisk, selectedPartition]
  );

  const rightExtendDonor = useMemo(() => {
    if (!selectedDisk || !selectedPartition) return null;
    if (selectedPartition.role === "efi" || selectedPartition.role === "msr") return null;
    if (!selectedPartition.driveLetter || !selectedPartition.fileSystem) return null;
    if (selectedDisk.isReadonly || selectedDisk.isOffline || selectedPartition.isReadonly) return null;
    const idx = selectedDisk.segments.findIndex(
      (s) => s.kind === "partition" && s.partitionNumber === selectedPartition.partitionNumber
    );
    if (idx < 0 || idx + 1 >= selectedDisk.segments.length) return null;
    const next = selectedDisk.segments[idx + 1];
    if (!next || next.kind !== "partition") return null;
    if (next.isProtected || next.isReadonly || !next.driveLetter || !next.fileSystem) return null;
    return next;
  }, [selectedDisk, selectedPartition]);

  const rightUnallocatedSize = useMemo(() => {
    if (!selectedDisk || !selectedPartition) return 0;
    const found = selectedDisk.segments.find(
      (s) =>
        s.kind === "unallocated" &&
        s.offset >= selectedPartition.offset + selectedPartition.size &&
        s.offset - (selectedPartition.offset + selectedPartition.size) <= ONE_MIB
    );
    return found && found.kind === "unallocated" ? found.size : 0;
  }, [selectedDisk, selectedPartition]);

  const unallocRightTarget = useMemo(() => {
    if (!selectedDisk || selectedTarget?.type !== "unallocated") return null;
    if (selectedDisk.isReadonly || selectedDisk.isOffline) return null;
    const found = selectedDisk.segments.find(
      (s) =>
        s.kind === "partition" &&
        s.offset >= selectedTarget.offset + selectedTarget.size &&
        s.offset - (selectedTarget.offset + selectedTarget.size) <= ONE_MIB
    );
    if (!found || found.kind !== "partition") return null;
    if (found.isProtected || found.isReadonly) return null;
    if (!found.driveLetter || !found.fileSystem) return null;
    return found;
  }, [selectedDisk, selectedTarget]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeModal) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (e.key === "F5") {
        e.preventDefault();
        refreshDisks();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (pendingOps.length > 0) {
          e.preventDefault();
          setPendingOps((ops) => ops.slice(0, -1));
          showToast(t.toastUndone);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeModal, pendingOps.length, refreshDisks, showToast, t.toastUndone]);

  const enqueueOps = async (opsToAdd: PendingOperation[]) => {
    const nextOps = [...pendingOps, ...opsToAdd];
    try {
      const sim = await invoke<DiskInfo[]>("simulate_operations", {
        disks,
        operations: nextOps,
      });
      setPendingOps(nextOps);
      setSimulatedDisks(sim);
      setActiveModal(null);
      setError(null);
      showToast(
        opsToAdd.length > 1
          ? t.toastAddedMany.replace("{n}", String(opsToAdd.length))
          : t.toastAddedOne
      );
    } catch (e) {
      setError(String(e));
    }
  };

  const enqueueOp = async (op: PendingOperation) => enqueueOps([op]);

  const handleToggleHidden = () => {
    if (!selectedDisk || !selectedPartition) return;
    enqueueOp({
      type: "setPartitionHidden",
      diskNumber: selectedDisk.number,
      partitionNumber: selectedPartition.partitionNumber,
      hidden: !selectedPartition.isHidden,
      driveLetter: selectedPartition.driveLetter,
    });
  };

  const openContextMenu = (e: React.MouseEvent, target: SelectedTarget) => {
    e.preventDefault();
    setSelectedTarget(target);
    setContextMenu({ x: e.clientX, y: e.clientY, target });
  };

  const handleElevate = async () => {
    try {
      await invoke("relaunch_as_admin");
    } catch (e) {
      setError(String(e));
    }
  };

  const handleApply = async () => {
    setExecuting(true);
    setExecReport(null);
    try {
      const report = await invoke<ExecutionReport>("apply_operations", {
        operations: pendingOps,
      });
      setExecReport(report);
      if (report.success) {
        setPendingOps([]);
        setSelectedTarget(null);
      } else if (report.completed > 0) {
        // Remove already-completed operations so they are never accidentally re-run
        setPendingOps((ops) => ops.slice(report.completed));
      }
      await refreshDisks();
      await fetchLogs();
    } catch (e) {
      setError(String(e));
      setActiveModal(null);
    } finally {
      setExecuting(false);
    }
  };

  const handleRemovePendingOp = async (idx: number) => {
    const candidate = pendingOps.filter((_, i) => i !== idx);
    if (candidate.length === 0) {
      setPendingOps([]);
      return;
    }
    try {
      const sim = await invoke<DiskInfo[]>("simulate_operations", {
        disks,
        operations: candidate,
      });
      setPendingOps(candidate);
      setSimulatedDisks(sim);
      setError(null);
    } catch {
      // Removing this step invalidated later dependent steps (e.g. Shrink C before Absorb Left D)
      setPendingOps((ops) => ops.slice(0, idx));
      setError(null);
    }
  };

  const handleScanSelected = async () => {
    if (!selectedPartition?.driveLetter) return;
    const dl = selectedPartition.driveLetter;
    showToast(t.toastScanning.replace("{l}", dl));
    try {
      const res = await invoke<{ status: string }>("scan_volume", {
        driveLetter: dl,
        repair: false,
      });
      showToast(t.toastScanResult.replace("{l}", dl).replace("{s}", res.status));
      fetchLogs();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100 overflow-hidden">
      <TopBar
        isAdmin={status.isAdmin}
        loading={loading}
        pendingCount={pendingOps.length}
        onRefresh={refreshDisks}
        onElevate={handleElevate}
        onUndo={() => setPendingOps((ops) => ops.slice(0, -1))}
        onClearPending={() => setPendingOps([])}
        onApply={() => {
          setExecReport(null);
          setActiveModal("apply");
        }}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          activeView={activeView}
          onChangeView={(v) => {
            setActiveView(v);
            if (v === "logs") fetchLogs();
          }}
          disks={displayedDisks}
          selectedDiskNumber={selectedDisk?.number ?? null}
          onSelectDisk={(num) => {
            setSelectedDiskNumber(num);
            setSelectedTarget(null);
          }}
          osVersion={status.osVersion}
        />

        <main className="flex-1 min-w-0 overflow-y-auto p-4 space-y-3">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="break-words">{error}</span>
              </div>
              <button
                onClick={() => setError(null)}
                className="text-rose-700 hover:text-rose-950 dark:text-rose-300 dark:hover:text-white text-xs shrink-0 cursor-pointer"
              >
                {t.close}
              </button>
            </div>
          )}

          {toast && (
            <div className="fixed bottom-5 right-5 z-40 rounded-xl bg-white border border-sky-300 text-sky-900 dark:bg-slate-800 dark:border-sky-500/40 px-4 py-2.5 text-xs dark:text-sky-200 shadow-lg">
              {toast}
            </div>
          )}

          {activeView === "partitions" && (
            <>
              <PendingQueuePanel
                operations={pendingOps}
                onRemove={handleRemovePendingOp}
                onApply={() => {
                  setExecReport(null);
                  setActiveModal("apply");
                }}
              />

              {!selectedDisk ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 p-12 text-center space-y-2 bg-white/50 dark:bg-transparent">
                  <HardDrive className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto" />
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {loading ? t.scanningDisks : t.noDiskToShow}
                  </p>
                </div>
              ) : (
                <>
                  <PartitionBar
                    disks={displayedDisks}
                    originalDisk={originalSelectedDisk ?? selectedDisk}
                    disk={selectedDisk}
                    selectedTarget={selectedTarget}
                    onSelect={setSelectedTarget}
                    onSegmentContextMenu={openContextMenu}
                    onDragResize={(diskNumber, partitionNumber, targetSizeBytes) =>
                      enqueueOp({
                        type: "resizePartition",
                        diskNumber,
                        partitionNumber,
                        targetSizeBytes,
                      })
                    }
                    onDragSplit={enqueueOps}
                    onQuickCreate={enqueueOp}
                    onDropMerge={(targetPartitionNumber) => {
                      setSelectedTarget({
                        type: "partition",
                        diskNumber: selectedDisk.number,
                        partitionNumber: targetPartitionNumber,
                      });
                      setActiveModal("merge");
                    }}
                    onDropAbsorbLeft={(targetPartitionNumber) => {
                      setSelectedTarget({
                        type: "partition",
                        diskNumber: selectedDisk.number,
                        partitionNumber: targetPartitionNumber,
                      });
                      setActiveModal("absorbLeft");
                    }}
                    onInitDisk={() => setActiveModal("init")}
                    onConvertStyle={() => {
                      const target = selectedDisk.partitionStyle === "GPT" ? "MBR" : "GPT";
                      enqueueOp({
                        type: "convertDiskStyle",
                        diskNumber: selectedDisk.number,
                        targetStyle: target,
                      });
                    }}
                    onToggleOffline={() =>
                      enqueueOp({
                        type: "setDiskOffline",
                        diskNumber: selectedDisk.number,
                        offline: !selectedDisk.isOffline,
                      })
                    }
                    onShowProperties={() => setActiveModal("properties")}
                    onPopoverOpenChange={setPopoverOpen}
                    hasPending={pendingOps.length > 0}
                  />

                  {!popoverOpen && (
                  <ActionToolbar
                    disk={selectedDisk}
                    selectedTarget={selectedTarget}
                    selectedPartition={selectedPartition}
                    unallocRightTarget={unallocRightTarget}
                    rightUnallocatedSize={rightUnallocatedSize}
                    canMerge={Boolean(mergeCandidate)}
                    canAbsorbLeft={Boolean(leftUnallocated)}
                    extendDonorLabel={leftExtendDonor?.driveLetter ?? null}
                    rightExtendDonorLabel={rightExtendDonor?.driveLetter ?? null}
                    onResize={() => setActiveModal("resize")}
                    onAutoExpandRight={() => {
                      if (!selectedPartition || rightUnallocatedSize < 16 * ONE_MIB) return;
                      enqueueOp({
                        type: "resizePartition",
                        diskNumber: selectedDisk.number,
                        partitionNumber: selectedPartition.partitionNumber,
                        targetSizeBytes: selectedPartition.size + rightUnallocatedSize,
                      });
                    }}
                    onSplit={() => setActiveModal("split")}
                    onMerge={() => setActiveModal("merge")}
                    onAbsorbLeft={() => setActiveModal("absorbLeft")}
                    onExtendFromDonor={() => setActiveModal("extendFrom")}
                    onExtendFromRight={() => setActiveModal("extendRight")}
                    onConvertToNtfs={() => {
                      if (!selectedPartition) return;
                      enqueueOp({
                        type: "convertFat32ToNtfs",
                        diskNumber: selectedDisk.number,
                        partitionNumber: selectedPartition.partitionNumber,
                        driveLetter: selectedPartition.driveLetter,
                      });
                    }}
                    onWipe={() => setActiveModal("wipe")}
                    onAbsorbFromUnalloc={(targetPartitionNumber) => {
                      setSelectedTarget({
                        type: "partition",
                        diskNumber: selectedDisk.number,
                        partitionNumber: targetPartitionNumber,
                      });
                      setActiveModal("absorbLeft");
                    }}
                    onCreate={() => {
                      setDrawnCreateSize(null);
                      setActiveModal("create");
                    }}
                    onDelete={() => {
                      if (!selectedPartition) return;
                      enqueueOp({
                        type: "deletePartition",
                        diskNumber: selectedDisk.number,
                        partitionNumber: selectedPartition.partitionNumber,
                      });
                    }}
                    onFormat={() => setActiveModal("format")}
                    onChangeLetter={() => setActiveModal("letter")}
                    onRename={() => setActiveModal("rename")}
                    onToggleHidden={handleToggleHidden}
                    onScan={handleScanSelected}
                  />
                  )}

                  {/* Clean Partition List Table */}
                  <div className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 overflow-hidden shadow-xs">
                    <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-300">
                        {t.partitionDetails} — Disk {selectedDisk.number}
                      </span>
                      <div className="flex items-center gap-4">
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={showSystemParts}
                            onChange={(e) => setShowSystemParts(e.target.checked)}
                            className="rounded accent-sky-600"
                          />
                          <span>{t.showSystemParts}</span>
                        </label>
                        <span className="text-slate-500 dark:text-slate-400">
                          {t.unallocatedFree}:{" "}
                          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                            {formatBytes(getTotalUnallocated(selectedDisk), 1)}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 dark:bg-slate-950/50 dark:text-slate-400 dark:border-slate-800/80">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">{t.colPartition}</th>
                            <th className="px-3 py-2.5 font-medium">{t.colFileSystem}</th>
                            <th className="px-3 py-2.5 font-medium">{t.colSize}</th>
                            <th className="px-3 py-2.5 font-medium w-72">{t.colUsage}</th>
                            <th className="px-4 py-2.5 font-medium text-right">{t.colStatus}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {selectedDisk.segments
                            .filter((seg) => {
                              if (showSystemParts || seg.kind === "unallocated") return true;
                              return seg.role !== "efi" && seg.role !== "msr";
                            })
                            .map((seg) => {
                              if (seg.kind === "unallocated") {
                                const isSel =
                                  selectedTarget?.type === "unallocated" &&
                                  selectedTarget.diskNumber === selectedDisk.number &&
                                  selectedTarget.offset === seg.offset;
                                return (
                                  <tr
                                    key={`row-u-${seg.offset}`}
                                    onClick={() =>
                                      setSelectedTarget({
                                        type: "unallocated",
                                        diskNumber: selectedDisk.number,
                                        offset: seg.offset,
                                        size: seg.size,
                                      })
                                    }
                                    onContextMenu={(e) =>
                                      openContextMenu(e, {
                                        type: "unallocated",
                                        diskNumber: selectedDisk.number,
                                        offset: seg.offset,
                                        size: seg.size,
                                      })
                                    }
                                    className={`cursor-pointer transition ${
                                      isSel
                                        ? "bg-sky-50 dark:bg-sky-500/15"
                                        : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                    }`}
                                  >
                                    <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">
                                      {t.unallocatedRegion}
                                    </td>
                                    <td className="px-3 py-3 text-slate-400 dark:text-slate-500">
                                      —
                                    </td>
                                    <td className="px-3 py-3 font-mono font-medium text-slate-800 dark:text-slate-200">
                                      {formatBytes(seg.size, 1)}
                                    </td>
                                    <td className="px-3 py-3 text-slate-500 dark:text-slate-400">
                                      {formatBytes(seg.size, 1)} {t.freeWord}
                                    </td>
                                    <td className="px-4 py-3 text-right text-emerald-700 dark:text-emerald-300 font-medium">
                                      {t.readyToCreate}
                                    </td>
                                  </tr>
                                );
                              }

                              const isSel =
                                selectedTarget?.type === "partition" &&
                                selectedTarget.diskNumber === selectedDisk.number &&
                                selectedTarget.partitionNumber === seg.partitionNumber;
                              const meta = getRoleMeta(seg.role, lang);
                              const usedPct =
                                seg.usedBytes != null && seg.size > 0
                                  ? Math.min(100, Math.round((seg.usedBytes / seg.size) * 100))
                                  : null;

                              return (
                                <tr
                                  key={`row-p-${seg.partitionNumber}`}
                                  onClick={() =>
                                    setSelectedTarget({
                                      type: "partition",
                                      diskNumber: selectedDisk.number,
                                      partitionNumber: seg.partitionNumber,
                                    })
                                  }
                                  onContextMenu={(e) =>
                                    openContextMenu(e, {
                                      type: "partition",
                                      diskNumber: selectedDisk.number,
                                      partitionNumber: seg.partitionNumber,
                                    })
                                  }
                                  className={`cursor-pointer transition ${
                                    isSel
                                      ? "bg-sky-50 dark:bg-sky-500/15"
                                      : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                  }`}
                                >
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-slate-900 dark:text-white">
                                        {seg.driveLetter
                                          ? `${seg.driveLetter}:`
                                          : `Part ${seg.partitionNumber}`}{" "}
                                        {seg.label && (
                                          <span className="font-normal text-slate-500 dark:text-slate-400">
                                            ({seg.label})
                                          </span>
                                        )}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded-full text-[10px] border ${meta.badgeClass}`}
                                      >
                                        {meta.label}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-3 text-slate-700 dark:text-slate-300 font-mono">
                                    {seg.fileSystem || "RAW"}
                                  </td>
                                  <td className="px-3 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                                    {formatBytes(seg.size, 1)}
                                  </td>
                                  <td className="px-3 py-3">
                                    {usedPct != null ? (
                                      <div className="space-y-1">
                                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${
                                              usedPct >= 90
                                                ? "bg-rose-500"
                                                : seg.role === "system"
                                                ? "bg-sky-500"
                                                : "bg-emerald-500"
                                            }`}
                                            style={{ width: `${usedPct}%` }}
                                          />
                                        </div>
                                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                          <span>
                                            {formatBytes(seg.usedBytes, 1)} {t.usedWord}
                                          </span>
                                          <span>
                                            {formatBytes(seg.freeBytes, 1)} {t.freeWord}
                                          </span>
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="px-4 py-3 text-right">
                                    {seg.isProtected ? (
                                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                        <Lock className="w-3 h-3" /> {t.protectedStatus}
                                      </span>
                                    ) : (
                                      <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                                        {t.normalStatus}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {activeView === "analyzer" && <SpaceAnalyzerView disks={disks} />}

          {activeView === "benchmark" && <BenchmarkView disks={disks} />}

          {activeView === "health" && <HealthView disks={disks} isAdmin={status.isAdmin} />}

          {activeView === "vhdx" && (
            <VhdxSandboxView
              isAdmin={status.isAdmin}
              onElevate={handleElevate}
              onRefreshDisks={refreshDisks}
            />
          )}

          {activeView === "logs" && (
            <AuditLogView logs={logs} logPath={status.logPath} onRefresh={fetchLogs} />
          )}
        </main>
      </div>

      {/* Modals & Context Menu */}
      {activeModal === "resize" && selectedDisk && selectedPartition && (
        <ResizeModal
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {activeModal === "split" && selectedDisk && selectedPartition && (
        <SplitPartitionModal
          disks={displayedDisks}
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirmBatch={enqueueOps}
        />
      )}

      {activeModal === "merge" &&
        selectedDisk &&
        selectedPartition &&
        mergeCandidate && (
          <MergePartitionsModal
            disk={selectedDisk}
            targetPartition={selectedPartition}
            sourcePartition={mergeCandidate}
            onClose={() => setActiveModal(null)}
            onConfirm={enqueueOp}
          />
        )}

      {activeModal === "absorbLeft" &&
        selectedDisk &&
        selectedPartition &&
        leftUnallocated && (
          <AbsorbLeftModal
            disk={selectedDisk}
            partition={selectedPartition}
            unallocOffset={leftUnallocated.offset}
            unallocSize={leftUnallocated.size}
            onClose={() => setActiveModal(null)}
            onConfirm={enqueueOp}
          />
        )}

      {activeModal === "extendFrom" &&
        selectedDisk &&
        selectedPartition &&
        leftExtendDonor && (
          <ExtendFromPartitionModal
            disk={selectedDisk}
            donorPartition={leftExtendDonor}
            targetPartition={selectedPartition}
            onClose={() => setActiveModal(null)}
            onConfirmBatch={enqueueOps}
          />
        )}

      {activeModal === "extendRight" &&
        selectedDisk &&
        selectedPartition &&
        rightExtendDonor && (
          <ExtendFromRightModal
            disk={selectedDisk}
            targetPartition={selectedPartition}
            donorPartition={rightExtendDonor}
            onClose={() => setActiveModal(null)}
            onConfirm={enqueueOp}
          />
        )}

      {activeModal === "wipe" && selectedDisk && selectedPartition && (
        <WipePartitionModal
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {contextMenu && selectedDisk && (
        <ContextMenu
          menu={contextMenu}
          disk={selectedDisk}
          partition={selectedPartition}
          canMerge={Boolean(mergeCandidate)}
          canAbsorbLeft={Boolean(leftUnallocated)}
          extendDonorLabel={leftExtendDonor?.driveLetter ?? null}
          rightExtendDonorLabel={rightExtendDonor?.driveLetter ?? null}
          onClose={() => setContextMenu(null)}
          onResize={() => setActiveModal("resize")}
          onSplit={() => setActiveModal("split")}
          onMerge={() => setActiveModal("merge")}
          onAbsorbLeft={() => setActiveModal("absorbLeft")}
          onExtendFromDonor={() => setActiveModal("extendFrom")}
          onExtendFromRight={() => setActiveModal("extendRight")}
          onConvertToNtfs={() => {
            if (!selectedPartition) return;
            enqueueOp({
              type: "convertFat32ToNtfs",
              diskNumber: selectedDisk.number,
              partitionNumber: selectedPartition.partitionNumber,
              driveLetter: selectedPartition.driveLetter,
            });
          }}
          onWipe={() => setActiveModal("wipe")}
          onCreate={() => setActiveModal("create")}
          onChangeLetter={() => setActiveModal("letter")}
          onRename={() => setActiveModal("rename")}
          onToggleHidden={handleToggleHidden}
          onScan={handleScanSelected}
          onFormat={() => setActiveModal("format")}
          onDelete={() => {
            if (!selectedPartition) return;
            enqueueOp({
              type: "deletePartition",
              diskNumber: selectedDisk.number,
              partitionNumber: selectedPartition.partitionNumber,
            });
          }}
        />
      )}

      {activeModal === "create" &&
        selectedDisk &&
        selectedTarget?.type === "unallocated" && (
          <CreatePartitionModal
            disks={displayedDisks}
            disk={selectedDisk}
            offset={selectedTarget.offset}
            maxSize={selectedTarget.size}
            initialSizeBytes={drawnCreateSize}
            onClose={() => {
              setDrawnCreateSize(null);
              setActiveModal(null);
            }}
            onConfirm={(op) => {
              setDrawnCreateSize(null);
              enqueueOp(op);
            }}
          />
        )}

      {activeModal === "format" && selectedDisk && selectedPartition && (
        <FormatModal
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {activeModal === "letter" && selectedDisk && selectedPartition && (
        <ChangeLetterModal
          disks={displayedDisks}
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {activeModal === "rename" && selectedDisk && selectedPartition && (
        <RenameModal
          disk={selectedDisk}
          partition={selectedPartition}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {activeModal === "init" && selectedDisk && (
        <InitDiskModal
          disk={selectedDisk}
          onClose={() => setActiveModal(null)}
          onConfirm={enqueueOp}
        />
      )}

      {activeModal === "properties" && selectedDisk && (
        <DiskPropertiesModal disk={selectedDisk} onClose={() => setActiveModal(null)} />
      )}

      {activeModal === "apply" && (
        <ApplyModal
          operations={pendingOps}
          isAdmin={status.isAdmin}
          executing={executing}
          report={execReport}
          onElevate={handleElevate}
          onClose={() => setActiveModal(null)}
          onExecute={handleApply}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppSettingsProvider>
      <MaiDiskApp />
    </AppSettingsProvider>
  );
}
