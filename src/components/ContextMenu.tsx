import { useEffect } from "react";
import {
  ArrowLeftRight,
  Eraser,
  Eye,
  EyeOff,
  LetterText,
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

export interface ContextMenuState {
  x: number;
  y: number;
  target: SelectedTarget;
}

interface ContextMenuProps {
  menu: ContextMenuState;
  disk: DiskInfo;
  partition: PartitionInfo | null;
  canMerge: boolean;
  canAbsorbLeft: boolean;
  extendDonorLabel: string | null;
  rightExtendDonorLabel: string | null;
  onClose: () => void;
  onResize: () => void;
  onSplit: () => void;
  onMerge: () => void;
  onAbsorbLeft: () => void;
  onExtendFromDonor: () => void;
  onExtendFromRight: () => void;
  onConvertToNtfs: () => void;
  onWipe: () => void;
  onCreate: () => void;
  onChangeLetter: () => void;
  onRename: () => void;
  onToggleHidden: () => void;
  onScan: () => void;
  onFormat: () => void;
  onDelete: () => void;
}

function MenuItem({
  icon: Icon,
  label,
  onClick,
  disabled,
  danger,
  accent,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  accent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-left transition rounded-lg ${
        disabled
          ? "text-slate-400 dark:text-slate-600 cursor-not-allowed"
          : danger
          ? "text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15 cursor-pointer"
          : accent
          ? "text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/15 cursor-pointer"
          : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      }`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </button>
  );
}

export function ContextMenu({
  menu,
  disk,
  partition,
  canMerge,
  canAbsorbLeft,
  extendDonorLabel,
  rightExtendDonorLabel,
  onClose,
  onResize,
  onSplit,
  onMerge,
  onAbsorbLeft,
  onExtendFromDonor,
  onExtendFromRight,
  onConvertToNtfs,
  onWipe,
  onCreate,
  onChangeLetter,
  onRename,
  onToggleHidden,
  onScan,
  onFormat,
  onDelete,
}: ContextMenuProps) {
  const { t } = useAppSettings();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const menuWidth = 235;
  const menuHeight = partition ? 340 : 60;
  const left = Math.min(menu.x, Math.max(8, window.innerWidth - menuWidth - 12));
  const top = Math.min(menu.y, Math.max(8, window.innerHeight - menuHeight - 12));

  const isUnalloc = menu.target?.type === "unallocated";
  const isProtected = Boolean(partition?.isProtected);
  const canModifyHide =
    Boolean(partition) &&
    !partition!.isSystem &&
    !partition!.isBoot &&
    partition!.role !== "efi" &&
    partition!.role !== "msr" &&
    partition!.role !== "recovery" &&
    !disk.isReadonly;

  const exec = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <div
      className="fixed inset-0 z-50"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        style={{ left, top, width: menuWidth }}
        onClick={(e) => e.stopPropagation()}
        className="fixed rounded-xl border border-slate-200 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-xl p-1.5 space-y-0.5"
      >
        {isUnalloc && (
          <MenuItem
            icon={PlusCircle}
            label={t.createPartition}
            accent
            disabled={disk.partitionStyle === "RAW" || disk.isOffline || disk.isReadonly}
            onClick={exec(onCreate)}
          />
        )}

        {partition && (
          <>
            <MenuItem
              icon={ArrowLeftRight}
              label={t.resize}
              accent
              disabled={
                partition.role === "efi" ||
                partition.role === "msr" ||
                disk.isReadonly ||
                partition.isReadonly
              }
              onClick={exec(onResize)}
            />
            <MenuItem
              icon={Scissors}
              label={t.ctxSplit}
              accent
              disabled={
                partition.role === "efi" ||
                partition.role === "msr" ||
                disk.isReadonly ||
                partition.isReadonly
              }
              onClick={exec(onSplit)}
            />
            <MenuItem
              icon={Merge}
              label={t.ctxMerge}
              disabled={!canMerge}
              onClick={exec(onMerge)}
            />
            {canAbsorbLeft && (
              <MenuItem
                icon={Merge}
                label={t.absorbLeftBtn}
                accent
                onClick={exec(onAbsorbLeft)}
              />
            )}
            {!canAbsorbLeft && extendDonorLabel && (
              <MenuItem
                icon={Merge}
                label={t.extendFromBtn.replace("{dl}", extendDonorLabel)}
                accent
                onClick={exec(onExtendFromDonor)}
              />
            )}
            {rightExtendDonorLabel && (
              <MenuItem
                icon={Merge}
                label={t.extendFromBtn.replace("{dl}", rightExtendDonorLabel)}
                accent
                onClick={exec(onExtendFromRight)}
              />
            )}
            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
            <MenuItem
              icon={LetterText}
              label={t.ctxChangeLetter}
              disabled={
                partition.isSystem ||
                partition.isBoot ||
                partition.role === "efi" ||
                partition.role === "msr" ||
                partition.role === "recovery"
              }
              onClick={exec(onChangeLetter)}
            />
            <MenuItem
              icon={Tag}
              label={t.ctxRename}
              disabled={partition.role === "msr" || !partition.fileSystem}
              onClick={exec(onRename)}
            />
            <MenuItem
              icon={partition.isHidden ? Eye : EyeOff}
              label={partition.isHidden ? t.unhideMenu : t.hideMenu}
              disabled={!canModifyHide}
              onClick={exec(onToggleHidden)}
            />
            <MenuItem
              icon={ShieldCheck}
              label={t.ctxScan}
              disabled={!partition.driveLetter}
              onClick={exec(onScan)}
            />
            {!isProtected &&
              !disk.isReadonly &&
              partition.driveLetter &&
              partition.fileSystem?.toUpperCase() === "FAT32" && (
                <MenuItem
                  icon={RefreshCw}
                  label={t.convertToNtfs}
                  accent
                  onClick={exec(onConvertToNtfs)}
                />
              )}
            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
            <MenuItem
              icon={Eraser}
              label={t.ctxFormat}
              danger
              disabled={isProtected || disk.isReadonly}
              onClick={exec(onFormat)}
            />
            <MenuItem
              icon={ShieldAlert}
              label={t.secureWipe}
              danger
              disabled={isProtected || disk.isReadonly}
              onClick={exec(onWipe)}
            />
            <MenuItem
              icon={Trash2}
              label={t.ctxDelete}
              danger
              disabled={isProtected || disk.isReadonly}
              onClick={exec(onDelete)}
            />
          </>
        )}
      </div>
    </div>
  );
}
