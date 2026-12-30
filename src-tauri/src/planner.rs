use crate::models::{
    DiskInfo, DiskSegment, PartitionInfo, PartitionRole, PartitionStyle, PendingOperation,
};
use crate::safety::{classify_role, normalize_drive_letter, sanitize_label, validate_operation, ONE_MIB};

/// Recompute ordered segments (partitions + unallocated gaps >= 1 MiB) for a disk.
pub fn compute_segments(
    disk_number: u32,
    disk_size: u64,
    partition_style: &PartitionStyle,
    mut partitions: Vec<PartitionInfo>,
) -> Vec<DiskSegment> {
    if disk_size == 0 {
        return Vec::new();
    }

    if *partition_style == PartitionStyle::Raw && partitions.is_empty() {
        return vec![DiskSegment::Unallocated {
            disk_number,
            offset: 0,
            size: disk_size,
        }];
    }

    partitions.sort_by_key(|p| p.offset);

    let mut segments = Vec::new();
    let start_usable = ONE_MIB.min(disk_size);
    // GPT reserves ~1 MiB at the end for the backup header/table.
    let end_usable = if *partition_style == PartitionStyle::Gpt && disk_size > 2 * ONE_MIB {
        disk_size.saturating_sub(ONE_MIB)
    } else {
        disk_size
    };

    let mut cursor = start_usable;
    for part in partitions {
        if part.offset > cursor {
            let gap = part.offset - cursor;
            if gap >= ONE_MIB {
                segments.push(DiskSegment::Unallocated {
                    disk_number,
                    offset: cursor,
                    size: gap,
                });
            }
        }
        let part_end = part.offset.saturating_add(part.size);
        if part_end > cursor {
            cursor = part_end;
        }
        segments.push(DiskSegment::Partition(part));
    }

    if end_usable > cursor {
        let trailing = end_usable - cursor;
        if trailing >= ONE_MIB {
            segments.push(DiskSegment::Unallocated {
                disk_number,
                offset: cursor,
                size: trailing,
            });
        }
    }

    segments
}

/// Pure in-memory simulation of a list of pending operations for live Before/After preview.
pub fn simulate_plan(
    disks: &[DiskInfo],
    ops: &[PendingOperation],
) -> Result<Vec<DiskInfo>, String> {
    let mut sim = disks.to_vec();

    for op in ops {
        validate_operation(&sim, op)?;

        match op {
            PendingOperation::ResizePartition {
                disk_number,
                partition_number,
                target_size_bytes,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    p.size = *target_size_bytes;
                    if let Some(used) = p.used_bytes {
                        p.free_bytes = Some(target_size_bytes.saturating_sub(used));
                    }
                }
                disk.allocated_size = parts.iter().map(|p| p.size).sum();
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::CreatePartition {
                disk_number,
                offset_bytes,
                size_bytes,
                drive_letter,
                file_system,
                label,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                let next_num = parts
                    .iter()
                    .map(|p| p.partition_number)
                    .max()
                    .unwrap_or(0)
                    + 1;
                let fs_norm = if file_system.eq_ignore_ascii_case("EXFAT") {
                    "exFAT".to_string()
                } else {
                    file_system.to_ascii_uppercase()
                };
                let norm_letter = match drive_letter {
                    Some(l) if !l.trim().is_empty() => Some(normalize_drive_letter(l)?),
                    _ => None,
                };
                let new_part = PartitionInfo {
                    disk_number: *disk_number,
                    partition_number: next_num,
                    drive_letter: norm_letter,
                    label: {
                        let s = sanitize_label(label, &fs_norm);
                        if s.is_empty() {
                            None
                        } else {
                            Some(s)
                        }
                    },
                    file_system: Some(fs_norm),
                    offset: *offset_bytes,
                    size: *size_bytes,
                    used_bytes: Some(0),
                    free_bytes: Some(*size_bytes),
                    gpt_type: if disk.partition_style == PartitionStyle::Gpt {
                        Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string())
                    } else {
                        None
                    },
                    mbr_type: if disk.partition_style == PartitionStyle::Mbr {
                        Some(7)
                    } else {
                        None
                    },
                    role: classify_role(None, false, false, None),
                    is_system: false,
                    is_boot: false,
                    is_active: false,
                    is_hidden: false,
                    is_readonly: false,
                    is_protected: false,
                };
                parts.push(new_part);
                disk.allocated_size = parts.iter().map(|p| p.size).sum();
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::DeletePartition {
                disk_number,
                partition_number,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let parts: Vec<PartitionInfo> = extract_partitions(disk)
                    .into_iter()
                    .filter(|p| p.partition_number != *partition_number)
                    .collect();
                disk.allocated_size = parts.iter().map(|p| p.size).sum();
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::FormatVolume {
                disk_number,
                partition_number,
                file_system,
                label,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    let fs_norm = if file_system.eq_ignore_ascii_case("EXFAT") {
                        "exFAT".to_string()
                    } else {
                        file_system.to_ascii_uppercase()
                    };
                    let clean_lbl = sanitize_label(label, &fs_norm);
                    p.file_system = Some(fs_norm);
                    p.label = if clean_lbl.is_empty() {
                        None
                    } else {
                        Some(clean_lbl)
                    };
                    p.used_bytes = Some(0);
                    p.free_bytes = Some(p.size);
                    p.role = PartitionRole::Data;
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::ChangeDriveLetter {
                disk_number,
                partition_number,
                new_letter,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    p.drive_letter = match new_letter {
                        Some(l) if !l.trim().is_empty() => Some(normalize_drive_letter(l)?),
                        _ => None,
                    };
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::SetVolumeLabel {
                disk_number,
                partition_number,
                new_label,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    let fs = p.file_system.as_deref().unwrap_or("NTFS");
                    let clean = sanitize_label(new_label, fs);
                    p.label = if clean.is_empty() { None } else { Some(clean) };
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::InitializeDisk {
                disk_number,
                partition_style,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                disk.partition_style = PartitionStyle::from_str_lossy(partition_style);
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, Vec::new());
            }
            PendingOperation::ConvertDiskStyle {
                disk_number,
                target_style,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                disk.partition_style = PartitionStyle::from_str_lossy(target_style);
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, Vec::new());
            }
            PendingOperation::SetDiskOffline {
                disk_number,
                offline,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                disk.is_offline = *offline;
                disk.operational_status = if *offline {
                    "Offline".to_string()
                } else {
                    "Online".to_string()
                };
            }
            PendingOperation::SetDiskReadOnly {
                disk_number,
                read_only,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                disk.is_readonly = *read_only;
            }
            PendingOperation::MergePartitions {
                disk_number,
                target_partition_number,
                source_partition_number,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                let src_opt = parts
                    .iter()
                    .find(|p| p.partition_number == *source_partition_number)
                    .cloned();
                if let Some(src) = src_opt {
                    parts.retain(|p| p.partition_number != *source_partition_number);
                    if let Some(tgt) = parts
                        .iter_mut()
                        .find(|p| p.partition_number == *target_partition_number)
                    {
                        let new_size = (src.offset + src.size).saturating_sub(tgt.offset);
                        let new_used = tgt.used_bytes.unwrap_or(0).saturating_add(src.used_bytes.unwrap_or(0));
                        tgt.size = new_size;
                        tgt.used_bytes = Some(new_used);
                        tgt.free_bytes = Some(new_size.saturating_sub(new_used));
                    }
                    disk.allocated_size = parts.iter().map(|p| p.size).sum();
                    disk.segments =
                        compute_segments(disk.number, disk.size, &disk.partition_style, parts);
                }
            }
            PendingOperation::SetPartitionHidden {
                disk_number,
                partition_number,
                hidden,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    p.is_hidden = *hidden;
                    if *hidden {
                        p.drive_letter = None;
                    }
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::AbsorbLeftUnallocated {
                disk_number,
                partition_number,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let prev_unalloc = disk.segments.iter().find_map(|s| match s {
                    DiskSegment::Unallocated { offset, size, .. } => {
                        let p = disk.segments.iter().find_map(|ps| match ps {
                            DiskSegment::Partition(pi) if pi.partition_number == *partition_number => Some(pi),
                            _ => None,
                        })?;
                        if *offset < p.offset && p.offset.saturating_sub(*offset + *size) <= ONE_MIB {
                            Some(*offset)
                        } else {
                            None
                        }
                    }
                    _ => None,
                });
                let mut parts = extract_partitions(disk);
                if let Some(new_offset) = prev_unalloc {
                    if let Some(p) = parts
                        .iter_mut()
                        .find(|p| p.partition_number == *partition_number)
                    {
                        let old_end = p.offset.saturating_add(p.size);
                        let new_size = old_end.saturating_sub(new_offset);
                        p.offset = new_offset;
                        p.size = new_size;
                        if let Some(used) = p.used_bytes {
                            p.free_bytes = Some(new_size.saturating_sub(used));
                        }
                    }
                }
                disk.allocated_size = parts.iter().map(|p| p.size).sum();
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::ConvertFat32ToNtfs {
                disk_number,
                partition_number,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    p.file_system = Some("NTFS".to_string());
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::WipePartition {
                disk_number,
                partition_number,
                ..
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(p) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *partition_number)
                {
                    p.file_system = Some("NTFS".to_string());
                    p.label = None;
                    p.used_bytes = Some(0);
                    p.free_bytes = Some(p.size);
                }
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
            PendingOperation::ExtendFromRightPartition {
                disk_number,
                target_partition_number,
                donor_partition_number,
                transfer_bytes,
            } => {
                let disk = sim
                    .iter_mut()
                    .find(|d| d.number == *disk_number)
                    .unwrap();
                let mut parts = extract_partitions(disk);
                if let Some(t) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *target_partition_number)
                {
                    t.size = t.size.saturating_add(*transfer_bytes);
                    if let Some(used) = t.used_bytes {
                        t.free_bytes = Some(t.size.saturating_sub(used));
                    }
                }
                if let Some(d) = parts
                    .iter_mut()
                    .find(|p| p.partition_number == *donor_partition_number)
                {
                    d.offset = d.offset.saturating_add(*transfer_bytes);
                    d.size = d.size.saturating_sub(*transfer_bytes);
                    if let Some(used) = d.used_bytes {
                        d.free_bytes = Some(d.size.saturating_sub(used));
                    }
                }
                disk.allocated_size = parts.iter().map(|p| p.size).sum();
                disk.segments =
                    compute_segments(disk.number, disk.size, &disk.partition_style, parts);
            }
        }
    }

    Ok(sim)
}

fn extract_partitions(disk: &DiskInfo) -> Vec<PartitionInfo> {
    disk.segments
        .iter()
        .filter_map(|s| match s {
            DiskSegment::Partition(p) => Some(p.clone()),
            DiskSegment::Unallocated { .. } => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const GIB: u64 = 1024 * 1024 * 1024;

    fn sample_system_disk() -> DiskInfo {
        let parts = vec![
            PartitionInfo {
                disk_number: 0,
                partition_number: 1,
                drive_letter: None,
                label: None,
                file_system: Some("FAT32".to_string()),
                offset: ONE_MIB,
                size: 300 * ONE_MIB,
                used_bytes: None,
                free_bytes: None,
                gpt_type: Some("{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}".to_string()),
                mbr_type: None,
                role: PartitionRole::Efi,
                is_system: true,
                is_boot: false,
                is_active: false,
                is_hidden: true,
                is_readonly: false,
                is_protected: true,
            },
            PartitionInfo {
                disk_number: 0,
                partition_number: 2,
                drive_letter: Some("C".to_string()),
                label: Some("Windows".to_string()),
                file_system: Some("NTFS".to_string()),
                offset: 301 * ONE_MIB,
                size: 100 * GIB,
                used_bytes: Some(40 * GIB),
                free_bytes: Some(60 * GIB),
                gpt_type: Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string()),
                mbr_type: None,
                role: PartitionRole::System,
                is_system: false,
                is_boot: true,
                is_active: false,
                is_hidden: false,
                is_readonly: false,
                is_protected: true,
            },
            PartitionInfo {
                disk_number: 0,
                partition_number: 3,
                drive_letter: Some("D".to_string()),
                label: Some("Data".to_string()),
                file_system: Some("NTFS".to_string()),
                offset: 301 * ONE_MIB + 100 * GIB,
                size: 50 * GIB,
                used_bytes: Some(10 * GIB),
                free_bytes: Some(40 * GIB),
                gpt_type: Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string()),
                mbr_type: None,
                role: PartitionRole::Data,
                is_system: false,
                is_boot: false,
                is_active: false,
                is_hidden: false,
                is_readonly: false,
                is_protected: false,
            },
        ];
        let disk_size = 200 * GIB;
        let segments = compute_segments(0, disk_size, &PartitionStyle::Gpt, parts);
        DiskInfo {
            number: 0,
            friendly_name: "Test NVMe".to_string(),
            serial_number: "TEST-001".to_string(),
            size: disk_size,
            allocated_size: 300 * ONE_MIB + 150 * GIB,
            partition_style: PartitionStyle::Gpt,
            bus_type: "NVMe".to_string(),
            media_type: "SSD".to_string(),
            health_status: "Healthy".to_string(),
            operational_status: "Online".to_string(),
            is_system: true,
            is_boot: true,
            is_offline: false,
            is_readonly: false,
            logical_sector_size: 512,
            physical_sector_size: 4096,
            segments,
        }
    }

    #[test]
    fn computes_trailing_unallocated_gap() {
        let disk = sample_system_disk();
        assert_eq!(disk.segments.len(), 4);
        match &disk.segments[3] {
            DiskSegment::Unallocated { offset, size, .. } => {
                assert_eq!(*offset, 301 * ONE_MIB + 150 * GIB);
                assert!(*size > 49 * GIB);
            }
            _ => panic!("Expected trailing unallocated segment"),
        }
    }

    #[test]
    fn shrink_then_create_then_extend_simulation() {
        let disk = sample_system_disk();
        let d_offset = 301 * ONE_MIB + 100 * GIB;

        // 1. Shrink D: from 50 GB -> 30 GB
        let ops = vec![
            PendingOperation::ResizePartition {
                disk_number: 0,
                partition_number: 3,
                target_size_bytes: 30 * GIB,
            },
            // 2. Create E: in the newly freed space (20 GB)
            PendingOperation::CreatePartition {
                disk_number: 0,
                offset_bytes: d_offset + 30 * GIB,
                size_bytes: 20 * GIB,
                drive_letter: Some("E".to_string()),
                file_system: "NTFS".to_string(),
                label: "Projects".to_string(),
                quick_format: true,
            },
            // 3. Extend E: into trailing unallocated space (+10 GB)
            PendingOperation::ResizePartition {
                disk_number: 0,
                partition_number: 4,
                target_size_bytes: 30 * GIB,
            },
        ];

        let after = simulate_plan(&[disk], &ops).expect("simulation should succeed");
        let parts = after[0].partitions();
        assert_eq!(parts.len(), 4);
        assert_eq!(parts[2].size, 30 * GIB);
        assert_eq!(parts[3].drive_letter.as_deref(), Some("E"));
        assert_eq!(parts[3].size, 30 * GIB);
    }

    #[test]
    fn delete_merges_adjacent_unallocated_spaces() {
        let disk = sample_system_disk();
        let ops = vec![PendingOperation::DeletePartition {
            disk_number: 0,
            partition_number: 3,
        }];
        let after = simulate_plan(&[disk], &ops).expect("deleting data partition allowed");
        assert_eq!(after[0].segments.len(), 3); // EFI, C:, merged Unallocated
        match &after[0].segments[2] {
            DiskSegment::Unallocated { size, .. } => assert!(*size > 99 * GIB),
            _ => panic!("Expected merged unallocated segment"),
        }
    }

    #[test]
    fn blocks_destructive_ops_on_protected_partitions() {
        let disk = sample_system_disk();
        // Delete C:
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::DeletePartition {
                disk_number: 0,
                partition_number: 2,
            }
        )
        .is_err());

        // Format EFI
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::FormatVolume {
                disk_number: 0,
                partition_number: 1,
                drive_letter: None,
                file_system: "FAT32".to_string(),
                label: "EFI".to_string(),
                quick: true,
            }
        )
        .is_err());

        // Offline system disk
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::SetDiskOffline {
                disk_number: 0,
                offline: true,
            }
        )
        .is_err());

        // Convert system disk
        assert!(validate_operation(
            &[disk],
            &PendingOperation::ConvertDiskStyle {
                disk_number: 0,
                target_style: "MBR".to_string(),
            }
        )
        .is_err());
    }

    #[test]
    fn merge_adjacent_partitions_simulation() {
        let mut disk = sample_system_disk();
        let d_end = 301 * ONE_MIB + 150 * GIB;
        let mut parts = extract_partitions(&disk);
        parts.push(PartitionInfo {
            disk_number: 0,
            partition_number: 4,
            drive_letter: Some("E".to_string()),
            label: Some("Media".to_string()),
            file_system: Some("NTFS".to_string()),
            offset: d_end,
            size: 20 * GIB,
            used_bytes: Some(5 * GIB),
            free_bytes: Some(15 * GIB),
            gpt_type: Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string()),
            mbr_type: None,
            role: PartitionRole::Data,
            is_system: false,
            is_boot: false,
            is_active: false,
            is_hidden: false,
            is_readonly: false,
            is_protected: false,
        });
        disk.segments = compute_segments(0, disk.size, &PartitionStyle::Gpt, parts);

        let ops = vec![PendingOperation::MergePartitions {
            disk_number: 0,
            target_partition_number: 3,
            source_partition_number: 4,
            merge_folder_name: "Merged_from_E".to_string(),
        }];

        let after = simulate_plan(&[disk], &ops).expect("merge simulation should succeed");
        let after_parts = after[0].partitions();
        assert_eq!(after_parts.len(), 3);
        assert_eq!(after_parts[2].drive_letter.as_deref(), Some("D"));
        assert_eq!(after_parts[2].size, 70 * GIB);
        assert_eq!(after_parts[2].used_bytes, Some(15 * GIB));
        assert_eq!(after_parts[2].free_bytes, Some(55 * GIB));
    }

    #[test]
    fn blocks_merge_when_insufficient_space_or_protected() {
        let mut disk = sample_system_disk();
        let d_end = 301 * ONE_MIB + 150 * GIB;
        let mut parts = extract_partitions(&disk);
        // Huge used bytes on E: exceeds D:'s 40 GiB free
        parts.push(PartitionInfo {
            disk_number: 0,
            partition_number: 4,
            drive_letter: Some("E".to_string()),
            label: Some("Big".to_string()),
            file_system: Some("NTFS".to_string()),
            offset: d_end,
            size: 48 * GIB,
            used_bytes: Some(45 * GIB),
            free_bytes: Some(3 * GIB),
            gpt_type: Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string()),
            mbr_type: None,
            role: PartitionRole::Data,
            is_system: false,
            is_boot: false,
            is_active: false,
            is_hidden: false,
            is_readonly: false,
            is_protected: false,
        });
        disk.segments = compute_segments(0, disk.size, &PartitionStyle::Gpt, parts);

        // Insufficient space on D:
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::MergePartitions {
                disk_number: 0,
                target_partition_number: 3,
                source_partition_number: 4,
                merge_folder_name: "Merged".to_string(),
            }
        )
        .is_err());

        // Merging C: into EFI blocked
        assert!(validate_operation(
            &[disk],
            &PendingOperation::MergePartitions {
                disk_number: 0,
                target_partition_number: 1,
                source_partition_number: 2,
                merge_folder_name: "Merged".to_string(),
            }
        )
        .is_err());
    }

    #[test]
    fn hide_and_unhide_partition_simulation() {
        let disk = sample_system_disk();

        // Hiding C: must be blocked
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::SetPartitionHidden {
                disk_number: 0,
                partition_number: 2,
                hidden: true,
                drive_letter: Some("C".to_string()),
            }
        )
        .is_err());

        // Hiding D: succeeds and removes drive letter
        let hidden = simulate_plan(
            &[disk],
            &[PendingOperation::SetPartitionHidden {
                disk_number: 0,
                partition_number: 3,
                hidden: true,
                drive_letter: Some("D".to_string()),
            }],
        )
        .expect("hiding data partition should succeed");
        let d_hidden = hidden[0].partitions()[2];
        assert!(d_hidden.is_hidden);
        assert!(d_hidden.drive_letter.is_none());

        // Unhiding D: sets is_hidden = false
        let unhidden = simulate_plan(
            &hidden,
            &[PendingOperation::SetPartitionHidden {
                disk_number: 0,
                partition_number: 3,
                hidden: false,
                drive_letter: None,
            }],
        )
        .expect("unhiding data partition should succeed");
        assert!(!unhidden[0].partitions()[2].is_hidden);
    }

    #[test]
    fn shrink_c_then_absorb_left_into_d_simulation() {
        let disk = sample_system_disk();
        let c_offset = 301 * ONE_MIB;

        let ops = vec![
            PendingOperation::ResizePartition {
                disk_number: 0,
                partition_number: 2,
                target_size_bytes: 70 * GIB,
            },
            PendingOperation::AbsorbLeftUnallocated {
                disk_number: 0,
                partition_number: 3,
                unallocated_offset: c_offset + 70 * GIB,
                unallocated_size: 30 * GIB,
            },
        ];

        let after = simulate_plan(&[disk], &ops).expect("shrink C then absorb left into D should succeed");
        let parts = after[0].partitions();
        assert_eq!(parts[1].drive_letter.as_deref(), Some("C"));
        assert_eq!(parts[1].size, 70 * GIB);
        assert_eq!(parts[2].drive_letter.as_deref(), Some("D"));
        assert_eq!(parts[2].offset, c_offset + 70 * GIB);
        assert_eq!(parts[2].size, 80 * GIB);
        assert_eq!(parts[2].free_bytes, Some(70 * GIB));
    }

    #[test]
    fn blocks_absorb_left_when_too_small_or_protected() {
        let disk = sample_system_disk();
        let c_offset = 301 * ONE_MIB;

        // Shrink C: by only 5 GiB while D: uses 10 GiB -> must fail validation
        let ops_too_small = vec![
            PendingOperation::ResizePartition {
                disk_number: 0,
                partition_number: 2,
                target_size_bytes: 95 * GIB,
            },
            PendingOperation::AbsorbLeftUnallocated {
                disk_number: 0,
                partition_number: 3,
                unallocated_offset: c_offset + 95 * GIB,
                unallocated_size: 5 * GIB,
            },
        ];
        assert!(simulate_plan(&[disk.clone()], &ops_too_small).is_err());

        // Attempt to absorb left into protected C: -> must fail validation
        assert!(validate_operation(
            &[disk],
            &PendingOperation::AbsorbLeftUnallocated {
                disk_number: 0,
                partition_number: 2,
                unallocated_offset: ONE_MIB,
                unallocated_size: 300 * ONE_MIB,
            }
        )
        .is_err());
    }

    #[test]
    fn convert_fat32_to_ntfs_and_guardrails() {
        let mut disk = sample_system_disk();
        let d_end = 301 * ONE_MIB + 150 * GIB;
        let mut parts = extract_partitions(&disk);
        parts.push(PartitionInfo {
            disk_number: 0,
            partition_number: 4,
            drive_letter: Some("E".to_string()),
            label: Some("USB".to_string()),
            file_system: Some("FAT32".to_string()),
            offset: d_end,
            size: 16 * GIB,
            used_bytes: Some(2 * GIB),
            free_bytes: Some(14 * GIB),
            gpt_type: Some("{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}".to_string()),
            mbr_type: None,
            role: PartitionRole::Data,
            is_system: false,
            is_boot: false,
            is_active: false,
            is_hidden: false,
            is_readonly: false,
            is_protected: false,
        });
        disk.segments = compute_segments(0, disk.size, &PartitionStyle::Gpt, parts);

        // Converting FAT32 data partition E: succeeds
        let after = simulate_plan(
            &[disk.clone()],
            &[PendingOperation::ConvertFat32ToNtfs {
                disk_number: 0,
                partition_number: 4,
                drive_letter: Some("E".to_string()),
            }],
        )
        .expect("FAT32 -> NTFS conversion should succeed");
        assert_eq!(after[0].partitions()[3].file_system.as_deref(), Some("NTFS"));

        // Converting NTFS D: must be rejected
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::ConvertFat32ToNtfs {
                disk_number: 0,
                partition_number: 3,
                drive_letter: Some("D".to_string()),
            }
        )
        .is_err());

        // Converting EFI FAT32 must be rejected
        assert!(validate_operation(
            &[disk],
            &PendingOperation::ConvertFat32ToNtfs {
                disk_number: 0,
                partition_number: 1,
                drive_letter: None,
            }
        )
        .is_err());
    }

    #[test]
    fn wipe_partition_and_guardrails() {
        let disk = sample_system_disk();

        // Wipe D: succeeds in simulation and resets used/free/label
        let after = simulate_plan(
            &[disk.clone()],
            &[PendingOperation::WipePartition {
                disk_number: 0,
                partition_number: 3,
                drive_letter: Some("D".to_string()),
                passes: 1,
            }],
        )
        .expect("wipe data partition should succeed");
        let wiped = after[0].partitions()[2];
        assert_eq!(wiped.used_bytes, Some(0));
        assert_eq!(wiped.free_bytes, Some(wiped.size));
        assert!(wiped.label.is_none());

        // Wipe C: and EFI must be blocked
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::WipePartition {
                disk_number: 0,
                partition_number: 2,
                drive_letter: Some("C".to_string()),
                passes: 1,
            }
        )
        .is_err());
        assert!(validate_operation(
            &[disk],
            &PendingOperation::WipePartition {
                disk_number: 0,
                partition_number: 1,
                drive_letter: None,
                passes: 2,
            }
        )
        .is_err());
    }

    #[test]
    fn extend_c_from_d_simulation() {
        let disk = sample_system_disk();
        // C: 100 GiB (used 40), D: 50 GiB (used 10) -> transfer 20 GiB from D: to C:
        let after = simulate_plan(
            &[disk],
            &[PendingOperation::ExtendFromRightPartition {
                disk_number: 0,
                target_partition_number: 2,
                donor_partition_number: 3,
                transfer_bytes: 20 * GIB,
            }],
        )
        .expect("extend C from D should succeed");
        let parts = after[0].partitions();
        assert_eq!(parts[1].drive_letter.as_deref(), Some("C"));
        assert_eq!(parts[1].size, 120 * GIB);
        assert_eq!(parts[1].free_bytes, Some(80 * GIB));
        assert_eq!(parts[2].drive_letter.as_deref(), Some("D"));
        assert_eq!(parts[2].size, 30 * GIB);
        assert_eq!(parts[2].free_bytes, Some(20 * GIB));
    }

    #[test]
    fn blocks_extend_from_right_when_invalid() {
        let disk = sample_system_disk();
        // Transfer 5 GiB < D: used (10 GiB) -> blocked
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::ExtendFromRightPartition {
                disk_number: 0,
                target_partition_number: 2,
                donor_partition_number: 3,
                transfer_bytes: 5 * GIB,
            }
        )
        .is_err());
        // Transfer 45 GiB leaves only 5 GiB < D: used (10 GiB) -> blocked
        assert!(validate_operation(
            &[disk.clone()],
            &PendingOperation::ExtendFromRightPartition {
                disk_number: 0,
                target_partition_number: 2,
                donor_partition_number: 3,
                transfer_bytes: 45 * GIB,
            }
        )
        .is_err());
        // Protected C: as donor -> blocked
        assert!(validate_operation(
            &[disk],
            &PendingOperation::ExtendFromRightPartition {
                disk_number: 0,
                target_partition_number: 1,
                donor_partition_number: 2,
                transfer_bytes: 50 * GIB,
            }
        )
        .is_err());
    }
}
