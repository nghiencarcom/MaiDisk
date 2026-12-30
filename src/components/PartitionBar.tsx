import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  GripVertical,
  HardDriveDownload,
  Info,
  Lock,
  Merge,
  Power,
  Scissors,
  X,
} from "lucide-react";
import { useAppSettings } from "../i18n";
import type {
  DiskInfo,
  DiskSegment,
  PartitionInfo,
  PendingOperation,
  SelectedTarget,
} from "../types";
import {
  formatBytes,
  getAvailableDriveLetters,
  getRoleMeta,
  ONE_GIB,
  ONE_MIB,
} from "../utils/format";

interface PartitionBarProps {
  disks: DiskInfo[];
  originalDisk: DiskInfo;
  disk: DiskInfo;
  selectedTarget: SelectedTarget;
  onSelect: (target: SelectedTarget) => void;
  onSegmentContextMenu: (e: React.MouseEvent, target: SelectedTarget) => void;
  onDragResize: (diskNumber: number, partitionNumber: number, targetSizeBytes: number) => void;
  onDragSplit: (ops: PendingOperation[]) => void;
  onQuickCreate: (op: PendingOperation) => void;
  onDropMerge: (targetPartitionNumber: number, sourcePartitionNumber: number) => void;
  onDropAbsorbLeft: (targetPartitionNumber: number) => void;
  onInitDisk: () => void;
  onConvertStyle: () => void;
  onToggleOffline: () => void;
  onShowProperties: () => void;
  onPopoverOpenChange?: (open: boolean) => void;
  hasPending: boolean;
}

interface ResizeDragState {
  partitionNumber: number;
  startX: number;
  startSize: number;
  currentSize: number;
  minBytes: number;
  maxBytes: number;
  containerWidth: number;
  snapped: boolean;
}

interface DrawCreateState {
  offset: number;
  maxSize: number;
  startX: number;
  tileWidth: number;
  drawnBytes: number;
  active: boolean;
}

type InlinePopover =
  | null
  | {
      kind: "shrink";
      partition: PartitionInfo;
      targetSizeBytes: number;
      freedBytes: number;
    }
  | {
      kind: "draw";
      offset: number;
      maxSize: number;
      sizeBytes: number;
    };

const SNAP_BYTES = 16 * ONE_MIB;
const ROUND_GB_MILESTONES = [10, 20, 30, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000];

function snapStep(bytes: number, minBytes: number, maxBytes: number): number {
  const snapped = Math.round(bytes / SNAP_BYTES) * SNAP_BYTES;
  return Math.min(maxBytes, Math.max(minBytes, snapped));
}

function smartSnap(
  rawBytes: number,
  startSize: number,
  minBytes: number,
  maxBytes: number,
  diskSize: number,
  shiftKey: boolean
): { value: number; snapped: boolean } {
  const clamped = Math.min(maxBytes, Math.max(minBytes, rawBytes));
  if (shiftKey) {
    return { value: snapStep(clamped, minBytes, maxBytes), snapped: false };
  }

  const threshold = Math.max(2 * ONE_GIB, diskSize * 0.015);
  const candidates: number[] = [];

  for (const gb of ROUND_GB_MILESTONES) {
    const val = gb * ONE_GIB;
    if (val >= minBytes && val <= maxBytes) candidates.push(val);
  }
  for (const pct of [0.25, 0.5, 0.75]) {
    const c1 = Math.round((startSize * pct) / SNAP_BYTES) * SNAP_BYTES;
    if (c1 >= minBytes && c1 <= maxBytes) candidates.push(c1);
    const c2 = Math.round((maxBytes * pct) / SNAP_BYTES) * SNAP_BYTES;
    if (c2 >= minBytes && c2 <= maxBytes) candidates.push(c2);
  }

  let best: number | null = null;
  let bestDist = threshold;
  for (const c of candidates) {
    const d = Math.abs(clamped - c);
    if (d <= bestDist) {
      bestDist = d;
      best = c;
    }
  }

  if (best != null) return { value: best, snapped: true };
  return { value: snapStep(clamped, minBytes, maxBytes), snapped: false };
}

export function PartitionBar({
  disks,
  originalDisk,
  disk,
  selectedTarget,
  onSelect,
  onSegmentContextMenu,
  onDragResize,
  onDragSplit,
  onQuickCreate,
  onDropMerge,
  onDropAbsorbLeft,
  onInitDisk,
  onConvertStyle,
  onToggleOffline,
  onShowProperties,
  onPopoverOpenChange,
  hasPending,
}: PartitionBarProps) {
  const { lang, t } = useAppSettings();
  const stripRef = useRef<HTMLDivElement>(null);
  const diskMenuRef = useRef<HTMLDivElement>(null);

  const [diskMenuOpen, setDiskMenuOpen] = useState(false);
  const [resizeDrag, setResizeDrag] = useState<ResizeDragState | null>(null);
  const [drawState, setDrawState] = useState<DrawCreateState | null>(null);
  const [draggedSourceNum, setDraggedSourceNum] = useState<number | null>(null);
  const [draggedUnalloc, setDraggedUnalloc] = useState<{ offset: number; size: number } | null>(
    null
  );
  const [dropTargetNum, setDropTargetNum] = useState<number | null>(null);

  const [inlineEditPartNum, setInlineEditPartNum] = useState<number | null>(null);
  const [inlineEditGb, setInlineEditGb] = useState("");

  const [popover, setPopover] = useState<InlinePopover>(null);
  const [shrinkMode, setShrinkMode] = useState<"only" | "create" | "moveRight">("create");
  const [popFs, setPopFs] = useState("NTFS");
  const [popLetter, setPopLetter] = useState("");
  const [popLabel, setPopLabel] = useState("New Volume");

  useEffect(() => {
    onPopoverOpenChange?.(popover !== null);
  }, [popover, onPopoverOpenChange]);

  const availableLetters = getAvailableDriveLetters(disks);
  const isSystemDisk = disk.isSystem || disk.isBoot;
  const hasPartitions = disk.segments.some((s) => s.kind === "partition");
  const isRaw = disk.partitionStyle === "RAW";

  useEffect(() => {
    if (popover && !popLetter && availableLetters.length > 0) {
      setPopLetter(availableLetters[0]);
    }
  }, [popover, popLetter, availableLetters]);

  useEffect(() => {
    setPopover(null);
    setInlineEditPartNum(null);
    setDiskMenuOpen(false);
  }, [disk.number]);

  useEffect(() => {
    if (!diskMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (diskMenuRef.current && !diskMenuRef.current.contains(e.target as Node)) {
        setDiskMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [diskMenuOpen]);

  const totalSize = Math.max(1, disk.size);

  const getVisualWeight = (seg: DiskSegment, refDiskSize = totalSize) => {
    let size = seg.size;
    if (resizeDrag && seg.kind === "partition" && seg.partitionNumber === resizeDrag.partitionNumber) {
      size = resizeDrag.currentSize;
    }
    const pct = (size / refDiskSize) * 100;
    return Math.max(pct, 5);
  };

  const isSelected = (seg: DiskSegment) => {
    if (!selectedTarget || selectedTarget.diskNumber !== disk.number) return false;
    if (seg.kind === "partition" && selectedTarget.type === "partition") {
      return selectedTarget.partitionNumber === seg.partitionNumber;
    }
    if (seg.kind === "unallocated" && selectedTarget.type === "unallocated") {
      return selectedTarget.offset === seg.offset;
    }
    return false;
  };

  const findPartition = (num: number | null): PartitionInfo | null => {
    if (num == null) return null;
    const found = disk.segments.find((s) => s.kind === "partition" && s.partitionNumber === num);
    return found && found.kind === "partition" ? found : null;
  };

  const isValidMergeDrop = (target: PartitionInfo, sourceNum: number | null): boolean => {
    if (sourceNum == null || target.partitionNumber === sourceNum) return false;
    if (target.role === "efi" || target.role === "msr") return false;
    if (!target.driveLetter || !target.fileSystem) return false;
    if (disk.isReadonly || target.isReadonly) return false;

    const rightPart = disk.segments.find(
      (s) => s.kind === "partition" && s.offset >= target.offset + target.size
    );
    if (!rightPart || rightPart.kind !== "partition") return false;
    if (rightPart.partitionNumber !== sourceNum) return false;
    if (rightPart.isProtected || rightPart.isReadonly) return false;
    if (!rightPart.driveLetter || !rightPart.fileSystem) return false;
    return true;
  };

  const findRightEligibleForUnalloc = (offset: number, size: number): PartitionInfo | null => {
    if (disk.isReadonly || disk.isOffline) return null;
    const rightPart = disk.segments.find(
      (s) =>
        s.kind === "partition" &&
        s.offset >= offset + size &&
        s.offset - (offset + size) <= ONE_MIB
    );
    if (!rightPart || rightPart.kind !== "partition") return null;
    if (rightPart.isProtected || rightPart.isReadonly) return null;
    if (!rightPart.driveLetter || !rightPart.fileSystem) return null;
    return rightPart;
  };

  const isValidAbsorbDrop = (
    target: PartitionInfo,
    unalloc: { offset: number; size: number } | null
  ): boolean => {
    if (!unalloc) return false;
    const right = findRightEligibleForUnalloc(unalloc.offset, unalloc.size);
    return right?.partitionNumber === target.partitionNumber;
  };

  const getResizeBounds = (seg: PartitionInfo) => {
    const nextUnalloc = disk.segments.find(
      (s) =>
        s.kind === "unallocated" &&
        s.offset >= seg.offset + seg.size &&
        s.offset - (seg.offset + seg.size) <= ONE_MIB
    );
    const minBytes = Math.min(seg.size, Math.max(SNAP_BYTES, (seg.usedBytes ?? 0) + 64 * ONE_MIB));
    const maxBytes = Math.max(seg.size, seg.size + (nextUnalloc?.size ?? 0));
    return { minBytes, maxBytes };
  };

  const startResizeDrag = (e: React.PointerEvent, seg: PartitionInfo) => {
    e.preventDefault();
    e.stopPropagation();
    const width = stripRef.current?.getBoundingClientRect().width || 600;
    const { minBytes, maxBytes } = getResizeBounds(seg);

    setPopover(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    setResizeDrag({
      partitionNumber: seg.partitionNumber,
      startX: e.clientX,
      startSize: seg.size,
      currentSize: seg.size,
      minBytes,
      maxBytes,
      containerWidth: Math.max(100, width),
      snapped: false,
    });
  };

  const moveResizeDrag = (e: React.PointerEvent) => {
    if (!resizeDrag) return;
    e.preventDefault();
    const deltaX = e.clientX - resizeDrag.startX;
    const deltaBytes = (deltaX / resizeDrag.containerWidth) * disk.size;
    const { value, snapped } = smartSnap(
      resizeDrag.startSize + deltaBytes,
      resizeDrag.startSize,
      resizeDrag.minBytes,
      resizeDrag.maxBytes,
      disk.size,
      e.shiftKey
    );
    setResizeDrag((prev) => (prev ? { ...prev, currentSize: value, snapped } : null));
  };

  const endResizeDrag = (e: React.PointerEvent) => {
    if (!resizeDrag) return;
    e.stopPropagation();
    const finalState = resizeDrag;
    setResizeDrag(null);

    const delta = finalState.currentSize - finalState.startSize;
    if (Math.abs(delta) < SNAP_BYTES) return;

    if (delta < 0) {
      const part = findPartition(finalState.partitionNumber);
      if (part) {
        setShrinkMode("create");
        setPopLetter(availableLetters[0] || "");
        setPopLabel("New Data");
        setPopFs("NTFS");
        setPopover({
          kind: "shrink",
          partition: part,
          targetSizeBytes: finalState.currentSize,
          freedBytes: finalState.startSize - finalState.currentSize,
        });
        onSelect({
          type: "partition",
          diskNumber: disk.number,
          partitionNumber: part.partitionNumber,
        });
      }
    } else {
      onDragResize(disk.number, finalState.partitionNumber, finalState.currentSize);
    }
  };

  const startDrawUnalloc = (
    e: React.PointerEvent<HTMLDivElement>,
    offset: number,
    maxSize: number
  ) => {
    if (e.button !== 0) return;
    if (isRaw || disk.isOffline || disk.isReadonly) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setPopover(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawState({
      offset,
      maxSize,
      startX: e.clientX,
      tileWidth: Math.max(1, rect.width),
      drawnBytes: 0,
      active: false,
    });
  };

  const moveDrawUnalloc = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawState) return;
    const dist = Math.abs(e.clientX - drawState.startX);
    if (dist < 12 && !drawState.active) return;

    const fraction = Math.min(1, Math.max(0.05, dist / drawState.tileWidth));
    const drawnBytes = snapStep(fraction * drawState.maxSize, SNAP_BYTES, drawState.maxSize);
    setDrawState((prev) => (prev ? { ...prev, drawnBytes, active: true } : null));
  };

  const endDrawUnalloc = () => {
    if (!drawState) return;
    const finished = drawState;
    setDrawState(null);

    if (finished.active && finished.drawnBytes >= SNAP_BYTES) {
      setPopLetter(availableLetters[0] || "");
      setPopLabel("New Volume");
      setPopFs("NTFS");
      setPopover({
        kind: "draw",
        offset: finished.offset,
        maxSize: finished.maxSize,
        sizeBytes: finished.drawnBytes,
      });
    }
    onSelect({
      type: "unallocated",
      diskNumber: disk.number,
      offset: finished.offset,
      size: finished.maxSize,
    });
  };

  const commitInlineSize = (seg: PartitionInfo) => {
    const gbVal = parseFloat(inlineEditGb);
    setInlineEditPartNum(null);
    if (isNaN(gbVal) || gbVal <= 0) return;
    const { minBytes, maxBytes } = getResizeBounds(seg);
    const targetBytes = snapStep(gbVal * ONE_GIB, minBytes, maxBytes);
    if (Math.abs(targetBytes - seg.size) >= SNAP_BYTES) {
      onDragResize(disk.number, seg.partitionNumber, targetBytes);
    }
  };

  const findRightMoveTarget = (part: PartitionInfo | null): PartitionInfo | null => {
    if (!part || disk.isReadonly || disk.isOffline) return null;
    const idx = disk.segments.findIndex(
      (s) => s.kind === "partition" && s.partitionNumber === part.partitionNumber
    );
    if (idx < 0 || idx + 1 >= disk.segments.length) return null;
    const next = disk.segments[idx + 1];
    if (!next || next.kind !== "partition") return null;
    if (next.isProtected || next.isReadonly || !next.driveLetter || !next.fileSystem) return null;
    return next;
  };

  const popoverRightTarget =
    popover?.kind === "shrink" ? findRightMoveTarget(popover.partition) : null;
  const moveMinBytes = popoverRightTarget
    ? (popoverRightTarget.usedBytes ?? 0) + 64 * ONE_MIB
    : 0;
  const moveIsFat32Over =
    popover?.kind === "shrink" &&
    popoverRightTarget?.fileSystem?.toUpperCase() === "FAT32" &&
    popoverRightTarget.size + popover.freedBytes > 32 * ONE_GIB;
  const canConfirmMoveRight =
    popover?.kind === "shrink" &&
    Boolean(popoverRightTarget) &&
    !moveIsFat32Over &&
    (popoverRightTarget?.usedBytes == null || popover.freedBytes >= moveMinBytes);

  const confirmPopover = () => {
    if (!popover) return;
    if (popover.kind === "shrink") {
      if (shrinkMode === "only") {
        onDragResize(disk.number, popover.partition.partitionNumber, popover.targetSizeBytes);
      } else if (shrinkMode === "moveRight" && popoverRightTarget && canConfirmMoveRight) {
        onDragSplit([
          {
            type: "resizePartition",
            diskNumber: disk.number,
            partitionNumber: popover.partition.partitionNumber,
            targetSizeBytes: popover.targetSizeBytes,
          },
          {
            type: "absorbLeftUnallocated",
            diskNumber: disk.number,
            partitionNumber: popoverRightTarget.partitionNumber,
            unallocatedOffset: popover.partition.offset + popover.targetSizeBytes,
            unallocatedSize: popover.freedBytes,
          },
        ]);
      } else {
        const safeFs =
          popFs === "FAT32" && popover.freedBytes > 32 * ONE_GIB ? "NTFS" : popFs;
        onDragSplit([
          {
            type: "resizePartition",
            diskNumber: disk.number,
            partitionNumber: popover.partition.partitionNumber,
            targetSizeBytes: popover.targetSizeBytes,
          },
          {
            type: "createPartition",
            diskNumber: disk.number,
            offsetBytes: popover.partition.offset + popover.targetSizeBytes,
            sizeBytes: popover.freedBytes,
            driveLetter: popLetter || null,
            fileSystem: safeFs,
            label: popLabel.trim(),
            quickFormat: true,
          },
        ]);
      }
    } else {
      const safeFs = popFs === "FAT32" && popover.sizeBytes > 32 * ONE_GIB ? "NTFS" : popFs;
      onQuickCreate({
        type: "createPartition",
        diskNumber: disk.number,
        offsetBytes: popover.offset,
        sizeBytes: popover.sizeBytes,
        driveLetter: popLetter || null,
        fileSystem: safeFs,
        label: popLabel.trim(),
        quickFormat: true,
      });
    }
    setPopover(null);
  };

  const overFat32 =
    popover != null &&
    (popover.kind === "shrink" ? popover.freedBytes : popover.sizeBytes) > 32 * ONE_GIB;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 shadow-xs">
      {/* Clean Single Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
            Disk {disk.number}: {disk.friendlyName}
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            • {formatBytes(disk.size, 1)} • {disk.partitionStyle}
          </span>
        </div>

        {/* Disk Options Dropdown */}
        <div ref={diskMenuRef} className="relative">
          <button
            onClick={() => setDiskMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer transition"
          >
            <span>{t.diskMenu}</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {diskMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-52 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5">
              {isRaw && !isSystemDisk && (
                <button
                  onClick={() => {
                    setDiskMenuOpen(false);
                    onInitDisk();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/15 cursor-pointer text-left"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>{t.initDisk}</span>
                </button>
              )}

              {!isRaw && (
                <button
                  onClick={() => {
                    setDiskMenuOpen(false);
                    onConvertStyle();
                  }}
                  disabled={isSystemDisk || hasPartitions}
                  title={
                    isSystemDisk
                      ? t.tipConvertSys
                      : hasPartitions
                      ? t.tipConvertHasParts
                      : t.tipConvert
                  }
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer text-left"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>
                    {t.convertTo} {disk.partitionStyle === "GPT" ? "→ MBR" : "→ GPT"}
                  </span>
                </button>
              )}

              <button
                onClick={() => {
                  setDiskMenuOpen(false);
                  onToggleOffline();
                }}
                disabled={isSystemDisk && !disk.isOffline}
                title={isSystemDisk ? t.tipOfflineSys : ""}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer text-left"
              >
                <Power className="w-3.5 h-3.5" />
                <span>{disk.isOffline ? t.setOnline : t.setOffline}</span>
              </button>

              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                onClick={() => {
                  setDiskMenuOpen(false);
                  onShowProperties();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
              >
                <Info className="w-3.5 h-3.5" />
                <span>{t.properties}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Stacked Before Strip (only when pending ops exist) */}
      {hasPending && (
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {t.beforeBarLabel}
          </div>
          <div className="flex gap-1 w-full h-9 opacity-70">
            {originalDisk.segments.map((seg) => {
              const weight = getVisualWeight(seg, Math.max(1, originalDisk.size));
              if (seg.kind === "unallocated") {
                return (
                  <div
                    key={`orig-u-${seg.offset}`}
                    style={{ flexGrow: weight, flexBasis: 0, minWidth: 48 }}
                    className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 unallocated-pattern flex items-center justify-center text-[10px] font-mono text-slate-500 px-1 truncate"
                  >
                    {formatBytes(seg.size, 1)}
                  </div>
                );
              }
              const meta = getRoleMeta(seg.role, lang);
              return (
                <div
                  key={`orig-p-${seg.partitionNumber}`}
                  style={{ flexGrow: weight, flexBasis: 0, minWidth: 48 }}
                  className={`rounded-lg border ${meta.colorClass} ${meta.borderClass} flex items-center justify-between px-2 text-[10px] font-medium truncate`}
                >
                  <span className={`font-bold truncate ${meta.textClass}`}>
                    {seg.driveLetter ? `${seg.driveLetter}:` : seg.role.toUpperCase()}
                  </span>
                  <span className={`font-mono ml-1 ${meta.subTextClass}`}>
                    {formatBytes(seg.size, 1)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Interactive Partition Strip */}
      <div className="space-y-1">
        {hasPending && (
          <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
            {t.afterBarLabel}
          </div>
        )}
        <div
          ref={stripRef}
          className={`flex gap-1.5 w-full h-28 pt-1 select-none ${
            disk.segments.length > 6 ? "overflow-x-auto" : "overflow-hidden"
          }`}
        >
          {disk.segments.length === 0 ? (
            <div className="flex-1 rounded-xl unallocated-pattern border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              {t.noPartitionData}
            </div>
          ) : (
            disk.segments.map((seg) => {
              const weight = getVisualWeight(seg);
              const selected = isSelected(seg);

              if (seg.kind === "unallocated") {
                const isDrawing = drawState?.offset === seg.offset && drawState.active;
                const drawPct =
                  isDrawing && drawState
                    ? Math.min(
                        100,
                        Math.max(8, (drawState.drawnBytes / Math.max(1, seg.size)) * 100)
                      )
                    : 0;
                const canDraw = !isRaw && !disk.isOffline && !disk.isReadonly;
                const rightAbsorbTarget = findRightEligibleForUnalloc(seg.offset, seg.size);
                const dimmed =
                  draggedSourceNum !== null ||
                  (draggedUnalloc !== null && draggedUnalloc.offset !== seg.offset);

                return (
                  <div
                    key={`unalloc-${seg.offset}`}
                    role="button"
                    tabIndex={0}
                    style={{ flexGrow: weight, flexBasis: 0, minWidth: 96 }}
                    onPointerDown={(e) => startDrawUnalloc(e, seg.offset, seg.size)}
                    onPointerMove={moveDrawUnalloc}
                    onPointerUp={endDrawUnalloc}
                    onPointerCancel={() => setDrawState(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onSegmentContextMenu(e, {
                        type: "unallocated",
                        diskNumber: disk.number,
                        offset: seg.offset,
                        size: seg.size,
                      });
                    }}
                    title={canDraw ? t.drawNewPartition : t.unallocated}
                    className={`relative rounded-xl border p-2.5 flex flex-col justify-between text-left overflow-hidden transition unallocated-pattern ${
                      dimmed ? "opacity-40" : ""
                    } ${canDraw ? "cursor-crosshair" : "cursor-pointer"} ${
                      selected
                        ? "border-sky-500 ring-2 ring-sky-500/30"
                        : "border-dashed border-slate-300 hover:border-emerald-400 dark:border-slate-600 dark:hover:border-emerald-500/60"
                    }`}
                  >
                    {isDrawing && drawState && (
                      <div
                        className="absolute inset-y-0 left-0 bg-emerald-500/25 border-r-2 border-emerald-500 flex items-center justify-center pointer-events-none"
                        style={{ width: `${drawPct}%` }}
                      >
                        <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[11px] font-semibold shadow-sm whitespace-nowrap">
                          + {formatBytes(drawState.drawnBytes, 1)}
                        </span>
                      </div>
                    )}

                    <div className="relative z-10 flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                        {t.unallocated}
                      </span>
                      {rightAbsorbTarget && (
                        <div
                          draggable
                          onPointerDown={(e) => e.stopPropagation()}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            setPopover(null);
                            setDraggedUnalloc({ offset: seg.offset, size: seg.size });
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData(
                              "application/x-maidisk-unalloc",
                              JSON.stringify({ offset: seg.offset, size: seg.size })
                            );
                          }}
                          onDragEnd={() => {
                            setDraggedUnalloc(null);
                            setDropTargetNum(null);
                          }}
                          title={t.absorbDragHandleTip}
                          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-white/95 hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-slate-600 hover:text-emerald-700 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300 text-[10px] font-semibold cursor-grab active:cursor-grabbing shrink-0"
                        >
                          <GripVertical className="w-2.5 h-2.5" />
                          <span>→ {rightAbsorbTarget.driveLetter}:</span>
                        </div>
                      )}
                    </div>
                    <div className="relative z-10">
                      <div className="text-sm font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatBytes(seg.size, 1)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {t.clickToCreate}
                      </div>
                    </div>
                  </div>
                );
              }

              const meta = getRoleMeta(seg.role, lang);
              const isCompact = seg.size / totalSize < 0.08;
              const isResizingThis = resizeDrag?.partitionNumber === seg.partitionNumber;
              const displaySize =
                isResizingThis && resizeDrag ? resizeDrag.currentSize : seg.size;
              const deltaBytes =
                isResizingThis && resizeDrag ? resizeDrag.currentSize - resizeDrag.startSize : 0;
              const usedPct =
                seg.usedBytes != null && displaySize > 0
                  ? Math.min(100, Math.round((seg.usedBytes / displaySize) * 100))
                  : 0;

              const canResize =
                seg.role !== "efi" &&
                seg.role !== "msr" &&
                !disk.isReadonly &&
                !seg.isReadonly;
              const canDragMerge =
                !resizeDrag &&
                inlineEditPartNum !== seg.partitionNumber &&
                !seg.isProtected &&
                !seg.isReadonly &&
                Boolean(seg.driveLetter) &&
                Boolean(seg.fileSystem);

              const isDropValid = isValidMergeDrop(seg, draggedSourceNum);
              const isAbsorbValid = isValidAbsorbDrop(seg, draggedUnalloc);
              const isAnyDropValid = isDropValid || isAbsorbValid;
              const isDropHover = dropTargetNum === seg.partitionNumber && isAnyDropValid;
              const isDimmedForMerge =
                (draggedSourceNum !== null &&
                  draggedSourceNum !== seg.partitionNumber &&
                  !isDropValid) ||
                (draggedUnalloc !== null && !isAbsorbValid);
              const draggedSource = findPartition(draggedSourceNum);

              return (
                <div
                  key={`part-${seg.partitionNumber}`}
                  role="button"
                  tabIndex={0}
                  draggable={canDragMerge}
                  style={{ flexGrow: weight, flexBasis: 0, minWidth: isCompact ? 90 : 112 }}
                  onClick={() =>
                    onSelect({
                      type: "partition",
                      diskNumber: disk.number,
                      partitionNumber: seg.partitionNumber,
                    })
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onSegmentContextMenu(e, {
                      type: "partition",
                      diskNumber: disk.number,
                      partitionNumber: seg.partitionNumber,
                    });
                  }}
                  onDragStart={(e) => {
                    if (!canDragMerge) {
                      e.preventDefault();
                      return;
                    }
                    setPopover(null);
                    setDraggedSourceNum(seg.partitionNumber);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(seg.partitionNumber));
                  }}
                  onDragEnd={() => {
                    setDraggedSourceNum(null);
                    setDraggedUnalloc(null);
                    setDropTargetNum(null);
                  }}
                  onDragOver={(e) => {
                    if (
                      !isValidMergeDrop(seg, draggedSourceNum) &&
                      !isValidAbsorbDrop(seg, draggedUnalloc)
                    ) {
                      return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropTargetNum(seg.partitionNumber);
                  }}
                  onDragLeave={() => {
                    if (dropTargetNum === seg.partitionNumber) {
                      setDropTargetNum(null);
                    }
                  }}
                  onDrop={(e) => {
                    const unallocRaw = e.dataTransfer.getData("application/x-maidisk-unalloc");
                    if (draggedUnalloc || unallocRaw) {
                      let parsed = draggedUnalloc;
                      if (!parsed && unallocRaw) {
                        try {
                          parsed = JSON.parse(unallocRaw);
                        } catch {
                          parsed = null;
                        }
                      }
                      setDraggedUnalloc(null);
                      setDropTargetNum(null);
                      if (parsed && isValidAbsorbDrop(seg, parsed)) {
                        e.preventDefault();
                        onDropAbsorbLeft(seg.partitionNumber);
                      }
                      return;
                    }
                    const srcNum =
                      draggedSourceNum ?? Number(e.dataTransfer.getData("text/plain") || NaN);
                    setDraggedSourceNum(null);
                    setDropTargetNum(null);
                    if (!isNaN(srcNum) && isValidMergeDrop(seg, srcNum)) {
                      e.preventDefault();
                      onDropMerge(seg.partitionNumber, srcNum);
                    }
                  }}
                  className={`group relative rounded-xl border p-2.5 flex flex-col justify-between text-left overflow-visible transition ${
                    canDragMerge ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                  } ${meta.colorClass} ${
                    isDropHover
                      ? "border-emerald-500 ring-2 ring-emerald-500/50"
                      : isAnyDropValid && (draggedSourceNum !== null || draggedUnalloc !== null)
                      ? "border-emerald-400 border-dashed ring-2 ring-emerald-400/35"
                      : selected
                      ? "border-sky-600 ring-2 ring-sky-500/30 dark:border-sky-300 dark:ring-sky-400/45"
                      : `${meta.borderClass} hover:brightness-[0.98] dark:hover:brightness-110`
                  } ${
                    draggedSourceNum === seg.partitionNumber
                      ? "opacity-55"
                      : isDimmedForMerge
                      ? "opacity-35"
                      : ""
                  }`}
                >
                  <div className="absolute inset-0 rounded-[11px] overflow-hidden pointer-events-none">
                    {usedPct > 0 && (
                      <div
                        className={`absolute inset-y-0 left-0 ${meta.fillClass} border-r border-slate-900/15 dark:border-white/20 transition-all duration-150`}
                        style={{ width: `${usedPct}%` }}
                      />
                    )}
                  </div>

                  {isDropHover && (draggedSource || draggedUnalloc) && (
                    <div className="absolute inset-0 z-30 rounded-[11px] bg-emerald-600/90 text-white flex items-center justify-center gap-1.5 text-xs font-semibold px-2 text-center pointer-events-none">
                      <Merge className="w-4 h-4 shrink-0" />
                      <span>
                        {draggedUnalloc
                          ? t.dropToAbsorbLeft
                              .replace(
                                "{tgt}",
                                seg.driveLetter
                                  ? `${seg.driveLetter}:`
                                  : `Part ${seg.partitionNumber}`
                              )
                              .replace("{size}", formatBytes(draggedUnalloc.size, 1))
                          : t.dropToMerge
                              .replace(
                                "{src}",
                                draggedSource!.driveLetter
                                  ? `${draggedSource!.driveLetter}:`
                                  : `Part ${draggedSource!.partitionNumber}`
                              )
                              .replace(
                                "{tgt}",
                                seg.driveLetter
                                  ? `${seg.driveLetter}:`
                                  : `Part ${seg.partitionNumber}`
                              )}
                      </span>
                    </div>
                  )}

                  {isResizingThis && (
                    <div className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-40 px-2.5 py-0.5 rounded-full bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 font-mono text-[10px] font-semibold shadow-lg flex items-center gap-1.5 whitespace-nowrap pointer-events-none">
                      <span>{formatBytes(displaySize, 1)}</span>
                      {deltaBytes !== 0 && (
                        <span className="opacity-85">
                          ({deltaBytes > 0 ? "+" : "-"}
                          {formatBytes(Math.abs(deltaBytes), 1)})
                        </span>
                      )}
                      {resizeDrag?.snapped && (
                        <span className="px-1 rounded bg-sky-500 text-white dark:bg-slate-950 dark:text-sky-300 text-[9px] font-bold">
                          SNAP
                        </span>
                      )}
                    </div>
                  )}

                  {/* Top Row */}
                  <div
                    className={`relative z-10 flex items-center justify-between gap-1 w-full ${
                      canResize ? "pr-4" : ""
                    }`}
                  >
                    <span
                      className={`text-xs font-bold whitespace-nowrap truncate ${meta.textClass}`}
                    >
                      {seg.driveLetter ? `${seg.driveLetter}:` : seg.role.toUpperCase()}
                      {seg.label && !isCompact && (
                        <span className="font-normal opacity-80 ml-1 text-xs">{seg.label}</span>
                      )}
                    </span>
                    {seg.isProtected && (
                      <Lock className="w-3 h-3 text-amber-600 dark:text-amber-300/90 shrink-0" />
                    )}
                  </div>

                  {/* Size (double-click to edit inline) */}
                  <div className={`relative z-10 my-auto ${canResize ? "pr-4" : ""}`}>
                    {inlineEditPartNum === seg.partitionNumber ? (
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="number"
                          autoFocus
                          step="0.5"
                          value={inlineEditGb}
                          onChange={(e) => setInlineEditGb(e.target.value)}
                          onBlur={() => commitInlineSize(seg)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitInlineSize(seg);
                            if (e.key === "Escape") setInlineEditPartNum(null);
                          }}
                          className="w-20 px-1.5 py-0.5 rounded bg-white border border-sky-500 text-xs font-mono text-slate-900 dark:bg-slate-950 dark:text-white focus:outline-none"
                        />
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          GB
                        </span>
                      </div>
                    ) : (
                      <div
                        onDoubleClick={(e) => {
                          if (!canResize) return;
                          e.stopPropagation();
                          setInlineEditPartNum(seg.partitionNumber);
                          setInlineEditGb((seg.size / ONE_GIB).toFixed(1));
                        }}
                        title={canResize ? t.inlineSizeHint : undefined}
                        className={`${
                          isCompact ? "text-xs" : "text-base"
                        } font-mono font-bold whitespace-nowrap inline-block rounded px-1 -ml-1 ${
                          canResize ? "hover:bg-black/5 dark:hover:bg-white/10 cursor-text" : ""
                        } ${meta.textClass}`}
                      >
                        {formatBytes(displaySize, 1)}
                      </div>
                    )}
                  </div>

                  {/* Bottom Row */}
                  <div
                    className={`relative z-10 text-[10px] flex items-center justify-between gap-1 whitespace-nowrap ${
                      canResize ? "pr-4" : ""
                    } ${meta.subTextClass}`}
                  >
                    <span className="truncate font-mono">{seg.fileSystem || "RAW"}</span>
                    {seg.usedBytes != null && <span className="font-medium shrink-0">{usedPct}%</span>}
                  </div>

                  {/* Pill Resize Handle */}
                  {canResize && (
                    <div
                      onPointerDown={(e) => startResizeDrag(e, seg)}
                      onPointerMove={moveResizeDrag}
                      onPointerUp={endResizeDrag}
                      onPointerCancel={() => setResizeDrag(null)}
                      onClick={(e) => e.stopPropagation()}
                      title={t.dragResizeTip}
                      className="absolute inset-y-0 right-1 w-3.5 z-20 cursor-ew-resize flex items-center justify-center group/handle"
                    >
                      <div className="w-2 h-10 rounded-full bg-white/95 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 shadow-xs flex items-center justify-center group-hover/handle:bg-sky-500 group-hover/handle:border-sky-600 dark:group-hover/handle:bg-sky-400 transition-colors">
                        <div className="w-0.5 h-4 rounded-full bg-slate-400 group-hover/handle:bg-white dark:group-hover/handle:bg-slate-950" />
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Inline Quick Popover after Drag-Shrink or Drag-Draw */}
      {popover && (
        <div className="rounded-xl border border-sky-300 bg-sky-50/70 dark:border-sky-500/40 dark:bg-sky-950/30 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              {popover.kind === "shrink"
                ? t.quickShrinkTitle
                    .replace(
                      "{part}",
                      popover.partition.driveLetter
                        ? `${popover.partition.driveLetter}:`
                        : `Part ${popover.partition.partitionNumber}`
                    )
                    .replace("{size}", formatBytes(popover.targetSizeBytes, 1))
                    .replace("{freed}", formatBytes(popover.freedBytes, 1))
                : t.quickDrawTitle.replace("{size}", formatBytes(popover.sizeBytes, 1))}
            </div>
            <button
              onClick={() => setPopover(null)}
              className="p-0.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {popover.kind === "shrink" && (
              <div className="flex p-0.5 rounded-lg bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-700 text-[11px] font-medium">
                <button
                  onClick={() => setShrinkMode("create")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    shrinkMode === "create"
                      ? "bg-sky-600 text-white"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {t.quickShrinkAndCreate}
                </button>
                {popoverRightTarget && (
                  <button
                    onClick={() => setShrinkMode("moveRight")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                      shrinkMode === "moveRight"
                        ? "bg-emerald-600 text-white"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {t.quickMoveToRight.replace("{dl}", popoverRightTarget.driveLetter || "")}
                  </button>
                )}
                <button
                  onClick={() => setShrinkMode("only")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    shrinkMode === "only"
                      ? "bg-slate-700 text-white"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {t.quickShrinkOnly}
                </button>
              </div>
            )}

            {popover.kind === "shrink" && shrinkMode === "moveRight" && popoverRightTarget && (
              <span
                className={`text-xs ${
                  canConfirmMoveRight
                    ? "text-emerald-800 dark:text-emerald-300"
                    : "text-rose-700 dark:text-rose-300 font-medium"
                }`}
              >
                {canConfirmMoveRight
                  ? t.quickMoveToRightNote
                      .replace("{src}", popover.partition.driveLetter || `Part ${popover.partition.partitionNumber}`)
                      .replace("{size}", formatBytes(popover.freedBytes, 1))
                      .replace("{tgt}", popoverRightTarget.driveLetter || "")
                  : moveIsFat32Over
                  ? "FAT32 ≤ 32 GB"
                  : t.quickMoveTooSmall
                      .replace("{need}", formatBytes(moveMinBytes, 1))
                      .replace("{tgt}", popoverRightTarget.driveLetter || "")}
              </span>
            )}

            {(popover.kind === "draw" || shrinkMode === "create") && (
              <>
                <select
                  value={popFs}
                  onChange={(e) => setPopFs(e.target.value)}
                  className="h-8 w-24 rounded-lg bg-white border border-slate-300 text-slate-900 dark:bg-slate-900 dark:border-slate-700 dark:text-white px-2 text-xs focus:outline-none focus:border-sky-500"
                >
                  <option value="NTFS">NTFS</option>
                  <option value="exFAT">exFAT</option>
                  <option value="FAT32" disabled={overFat32}>
                    FAT32
                  </option>
                </select>

                <select
                  value={popLetter}
                  onChange={(e) => setPopLetter(e.target.value)}
                  className="h-8 w-20 rounded-lg bg-white border border-slate-300 text-slate-900 dark:bg-slate-900 dark:border-slate-700 dark:text-white px-2 text-xs focus:outline-none focus:border-sky-500"
                >
                  <option value="">{t.unassigned}</option>
                  {availableLetters.map((l) => (
                    <option key={l} value={l}>
                      {l}:
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  maxLength={popFs === "FAT32" ? 11 : 32}
                  value={popLabel}
                  onChange={(e) => setPopLabel(e.target.value)}
                  placeholder={t.volumeLabelPlaceholder}
                  className="h-8 w-40 rounded-lg bg-white border border-slate-300 text-slate-900 dark:bg-slate-900 dark:border-slate-700 dark:text-white px-2.5 text-xs focus:outline-none focus:border-sky-500"
                />
              </>
            )}

            <button
              onClick={confirmPopover}
              disabled={popover.kind === "shrink" && shrinkMode === "moveRight" && !canConfirmMoveRight}
              className="h-8 ml-auto flex items-center gap-1 px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span>{t.quickConfirm}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* One quiet helper line */}
      <div className="text-[11px] text-slate-400 dark:text-slate-500">{t.simpleDragTip}</div>
    </div>
  );
}
