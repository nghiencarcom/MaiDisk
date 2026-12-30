import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Merge,
  Scissors,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useAppSettings } from "../i18n";
import type {
  DiskInfo,
  ExecutionReport,
  PartitionInfo,
  PendingOperation,
} from "../types";
import {
  describeOperation,
  formatBytes,
  getAvailableDriveLetters,
  isDestructiveOp,
  ONE_GIB,
  ONE_MIB,
} from "../utils/format";

function ModalFrame({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className={`w-full ${
          wide ? "max-w-2xl" : "max-w-lg"
        } rounded-2xl border border-slate-200 bg-white dark:border-slate-700/80 dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg bg-slate-50 border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-700 px-3 py-2 text-sm dark:text-white focus:outline-none focus:border-sky-500";
const btnSecondary =
  "px-4 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50";
const btnPrimary =
  "px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-slate-950 disabled:opacity-40 cursor-pointer";
const btnSuccess =
  "px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950 disabled:opacity-40 cursor-pointer";

export function ResizeModal({
  disk,
  partition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const nextUnalloc = disk.segments.find(
    (s) =>
      s.kind === "unallocated" &&
      s.offset >= partition.offset + partition.size &&
      s.offset - (partition.offset + partition.size) <= ONE_MIB
  );
  const safeMinBytes = Math.min(
    Math.max(16 * ONE_MIB, (partition.usedBytes ?? 0) + 64 * ONE_MIB),
    partition.size
  );
  const safeMaxBytes = Math.max(partition.size, partition.size + (nextUnalloc?.size ?? 0));
  const [targetMb, setTargetMb] = useState(Math.round(partition.size / ONE_MIB));

  const minMb = Math.max(16, Math.ceil(safeMinBytes / ONE_MIB));
  const maxMb = Math.max(minMb, Math.floor(safeMaxBytes / ONE_MIB));
  const currentMb = Math.round(partition.size / ONE_MIB);
  const deltaMb = targetMb - currentMb;

  const handleSubmit = () => {
    const clampedMb = Math.min(maxMb, Math.max(minMb, targetMb));
    onConfirm({
      type: "resizePartition",
      diskNumber: disk.number,
      partitionNumber: partition.partitionNumber,
      targetSizeBytes: clampedMb * ONE_MIB,
    });
  };

  return (
    <ModalFrame
      title={`${t.resizeTitle} — ${
        partition.driveLetter ? `${partition.driveLetter}:` : `Part ${partition.partitionNumber}`
      }`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">{t.min}</div>
            <div className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200">
              {formatBytes(minMb * ONE_MIB, 1)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">{t.current}</div>
            <div className="text-xs font-mono font-semibold text-sky-700 dark:text-sky-300">
              {formatBytes(partition.size, 1)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">{t.max}</div>
            <div className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300">
              {formatBytes(maxMb * ONE_MIB, 1)}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-700 dark:text-slate-300 font-medium">{t.newSize}</span>
            <span className="font-mono text-sky-700 dark:text-sky-300 font-semibold">
              {formatBytes(targetMb * ONE_MIB, 2)} ({targetMb.toLocaleString()} MB)
            </span>
          </div>
          <input
            type="range"
            min={minMb}
            max={maxMb}
            value={Math.min(maxMb, Math.max(minMb, targetMb))}
            onChange={(e) => setTargetMb(Number(e.target.value))}
            className="w-full accent-sky-600 dark:accent-sky-500 cursor-pointer"
          />
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={minMb}
              max={maxMb}
              value={targetMb}
              onChange={(e) => setTargetMb(Number(e.target.value) || minMb)}
              className={`${inputClass} font-mono`}
            />
            <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">MB</span>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800 p-3 text-xs flex items-center justify-between">
          <span className="text-slate-600 dark:text-slate-400">
            {deltaMb < 0 ? t.shrinkFreed : deltaMb > 0 ? t.extendAdded : t.noChange}
          </span>
          <span
            className={`font-mono font-semibold ${
              deltaMb < 0
                ? "text-amber-700 dark:text-amber-300"
                : deltaMb > 0
                ? "text-emerald-700 dark:text-emerald-300"
                : "text-slate-400"
            }`}
          >
            {deltaMb === 0
              ? "0 MB"
              : `${deltaMb > 0 ? "+" : ""}${formatBytes(Math.abs(deltaMb) * ONE_MIB, 2)}`}
          </span>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={handleSubmit}
            disabled={deltaMb === 0 || minMb === maxMb}
            className={btnPrimary}
          >
            {t.addToQueue}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function CreatePartitionModal({
  disks,
  disk,
  offset,
  maxSize,
  initialSizeBytes,
  onClose,
  onConfirm,
}: {
  disks: DiskInfo[];
  disk: DiskInfo;
  offset: number;
  maxSize: number;
  initialSizeBytes?: number | null;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const availableLetters = getAvailableDriveLetters(disks);
  const maxMb = Math.max(16, Math.floor(maxSize / ONE_MIB));
  const initialMb =
    initialSizeBytes != null
      ? Math.min(maxMb, Math.max(16, Math.round(initialSizeBytes / ONE_MIB)))
      : maxMb;
  const [sizeMb, setSizeMb] = useState(initialMb);
  const [fileSystem, setFileSystem] = useState("NTFS");
  const [driveLetter, setDriveLetter] = useState(availableLetters[0] || "");
  const [label, setLabel] = useState("New Volume");
  const [quickFormat, setQuickFormat] = useState(true);

  const overFat32Limit = sizeMb * ONE_MIB > 32 * ONE_GIB;

  const handleSubmit = () => {
    const safeFs = fileSystem === "FAT32" && overFat32Limit ? "NTFS" : fileSystem;
    onConfirm({
      type: "createPartition",
      diskNumber: disk.number,
      offsetBytes: offset,
      sizeBytes: Math.min(maxMb, Math.max(16, sizeMb)) * ONE_MIB,
      driveLetter: driveLetter || null,
      fileSystem: safeFs,
      label: label.trim(),
      quickFormat,
    });
  };

  return (
    <ModalFrame title={`${t.createTitle} — Disk ${disk.number}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-700 dark:text-slate-300 font-medium">{t.sizeLabel}</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              {formatBytes(sizeMb * ONE_MIB, 2)} / {t.maxWord} {formatBytes(maxMb * ONE_MIB, 2)}
            </span>
          </div>
          <input
            type="range"
            min={16}
            max={maxMb}
            value={Math.min(maxMb, Math.max(16, sizeMb))}
            onChange={(e) => setSizeMb(Number(e.target.value))}
            className="w-full accent-emerald-600 dark:accent-emerald-500 cursor-pointer"
          />
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={16}
              max={maxMb}
              value={sizeMb}
              onChange={(e) => setSizeMb(Number(e.target.value) || 16)}
              className={`${inputClass} font-mono`}
            />
            <span className="text-xs text-slate-500 dark:text-slate-400">MB</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
              {t.fsLabel}
            </label>
            <select
              value={fileSystem}
              onChange={(e) => setFileSystem(e.target.value)}
              className={inputClass}
            >
              <option value="NTFS">{t.ntfsRecommended}</option>
              <option value="exFAT">{t.exfatDesc}</option>
              <option value="FAT32" disabled={overFat32Limit}>
                FAT32 {overFat32Limit ? t.fat32Limit : ""}
              </option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
              {t.driveLetterLabel}
            </label>
            <select
              value={driveLetter}
              onChange={(e) => setDriveLetter(e.target.value)}
              className={inputClass}
            >
              <option value="">{t.unassigned}</option>
              {availableLetters.map((l) => (
                <option key={l} value={l}>
                  {l}:
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
            {t.volumeLabel}
          </label>
          <input
            type="text"
            maxLength={fileSystem === "FAT32" ? 11 : 32}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t.volumeLabelPlaceholder}
            className={inputClass}
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={quickFormat}
            onChange={(e) => setQuickFormat(e.target.checked)}
            className="rounded accent-emerald-600"
          />
          <span>{t.quickFormat}</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button onClick={handleSubmit} className={btnSuccess}>
            {t.addToQueue}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function FormatModal({
  disk,
  partition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const overFat32Limit = partition.size > 32 * ONE_GIB;
  const [fileSystem, setFileSystem] = useState(partition.fileSystem || "NTFS");
  const [label, setLabel] = useState(partition.label || "");
  const [quick, setQuick] = useState(true);

  return (
    <ModalFrame
      title={`${t.formatTitle} — ${
        partition.driveLetter ? `${partition.driveLetter}:` : `Part ${partition.partitionNumber}`
      }`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div>
            {t.formatWarnBefore} <strong>{t.formatWarnBold}</strong>{" "}
            {partition.driveLetter ? `${partition.driveLetter}:` : `Part ${partition.partitionNumber}`}{" "}
            ({formatBytes(partition.size, 1)}) {t.formatWarnAfter}
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
            {t.fsLabel}
          </label>
          <select
            value={fileSystem}
            onChange={(e) => setFileSystem(e.target.value)}
            className={inputClass}
          >
            <option value="NTFS">NTFS</option>
            <option value="exFAT">exFAT</option>
            <option value="FAT32" disabled={overFat32Limit}>
              FAT32 {overFat32Limit ? t.fat32Limit : ""}
            </option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
            {t.newLabel}
          </label>
          <input
            type="text"
            maxLength={fileSystem === "FAT32" ? 11 : 32}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className={inputClass}
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={quick}
            onChange={(e) => setQuick(e.target.checked)}
            className="rounded accent-rose-600"
          />
          <span>{t.quickFormat}</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "formatVolume",
                diskNumber: disk.number,
                partitionNumber: partition.partitionNumber,
                driveLetter: partition.driveLetter,
                fileSystem: fileSystem === "FAT32" && overFat32Limit ? "NTFS" : fileSystem,
                label: label.trim(),
                quick,
              })
            }
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
          >
            {t.addFormatOp}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function ChangeLetterModal({
  disks,
  disk,
  partition,
  onClose,
  onConfirm,
}: {
  disks: DiskInfo[];
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const letters = getAvailableDriveLetters(disks, partition.driveLetter);
  const [newLetter, setNewLetter] = useState(partition.driveLetter || letters[0] || "");

  return (
    <ModalFrame title={t.changeLetterTitle} onClose={onClose}>
      <div className="space-y-4">
        <div className="text-xs text-slate-700 dark:text-slate-300">
          {t.currentLetter}{" "}
          <span className="font-mono font-semibold text-sky-700 dark:text-sky-300">
            {partition.driveLetter ? `${partition.driveLetter}:` : t.none}
          </span>
        </div>
        <select
          value={newLetter}
          onChange={(e) => setNewLetter(e.target.value)}
          className={inputClass}
        >
          <option value="">{t.removeLetter}</option>
          {letters.map((l) => (
            <option key={l} value={l}>
              {l}:
            </option>
          ))}
        </select>
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "changeDriveLetter",
                diskNumber: disk.number,
                partitionNumber: partition.partitionNumber,
                oldLetter: partition.driveLetter,
                newLetter: newLetter || null,
              })
            }
            className={btnPrimary}
          >
            {t.addToQueue}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function RenameModal({
  disk,
  partition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const [label, setLabel] = useState(partition.label || "");
  const isFat32 = partition.fileSystem?.toUpperCase() === "FAT32";

  return (
    <ModalFrame title={t.renameTitle} onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-1">
          <label className="text-xs text-slate-700 dark:text-slate-300">{t.newLabel}</label>
          <input
            type="text"
            maxLength={isFat32 ? 11 : 32}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t.renamePlaceholder}
            className={inputClass}
          />
          <p className="text-[11px] text-slate-500">
            {t.maxChars
              .replace("{n}", isFat32 ? "11" : "32")
              .replace("{fs}", partition.fileSystem || "NTFS")}
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "setVolumeLabel",
                diskNumber: disk.number,
                partitionNumber: partition.partitionNumber,
                driveLetter: partition.driveLetter,
                newLabel: label.trim(),
              })
            }
            className={btnPrimary}
          >
            {t.addToQueue}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function InitDiskModal({
  disk,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const [style, setStyle] = useState<"GPT" | "MBR">("GPT");

  return (
    <ModalFrame title={t.initTitle.replace("{n}", String(disk.number))} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-slate-600 dark:text-slate-300">
          <strong className="text-slate-900 dark:text-white">{disk.friendlyName}</strong> (
          {formatBytes(disk.size, 1)}) {t.initDesc}
        </p>

        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => setStyle("GPT")}
            className={`p-3 rounded-xl border text-left transition cursor-pointer ${
              style === "GPT"
                ? "bg-sky-50 border-sky-500 text-slate-900 dark:bg-sky-500/15 dark:border-sky-400 dark:text-white"
                : "bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-600"
            }`}
          >
            <div className="text-sm font-semibold">{t.gptTitle}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{t.gptDesc}</div>
          </button>
          <button
            onClick={() => setStyle("MBR")}
            className={`p-3 rounded-xl border text-left transition cursor-pointer ${
              style === "MBR"
                ? "bg-sky-50 border-sky-500 text-slate-900 dark:bg-sky-500/15 dark:border-sky-400 dark:text-white"
                : "bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-600"
            }`}
          >
            <div className="text-sm font-semibold">{t.mbrTitle}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{t.mbrDesc}</div>
          </button>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "initializeDisk",
                diskNumber: disk.number,
                partitionStyle: style,
              })
            }
            className={btnSuccess}
          >
            {t.addToQueue}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function DiskPropertiesModal({ disk, onClose }: { disk: DiskInfo; onClose: () => void }) {
  const { t } = useAppSettings();
  const rows: [string, string][] = [
    [t.propDiskNum, `Disk ${disk.number}`],
    [t.propName, disk.friendlyName],
    [t.propSerial, disk.serialNumber || "—"],
    [t.propTotalSize, `${formatBytes(disk.size, 2)} (${disk.size.toLocaleString()} bytes)`],
    [t.propAllocated, formatBytes(disk.allocatedSize, 2)],
    [t.propStyle, disk.partitionStyle],
    [t.propBus, disk.busType],
    [t.propMedia, disk.mediaType],
    [t.propStatus, disk.operationalStatus],
    [t.propHealth, disk.healthStatus],
    [t.propSector, `${disk.logicalSectorSize} / ${disk.physicalSectorSize} bytes`],
    [t.propSystem, disk.isSystem || disk.isBoot ? t.yes : t.no],
    [t.propReadonly, disk.isReadonly ? t.yes : t.no],
  ];

  return (
    <ModalFrame title={t.propTitle.replace("{n}", String(disk.number))} onClose={onClose}>
      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {rows.map(([k, v]) => (
          <div
            key={k}
            className="px-3.5 py-2 flex items-center justify-between gap-4 text-xs bg-slate-50/70 dark:bg-slate-950/40"
          >
            <span className="text-slate-500 dark:text-slate-400">{k}</span>
            <span className="font-mono text-slate-900 dark:text-slate-100 text-right truncate">
              {v}
            </span>
          </div>
        ))}
      </div>
      <div className="flex justify-end pt-4">
        <button onClick={onClose} className={btnSecondary}>
          {t.close}
        </button>
      </div>
    </ModalFrame>
  );
}

export function ApplyModal({
  operations,
  isAdmin,
  executing,
  report,
  onElevate,
  onClose,
  onExecute,
}: {
  operations: PendingOperation[];
  isAdmin: boolean;
  executing: boolean;
  report: ExecutionReport | null;
  onElevate: () => void;
  onClose: () => void;
  onExecute: () => void;
}) {
  const { lang, t } = useAppSettings();
  const hasDestructive = operations.some(isDestructiveOp);
  const [checked, setChecked] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [stepProgress, setStepProgress] = useState<
    Record<number, { phase: "running" | "done" | "error"; message?: string | null }>
  >({});

  useEffect(() => {
    if (!executing) {
      if (!report) setStepProgress({});
      return;
    }
    let unlisten: (() => void) | undefined;
    listen<{
      index: number;
      total: number;
      description: string;
      phase: "running" | "done" | "error";
      message?: string | null;
    }>("execution-progress", (event) => {
      const p = event.payload;
      setStepProgress((prev) => ({
        ...prev,
        [p.index]: { phase: p.phase, message: p.message },
      }));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [executing, report]);

  const completedLive = Object.values(stepProgress).filter((s) => s.phase === "done").length;
  const progressPct =
    operations.length > 0 ? Math.min(100, Math.round((completedLive / operations.length) * 100)) : 0;

  const norm = confirmText.trim().toUpperCase();
  const textOk = !hasDestructive || norm === "XAC NHAN" || norm === "CONFIRM";
  const canRun = isAdmin && !executing && checked && textOk;

  return (
    <ModalFrame
      title={
        report
          ? t.applyResultTitle
          : t.applyConfirmTitle.replace("{n}", String(operations.length))
      }
      onClose={executing ? () => {} : onClose}
      wide
    >
      {report ? (
        <div className="space-y-4">
          <div
            className={`rounded-xl p-3.5 border flex items-center gap-3 text-sm ${
              report.success
                ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/35 dark:text-emerald-200"
                : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-200"
            }`}
          >
            {report.success ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>
              {t.applyCompleted
                .replace("{done}", String(report.completed))
                .replace("{total}", String(report.total))}
            </span>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {report.results.map((r) => (
              <div
                key={r.index}
                className="rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 p-3 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    #{r.index + 1}. {r.description}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      r.success
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300"
                    }`}
                  >
                    {r.success ? t.success : t.failed}
                  </span>
                </div>
                <div className="text-slate-600 dark:text-slate-400 font-mono text-[11px] whitespace-pre-wrap break-words">
                  {r.message}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button onClick={onClose} className={btnPrimary}>
              {t.done}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {!isAdmin && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-500/15 dark:border-amber-500/40 p-3.5 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>{t.applyNeedAdmin}</span>
              </div>
              <button
                onClick={onElevate}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-white dark:text-slate-950 font-semibold shrink-0 cursor-pointer"
              >
                {t.runAsAdmin}
              </button>
            </div>
          )}

          {executing && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 dark:border-sky-500/30 dark:bg-sky-950/30 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-sky-900 dark:text-sky-200">
                <span className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t.executing}
                </span>
                <span className="font-mono">
                  {completedLive} / {operations.length} ({progressPct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-sky-200/70 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-sky-600 dark:bg-sky-400 transition-all duration-300"
                  style={{ width: `${Math.max(5, progressPct)}%` }}
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {operations.map((op, i) => {
              const destructive = isDestructiveOp(op);
              const live = stepProgress[i];
              return (
                <div
                  key={i}
                  className={`rounded-xl border px-3 py-2.5 text-xs flex items-center justify-between gap-2 ${
                    live?.phase === "done"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-500/10 dark:border-emerald-500/35 dark:text-emerald-100"
                      : live?.phase === "error"
                      ? "bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-500/15 dark:border-rose-500/40 dark:text-rose-100"
                      : live?.phase === "running"
                      ? "bg-sky-50 border-sky-300 text-sky-900 dark:bg-sky-500/15 dark:border-sky-500/40 dark:text-sky-100"
                      : destructive
                      ? "bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-500/10 dark:border-rose-500/35 dark:text-rose-100"
                      : "bg-slate-50 border-slate-200 text-slate-800 dark:bg-slate-950/60 dark:border-slate-800 dark:text-slate-200"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {live?.phase === "running" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 shrink-0" />
                    ) : live?.phase === "done" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : live?.phase === "error" ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    ) : (
                      <strong className="font-mono text-slate-400">{i + 1}.</strong>
                    )}
                    <span className="truncate">{describeOperation(op, lang)}</span>
                  </span>
                  {destructive && !live && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-500/25 dark:text-rose-300 text-[10px] font-semibold shrink-0">
                      {t.dataLossWarn}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 accent-sky-600"
            />
            <span>{t.backupCheck}</span>
          </label>

          {hasDestructive && (
            <div className="space-y-1.5">
              <label className="text-xs text-rose-700 dark:text-rose-300 font-medium block">
                {t.typeConfirmPrompt}{" "}
                <span className="font-mono bg-rose-100 dark:bg-rose-500/20 px-1.5 py-0.5 rounded">
                  {t.typeConfirmWord}
                </span>{" "}
                {t.typeConfirmSuffix}
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={t.typeConfirmWord}
                className="w-full rounded-lg bg-slate-50 border border-rose-300 text-slate-900 dark:bg-slate-950 dark:border-rose-500/40 px-3 py-2 text-sm font-mono dark:text-white focus:outline-none focus:border-rose-500"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} disabled={executing} className={btnSecondary}>
              {t.cancel}
            </button>
            <button
              onClick={onExecute}
              disabled={!canRun}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-slate-950 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {executing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{executing ? t.executing : t.executeNow}</span>
            </button>
          </div>
        </div>
      )}
    </ModalFrame>
  );
}

export function SplitPartitionModal({
  disks,
  disk,
  partition,
  onClose,
  onConfirmBatch,
}: {
  disks: DiskInfo[];
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirmBatch: (ops: PendingOperation[]) => void;
}) {
  const { t } = useAppSettings();
  const availableLetters = getAvailableDriveLetters(disks);
  const minBytes = Math.min(
    Math.max(16 * ONE_MIB, (partition.usedBytes ?? 0) + 64 * ONE_MIB),
    Math.max(16 * ONE_MIB, partition.size - 16 * ONE_MIB)
  );

  const totalMb = Math.floor(partition.size / ONE_MIB);
  const minKeepMb = Math.max(16, Math.min(totalMb - 16, Math.ceil(minBytes / ONE_MIB)));
  const maxKeepMb = Math.max(minKeepMb, totalMb - 16);

  const [keepMb, setKeepMb] = useState(Math.max(minKeepMb, Math.floor(totalMb * 0.6)));
  const [fileSystem, setFileSystem] = useState("NTFS");
  const [driveLetter, setDriveLetter] = useState(availableLetters[0] || "");
  const [label, setLabel] = useState("New Data");
  const [quickFormat, setQuickFormat] = useState(true);

  const newMb = Math.max(0, totalMb - keepMb);
  const overFat32Limit = newMb * ONE_MIB > 32 * ONE_GIB;
  const canSplit = totalMb - minKeepMb >= 16 && newMb >= 16;

  const handleSubmit = () => {
    const safeKeepBytes = Math.min(maxKeepMb, Math.max(minKeepMb, keepMb)) * ONE_MIB;
    const newSizeBytes = partition.size - safeKeepBytes;
    const safeFs = fileSystem === "FAT32" && newSizeBytes > 32 * ONE_GIB ? "NTFS" : fileSystem;
    onConfirmBatch([
      {
        type: "resizePartition",
        diskNumber: disk.number,
        partitionNumber: partition.partitionNumber,
        targetSizeBytes: safeKeepBytes,
      },
      {
        type: "createPartition",
        diskNumber: disk.number,
        offsetBytes: partition.offset + safeKeepBytes,
        sizeBytes: newSizeBytes,
        driveLetter: driveLetter || null,
        fileSystem: safeFs,
        label: label.trim(),
        quickFormat,
      },
    ]);
  };

  return (
    <ModalFrame
      title={`${t.splitTitle} — ${
        partition.driveLetter ? `${partition.driveLetter}:` : `Part ${partition.partitionNumber}`
      }`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex h-12 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700">
            <div
              className="bg-sky-500 dark:bg-sky-600/80 flex flex-col items-center justify-center px-2 text-white text-[11px] font-semibold transition-all"
              style={{ width: `${Math.max(15, (keepMb / Math.max(1, totalMb)) * 100)}%` }}
            >
              <span>
                {partition.driveLetter ? `${partition.driveLetter}:` : `Part ${partition.partitionNumber}`}
              </span>
              <span className="font-mono text-[10px] opacity-90">
                {formatBytes(keepMb * ONE_MIB, 1)}
              </span>
            </div>
            <div
              className="bg-emerald-500 dark:bg-emerald-600/85 flex flex-col items-center justify-center px-2 text-white text-[11px] font-semibold border-l-2 border-white dark:border-slate-950 transition-all"
              style={{ width: `${Math.max(15, (newMb / Math.max(1, totalMb)) * 100)}%` }}
            >
              <span>{driveLetter ? `${driveLetter}:` : t.splitNewWord}</span>
              <span className="font-mono text-[10px] opacity-90">
                {formatBytes(newMb * ONE_MIB, 1)}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {t.splitAmountLabel}
              </span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                {formatBytes(newMb * ONE_MIB, 2)} ({newMb.toLocaleString()} MB)
              </span>
            </div>
            <input
              type="range"
              min={minKeepMb}
              max={maxKeepMb}
              value={Math.min(maxKeepMb, Math.max(minKeepMb, keepMb))}
              onChange={(e) => setKeepMb(Number(e.target.value))}
              className="w-full accent-emerald-600 dark:accent-emerald-500 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {t.splitKeepMin}: {formatBytes(minKeepMb * ONE_MIB, 1)}
              </span>
              <span>
                {t.splitKeepRemain}: {formatBytes(keepMb * ONE_MIB, 1)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                {t.fsLabel}
              </label>
              <select
                value={fileSystem}
                onChange={(e) => setFileSystem(e.target.value)}
                className={inputClass}
              >
                <option value="NTFS">{t.ntfsRecommended}</option>
                <option value="exFAT">exFAT</option>
                <option value="FAT32" disabled={overFat32Limit}>
                  FAT32 {overFat32Limit ? t.fat32Limit : ""}
                </option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                {t.splitNewLetter}
              </label>
              <select
                value={driveLetter}
                onChange={(e) => setDriveLetter(e.target.value)}
                className={inputClass}
              >
                <option value="">{t.unassigned}</option>
                {availableLetters.map((l) => (
                  <option key={l} value={l}>
                    {l}:
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
              {t.splitNewLabel}
            </label>
            <input
              type="text"
              maxLength={fileSystem === "FAT32" ? 11 : 32}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={inputClass}
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={quickFormat}
              onChange={(e) => setQuickFormat(e.target.checked)}
              className="rounded accent-emerald-600"
            />
            <span>{t.quickFormat}</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className={btnSecondary}>
              {t.cancel}
            </button>
            <button onClick={handleSubmit} disabled={!canSplit} className={btnSuccess}>
              {t.splitConfirmBtn}
            </button>
          </div>
      </div>
    </ModalFrame>
  );
}

export function MergePartitionsModal({
  disk,
  targetPartition,
  sourcePartition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  targetPartition: PartitionInfo;
  sourcePartition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const defaultFolder = `Merged_from_${
    sourcePartition.driveLetter || `PV${sourcePartition.partitionNumber}`
  }`;
  const [folderName, setFolderName] = useState(defaultFolder);

  const srcUsed = sourcePartition.usedBytes ?? 0;
  const tgtFree = targetPartition.freeBytes ?? 0;
  const needed = srcUsed + 64 * ONE_MIB;
  const hasEnoughSpace =
    sourcePartition.usedBytes == null || targetPartition.freeBytes == null || tgtFree >= needed;

  const combinedSize = sourcePartition.offset + sourcePartition.size - targetPartition.offset;

  return (
    <ModalFrame title={t.mergeTitle} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-3">
          <div className="text-center flex-1">
            <div className="text-xs font-bold text-sky-700 dark:text-sky-300">
              {targetPartition.driveLetter}: {targetPartition.label || ""}
            </div>
            <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300">
              {formatBytes(targetPartition.size, 1)}
            </div>
            <div className="text-[10px] text-slate-500">{t.mergeTargetRole}</div>
          </div>
          <ArrowRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="text-center flex-1">
            <div className="text-xs font-bold text-amber-700 dark:text-amber-300">
              {sourcePartition.driveLetter}: {sourcePartition.label || ""}
            </div>
            <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300">
              {formatBytes(sourcePartition.size, 1)}
            </div>
            <div className="text-[10px] text-slate-500">{t.mergeSourceRole}</div>
          </div>
        </div>

        <div className="rounded-xl bg-sky-50 border border-sky-200 dark:bg-sky-500/10 dark:border-sky-500/30 p-3 text-xs text-sky-900 dark:text-sky-100 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <Merge className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            {t.mergeStepsTitle}
          </div>
          <ol className="list-decimal list-inside text-[11px] text-slate-700 dark:text-slate-300 space-y-0.5">
            <li>{t.mergeStep1}</li>
            <li>{t.mergeStep2}</li>
            <li>{t.mergeStep3.replace("{size}", formatBytes(combinedSize, 1))}</li>
          </ol>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">
              {t.mergeSrcUsed} ({sourcePartition.driveLetter}:)
            </div>
            <div className="font-mono font-semibold text-amber-700 dark:text-amber-300">
              {sourcePartition.usedBytes != null ? formatBytes(srcUsed, 2) : t.unknown}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">
              {t.mergeTgtFree} ({targetPartition.driveLetter}:)
            </div>
            <div
              className={`font-mono font-semibold ${
                hasEnoughSpace
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {targetPartition.freeBytes != null ? formatBytes(tgtFree, 2) : t.unknown}
            </div>
          </div>
        </div>

        {!hasEnoughSpace && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{t.mergeNoSpace.replace("{need}", formatBytes(needed, 2))}</span>
          </div>
        )}

        <div className="space-y-1">
          <label className="text-xs text-slate-700 dark:text-slate-300 font-medium">
            {t.mergeFolderLabel.replace("{l}", targetPartition.driveLetter || "")}
          </label>
          <input
            type="text"
            maxLength={48}
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            className={`${inputClass} font-mono`}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "mergePartitions",
                diskNumber: disk.number,
                targetPartitionNumber: targetPartition.partitionNumber,
                sourcePartitionNumber: sourcePartition.partitionNumber,
                mergeFolderName: folderName.trim() || defaultFolder,
              })
            }
            disabled={!hasEnoughSpace}
            className={btnPrimary}
          >
            {t.mergeConfirmBtn}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function AbsorbLeftModal({
  disk,
  partition,
  unallocOffset,
  unallocSize,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  partition: PartitionInfo;
  unallocOffset: number;
  unallocSize: number;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const dl = partition.driveLetter || `Part ${partition.partitionNumber}`;
  const used = partition.usedBytes ?? 0;
  const needed = used + 64 * ONE_MIB;
  const hasEnoughSpace = partition.usedBytes == null || unallocSize >= needed;
  const combinedSize = partition.offset + partition.size - unallocOffset;

  return (
    <ModalFrame title={t.absorbModalTitle.replace("{tgt}", `${dl}:`)} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-3">
          <div className="text-center flex-1">
            <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {t.unallocated}
            </div>
            <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 font-semibold">
              + {formatBytes(unallocSize, 1)}
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="text-center flex-1">
            <div className="text-xs font-bold text-sky-700 dark:text-sky-300">
              {dl}: {partition.label || ""}
            </div>
            <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300">
              {formatBytes(partition.size, 1)} →{" "}
              <strong className="text-emerald-700 dark:text-emerald-300">
                {formatBytes(combinedSize, 1)}
              </strong>
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-sky-50 border border-sky-200 dark:bg-sky-500/10 dark:border-sky-500/30 p-3 text-xs text-sky-900 dark:text-sky-100 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <Merge className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            {t.absorbStepsTitle}
          </div>
          <ol className="list-decimal list-inside text-[11px] text-slate-700 dark:text-slate-300 space-y-0.5">
            <li>
              {t.absorbStep1
                .replace("{size}", formatBytes(unallocSize, 1))
                .replace("{fs}", partition.fileSystem || "NTFS")}
            </li>
            <li>{t.absorbStep2.replaceAll("{tgt}", dl)}</li>
            <li>
              {t.absorbStep3
                .replace("{tgt}", dl)
                .replace("{total}", formatBytes(combinedSize, 1))}
            </li>
            <li>{t.absorbStep4.replace("{tgt}", dl)}</li>
          </ol>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">{t.absorbUnallocAvail}</div>
            <div
              className={`font-mono font-semibold ${
                hasEnoughSpace
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {formatBytes(unallocSize, 2)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-slate-950/60 dark:border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-500">
              {t.absorbPartUsed.replace("{tgt}", dl)}
            </div>
            <div className="font-mono font-semibold text-amber-700 dark:text-amber-300">
              {partition.usedBytes != null ? formatBytes(used, 2) : t.unknown}
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{t.absorbCloseAppsWarn.replace("{tgt}", dl)}</span>
        </div>

        {!hasEnoughSpace && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>
              {t.absorbNotEnough
                .replace("{need}", formatBytes(needed, 2))
                .replace("{tgt}", dl)}
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "absorbLeftUnallocated",
                diskNumber: disk.number,
                partitionNumber: partition.partitionNumber,
                unallocatedOffset: unallocOffset,
                unallocatedSize: unallocSize,
              })
            }
            disabled={!hasEnoughSpace}
            className={btnPrimary}
          >
            {t.absorbConfirmBtn}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function ExtendFromPartitionModal({
  disk,
  donorPartition,
  targetPartition,
  onClose,
  onConfirmBatch,
}: {
  disk: DiskInfo;
  donorPartition: PartitionInfo;
  targetPartition: PartitionInfo;
  onClose: () => void;
  onConfirmBatch: (ops: PendingOperation[]) => void;
}) {
  const { t } = useAppSettings();
  const srcDL = donorPartition.driveLetter || `Part ${donorPartition.partitionNumber}`;
  const tgtDL = targetPartition.driveLetter || `Part ${targetPartition.partitionNumber}`;

  const donorMinBytes = Math.min(
    donorPartition.size,
    Math.max(16 * ONE_MIB, (donorPartition.usedBytes ?? 0) + 64 * ONE_MIB)
  );

  const donorMaxTransferMb = Math.max(0, Math.floor((donorPartition.size - donorMinBytes) / ONE_MIB));
  const isTargetFat32 = targetPartition.fileSystem?.toUpperCase() === "FAT32";
  const fat32HeadroomMb = isTargetFat32
    ? Math.max(0, Math.floor((32 * ONE_GIB - targetPartition.size) / ONE_MIB))
    : donorMaxTransferMb;
  const maxTransferMb = Math.min(donorMaxTransferMb, fat32HeadroomMb);
  const minTransferMb = Math.max(
    16,
    Math.ceil(((targetPartition.usedBytes ?? 0) + 64 * ONE_MIB) / ONE_MIB)
  );
  const canTransfer = maxTransferMb >= minTransferMb;

  const [transferMb, setTransferMb] = useState(
    canTransfer ? Math.min(maxTransferMb, Math.max(minTransferMb, Math.round(maxTransferMb * 0.4))) : minTransferMb
  );

  useEffect(() => {
    if (canTransfer) {
      setTransferMb((prev) =>
        Math.min(maxTransferMb, Math.max(minTransferMb, prev || minTransferMb))
      );
    }
  }, [canTransfer, maxTransferMb, minTransferMb]);

  const transferBytes = Math.min(maxTransferMb, Math.max(minTransferMb, transferMb)) * ONE_MIB;
  const donorAfter = donorPartition.size - transferBytes;
  const targetAfter = targetPartition.size + transferBytes;

  const handleConfirm = () => {
    onConfirmBatch([
      {
        type: "resizePartition",
        diskNumber: disk.number,
        partitionNumber: donorPartition.partitionNumber,
        targetSizeBytes: donorAfter,
      },
      {
        type: "absorbLeftUnallocated",
        diskNumber: disk.number,
        partitionNumber: targetPartition.partitionNumber,
        unallocatedOffset: donorPartition.offset + donorAfter,
        unallocatedSize: transferBytes,
      },
    ]);
  };

  return (
    <ModalFrame
      title={t.extendWizardTitle.replace("{tgt}", tgtDL).replace("{src}", srcDL)}
      onClose={onClose}
    >
      <div className="space-y-4">
          {!canTransfer ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                {t.extendWizardCannot
                  .replace("{src}", srcDL)
                  .replace("{tgt}", tgtDL)
                  .replace("{need}", formatBytes(minTransferMb * ONE_MIB, 2))}
              </span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-3 space-y-1">
                  <div className="font-bold text-sky-700 dark:text-sky-300">
                    {srcDL}: {donorPartition.label || ""}
                  </div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    {t.extendWizardBefore}: {formatBytes(donorPartition.size, 1)}
                  </div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white">
                    {t.extendWizardAfter}: {formatBytes(donorAfter, 1)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {t.remainingFreeLabel}:{" "}
                    {formatBytes(Math.max(0, donorAfter - (donorPartition.usedBytes ?? 0)), 1)}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800 p-3 space-y-1">
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {tgtDL}: {targetPartition.label || ""}
                  </div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    {t.extendWizardBefore}: {formatBytes(targetPartition.size, 1)}
                  </div>
                  <div className="font-mono font-semibold text-emerald-800 dark:text-emerald-200">
                    {t.extendWizardAfter}: {formatBytes(targetAfter, 1)}
                  </div>
                  <div className="font-mono text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    {t.remainingFreeLabel}:{" "}
                    {formatBytes(Math.max(0, targetAfter - (targetPartition.usedBytes ?? 0)), 1)}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300 font-medium">
                    {t.extendWizardTransferLabel.replace("{src}", srcDL).replace("{tgt}", tgtDL)}
                  </span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    +{formatBytes(transferBytes, 1)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[50, 100, 150, 200]
                    .filter((gb) => gb * 1024 >= minTransferMb && gb * 1024 <= maxTransferMb)
                    .map((gb) => (
                      <button
                        key={gb}
                        type="button"
                        onClick={() => setTransferMb(gb * 1024)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                          Math.abs(transferMb - gb * 1024) <= 64
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-white hover:bg-emerald-50 border-slate-300 text-slate-700 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200"
                        }`}
                      >
                        +{gb} GB
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={() => setTransferMb(maxTransferMb)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      transferMb === maxTransferMb
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-white hover:bg-emerald-50 border-slate-300 text-slate-700 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {t.presetMax} (+{formatBytes(maxTransferMb * ONE_MIB, 1)})
                  </button>
                </div>
                <input
                  type="range"
                  min={minTransferMb}
                  max={maxTransferMb}
                  value={Math.min(maxTransferMb, Math.max(minTransferMb, transferMb))}
                  onChange={(e) => setTransferMb(Number(e.target.value))}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.5"
                    min={(minTransferMb / 1024).toFixed(1)}
                    max={(maxTransferMb / 1024).toFixed(1)}
                    value={(Math.min(maxTransferMb, Math.max(minTransferMb, transferMb)) / 1024).toFixed(1)}
                    onChange={(e) => {
                      const gb = parseFloat(e.target.value);
                      if (!isNaN(gb) && gb > 0) setTransferMb(Math.round(gb * 1024));
                    }}
                    className={`${inputClass} font-mono`}
                  />
                  <span className="text-xs font-semibold text-slate-500 shrink-0">GB</span>
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {t.extendWizardNote.replaceAll("{src}", srcDL).replaceAll("{tgt}", tgtDL)}
                </span>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className={btnSecondary}>
              {t.cancel}
            </button>
            <button onClick={handleConfirm} disabled={!canTransfer} className={btnSuccess}>
              {t.extendWizardBtn}
            </button>
          </div>
      </div>
    </ModalFrame>
  );
}

export function WipePartitionModal({
  disk,
  partition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  partition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const [passes, setPasses] = useState<1 | 2>(1);
  const targetName = partition.driveLetter
    ? `${partition.driveLetter}:`
    : `Part ${partition.partitionNumber}`;

  return (
    <ModalFrame title={t.wipeTitle.replace("{target}", targetName)} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{t.wipeWarn}</span>
        </div>

        <div className="space-y-2">
          <button
            onClick={() => setPasses(1)}
            className={`w-full p-3 rounded-xl border text-left transition cursor-pointer ${
              passes === 1
                ? "bg-rose-50 border-rose-400 dark:bg-rose-500/15 dark:border-rose-500/60"
                : "bg-slate-50 border-slate-200 dark:bg-slate-950/60 dark:border-slate-800"
            }`}
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              {t.wipeMode1Title}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {t.wipeMode1Desc}
            </div>
          </button>

          <button
            onClick={() => setPasses(2)}
            className={`w-full p-3 rounded-xl border text-left transition cursor-pointer ${
              passes === 2
                ? "bg-rose-50 border-rose-400 dark:bg-rose-500/15 dark:border-rose-500/60"
                : "bg-slate-50 border-slate-200 dark:bg-slate-950/60 dark:border-slate-800"
            }`}
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              {t.wipeMode2Title}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {t.wipeMode2Desc}
            </div>
          </button>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className={btnSecondary}>
            {t.cancel}
          </button>
          <button
            onClick={() =>
              onConfirm({
                type: "wipePartition",
                diskNumber: disk.number,
                partitionNumber: partition.partitionNumber,
                driveLetter: partition.driveLetter,
                passes,
              })
            }
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
          >
            {t.wipeConfirmBtn}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function ExtendFromRightModal({
  disk,
  targetPartition,
  donorPartition,
  onClose,
  onConfirm,
}: {
  disk: DiskInfo;
  targetPartition: PartitionInfo;
  donorPartition: PartitionInfo;
  onClose: () => void;
  onConfirm: (op: PendingOperation) => void;
}) {
  const { t } = useAppSettings();
  const srcDL = donorPartition.driveLetter || `Part ${donorPartition.partitionNumber}`;
  const tgtDL = targetPartition.driveLetter || `Part ${targetPartition.partitionNumber}`;

  const donorMinBytes = Math.min(
    donorPartition.size,
    Math.max(16 * ONE_MIB, (donorPartition.usedBytes ?? 0) + 64 * ONE_MIB)
  );

  const donorUsed = donorPartition.usedBytes ?? 0;
  const targetUsed = targetPartition.usedBytes ?? 0;
  const minTransferMb = Math.max(
    16,
    Math.ceil(Math.max(donorMinBytes, donorUsed + 64 * ONE_MIB) / ONE_MIB)
  );
  const donorMaxMb = Math.max(
    0,
    Math.floor((donorPartition.size - (donorUsed + 64 * ONE_MIB)) / ONE_MIB)
  );
  const isTargetFat32 = targetPartition.fileSystem?.toUpperCase() === "FAT32";
  const fat32HeadroomMb = isTargetFat32
    ? Math.max(0, Math.floor((32 * ONE_GIB - targetPartition.size) / ONE_MIB))
    : donorMaxMb;
  const maxTransferMb = Math.min(donorMaxMb, fat32HeadroomMb);
  const canTransfer = maxTransferMb >= minTransferMb;

  const [transferMb, setTransferMb] = useState(
    canTransfer ? Math.min(maxTransferMb, Math.max(minTransferMb, 100 * 1024)) : minTransferMb
  );

  useEffect(() => {
    if (canTransfer) {
      setTransferMb((prev) =>
        Math.min(maxTransferMb, Math.max(minTransferMb, prev || minTransferMb))
      );
    }
  }, [canTransfer, maxTransferMb, minTransferMb]);

  const clampedMb = Math.min(maxTransferMb, Math.max(minTransferMb, transferMb));
  const transferBytes = clampedMb * ONE_MIB;
  const targetAfter = targetPartition.size + transferBytes;
  const targetFreeAfter = Math.max(0, targetAfter - targetUsed);
  const donorAfter = Math.max(0, donorPartition.size - transferBytes);
  const donorFreeAfter = Math.max(0, donorAfter - donorUsed);

  const presetsGb = [50, 100, 150, 200].filter(
    (gb) => gb * 1024 >= minTransferMb && gb * 1024 <= maxTransferMb
  );

  return (
    <ModalFrame
      title={t.extendWizardTitle.replace("{tgt}", tgtDL).replace("{src}", srcDL)}
      onClose={onClose}
    >
      <div className="space-y-4">
          {!canTransfer ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:border-rose-500/35 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                {t.extendRightCannot
                  .replace("{src}", srcDL)
                  .replace("{tgt}", tgtDL)
                  .replace("{need}", formatBytes(minTransferMb * ONE_MIB, 1))}
              </span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800 p-3 space-y-1">
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {tgtDL}: {targetPartition.label || ""}
                  </div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    {t.extendWizardBefore}: {formatBytes(targetPartition.size, 1)}
                  </div>
                  <div className="font-mono font-semibold text-emerald-800 dark:text-emerald-200">
                    {t.extendWizardAfter}: {formatBytes(targetAfter, 1)}
                  </div>
                  <div className="font-mono text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    {t.remainingFreeLabel}: {formatBytes(targetFreeAfter, 1)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 dark:bg-slate-950/70 dark:border-slate-800 p-3 space-y-1">
                  <div className="font-bold text-sky-700 dark:text-sky-300">
                    {srcDL}: {donorPartition.label || ""}
                  </div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    {t.extendWizardBefore}: {formatBytes(donorPartition.size, 1)}
                  </div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white">
                    {t.extendWizardAfter}: {formatBytes(donorAfter, 1)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {t.remainingFreeLabel}: {formatBytes(donorFreeAfter, 1)}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300 font-medium">
                    {t.extendWizardTransferLabel.replace("{src}", srcDL).replace("{tgt}", tgtDL)}
                  </span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    +{formatBytes(transferBytes, 1)}
                  </span>
                </div>

                {/* Quick preset chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {presetsGb.map((gb) => (
                    <button
                      key={gb}
                      type="button"
                      onClick={() => setTransferMb(gb * 1024)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                        Math.abs(clampedMb - gb * 1024) <= 64
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white hover:bg-emerald-50 border-slate-300 text-slate-700 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200"
                      }`}
                    >
                      +{gb} GB
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTransferMb(maxTransferMb)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      clampedMb === maxTransferMb
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-white hover:bg-emerald-50 border-slate-300 text-slate-700 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {t.presetMax} (+{formatBytes(maxTransferMb * ONE_MIB, 1)})
                  </button>
                </div>

                <input
                  type="range"
                  min={minTransferMb}
                  max={maxTransferMb}
                  value={clampedMb}
                  onChange={(e) => setTransferMb(Number(e.target.value))}
                  className="w-full accent-emerald-600 cursor-pointer"
                />

                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.5"
                    min={(minTransferMb / 1024).toFixed(1)}
                    max={(maxTransferMb / 1024).toFixed(1)}
                    value={(clampedMb / 1024).toFixed(1)}
                    onChange={(e) => {
                      const gb = parseFloat(e.target.value);
                      if (!isNaN(gb) && gb > 0) setTransferMb(Math.round(gb * 1024));
                    }}
                    className={`${inputClass} font-mono`}
                  />
                  <span className="text-xs font-semibold text-slate-500 shrink-0">GB</span>
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {t.extendRightNote.replaceAll("{src}", srcDL).replaceAll("{tgt}", tgtDL)}
                </span>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className={btnSecondary}>
              {t.cancel}
            </button>
            <button
              onClick={() =>
                onConfirm({
                  type: "extendFromRightPartition",
                  diskNumber: disk.number,
                  targetPartitionNumber: targetPartition.partitionNumber,
                  donorPartitionNumber: donorPartition.partitionNumber,
                  transferBytes,
                })
              }
              disabled={!canTransfer}
              className={btnSuccess}
            >
              {t.extendWizardBtn}
            </button>
          </div>
      </div>
    </ModalFrame>
  );
}
