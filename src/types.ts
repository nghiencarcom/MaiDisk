export type PartitionStyle = "GPT" | "MBR" | "RAW" | "UNKNOWN";

export type PartitionRole =
  | "efi"
  | "msr"
  | "recovery"
  | "system"
  | "data"
  | "unallocated";

export interface PartitionInfo {
  kind?: "partition";
  diskNumber: number;
  partitionNumber: number;
  driveLetter: string | null;
  label: string | null;
  fileSystem: string | null;
  offset: number;
  size: number;
  usedBytes: number | null;
  freeBytes: number | null;
  gptType: string | null;
  mbrType: number | null;
  role: PartitionRole;
  isSystem: boolean;
  isBoot: boolean;
  isActive: boolean;
  isHidden: boolean;
  isReadonly: boolean;
  isProtected: boolean;
}

export interface UnallocatedSegment {
  kind: "unallocated";
  diskNumber: number;
  offset: number;
  size: number;
}

export type DiskSegment = (PartitionInfo & { kind: "partition" }) | UnallocatedSegment;

export interface DiskInfo {
  number: number;
  friendlyName: string;
  serialNumber: string;
  size: number;
  allocatedSize: number;
  partitionStyle: PartitionStyle;
  busType: string;
  mediaType: string;
  healthStatus: string;
  operationalStatus: string;
  isSystem: boolean;
  isBoot: boolean;
  isOffline: boolean;
  isReadonly: boolean;
  logicalSectorSize: number;
  physicalSectorSize: number;
  segments: DiskSegment[];
}

export interface SupportedSizeInfo {
  sizeMin: number;
  sizeMax: number;
}

export type PendingOperation =
  | {
      type: "resizePartition";
      diskNumber: number;
      partitionNumber: number;
      targetSizeBytes: number;
    }
  | {
      type: "createPartition";
      diskNumber: number;
      offsetBytes: number;
      sizeBytes: number;
      driveLetter: string | null;
      fileSystem: string;
      label: string;
      quickFormat: boolean;
    }
  | {
      type: "deletePartition";
      diskNumber: number;
      partitionNumber: number;
    }
  | {
      type: "formatVolume";
      diskNumber: number;
      partitionNumber: number;
      driveLetter: string | null;
      fileSystem: string;
      label: string;
      quick: boolean;
    }
  | {
      type: "changeDriveLetter";
      diskNumber: number;
      partitionNumber: number;
      oldLetter: string | null;
      newLetter: string | null;
    }
  | {
      type: "setVolumeLabel";
      diskNumber: number;
      partitionNumber: number;
      driveLetter: string | null;
      newLabel: string;
    }
  | {
      type: "initializeDisk";
      diskNumber: number;
      partitionStyle: string;
    }
  | {
      type: "convertDiskStyle";
      diskNumber: number;
      targetStyle: string;
    }
  | {
      type: "setDiskOffline";
      diskNumber: number;
      offline: boolean;
    }
  | {
      type: "setDiskReadOnly";
      diskNumber: number;
      readOnly: boolean;
    }
  | {
      type: "mergePartitions";
      diskNumber: number;
      targetPartitionNumber: number;
      sourcePartitionNumber: number;
      mergeFolderName: string;
    }
  | {
      type: "setPartitionHidden";
      diskNumber: number;
      partitionNumber: number;
      hidden: boolean;
      driveLetter: string | null;
    }
  | {
      type: "absorbLeftUnallocated";
      diskNumber: number;
      partitionNumber: number;
      unallocatedOffset: number;
      unallocatedSize: number;
    }
  | {
      type: "convertFat32ToNtfs";
      diskNumber: number;
      partitionNumber: number;
      driveLetter: string | null;
    }
  | {
      type: "wipePartition";
      diskNumber: number;
      partitionNumber: number;
      driveLetter: string | null;
      passes: number;
    }
  | {
      type: "extendFromRightPartition";
      diskNumber: number;
      targetPartitionNumber: number;
      donorPartitionNumber: number;
      transferBytes: number;
    };

export interface OperationResult {
  index: number;
  description: string;
  success: boolean;
  message: string;
}

export interface ExecutionReport {
  success: boolean;
  total: number;
  completed: number;
  results: OperationResult[];
}

export interface VolumeCheckResult {
  driveLetter: string;
  status: string;
  repaired: boolean;
  output: string;
}

export interface AuditLogEntry {
  timestamp: string;
  operation: string;
  description: string;
  success: boolean;
  message: string;
}

export interface SystemStatus {
  isAdmin: boolean;
  osVersion: string;
  logPath: string;
}

export interface DiskHealthMetrics {
  diskNumber: number;
  friendlyName: string;
  mediaType: string;
  busType: string;
  healthStatus: string;
  temperatureC: number | null;
  temperatureMaxC: number | null;
  wearPercent: number | null;
  powerOnHours: number | null;
  readErrorsTotal: number | null;
  writeErrorsTotal: number | null;
  readLatencyMaxMs: number | null;
  writeLatencyMaxMs: number | null;
  flushLatencyMaxMs: number | null;
}

export interface FolderItem {
  name: string;
  path: string;
  sizeBytes: number;
  fileCount: number;
  dirCount: number;
  isDir: boolean;
}

export interface LargeFileItem {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface SpaceAnalysisResult {
  rootPath: string;
  totalBytes: number;
  totalFiles: number;
  totalDirs: number;
  elapsedMs: number;
  items: FolderItem[];
  largestFiles: LargeFileItem[];
}

export interface BenchmarkResult {
  driveLetter: string;
  testSizeMb: number;
  seqWriteMbps: number;
  seqReadMbps: number;
  rand4kWriteMbps: number;
  rand4kWriteIops: number;
  rand4kReadMbps: number;
  rand4kReadIops: number;
  elapsedMs: number;
}

export type AppView = "partitions" | "analyzer" | "benchmark" | "health" | "vhdx" | "logs";

export type SelectedTarget =
  | { type: "partition"; diskNumber: number; partitionNumber: number }
  | { type: "unallocated"; diskNumber: number; offset: number; size: number }
  | null;
