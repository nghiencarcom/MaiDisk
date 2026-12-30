use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum PartitionStyle {
    Gpt,
    Mbr,
    Raw,
    Unknown,
}

impl PartitionStyle {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_uppercase().as_str() {
            "GPT" | "2" => Self::Gpt,
            "MBR" | "1" => Self::Mbr,
            "RAW" | "0" => Self::Raw,
            _ => Self::Unknown,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Gpt => "GPT",
            Self::Mbr => "MBR",
            Self::Raw => "RAW",
            Self::Unknown => "UNKNOWN",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PartitionRole {
    Efi,
    Msr,
    Recovery,
    System,
    Data,
    Unallocated,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartitionInfo {
    pub disk_number: u32,
    pub partition_number: u32,
    pub drive_letter: Option<String>,
    pub label: Option<String>,
    pub file_system: Option<String>,
    pub offset: u64,
    pub size: u64,
    pub used_bytes: Option<u64>,
    pub free_bytes: Option<u64>,
    pub gpt_type: Option<String>,
    pub mbr_type: Option<u32>,
    pub role: PartitionRole,
    pub is_system: bool,
    pub is_boot: bool,
    pub is_active: bool,
    pub is_hidden: bool,
    pub is_readonly: bool,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DiskSegment {
    Partition(PartitionInfo),
    #[serde(rename_all = "camelCase")]
    Unallocated {
        disk_number: u32,
        offset: u64,
        size: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub number: u32,
    pub friendly_name: String,
    pub serial_number: String,
    pub size: u64,
    pub allocated_size: u64,
    pub partition_style: PartitionStyle,
    pub bus_type: String,
    pub media_type: String,
    pub health_status: String,
    pub operational_status: String,
    pub is_system: bool,
    pub is_boot: bool,
    pub is_offline: bool,
    pub is_readonly: bool,
    pub logical_sector_size: u32,
    pub physical_sector_size: u32,
    pub segments: Vec<DiskSegment>,
}

impl DiskInfo {
    pub fn partitions(&self) -> Vec<&PartitionInfo> {
        self.segments
            .iter()
            .filter_map(|s| match s {
                DiskSegment::Partition(p) => Some(p),
                DiskSegment::Unallocated { .. } => None,
            })
            .collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportedSizeInfo {
    pub size_min: u64,
    pub size_max: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PendingOperation {
    #[serde(rename_all = "camelCase")]
    ResizePartition {
        disk_number: u32,
        partition_number: u32,
        target_size_bytes: u64,
    },
    #[serde(rename_all = "camelCase")]
    CreatePartition {
        disk_number: u32,
        offset_bytes: u64,
        size_bytes: u64,
        drive_letter: Option<String>,
        file_system: String,
        label: String,
        quick_format: bool,
    },
    #[serde(rename_all = "camelCase")]
    DeletePartition {
        disk_number: u32,
        partition_number: u32,
    },
    #[serde(rename_all = "camelCase")]
    FormatVolume {
        disk_number: u32,
        partition_number: u32,
        drive_letter: Option<String>,
        file_system: String,
        label: String,
        quick: bool,
    },
    #[serde(rename_all = "camelCase")]
    ChangeDriveLetter {
        disk_number: u32,
        partition_number: u32,
        old_letter: Option<String>,
        new_letter: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetVolumeLabel {
        disk_number: u32,
        partition_number: u32,
        drive_letter: Option<String>,
        new_label: String,
    },
    #[serde(rename_all = "camelCase")]
    InitializeDisk {
        disk_number: u32,
        partition_style: String,
    },
    #[serde(rename_all = "camelCase")]
    ConvertDiskStyle {
        disk_number: u32,
        target_style: String,
    },
    #[serde(rename_all = "camelCase")]
    SetDiskOffline {
        disk_number: u32,
        offline: bool,
    },
    #[serde(rename_all = "camelCase")]
    SetDiskReadOnly {
        disk_number: u32,
        read_only: bool,
    },
    #[serde(rename_all = "camelCase")]
    MergePartitions {
        disk_number: u32,
        target_partition_number: u32,
        source_partition_number: u32,
        merge_folder_name: String,
    },
    #[serde(rename_all = "camelCase")]
    SetPartitionHidden {
        disk_number: u32,
        partition_number: u32,
        hidden: bool,
        drive_letter: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    AbsorbLeftUnallocated {
        disk_number: u32,
        partition_number: u32,
        unallocated_offset: u64,
        unallocated_size: u64,
    },
    #[serde(rename_all = "camelCase")]
    ConvertFat32ToNtfs {
        disk_number: u32,
        partition_number: u32,
        drive_letter: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    WipePartition {
        disk_number: u32,
        partition_number: u32,
        drive_letter: Option<String>,
        passes: u8,
    },
    #[serde(rename_all = "camelCase")]
    ExtendFromRightPartition {
        disk_number: u32,
        target_partition_number: u32,
        donor_partition_number: u32,
        transfer_bytes: u64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationResult {
    pub index: usize,
    pub description: String,
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionReport {
    pub success: bool,
    pub total: usize,
    pub completed: usize,
    pub results: Vec<OperationResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionProgress {
    pub index: usize,
    pub total: usize,
    pub description: String,
    pub phase: String, // "running" | "done" | "error"
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeCheckResult {
    pub drive_letter: String,
    pub status: String,
    pub repaired: bool,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub timestamp: String,
    pub operation: String,
    pub description: String,
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub is_admin: bool,
    pub os_version: String,
    pub log_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskHealthMetrics {
    pub disk_number: u32,
    pub friendly_name: String,
    pub media_type: String,
    pub bus_type: String,
    pub health_status: String,
    pub temperature_c: Option<i32>,
    pub temperature_max_c: Option<i32>,
    pub wear_percent: Option<u32>,
    pub power_on_hours: Option<u64>,
    pub read_errors_total: Option<u64>,
    pub write_errors_total: Option<u64>,
    pub read_latency_max_ms: Option<u64>,
    pub write_latency_max_ms: Option<u64>,
    pub flush_latency_max_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderItem {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFileItem {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceAnalysisResult {
    pub root_path: String,
    pub total_bytes: u64,
    pub total_files: u64,
    pub total_dirs: u64,
    pub elapsed_ms: u64,
    pub items: Vec<FolderItem>,
    pub largest_files: Vec<LargeFileItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkResult {
    pub drive_letter: String,
    pub test_size_mb: u64,
    pub seq_write_mbps: f64,
    pub seq_read_mbps: f64,
    pub rand4k_write_mbps: f64,
    pub rand4k_write_iops: f64,
    pub rand4k_read_mbps: f64,
    pub rand4k_read_iops: f64,
    pub elapsed_ms: u64,
}
