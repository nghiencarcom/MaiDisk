use crate::models::{DiskInfo, DiskSegment, PartitionRole, PartitionStyle, PendingOperation};

pub const ONE_MIB: u64 = 1_048_576;
pub const MIN_PARTITION_SIZE: u64 = 16 * ONE_MIB;
pub const FAT32_MAX_SIZE: u64 = 32 * 1024 * ONE_MIB; // 32 GiB Windows format limit

const GPT_EFI_GUID: &str = "{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}";
const GPT_MSR_GUID: &str = "{e3c9e316-0b5c-4db8-817d-f92df00215ae}";
const GPT_RECOVERY_GUID: &str = "{de94bba4-06d1-4d40-a16a-bfd50179d6ac}";

pub fn classify_role(
    gpt_type: Option<&str>,
    is_system: bool,
    is_boot: bool,
    mbr_type: Option<u32>,
) -> PartitionRole {
    if let Some(gt) = gpt_type {
        let lower = gt.trim().to_ascii_lowercase();
        if lower == GPT_EFI_GUID {
            return PartitionRole::Efi;
        }
        if lower == GPT_MSR_GUID {
            return PartitionRole::Msr;
        }
        if lower == GPT_RECOVERY_GUID {
            return PartitionRole::Recovery;
        }
    }

    if is_system || is_boot {
        return PartitionRole::System;
    }

    if let Some(mt) = mbr_type {
        if mt == 0x27 {
            return PartitionRole::Recovery;
        }
        if mt == 0xEF {
            return PartitionRole::Efi;
        }
    }

    PartitionRole::Data
}

pub fn is_protected_role(role: &PartitionRole) -> bool {
    matches!(
        role,
        PartitionRole::Efi | PartitionRole::Msr | PartitionRole::Recovery | PartitionRole::System
    )
}

#[cfg(all(windows, not(test)))]
pub fn current_exe_drive_letter() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let s = exe.to_string_lossy();
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        Some((bytes[0] as char).to_ascii_uppercase().to_string())
    } else {
        None
    }
}

#[cfg(any(not(windows), test))]
pub fn current_exe_drive_letter() -> Option<String> {
    None
}

fn check_not_self_drive(part: &crate::models::PartitionInfo, action: &str) -> Result<(), String> {
    if let (Some(exe_dl), Some(part_dl)) = (current_exe_drive_letter(), part.drive_letter.as_deref())
    {
        let norm = part_dl.trim().trim_end_matches(':').to_ascii_uppercase();
        if !norm.is_empty() && norm == exe_dl {
            return Err(format!(
                "Bị chặn an toàn: Mai Disk đang chạy từ ổ {exe_dl}: nên không thể {action} chính ổ {exe_dl}:. Hãy cài đặt/chạy file .exe từ ổ khác (ví dụ ổ C:) rồi thử lại."
            ));
        }
    }
    Ok(())
}

#[allow(dead_code)]
pub fn is_destructive(op: &PendingOperation) -> bool {
    matches!(
        op,
        PendingOperation::DeletePartition { .. }
            | PendingOperation::FormatVolume { .. }
            | PendingOperation::InitializeDisk { .. }
            | PendingOperation::ConvertDiskStyle { .. }
            | PendingOperation::MergePartitions { .. }
            | PendingOperation::AbsorbLeftUnallocated { .. }
            | PendingOperation::WipePartition { .. }
            | PendingOperation::ExtendFromRightPartition { .. }
    )
}

pub fn sanitize_folder_name(name: &str) -> String {
    let forbidden = ['\\', '/', ':', '*', '?', '"', '<', '>', '|', '\0', '\r', '\n'];
    let cleaned: String = name
        .chars()
        .filter(|c| !forbidden.contains(c))
        .take(48)
        .collect::<String>()
        .trim()
        .trim_matches('.')
        .to_string();
    if cleaned.is_empty() {
        "Merged_Partition".to_string()
    } else {
        cleaned
    }
}

pub fn normalize_drive_letter(letter: &str) -> Result<String, String> {
    let cleaned = letter.trim().trim_end_matches(':').to_ascii_uppercase();
    if cleaned.len() != 1 {
        return Err(format!("Ký tự ổ đĩa không hợp lệ: '{letter}'"));
    }
    let ch = cleaned.chars().next().unwrap();
    if !ch.is_ascii_alphabetic() {
        return Err(format!("Ký tự ổ đĩa phải từ A đến Z: '{letter}'"));
    }
    // Reserve A/B warning is handled in UI, still valid letter if requested.
    Ok(cleaned)
}

pub fn validate_filesystem(fs: &str, size_bytes: u64) -> Result<String, String> {
    let upper = fs.trim().to_ascii_uppercase();
    match upper.as_str() {
        "NTFS" | "EXFAT" | "FAT32" => {
            if upper == "FAT32" && size_bytes > FAT32_MAX_SIZE {
                return Err(
                    "Windows chỉ hỗ trợ định dạng FAT32 tối đa 32 GB. Hãy chọn NTFS hoặc exFAT."
                        .to_string(),
                );
            }
            Ok(match upper.as_str() {
                "EXFAT" => "exFAT".to_string(),
                other => other.to_string(),
            })
        }
        _ => Err(format!("Hệ thống tệp không được hỗ trợ: '{fs}'")),
    }
}

pub fn sanitize_label(label: &str, file_system: &str) -> String {
    let max_len = if file_system.eq_ignore_ascii_case("FAT32") {
        11
    } else {
        32
    };
    let forbidden = ['\\', '/', ':', '*', '?', '"', '<', '>', '|', '\0', '\r', '\n'];
    label
        .chars()
        .filter(|c| !forbidden.contains(c))
        .take(max_len)
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn describe_operation(op: &PendingOperation) -> String {
    match op {
        PendingOperation::ResizePartition {
            disk_number,
            partition_number,
            target_size_bytes,
        } => format!(
            "Thay đổi kích thước Disk {disk_number} • Phân vùng {partition_number} → {:.2} GB",
            *target_size_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
        ),
        PendingOperation::CreatePartition {
            disk_number,
            size_bytes,
            drive_letter,
            file_system,
            label,
            ..
        } => {
            let letter = drive_letter
                .as_deref()
                .map(|l| format!("{l}:"))
                .unwrap_or_else(|| "không gán ký tự".to_string());
            let lbl = if label.is_empty() {
                String::new()
            } else {
                format!(" \"{label}\"")
            };
            format!(
                "Tạo phân vùng mới trên Disk {disk_number} ({:.2} GB, {file_system}, {letter}{lbl})",
                *size_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
            )
        }
        PendingOperation::DeletePartition {
            disk_number,
            partition_number,
        } => format!("Xóa phân vùng Disk {disk_number} • Phân vùng {partition_number}"),
        PendingOperation::FormatVolume {
            disk_number,
            partition_number,
            drive_letter,
            file_system,
            label,
            quick,
        } => {
            let target = drive_letter
                .as_deref()
                .map(|l| format!("ổ {l}:"))
                .unwrap_or_else(|| format!("Phân vùng {partition_number}"));
            let mode = if *quick { "nhanh" } else { "đầy đủ" };
            let lbl = if label.is_empty() {
                String::new()
            } else {
                format!(", nhãn \"{label}\"")
            };
            format!("Định dạng {mode} Disk {disk_number} ({target} → {file_system}{lbl})")
        }
        PendingOperation::ChangeDriveLetter {
            disk_number,
            partition_number,
            old_letter,
            new_letter,
        } => {
            let from = old_letter
                .as_deref()
                .map(|l| format!("{l}:"))
                .unwrap_or_else(|| "(không có)".to_string());
            let to = new_letter
                .as_deref()
                .map(|l| format!("{l}:"))
                .unwrap_or_else(|| "(gỡ ký tự)".to_string());
            format!("Đổi ký tự Disk {disk_number} • Phân vùng {partition_number}: {from} → {to}")
        }
        PendingOperation::SetVolumeLabel {
            disk_number,
            partition_number,
            drive_letter,
            new_label,
        } => {
            let target = drive_letter
                .as_deref()
                .map(|l| format!("{l}:"))
                .unwrap_or_else(|| format!("Phân vùng {partition_number}"));
            format!("Đổi nhãn Disk {disk_number} ({target}) → \"{new_label}\"")
        }
        PendingOperation::InitializeDisk {
            disk_number,
            partition_style,
        } => format!("Khởi tạo Disk {disk_number} theo chuẩn {partition_style}"),
        PendingOperation::ConvertDiskStyle {
            disk_number,
            target_style,
        } => format!("Chuyển đổi chuẩn bảng phân vùng Disk {disk_number} → {target_style}"),
        PendingOperation::SetDiskOffline {
            disk_number,
            offline,
        } => {
            if *offline {
                format!("Chuyển Disk {disk_number} sang Offline")
            } else {
                format!("Chuyển Disk {disk_number} sang Online")
            }
        }
        PendingOperation::SetDiskReadOnly {
            disk_number,
            read_only,
        } => {
            if *read_only {
                format!("Bật chế độ chỉ đọc (Read-only) cho Disk {disk_number}")
            } else {
                format!("Tắt chế độ chỉ đọc cho Disk {disk_number}")
            }
        }
        PendingOperation::MergePartitions {
            disk_number,
            target_partition_number,
            source_partition_number,
            merge_folder_name,
        } => format!(
            "Gộp an toàn Disk {disk_number}: PV {source_partition_number} → PV {target_partition_number} (thư mục \"{}\")",
            sanitize_folder_name(merge_folder_name)
        ),
        PendingOperation::SetPartitionHidden {
            disk_number,
            partition_number,
            hidden,
            drive_letter,
        } => {
            let target = drive_letter
                .as_deref()
                .map(|l| format!("ổ {l}:"))
                .unwrap_or_else(|| format!("PV {partition_number}"));
            if *hidden {
                format!("Ẩn phân vùng Disk {disk_number} ({target})")
            } else {
                format!("Hiện lại phân vùng Disk {disk_number} ({target})")
            }
        }
        PendingOperation::AbsorbLeftUnallocated {
            disk_number,
            partition_number,
            unallocated_size,
            ..
        } => format!(
            "Gộp vùng trống bên trái ({:.2} GB) vào Disk {disk_number} • Phân vùng {partition_number}",
            *unallocated_size as f64 / (1024.0 * 1024.0 * 1024.0)
        ),
        PendingOperation::ConvertFat32ToNtfs {
            disk_number,
            partition_number,
            drive_letter,
        } => {
            let target = drive_letter
                .as_deref()
                .map(|l| format!("ổ {l}:"))
                .unwrap_or_else(|| format!("Phân vùng {partition_number}"));
            format!("Chuyển đổi không mất dữ liệu Disk {disk_number} ({target}): FAT32 → NTFS")
        }
        PendingOperation::WipePartition {
            disk_number,
            partition_number,
            drive_letter,
            passes,
        } => {
            let target = drive_letter
                .as_deref()
                .map(|l| format!("ổ {l}:"))
                .unwrap_or_else(|| format!("Phân vùng {partition_number}"));
            let mode = if *passes >= 2 {
                "DoD 3-pass"
            } else {
                "Zero-Fill 1-pass"
            };
            format!("Xóa sạch dữ liệu an toàn ({mode}) Disk {disk_number} ({target})")
        }
        PendingOperation::ExtendFromRightPartition {
            disk_number,
            target_partition_number,
            donor_partition_number,
            transfer_bytes,
        } => format!(
            "Chuyển {:.2} GB từ Disk {disk_number} • PV {donor_partition_number} sang PV {target_partition_number}",
            *transfer_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
        ),
    }
}

pub fn used_drive_letters(disks: &[DiskInfo]) -> Vec<String> {
    let mut letters = Vec::new();
    for disk in disks {
        for part in disk.partitions() {
            if let Some(ref l) = part.drive_letter {
                let norm = l.trim().trim_end_matches(':').to_ascii_uppercase();
                if !norm.is_empty() && !letters.contains(&norm) {
                    letters.push(norm);
                }
            }
        }
    }
    letters
}

fn find_disk<'a>(disks: &'a [DiskInfo], disk_number: u32) -> Result<&'a DiskInfo, String> {
    disks
        .iter()
        .find(|d| d.number == disk_number)
        .ok_or_else(|| format!("Không tìm thấy ổ đĩa Disk {disk_number}"))
}

fn find_partition<'a>(
    disk: &'a DiskInfo,
    partition_number: u32,
) -> Result<&'a crate::models::PartitionInfo, String> {
    disk.segments
        .iter()
        .find_map(|s| match s {
            DiskSegment::Partition(p) if p.partition_number == partition_number => Some(p),
            _ => None,
        })
        .ok_or_else(|| {
            format!(
                "Không tìm thấy phân vùng {partition_number} trên Disk {}",
                disk.number
            )
        })
}

pub fn validate_operation(disks: &[DiskInfo], op: &PendingOperation) -> Result<(), String> {
    match op {
        PendingOperation::ResizePartition {
            disk_number,
            partition_number,
            target_size_bytes,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if matches!(part.role, PartitionRole::Efi | PartitionRole::Msr) {
                return Err("Không được thay đổi kích thước phân vùng hệ thống EFI/MSR.".to_string());
            }
            if disk.is_readonly || part.is_readonly {
                return Err("Ổ đĩa hoặc phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            if *target_size_bytes < MIN_PARTITION_SIZE {
                return Err("Dung lượng phân vùng tối thiểu là 16 MB.".to_string());
            }
            if let Some(used) = part.used_bytes {
                if *target_size_bytes < used {
                    return Err(
                        "Dung lượng mới nhỏ hơn dung lượng dữ liệu đang sử dụng.".to_string()
                    );
                }
            }
            // If extending, ensure enough contiguous unallocated space right after this partition
            if *target_size_bytes > part.size {
                let extra = *target_size_bytes - part.size;
                let next_unalloc = disk
                    .segments
                    .iter()
                    .find_map(|s| match s {
                        DiskSegment::Unallocated { offset, size, .. }
                            if *offset >= part.offset + part.size
                                && *offset - (part.offset + part.size) <= ONE_MIB =>
                        {
                            Some(*size)
                        }
                        _ => None,
                    })
                    .unwrap_or(0);
                if extra > next_unalloc + ONE_MIB {
                    return Err(
                        "Không đủ vùng trống liền kề phía sau phân vùng để mở rộng.".to_string()
                    );
                }
            }
            Ok(())
        }
        PendingOperation::CreatePartition {
            disk_number,
            offset_bytes,
            size_bytes,
            drive_letter,
            file_system,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if disk.partition_style == PartitionStyle::Raw {
                return Err(
                    "Ổ đĩa chưa được khởi tạo (RAW). Hãy khởi tạo GPT hoặc MBR trước.".to_string(),
                );
            }
            if disk.is_offline {
                return Err("Ổ đĩa đang Offline. Hãy chuyển sang Online trước.".to_string());
            }
            if disk.is_readonly {
                return Err("Ổ đĩa đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            if *size_bytes < MIN_PARTITION_SIZE {
                return Err("Kích thước phân vùng mới tối thiểu là 16 MB.".to_string());
            }
            let valid_gap = disk.segments.iter().any(|s| match s {
                DiskSegment::Unallocated { offset, size, .. } => {
                    *offset_bytes + (16 * ONE_MIB) >= *offset
                        && *size_bytes <= *size + (16 * ONE_MIB)
                        && (*offset_bytes + *size_bytes) <= (*offset + *size + (16 * ONE_MIB))
                }
                _ => false,
            });
            if !valid_gap {
                return Err(
                    "Vùng trống được chọn không đủ dung lượng hoặc không còn hợp lệ.".to_string(),
                );
            }
            validate_filesystem(file_system, *size_bytes)?;
            if let Some(ref letter) = drive_letter {
                let norm = normalize_drive_letter(letter)?;
                if used_drive_letters(disks).contains(&norm) {
                    return Err(format!("Ký tự ổ đĩa {norm}: đang được sử dụng."));
                }
            }
            Ok(())
        }
        PendingOperation::DeletePartition {
            disk_number,
            partition_number,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if part.is_protected || is_protected_role(&part.role) {
                return Err(
                    "Bị chặn an toàn: Không thể xóa phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if disk.is_readonly {
                return Err("Ổ đĩa đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            check_not_self_drive(part, "xóa")?;
            Ok(())
        }
        PendingOperation::FormatVolume {
            disk_number,
            partition_number,
            file_system,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if part.is_protected || is_protected_role(&part.role) {
                return Err(
                    "Bị chặn an toàn: Không thể định dạng phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if disk.is_readonly || part.is_readonly {
                return Err("Ổ đĩa hoặc phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            check_not_self_drive(part, "định dạng")?;
            validate_filesystem(file_system, part.size)?;
            Ok(())
        }
        PendingOperation::ChangeDriveLetter {
            disk_number,
            partition_number,
            new_letter,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if part.is_system || part.is_boot {
                return Err("Không thể đổi hoặc gỡ ký tự ổ hệ điều hành (C:).".to_string());
            }
            if matches!(part.role, PartitionRole::Efi | PartitionRole::Msr | PartitionRole::Recovery) {
                return Err("Không nên gán ký tự ổ cho phân vùng ẩn EFI/MSR/Recovery.".to_string());
            }
            if let Some(ref nl) = new_letter {
                let norm = normalize_drive_letter(nl)?;
                let current_is_same = part
                    .drive_letter
                    .as_deref()
                    .map(|c| c.eq_ignore_ascii_case(&norm))
                    .unwrap_or(false);
                if !current_is_same && used_drive_letters(disks).contains(&norm) {
                    return Err(format!("Ký tự ổ đĩa {norm}: đang được sử dụng."));
                }
            }
            Ok(())
        }
        PendingOperation::SetVolumeLabel {
            disk_number,
            partition_number,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if matches!(part.role, PartitionRole::Msr) {
                return Err("Phân vùng MSR không có nhãn volume.".to_string());
            }
            Ok(())
        }
        PendingOperation::InitializeDisk {
            disk_number,
            partition_style,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if disk.is_system || disk.is_boot {
                return Err("Bị chặn an toàn: Không thể khởi tạo lại ổ đĩa hệ thống.".to_string());
            }
            if disk.partition_style != PartitionStyle::Raw {
                return Err("Ổ đĩa đã được khởi tạo trước đó.".to_string());
            }
            let style = partition_style.trim().to_ascii_uppercase();
            if style != "GPT" && style != "MBR" {
                return Err(format!("Chuẩn bảng phân vùng không hợp lệ: '{partition_style}'"));
            }
            Ok(())
        }
        PendingOperation::ConvertDiskStyle {
            disk_number,
            target_style,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if disk.is_system || disk.is_boot {
                return Err(
                    "Bị chặn an toàn: Không thể chuyển đổi MBR/GPT trên ổ đĩa hệ thống đang chạy."
                        .to_string(),
                );
            }
            if !disk.partitions().is_empty() {
                return Err(
                    "Để bảo toàn dữ liệu, hãy xóa hết phân vùng trên ổ đĩa này trước khi chuyển MBR ↔ GPT."
                        .to_string(),
                );
            }
            let style = target_style.trim().to_ascii_uppercase();
            if style != "GPT" && style != "MBR" {
                return Err(format!("Chuẩn bảng phân vùng đích không hợp lệ: '{target_style}'"));
            }
            if disk.partition_style.as_str() == style {
                return Err(format!("Ổ đĩa đã ở chuẩn {style}."));
            }
            Ok(())
        }
        PendingOperation::SetDiskOffline {
            disk_number,
            offline,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if *offline && (disk.is_system || disk.is_boot) {
                return Err("Bị chặn an toàn: Không thể đặt ổ đĩa hệ thống sang Offline.".to_string());
            }
            Ok(())
        }
        PendingOperation::SetDiskReadOnly { disk_number, .. } => {
            find_disk(disks, *disk_number)?;
            Ok(())
        }
        PendingOperation::MergePartitions {
            disk_number,
            target_partition_number,
            source_partition_number,
            ..
        } => {
            if target_partition_number == source_partition_number {
                return Err("Không thể gộp một phân vùng với chính nó.".to_string());
            }
            let disk = find_disk(disks, *disk_number)?;
            let target = find_partition(disk, *target_partition_number)?;
            let source = find_partition(disk, *source_partition_number)?;

            if source.is_protected || is_protected_role(&source.role) {
                return Err(
                    "Bị chặn an toàn: Không thể gộp/xóa phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if matches!(target.role, PartitionRole::Efi | PartitionRole::Msr) {
                return Err("Không thể gộp dữ liệu vào phân vùng EFI hoặc MSR.".to_string());
            }
            if disk.is_readonly || target.is_readonly || source.is_readonly {
                return Err("Ổ đĩa hoặc phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            check_not_self_drive(source, "gộp/xóa")?;
            if source.offset < target.offset + target.size {
                return Err(
                    "Phân vùng nguồn phải nằm ngay phía sau (bên phải) phân vùng đích.".to_string(),
                );
            }
            let has_blocker = disk.segments.iter().any(|s| match s {
                DiskSegment::Partition(p) => {
                    p.partition_number != target.partition_number
                        && p.partition_number != source.partition_number
                        && p.offset >= target.offset + target.size
                        && p.offset < source.offset
                }
                _ => false,
            });
            if has_blocker {
                return Err(
                    "Có phân vùng khác nằm giữa hai phân vùng này nên không thể gộp trực tiếp."
                        .to_string(),
                );
            }
            if target.drive_letter.as_deref().unwrap_or("").is_empty()
                || source.drive_letter.as_deref().unwrap_or("").is_empty()
            {
                return Err(
                    "Cả hai phân vùng cần được gán ký tự ổ đĩa trước khi gộp an toàn (copy dữ liệu)."
                        .to_string(),
                );
            }
            if target.file_system.as_deref().unwrap_or("").is_empty()
                || source.file_system.as_deref().unwrap_or("").is_empty()
            {
                return Err("Cả hai phân vùng cần được định dạng hệ thống tệp hợp lệ.".to_string());
            }
            if let (Some(src_used), Some(tgt_free)) = (source.used_bytes, target.free_bytes) {
                if tgt_free < src_used.saturating_add(64 * ONE_MIB) {
                    return Err(format!(
                        "Phân vùng đích không đủ dung lượng trống để chép dữ liệu (cần tối thiểu {:.2} GB trống).",
                        src_used.saturating_add(64 * ONE_MIB) as f64 / (1024.0 * 1024.0 * 1024.0)
                    ));
                }
            }
            Ok(())
        }
        PendingOperation::SetPartitionHidden {
            disk_number,
            partition_number,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            let part = find_partition(disk, *partition_number)?;
            if part.is_system
                || part.is_boot
                || matches!(
                    part.role,
                    PartitionRole::Efi | PartitionRole::Msr | PartitionRole::Recovery
                )
            {
                return Err(
                    "Bị chặn an toàn: Không thể thay đổi trạng thái ẩn/hiện trên phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if disk.is_readonly {
                return Err("Ổ đĩa đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            Ok(())
        }
        PendingOperation::AbsorbLeftUnallocated {
            disk_number,
            partition_number,
            unallocated_offset,
            unallocated_size,
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if disk.partition_style == PartitionStyle::Raw {
                return Err("Ổ đĩa chưa được khởi tạo (RAW).".to_string());
            }
            if disk.is_offline || disk.is_readonly {
                return Err("Ổ đĩa đang Offline hoặc ở chế độ chỉ đọc (Read-only).".to_string());
            }
            let part = find_partition(disk, *partition_number)?;
            if part.is_protected || is_protected_role(&part.role) {
                return Err(
                    "Bị chặn an toàn: Không thể di chuyển phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if part.is_readonly {
                return Err("Phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            check_not_self_drive(part, "gộp vùng trống bên trái vào")?;
            if part.drive_letter.as_deref().unwrap_or("").is_empty() {
                return Err(
                    "Phân vùng đích cần có ký tự ổ đĩa để sao chép dữ liệu an toàn.".to_string(),
                );
            }
            let fs = part.file_system.as_deref().unwrap_or("");
            if fs.is_empty() {
                return Err("Phân vùng đích chưa có hệ thống tệp hợp lệ.".to_string());
            }
            let prev_unalloc = disk.segments.iter().find_map(|s| match s {
                DiskSegment::Unallocated { offset, size, .. }
                    if *offset < part.offset
                        && part.offset.saturating_sub(*offset + *size) <= ONE_MIB
                        && (*offset == *unallocated_offset || (part.offset - *offset) >= MIN_PARTITION_SIZE) =>
                {
                    Some((*offset, *size))
                }
                _ => None,
            });
            let Some((_, actual_size)) = prev_unalloc else {
                return Err(
                    "Không tìm thấy vùng trống liền kề phía bên trái phân vùng này.".to_string(),
                );
            };
            let check_size = actual_size.max(*unallocated_size);
            if check_size < MIN_PARTITION_SIZE {
                return Err("Vùng trống bên trái quá nhỏ (tối thiểu 16 MB).".to_string());
            }
            if let Some(used) = part.used_bytes {
                let needed = used.saturating_add(64 * ONE_MIB);
                if actual_size < needed {
                    return Err(format!(
                        "Vùng trống bên trái ({:.2} GB) nhỏ hơn dữ liệu đang dùng trên ổ ({:.2} GB + 64 MB dự phòng).",
                        actual_size as f64 / (1024.0 * 1024.0 * 1024.0),
                        used as f64 / (1024.0 * 1024.0 * 1024.0)
                    ));
                }
            }
            if fs.eq_ignore_ascii_case("FAT32") && actual_size.saturating_add(part.size) > FAT32_MAX_SIZE {
                return Err(
                    "Định dạng FAT32 không hỗ trợ dung lượng sau khi gộp vượt quá 32 GB.".to_string(),
                );
            }
            if used_drive_letters(disks).len() >= 24 {
                return Err("Không còn ký tự ổ đĩa trống nào để làm ổ tạm khi di chuyển dữ liệu.".to_string());
            }
            Ok(())
        }
        PendingOperation::ConvertFat32ToNtfs {
            disk_number,
            partition_number,
            ..
        } => {
            let disk = find_disk(disks, *disk_number)?;
            if disk.is_offline || disk.is_readonly {
                return Err("Ổ đĩa đang Offline hoặc ở chế độ chỉ đọc (Read-only).".to_string());
            }
            let part = find_partition(disk, *partition_number)?;
            if part.is_protected || is_protected_role(&part.role) {
                return Err(
                    "Bị chặn an toàn: Không thể chuyển đổi phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if part.is_readonly {
                return Err("Phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            if part.drive_letter.as_deref().unwrap_or("").is_empty() {
                return Err("Cần gán ký tự ổ đĩa trước khi chuyển FAT32 → NTFS.".to_string());
            }
            let fs = part.file_system.as_deref().unwrap_or("");
            if !fs.eq_ignore_ascii_case("FAT32") {
                return Err(format!(
                    "Chức năng này chỉ áp dụng cho phân vùng FAT32 (hiện tại là {}).",
                    if fs.is_empty() { "RAW" } else { fs }
                ));
            }
            Ok(())
        }
        PendingOperation::WipePartition {
            disk_number,
            partition_number,
            passes,
            ..
        } => {
            if !(1..=2).contains(passes) {
                return Err("Số lượt ghi đè không hợp lệ (chỉ hỗ trợ 1 hoặc 2).".to_string());
            }
            let disk = find_disk(disks, *disk_number)?;
            if disk.is_offline || disk.is_readonly {
                return Err("Ổ đĩa đang Offline hoặc ở chế độ chỉ đọc (Read-only).".to_string());
            }
            let part = find_partition(disk, *partition_number)?;
            if part.is_protected || is_protected_role(&part.role) {
                return Err(
                    "Bị chặn an toàn: Không thể xóa sạch phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            if part.is_readonly {
                return Err("Phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            check_not_self_drive(part, "xóa sạch dữ liệu")?;
            Ok(())
        }
        PendingOperation::ExtendFromRightPartition {
            disk_number,
            target_partition_number,
            donor_partition_number,
            transfer_bytes,
        } => {
            if target_partition_number == donor_partition_number {
                return Err("Không thể chuyển dung lượng từ một phân vùng sang chính nó.".to_string());
            }
            let disk = find_disk(disks, *disk_number)?;
            if disk.partition_style == PartitionStyle::Raw {
                return Err("Ổ đĩa chưa được khởi tạo (RAW).".to_string());
            }
            if disk.is_offline || disk.is_readonly {
                return Err("Ổ đĩa đang Offline hoặc ở chế độ chỉ đọc (Read-only).".to_string());
            }
            let target = find_partition(disk, *target_partition_number)?;
            let donor = find_partition(disk, *donor_partition_number)?;

            if matches!(target.role, PartitionRole::Efi | PartitionRole::Msr) {
                return Err("Không thể mở rộng phân vùng EFI hoặc MSR.".to_string());
            }
            if target.is_readonly || donor.is_readonly {
                return Err("Phân vùng đang ở chế độ chỉ đọc (Read-only).".to_string());
            }
            if donor.is_protected || is_protected_role(&donor.role) {
                return Err(
                    "Bị chặn an toàn: Không thể lấy dung lượng theo cách di chuyển từ phân vùng hệ thống, Boot, EFI, MSR hoặc Recovery."
                        .to_string(),
                );
            }
            check_not_self_drive(donor, "chuyển dung lượng từ")?;
            if target.drive_letter.as_deref().unwrap_or("").is_empty()
                || donor.drive_letter.as_deref().unwrap_or("").is_empty()
            {
                return Err("Cả hai phân vùng cần có ký tự ổ đĩa.".to_string());
            }
            let t_fs = target.file_system.as_deref().unwrap_or("");
            if t_fs.is_empty() || donor.file_system.as_deref().unwrap_or("").is_empty() {
                return Err("Cả hai phân vùng cần có hệ thống tệp hợp lệ.".to_string());
            }
            if donor.offset < target.offset + target.size {
                return Err(
                    "Phân vùng cho dung lượng phải nằm ngay bên phải phân vùng đích.".to_string(),
                );
            }
            let has_blocker = disk.segments.iter().any(|s| match s {
                DiskSegment::Partition(p) => {
                    p.partition_number != target.partition_number
                        && p.partition_number != donor.partition_number
                        && p.offset >= target.offset + target.size
                        && p.offset < donor.offset
                }
                _ => false,
            });
            if has_blocker {
                return Err("Có phân vùng khác nằm giữa hai phân vùng này.".to_string());
            }
            if *transfer_bytes < MIN_PARTITION_SIZE {
                return Err("Dung lượng chuyển tối thiểu là 16 MB.".to_string());
            }
            if let Some(used) = donor.used_bytes {
                let min_needed = used.saturating_add(64 * ONE_MIB);
                if *transfer_bytes < min_needed {
                    return Err(format!(
                        "Dung lượng chuyển ({:.2} GB) nhỏ hơn dữ liệu đang dùng trên ổ nguồn ({:.2} GB + 64 MB dự phòng).",
                        *transfer_bytes as f64 / (1024.0 * 1024.0 * 1024.0),
                        used as f64 / (1024.0 * 1024.0 * 1024.0)
                    ));
                }
                let remaining = donor.size.saturating_sub(*transfer_bytes);
                if remaining < min_needed {
                    return Err(format!(
                        "Phần dung lượng còn lại của ổ nguồn ({:.2} GB) không đủ chứa dữ liệu hiện tại ({:.2} GB + 64 MB dự phòng).",
                        remaining as f64 / (1024.0 * 1024.0 * 1024.0),
                        used as f64 / (1024.0 * 1024.0 * 1024.0)
                    ));
                }
            }
            if t_fs.eq_ignore_ascii_case("FAT32")
                && target.size.saturating_add(*transfer_bytes) > FAT32_MAX_SIZE
            {
                return Err(
                    "Định dạng FAT32 trên ổ đích không hỗ trợ dung lượng sau khi mở rộng vượt quá 32 GB."
                        .to_string(),
                );
            }
            if used_drive_letters(disks).len() >= 24 {
                return Err(
                    "Không còn ký tự ổ đĩa trống nào để làm ổ tạm khi di chuyển dữ liệu."
                        .to_string(),
                );
            }
            Ok(())
        }
    }
}
