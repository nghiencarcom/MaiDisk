import type { Lang } from "../i18n";
import type { DiskInfo, PartitionRole, PendingOperation } from "../types";

export const ONE_MIB = 1024 * 1024;
export const ONE_GIB = 1024 * 1024 * 1024;

export function formatBytes(bytes: number | null | undefined, decimals = 2): string {
  if (bytes == null || isNaN(bytes) || bytes <= 0) return "0 MB";
  const tb = bytes / 1024 ** 4;
  if (tb >= 1) return `${tb.toFixed(decimals)} TB`;
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(gb >= 100 ? 1 : decimals)} GB`;
  const mb = bytes / 1024 ** 2;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
}

export function getRoleMeta(
  role: PartitionRole,
  lang: Lang = "vi"
): {
  label: string;
  colorClass: string;
  borderClass: string;
  fillClass: string;
  badgeClass: string;
  textClass: string;
  subTextClass: string;
} {
  const isEn = lang === "en";
  switch (role) {
    case "system":
      return {
        label: isEn ? "System / Boot" : "Hệ thống / Boot",
        colorClass: "bg-sky-50 dark:bg-sky-950/90",
        borderClass: "border-sky-400/80 dark:border-sky-500/70",
        fillClass: "bg-sky-500/20 dark:bg-sky-500/45",
        badgeClass:
          "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30",
        textClass: "text-sky-950 dark:text-white",
        subTextClass: "text-sky-700 dark:text-slate-200/80",
      };
    case "efi":
      return {
        label: "EFI System",
        colorClass: "bg-amber-50 dark:bg-amber-950/80",
        borderClass: "border-amber-400/80 dark:border-amber-500/70",
        fillClass: "bg-amber-400/25 dark:bg-amber-500/40",
        badgeClass:
          "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30",
        textClass: "text-amber-950 dark:text-white",
        subTextClass: "text-amber-800/80 dark:text-slate-200/80",
      };
    case "msr":
      return {
        label: "MSR (Reserved)",
        colorClass: "bg-slate-100 dark:bg-slate-800",
        borderClass: "border-slate-300 dark:border-slate-500/60",
        fillClass: "bg-slate-300/35 dark:bg-slate-500/35",
        badgeClass:
          "bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600",
        textClass: "text-slate-900 dark:text-white",
        subTextClass: "text-slate-600 dark:text-slate-200/80",
      };
    case "recovery":
      return {
        label: "Recovery",
        colorClass: "bg-violet-50 dark:bg-violet-950/85",
        borderClass: "border-violet-400/80 dark:border-violet-500/70",
        fillClass: "bg-violet-400/20 dark:bg-violet-500/40",
        badgeClass:
          "bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-500/20 dark:text-violet-300 dark:border-violet-500/30",
        textClass: "text-violet-950 dark:text-white",
        subTextClass: "text-violet-700 dark:text-slate-200/80",
      };
    case "data":
      return {
        label: isEn ? "Data" : "Dữ liệu",
        colorClass: "bg-emerald-50 dark:bg-emerald-950/85",
        borderClass: "border-emerald-400/80 dark:border-emerald-500/70",
        fillClass: "bg-emerald-500/20 dark:bg-emerald-500/40",
        badgeClass:
          "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30",
        textClass: "text-emerald-950 dark:text-white",
        subTextClass: "text-emerald-700 dark:text-slate-200/80",
      };
    case "unallocated":
      return {
        label: isEn ? "Unallocated" : "Chưa phân bổ",
        colorClass: "unallocated-pattern",
        borderClass: "border-slate-300 border-dashed dark:border-slate-600/80",
        fillClass: "bg-transparent",
        badgeClass:
          "bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600",
        textClass: "text-slate-700 dark:text-slate-200",
        subTextClass: "text-slate-500 dark:text-slate-400",
      };
  }
}

export function isDestructiveOp(op: PendingOperation): boolean {
  return (
    op.type === "deletePartition" ||
    op.type === "formatVolume" ||
    op.type === "initializeDisk" ||
    op.type === "convertDiskStyle" ||
    op.type === "mergePartitions" ||
    op.type === "absorbLeftUnallocated" ||
    op.type === "wipePartition" ||
    op.type === "extendFromRightPartition"
  );
}

export function describeOperation(op: PendingOperation, lang: Lang = "vi"): string {
  const en = lang === "en";
  switch (op.type) {
    case "resizePartition":
      return en
        ? `Resize Disk ${op.diskNumber} • Part ${op.partitionNumber} → ${formatBytes(op.targetSizeBytes)}`
        : `Thay đổi kích thước Disk ${op.diskNumber} • PV ${op.partitionNumber} → ${formatBytes(op.targetSizeBytes)}`;
    case "createPartition": {
      const letter = op.driveLetter
        ? `${op.driveLetter}:`
        : en
        ? "No letter"
        : "Không gán ký tự";
      const lbl = op.label ? ` "${op.label}"` : "";
      return en
        ? `Create partition on Disk ${op.diskNumber} (${formatBytes(op.sizeBytes)}, ${op.fileSystem}, ${letter}${lbl})`
        : `Tạo phân vùng mới Disk ${op.diskNumber} (${formatBytes(op.sizeBytes)}, ${op.fileSystem}, ${letter}${lbl})`;
    }
    case "deletePartition":
      return en
        ? `Delete partition Disk ${op.diskNumber} • Part ${op.partitionNumber}`
        : `Xóa phân vùng Disk ${op.diskNumber} • PV ${op.partitionNumber}`;
    case "formatVolume": {
      const target = op.driveLetter ? `${op.driveLetter}:` : `Part ${op.partitionNumber}`;
      const mode = op.quick ? (en ? "Quick format" : "Định dạng nhanh") : en ? "Full format" : "Định dạng đầy đủ";
      const lbl = op.label ? `, "${op.label}"` : "";
      return `${mode} Disk ${op.diskNumber} (${target} → ${op.fileSystem}${lbl})`;
    }
    case "changeDriveLetter": {
      const from = op.oldLetter ? `${op.oldLetter}:` : en ? "(none)" : "(trống)";
      const to = op.newLetter ? `${op.newLetter}:` : en ? "(remove)" : "(gỡ bỏ)";
      return en
        ? `Change letter Disk ${op.diskNumber} • Part ${op.partitionNumber}: ${from} → ${to}`
        : `Đổi ký tự Disk ${op.diskNumber} • PV ${op.partitionNumber}: ${from} → ${to}`;
    }
    case "setVolumeLabel": {
      const target = op.driveLetter ? `${op.driveLetter}:` : `Part ${op.partitionNumber}`;
      return en
        ? `Rename Disk ${op.diskNumber} (${target}) → "${op.newLabel}"`
        : `Đổi nhãn Disk ${op.diskNumber} (${target}) → "${op.newLabel}"`;
    }
    case "initializeDisk":
      return en
        ? `Initialize Disk ${op.diskNumber} as ${op.partitionStyle}`
        : `Khởi tạo Disk ${op.diskNumber} theo chuẩn ${op.partitionStyle}`;
    case "convertDiskStyle":
      return en
        ? `Convert partition table Disk ${op.diskNumber} → ${op.targetStyle}`
        : `Chuyển đổi bảng phân vùng Disk ${op.diskNumber} → ${op.targetStyle}`;
    case "setDiskOffline":
      return en
        ? `Set Disk ${op.diskNumber} ${op.offline ? "Offline" : "Online"}`
        : `Chuyển Disk ${op.diskNumber} sang ${op.offline ? "Offline" : "Online"}`;
    case "setDiskReadOnly":
      return en
        ? `${op.readOnly ? "Enable" : "Disable"} read-only on Disk ${op.diskNumber}`
        : `${op.readOnly ? "Bật" : "Tắt"} chế độ chỉ đọc cho Disk ${op.diskNumber}`;
    case "mergePartitions":
      return en
        ? `Safe merge Disk ${op.diskNumber}: Part ${op.sourcePartitionNumber} → Part ${op.targetPartitionNumber} ("${op.mergeFolderName}")`
        : `Gộp an toàn Disk ${op.diskNumber}: PV ${op.sourcePartitionNumber} → PV ${op.targetPartitionNumber} (thư mục "${op.mergeFolderName}")`;
    case "setPartitionHidden": {
      const target = op.driveLetter ? `${op.driveLetter}:` : `Part ${op.partitionNumber}`;
      return en
        ? `${op.hidden ? "Hide" : "Unhide"} partition Disk ${op.diskNumber} (${target})`
        : `${op.hidden ? "Ẩn" : "Hiện lại"} phân vùng Disk ${op.diskNumber} (${target})`;
    }
    case "absorbLeftUnallocated":
      return en
        ? `Absorb left unallocated (${formatBytes(op.unallocatedSize, 1)}) into Disk ${op.diskNumber} • Part ${op.partitionNumber}`
        : `Gộp vùng trống bên trái (${formatBytes(op.unallocatedSize, 1)}) vào Disk ${op.diskNumber} • PV ${op.partitionNumber}`;
    case "convertFat32ToNtfs": {
      const target = op.driveLetter ? `${op.driveLetter}:` : `Part ${op.partitionNumber}`;
      return en
        ? `Convert FAT32 → NTFS (keep data) Disk ${op.diskNumber} (${target})`
        : `Chuyển FAT32 → NTFS (giữ dữ liệu) Disk ${op.diskNumber} (${target})`;
    }
    case "wipePartition": {
      const target = op.driveLetter ? `${op.driveLetter}:` : `Part ${op.partitionNumber}`;
      const mode = op.passes >= 2 ? "DoD 3-pass" : "Zero-Fill 1-pass";
      return en
        ? `Secure wipe (${mode}) Disk ${op.diskNumber} (${target})`
        : `Xóa sạch an toàn (${mode}) Disk ${op.diskNumber} (${target})`;
    }
    case "extendFromRightPartition":
      return en
        ? `Move ${formatBytes(op.transferBytes, 1)} from Disk ${op.diskNumber} • Part ${op.donorPartitionNumber} → Part ${op.targetPartitionNumber}`
        : `Chuyển ${formatBytes(op.transferBytes, 1)} từ Disk ${op.diskNumber} • PV ${op.donorPartitionNumber} → PV ${op.targetPartitionNumber}`;
  }
}

export function getAvailableDriveLetters(disks: DiskInfo[], currentLetter?: string | null): string[] {
  const used = new Set<string>();
  for (const d of disks) {
    for (const seg of d.segments) {
      if (seg.kind === "partition" && seg.driveLetter) {
        const l = seg.driveLetter.replace(":", "").toUpperCase();
        if (!currentLetter || l !== currentLetter.replace(":", "").toUpperCase()) {
          used.add(l);
        }
      }
    }
  }
  const letters: string[] = [];
  for (let code = 67; code <= 90; code++) {
    const ch = String.fromCharCode(code);
    if (!used.has(ch)) letters.push(ch);
  }
  return letters;
}

export function getTotalUnallocated(disk: DiskInfo): number {
  return disk.segments
    .filter((s) => s.kind === "unallocated")
    .reduce((acc, s) => acc + s.size, 0);
}
