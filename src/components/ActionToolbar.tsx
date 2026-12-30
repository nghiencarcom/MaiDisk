import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  Eraser,
  Eye,
  EyeOff,
  HardDrive,
  LetterText,
  Lock,
  Merge,
  PlusCircle,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
} from "lucide-react";
import { useAppSettings } from "../i18n";
import type { DiskInfo, PartitionInfo, SelectedTarget } from "../types";
import { formatBytes, getRoleMeta, ONE_MIB } from "../utils/format";

interface ActionToolbarProps {
  disk: DiskInfo;
  selectedTarget: SelectedTarget;
  selectedPartition: PartitionInfo | null;
  unallocRightTarget: PartitionInfo | null;
  rightUnallocatedSize: number;
  canMerge: boolean;
  canAbsorbLeft: boolean;
  extendDonorLabel: string | null;
  rightExtendDonorLabel: string | null;
  onResize: () => void;
  onAutoExpandRight: () => void;
  onSplit: () => void;
  onMerge: () => void;
  onAbsorbLeft: () => void;
  onExtendFromDonor: () => void;
  onExtendFromRight: () => void;
  onConvertToNtfs: () => void;
  onWipe: () => void;
  onAbsorbFromUnalloc: (targetPartitionNumber: number) => void;
  onCreate: () => void;
  onDelete: () => void;
  onFormat: () => void;
  onChangeLetter: () => void;
  onRename: () => void;
  onToggleHidden: () => void;
  onScan: () => void;
}

export function ActionToolbar({
  disk,
  selectedTarget,
  selectedPartition,
  unallocRightTarget,
  rightUnallocatedSize,
  canMerge,
  canAbsorbLeft,
  extendDonorLabel,
  rightExtendDonorLabel,
  onResize,
  onAutoExpandRight,
  onSplit,
  onMerge,
  onAbsorbLeft,
  onExtendFromDonor,
  onExtendFromRight,
  onConvertToNtfs,
  onWipe,
  onAbsorbFromUnalloc,
  onCreate,
  onDelete,
  onFormat,
  onChangeLetter,
  onRename,
  onToggleHidden,
  onScan,
}: ActionToolbarProps) {
  const { lang, t } = useAppSettings();
  const [moreOpen, setMoreOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMoreOpen(false);
  }, [selectedTarget, disk.number]);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const isUnalloc = selectedTarget?.type === "unallocated";
  const isPart = Boolean(selectedPartition);
  const isProtected = Boolean(selectedPartition?.isProtected);
  const isSystemLocked =
    selectedPartition?.role === "efi" || selectedPartition?.role === "msr";

  if (!selectedTarget) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/40 px-4 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
        {t.selectHint}
      </div>
    );
  }

  const runMore = (fn: () => void) => () => {
    setMoreOpen(false);
    fn();
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
      {/* Left: Clear Summary of Selected Item */}
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
            isUnalloc
              ? "bg-slate-100 border-dashed border-slate-300 text-slate-500 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300"
              : isSystemLocked
              ? "bg-amber-50 border-amber-200 text-amber-600 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300"
              : "bg-sky-50 border-sky-200 text-sky-600 dark:bg-sky-500/15 dark:border-sky-500/30 dark:text-sky-300"
          }`}
        >
          {isSystemLocked ? (
            <Lock className="w-4 h-4" />
          ) : (
            <HardDrive className="w-4 h-4" />
          )}
        </div>

        <div className="min-w-0 leading-tight">
          {isUnalloc && selectedTarget.type === "unallocated" ? (
            <>
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {t.unallocatedRegion}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {formatBytes(selectedTarget.size, 1)} • {t.readyToCreate}
              </div>
            </>
          ) : selectedPartition ? (
            <>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {selectedPartition.driveLetter
                    ? `${selectedPartition.driveLetter}:`
                    : `Part ${selectedPartition.partitionNumber}`}
                  {selectedPartition.label ? ` ${selectedPartition.label}` : ""}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] border shrink-0 ${
                    getRoleMeta(selectedPartition.role, lang).badgeClass
                  }`}
                >
                  {getRoleMeta(selectedPartition.role, lang).label}
                </span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                {formatBytes(selectedPartition.size, 1)} • {selectedPartition.fileSystem || "RAW"}
                {selectedPartition.freeBytes != null
                  ? ` • ${formatBytes(selectedPartition.freeBytes, 1)} ${t.freeWord}`
                  : ""}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Right: Focused Relevant Actions Only */}
      <div className="flex flex-wrap items-center gap-2">
        {isUnalloc && disk.partitionStyle !== "RAW" && !disk.isOffline && !disk.isReadonly && (
          <>
            <button
              onClick={onCreate}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-xs cursor-pointer transition"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{t.createPartition}</span>
            </button>
            {unallocRightTarget && (
              <button
                onClick={() => onAbsorbFromUnalloc(unallocRightTarget.partitionNumber)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>
                  {t.addToRightDrive.replace("{dl}", unallocRightTarget.driveLetter || "")}
                </span>
              </button>
            )}
          </>
        )}

        {isPart && selectedPartition && isSystemLocked && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300 text-xs">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>{t.protectedNotice}</span>
          </div>
        )}

        {isPart && selectedPartition && !isSystemLocked && (
          <>
            {!disk.isReadonly && !selectedPartition.isReadonly && (
              <>
                {rightUnallocatedSize >= 16 * ONE_MIB && (
                  <button
                    onClick={onAutoExpandRight}
                    title={t.autoExpandRightTip}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>
                      {t.autoExpandRight.replace(
                        "{size}",
                        formatBytes(rightUnallocatedSize, 1)
                      )}
                    </span>
                  </button>
                )}
                <button
                  onClick={onSplit}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-xs cursor-pointer transition"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>{t.splitPrimary}</span>
                </button>
              </>
            )}

            {canAbsorbLeft && (
              <button
                onClick={onAbsorbLeft}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition"
                title={t.absorbLeftTip}
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{t.absorbLeftBtn}</span>
              </button>
            )}

            {!canAbsorbLeft && extendDonorLabel && (
              <button
                onClick={onExtendFromDonor}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition"
                title={t.extendFromTip.replace("{dl}", extendDonorLabel)}
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{t.extendFromBtn.replace("{dl}", extendDonorLabel)}</span>
              </button>
            )}

            {rightUnallocatedSize < 16 * ONE_MIB && rightExtendDonorLabel && (
              <button
                onClick={onExtendFromRight}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition"
                title={t.extendFromTip.replace("{dl}", rightExtendDonorLabel)}
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{t.extendFromBtn.replace("{dl}", rightExtendDonorLabel)}</span>
              </button>
            )}

            {!canAbsorbLeft && canMerge && (
              <button
                onClick={onMerge}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-300 cursor-pointer transition"
                title={t.tipCanMerge}
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{t.merge}</span>
              </button>
            )}

            {/* Clean "More ▾" Dropdown for Secondary & Destructive Actions */}
            <div ref={menuRef} className="relative">
              <button
                onClick={() => setMoreOpen((v) => !v)}
                className="flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer transition"
              >
                <span>{t.moreActions}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {moreOpen && (
                <div className="absolute right-0 mt-1.5 w-56 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5">
                  {!disk.isReadonly && !selectedPartition.isReadonly && (
                    <button
                      onClick={runMore(onResize)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>{t.manualResize}</span>
                    </button>
                  )}
                  {selectedPartition.fileSystem && (
                    <button
                      onClick={runMore(onRename)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
                    >
                      <Tag className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t.rename}</span>
                    </button>
                  )}

                  {selectedPartition.driveLetter && (
                    <button
                      onClick={runMore(onScan)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>{t.scanErrors}</span>
                    </button>
                  )}

                  {!selectedPartition.isSystem &&
                    !selectedPartition.isBoot &&
                    selectedPartition.role !== "recovery" && (
                      <>
                        <button
                          onClick={runMore(onChangeLetter)}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
                        >
                          <LetterText className="w-3.5 h-3.5 text-slate-500" />
                          <span>{t.changeLetter}</span>
                        </button>

                        {!disk.isReadonly && (
                          <button
                            onClick={runMore(onToggleHidden)}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer text-left"
                          >
                            {selectedPartition.isHidden ? (
                              <Eye className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                            )}
                            <span>
                              {selectedPartition.isHidden ? t.unhideMenu : t.hideMenu}
                            </span>
                          </button>
                        )}
                      </>
                    )}

                  {!isProtected &&
                    !disk.isReadonly &&
                    selectedPartition.driveLetter &&
                    selectedPartition.fileSystem?.toUpperCase() === "FAT32" && (
                      <button
                        onClick={runMore(onConvertToNtfs)}
                        title={t.convertToNtfsTip}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/15 cursor-pointer text-left"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t.convertToNtfs}</span>
                      </button>
                    )}

                  {!isProtected && !disk.isReadonly && (
                    <>
                      <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                      <button
                        onClick={runMore(onFormat)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15 cursor-pointer text-left"
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        <span>{t.format}</span>
                      </button>
                      <button
                        onClick={runMore(onWipe)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15 cursor-pointer text-left"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>{t.secureWipe}</span>
                      </button>
                      <button
                        onClick={runMore(onDelete)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15 cursor-pointer text-left"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t.delete}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
