use crate::audit;
use crate::models::{
    DiskHealthMetrics, DiskInfo, ExecutionProgress, ExecutionReport, OperationResult,
    PartitionInfo, PartitionStyle, PendingOperation, SupportedSizeInfo, VolumeCheckResult,
};
use crate::planner::compute_segments;
use crate::safety::{
    classify_role, describe_operation, is_protected_role, normalize_drive_letter,
    sanitize_folder_name, sanitize_label, validate_filesystem, validate_operation,
};
use serde::Deserialize;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn is_elevated() -> bool {
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut return_length = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut _),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut return_length,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

pub fn relaunch_as_admin() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("Không xác định được đường dẫn .exe: {e}"))?;
    let exe_str = HSTRING::from(exe.as_os_str());
    unsafe {
        let result = ShellExecuteW(None, w!("runas"), &exe_str, None, None, SW_SHOWNORMAL);
        if (result.0 as isize) <= 32 {
            return Err("Người dùng đã hủy hoặc không thể yêu cầu quyền Administrator.".to_string());
        }
    }
    Ok(())
}

static OS_VERSION_CACHE: OnceLock<String> = OnceLock::new();
static PS_WORKER: OnceLock<Mutex<Option<PsWorker>>> = OnceLock::new();
static CALL_COUNTER: AtomicU64 = AtomicU64::new(1);

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

struct PsWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl PsWorker {
    fn spawn() -> Result<Self, String> {
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NoLogo",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                "-",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Không thể khởi chạy PowerShell worker: {e}"))?;

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Không mở được stdin cho PowerShell worker.".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Không mở được stdout cho PowerShell worker.".to_string())?;

        let init = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Console]::InputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; Import-Module Storage -ErrorAction SilentlyContinue; [Console]::WriteLine('__MAIDISK_READY__')\n";
        stdin
            .write_all(init.as_bytes())
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Không khởi tạo được PowerShell worker: {e}"))?;

        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        loop {
            line.clear();
            let n = reader
                .read_line(&mut line)
                .map_err(|e| format!("Lỗi đọc handshake PowerShell worker: {e}"))?;
            if n == 0 {
                return Err("PowerShell worker thoát bất thường khi khởi tạo.".to_string());
            }
            if line.trim() == "__MAIDISK_READY__" {
                break;
            }
        }

        Ok(Self {
            child,
            stdin,
            stdout: reader,
        })
    }

    fn exec(&mut self, script: &str, env_vars: &[(&str, &str)]) -> Result<Result<String, String>, String> {
        let id = CALL_COUNTER.fetch_add(1, Ordering::Relaxed);
        let ok_marker = format!("__MAIDISK_OK_{id}__");
        let err_marker = format!("__MAIDISK_ERR_{id}__");

        let mut set_env = String::new();
        let mut clear_env = String::new();
        for (k, v) in env_vars {
            let b64_v = base64_encode(v.as_bytes());
            set_env.push_str(&format!(
                "$env:{k}=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{b64_v}'));"
            ));
            clear_env.push_str(&format!("Remove-Item Env:{k} -ErrorAction SilentlyContinue;"));
        }

        let b64_script = base64_encode(script.as_bytes());
        let line_cmd = format!(
            "& {{ $ErrorActionPreference='Stop'; {set_env} try {{ $__o = [scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{b64_script}'))).Invoke(); if ($null -ne $__o) {{ foreach ($__i in $__o) {{ if ($null -ne $__i) {{ [Console]::WriteLine([string]$__i) }} }} }}; [Console]::WriteLine('{ok_marker}') }} catch {{ [Console]::WriteLine($_.Exception.Message); [Console]::WriteLine('{err_marker}') }} finally {{ {clear_env} }} }}\n"
        );

        self.stdin
            .write_all(line_cmd.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("Lỗi gửi lệnh tới PowerShell worker: {e}"))?;

        let mut out = String::new();
        let mut buf = String::new();
        loop {
            buf.clear();
            let n = self
                .stdout
                .read_line(&mut buf)
                .map_err(|e| format!("Lỗi đọc kết quả PowerShell worker: {e}"))?;
            if n == 0 {
                return Err("PowerShell worker đã đóng đột ngột.".to_string());
            }
            let trimmed = buf.trim_end_matches(&['\r', '\n'][..]);
            if trimmed == ok_marker {
                return Ok(Ok(out));
            }
            if trimmed == err_marker {
                let err_msg = out.trim().to_string();
                return Ok(Err(if err_msg.is_empty() {
                    "Lệnh PowerShell thất bại.".to_string()
                } else {
                    err_msg
                }));
            }
            out.push_str(&buf);
        }
    }
}

impl Drop for PsWorker {
    fn drop(&mut self) {
        let _ = self.stdin.write_all(b"exit\n");
        let _ = self.stdin.flush();
        let _ = self.child.kill();
    }
}

pub fn get_os_version() -> String {
    OS_VERSION_CACHE
        .get_or_init(|| {
            run_powershell(
                r#"$os = Get-CimInstance Win32_OperatingSystem; "$($os.Caption) ($($os.Version))""#,
                &[],
            )
            .unwrap_or_else(|_| "Windows".to_string())
            .trim()
            .to_string()
        })
        .clone()
}

fn run_powershell(script: &str, env_vars: &[(&str, &str)]) -> Result<String, String> {
    let lock = PS_WORKER.get_or_init(|| Mutex::new(None));
    let mut guard = lock
        .lock()
        .map_err(|_| "PowerShell worker mutex bị lỗi.".to_string())?;

    for attempt in 0..2 {
        if guard.is_none() {
            *guard = Some(PsWorker::spawn()?);
        }
        let worker = guard.as_mut().unwrap();
        match worker.exec(script, env_vars) {
            Ok(inner) => return inner,
            Err(pipe_err) => {
                // Drop broken worker and retry once on a fresh session
                *guard = None;
                if attempt == 1 {
                    return Err(pipe_err);
                }
            }
        }
    }

    Err("Không thể thực thi lệnh PowerShell.".to_string())
}

fn run_diskpart(script: &str) -> Result<String, String> {
    let mut child = Command::new("diskpart.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Không thể khởi chạy diskpart.exe: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(script.as_bytes())
            .map_err(|e| format!("Không ghi được lệnh vào diskpart: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Lỗi chờ diskpart hoàn tất: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !output.status.success() {
        return Err(if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        });
    }
    Ok(stdout)
}

#[derive(Debug, Deserialize)]
struct RawSnapshot {
    disks: Vec<RawDisk>,
    partitions: Vec<RawPartition>,
    volumes: Vec<RawVolume>,
}

#[derive(Debug, Deserialize)]
struct RawDisk {
    number: u32,
    friendly_name: Option<String>,
    serial_number: Option<String>,
    size: Option<u64>,
    allocated_size: Option<u64>,
    partition_style: Option<String>,
    bus_type: Option<String>,
    media_type: Option<String>,
    health_status: Option<String>,
    operational_status: Option<String>,
    is_system: Option<bool>,
    is_boot: Option<bool>,
    is_offline: Option<bool>,
    is_readonly: Option<bool>,
    logical_sector_size: Option<u32>,
    physical_sector_size: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct RawPartition {
    disk_number: u32,
    partition_number: u32,
    drive_letter: Option<String>,
    offset: Option<u64>,
    size: Option<u64>,
    gpt_type: Option<String>,
    mbr_type: Option<u32>,
    is_system: Option<bool>,
    is_boot: Option<bool>,
    is_active: Option<bool>,
    is_hidden: Option<bool>,
    is_readonly: Option<bool>,
    access_paths: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct RawVolume {
    drive_letter: Option<String>,
    unique_id: Option<String>,
    label: Option<String>,
    file_system: Option<String>,
    size: Option<u64>,
    size_remaining: Option<u64>,
}

pub fn list_disks() -> Result<Vec<DiskInfo>, String> {
    let script = r#"
$physMap = @{}
try {
    Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
        $physMap["$($_.DeviceId)"] = [string]$_.MediaType
    }
} catch {}

$disks = @(Get-Disk | Sort-Object Number | ForEach-Object {
    $mt = $physMap["$($_.Number)"]
    if ([string]::IsNullOrWhiteSpace($mt) -or $mt -eq 'Unspecified') {
        $mt = if ($_.BusType -eq 'File Backed Virtual') { 'Virtual' } else { 'Drive' }
    }
    [PSCustomObject]@{
        number = [uint32]$_.Number
        friendly_name = [string]$_.FriendlyName
        serial_number = [string]$_.SerialNumber
        size = [uint64]$_.Size
        allocated_size = [uint64]$_.AllocatedSize
        partition_style = [string]$_.PartitionStyle
        bus_type = [string]$_.BusType
        media_type = [string]$mt
        health_status = [string]$_.HealthStatus
        operational_status = [string]$_.OperationalStatus
        is_system = [bool]$_.IsSystem
        is_boot = [bool]$_.IsBoot
        is_offline = [bool]$_.IsOffline
        is_readonly = [bool]$_.IsReadOnly
        logical_sector_size = [uint32]$_.LogicalSectorSize
        physical_sector_size = [uint32]$_.PhysicalSectorSize
    }
})

$parts = @()
try {
    $parts = @(Get-Partition -ErrorAction SilentlyContinue | Sort-Object DiskNumber, Offset | ForEach-Object {
        $dl = $null
        if ($_.DriveLetter -and [int]$_.DriveLetter -ne 0) {
            $dl = ([string]$_.DriveLetter).Trim()
        }
        $mbr = $null
        if ($null -ne $_.MbrType) { $mbr = [uint32]$_.MbrType }
        $paths = @()
        if ($_.AccessPaths) { $paths = @($_.AccessPaths | ForEach-Object { [string]$_ }) }
        [PSCustomObject]@{
            disk_number = [uint32]$_.DiskNumber
            partition_number = [uint32]$_.PartitionNumber
            drive_letter = $dl
            offset = [uint64]$_.Offset
            size = [uint64]$_.Size
            gpt_type = if ($_.GptType) { [string]$_.GptType } else { $null }
            mbr_type = $mbr
            is_system = [bool]$_.IsSystem
            is_boot = [bool]$_.IsBoot
            is_active = [bool]$_.IsActive
            is_hidden = [bool]$_.IsHidden
            is_readonly = [bool]$_.IsReadOnly
            access_paths = $paths
        }
    })
} catch {}

$vols = @()
try {
    $vols = @(Get-Volume -ErrorAction SilentlyContinue | ForEach-Object {
        $dl = $null
        if ($_.DriveLetter -and [int]$_.DriveLetter -ne 0) {
            $dl = ([string]$_.DriveLetter).Trim()
        }
        [PSCustomObject]@{
            drive_letter = $dl
            unique_id = if ($_.UniqueId) { [string]$_.UniqueId } else { $null }
            label = if ($_.FileSystemLabel) { [string]$_.FileSystemLabel } else { $null }
            file_system = if ($_.FileSystem) { [string]$_.FileSystem } else { $null }
            size = if ($null -ne $_.Size) { [uint64]$_.Size } else { $null }
            size_remaining = if ($null -ne $_.SizeRemaining) { [uint64]$_.SizeRemaining } else { $null }
        }
    })
} catch {}

[PSCustomObject]@{
    disks = $disks
    partitions = $parts
    volumes = $vols
} | ConvertTo-Json -Depth 5 -Compress
"#;

    let json = run_powershell(script, &[])?;
    let trimmed = json.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let snapshot: RawSnapshot =
        serde_json::from_str(trimmed).map_err(|e| format!("Lỗi phân tích JSON ổ đĩa: {e}"))?;

    let mut result = Vec::new();
    for rd in snapshot.disks {
        let style = PartitionStyle::from_str_lossy(rd.partition_style.as_deref().unwrap_or("RAW"));
        let disk_size = rd.size.unwrap_or(0);

        let parts: Vec<PartitionInfo> = snapshot
            .partitions
            .iter()
            .filter(|p| p.disk_number == rd.number)
            .map(|rp| {
                let matched_vol = snapshot.volumes.iter().find(|v| {
                    if let (Some(ref pdl), Some(ref vdl)) = (&rp.drive_letter, &v.drive_letter) {
                        if pdl.eq_ignore_ascii_case(vdl) {
                            return true;
                        }
                    }
                    if let (Some(ref uid), Some(ref paths)) = (&v.unique_id, &rp.access_paths) {
                        if paths.iter().any(|ap| ap.eq_ignore_ascii_case(uid)) {
                            return true;
                        }
                    }
                    false
                });

                let (label, file_system, used_bytes, free_bytes) = if let Some(v) = matched_vol {
                    let total = v.size.unwrap_or(rp.size.unwrap_or(0));
                    let free = v.size_remaining;
                    let used = free.map(|f| total.saturating_sub(f));
                    (
                        v.label.clone().filter(|s| !s.is_empty()),
                        v.file_system.clone().filter(|s| !s.is_empty()),
                        used,
                        free,
                    )
                } else {
                    (None, None, None, None)
                };

                let is_system = rp.is_system.unwrap_or(false);
                let is_boot = rp.is_boot.unwrap_or(false);
                let role = classify_role(rp.gpt_type.as_deref(), is_system, is_boot, rp.mbr_type);
                let is_protected = is_protected_role(&role);

                PartitionInfo {
                    disk_number: rp.disk_number,
                    partition_number: rp.partition_number,
                    drive_letter: rp.drive_letter.clone().filter(|s| !s.is_empty()),
                    label,
                    file_system,
                    offset: rp.offset.unwrap_or(0),
                    size: rp.size.unwrap_or(0),
                    used_bytes,
                    free_bytes,
                    gpt_type: rp.gpt_type.clone(),
                    mbr_type: rp.mbr_type,
                    role,
                    is_system,
                    is_boot,
                    is_active: rp.is_active.unwrap_or(false),
                    is_hidden: rp.is_hidden.unwrap_or(false),
                    is_readonly: rp.is_readonly.unwrap_or(false),
                    is_protected,
                }
            })
            .collect();

        let segments = compute_segments(rd.number, disk_size, &style, parts);

        result.push(DiskInfo {
            number: rd.number,
            friendly_name: rd
                .friendly_name
                .unwrap_or_else(|| format!("Disk {}", rd.number)),
            serial_number: rd.serial_number.unwrap_or_default().trim().to_string(),
            size: disk_size,
            allocated_size: rd.allocated_size.unwrap_or(0),
            partition_style: style,
            bus_type: rd.bus_type.unwrap_or_else(|| "Unknown".to_string()),
            media_type: rd.media_type.unwrap_or_else(|| "Drive".to_string()),
            health_status: rd.health_status.unwrap_or_else(|| "Unknown".to_string()),
            operational_status: rd
                .operational_status
                .unwrap_or_else(|| "Unknown".to_string()),
            is_system: rd.is_system.unwrap_or(false),
            is_boot: rd.is_boot.unwrap_or(false),
            is_offline: rd.is_offline.unwrap_or(false),
            is_readonly: rd.is_readonly.unwrap_or(false),
            logical_sector_size: rd.logical_sector_size.unwrap_or(512),
            physical_sector_size: rd.physical_sector_size.unwrap_or(512),
            segments,
        });
    }

    Ok(result)
}

pub fn get_supported_size(disk_number: u32, partition_number: u32) -> Result<SupportedSizeInfo, String> {
    let script = format!(
        r#"$s = Get-PartitionSupportedSize -DiskNumber {disk_number} -PartitionNumber {partition_number}
[PSCustomObject]@{{ sizeMin = [uint64]$s.SizeMin; sizeMax = [uint64]$s.SizeMax }} | ConvertTo-Json -Compress"#
    );
    let json = run_powershell(&script, &[])?;
    serde_json::from_str::<SupportedSizeInfo>(json.trim())
        .map_err(|e| format!("Không đọc được kích thước hỗ trợ: {e}"))
}

fn op_kind(op: &PendingOperation) -> &'static str {
    match op {
        PendingOperation::ResizePartition { .. } => "ResizePartition",
        PendingOperation::CreatePartition { .. } => "CreatePartition",
        PendingOperation::DeletePartition { .. } => "DeletePartition",
        PendingOperation::FormatVolume { .. } => "FormatVolume",
        PendingOperation::ChangeDriveLetter { .. } => "ChangeDriveLetter",
        PendingOperation::SetVolumeLabel { .. } => "SetVolumeLabel",
        PendingOperation::InitializeDisk { .. } => "InitializeDisk",
        PendingOperation::ConvertDiskStyle { .. } => "ConvertDiskStyle",
        PendingOperation::SetDiskOffline { .. } => "SetDiskOffline",
        PendingOperation::SetDiskReadOnly { .. } => "SetDiskReadOnly",
        PendingOperation::MergePartitions { .. } => "MergePartitions",
        PendingOperation::SetPartitionHidden { .. } => "SetPartitionHidden",
        PendingOperation::AbsorbLeftUnallocated { .. } => "AbsorbLeftUnallocated",
        PendingOperation::ConvertFat32ToNtfs { .. } => "ConvertFat32ToNtfs",
        PendingOperation::WipePartition { .. } => "WipePartition",
        PendingOperation::ExtendFromRightPartition { .. } => "ExtendFromRightPartition",
    }
}

fn execute_single_op(op: &PendingOperation) -> Result<String, String> {
    match op {
        PendingOperation::ResizePartition {
            disk_number,
            partition_number,
            target_size_bytes,
        } => {
            let script = format!(
                r#"$sup = Get-PartitionSupportedSize -DiskNumber {disk_number} -PartitionNumber {partition_number}
$target = [uint64]{target_size_bytes}
$tol = [uint64](16 * 1048576)
if ($target -lt $sup.SizeMin) {{
    if (($sup.SizeMin - $target) -le $tol) {{
        $target = [uint64]$sup.SizeMin
    }} else {{
        throw "Dung lượng mục tiêu nhỏ hơn giới hạn tối thiểu hệ thống cho phép ($([math]::Round($sup.SizeMin/1MB)) MB)."
    }}
}}
if ($target -gt $sup.SizeMax) {{
    if (($target - $sup.SizeMax) -le $tol) {{
        $target = [uint64]$sup.SizeMax
    }} else {{
        throw "Dung lượng mục tiêu vượt quá giới hạn tối đa có thể mở rộng ($([math]::Round($sup.SizeMax/1MB)) MB)."
    }}
}}
Resize-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number} -Size $target -Confirm:$false
"Đã thay đổi kích thước phân vùng thành công.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::CreatePartition {
            disk_number,
            offset_bytes,
            size_bytes,
            drive_letter,
            file_system,
            label,
            quick_format,
        } => {
            let fs = validate_filesystem(file_system, *size_bytes)?;
            let clean_label = sanitize_label(label, &fs);
            let letter_val = match drive_letter {
                Some(l) if !l.trim().is_empty() => normalize_drive_letter(l)?,
                _ => String::new(),
            };
            let full_flag = if *quick_format { "$false" } else { "$true" };

            let script = format!(
                r#"$params = @{{ DiskNumber = {disk_number}; Size = [uint64]{size_bytes}; Offset = [uint64]{offset_bytes} }}
if (-not [string]::IsNullOrEmpty($env:MAIDISK_LETTER)) {{
    $params['DriveLetter'] = $env:MAIDISK_LETTER
}}
try {{
    $p = New-Partition @params
}} catch {{
    # Retry letting Windows pick exact aligned offset inside free gap
    $params.Remove('Offset')
    try {{
        $p = New-Partition @params
    }} catch {{
        # Final fallback for full-gap rounding: use remaining maximum size
        $params.Remove('Size')
        $params['UseMaximumSize'] = $true
        $p = New-Partition @params
    }}
}}
$fmtParams = @{{
    Partition = $p
    FileSystem = $env:MAIDISK_FS
    Confirm = $false
    Force = $true
}}
if (-not [string]::IsNullOrEmpty($env:MAIDISK_LABEL)) {{
    $fmtParams['NewFileSystemLabel'] = $env:MAIDISK_LABEL
}}
if ({full_flag}) {{
    $fmtParams['Full'] = $true
}}
Format-Volume @fmtParams | Out-Null
Start-Sleep -Milliseconds 400
"Đã tạo và định dạng phân vùng mới thành công.""#
            );

            run_powershell(
                &script,
                &[
                    ("MAIDISK_LETTER", &letter_val),
                    ("MAIDISK_FS", &fs),
                    ("MAIDISK_LABEL", &clean_label),
                ],
            )
        }
        PendingOperation::DeletePartition {
            disk_number,
            partition_number,
        } => {
            let script = format!(
                r#"Remove-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number} -Confirm:$false
"Đã xóa phân vùng thành công.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::FormatVolume {
            disk_number,
            partition_number,
            file_system,
            label,
            quick,
            ..
        } => {
            let fs = if file_system.eq_ignore_ascii_case("EXFAT") {
                "exFAT".to_string()
            } else {
                file_system.to_ascii_uppercase()
            };
            let clean_label = sanitize_label(label, &fs);
            let full_flag = if *quick { "$false" } else { "$true" };
            let script = format!(
                r#"$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
$fmtParams = @{{
    Partition = $p
    FileSystem = $env:MAIDISK_FS
    Confirm = $false
    Force = $true
}}
if (-not [string]::IsNullOrEmpty($env:MAIDISK_LABEL)) {{
    $fmtParams['NewFileSystemLabel'] = $env:MAIDISK_LABEL
}}
if ({full_flag}) {{
    $fmtParams['Full'] = $true
}}
Format-Volume @fmtParams | Out-Null
"Đã định dạng phân vùng thành công.""#
            );
            run_powershell(
                &script,
                &[("MAIDISK_FS", &fs), ("MAIDISK_LABEL", &clean_label)],
            )
        }
        PendingOperation::ChangeDriveLetter {
            disk_number,
            partition_number,
            old_letter,
            new_letter,
        } => {
            let old_val = old_letter
                .as_deref()
                .map(|s| s.trim().trim_end_matches(':').to_ascii_uppercase())
                .unwrap_or_default();
            let new_val = match new_letter {
                Some(l) if !l.trim().is_empty() => normalize_drive_letter(l)?,
                _ => String::new(),
            };
            let script = format!(
                r#"if ([string]::IsNullOrEmpty($env:MAIDISK_NEW)) {{
    if (-not [string]::IsNullOrEmpty($env:MAIDISK_OLD)) {{
        Remove-PartitionAccessPath -DiskNumber {disk_number} -PartitionNumber {partition_number} -AccessPath "$($env:MAIDISK_OLD):\"
    }}
    "Đã gỡ ký tự ổ đĩa thành công."
}} else {{
    Set-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number} -NewDriveLetter $env:MAIDISK_NEW
    "Đã đổi ký tự ổ đĩa thành $($env:MAIDISK_NEW): thành công."
}}"#
            );
            run_powershell(
                &script,
                &[("MAIDISK_OLD", &old_val), ("MAIDISK_NEW", &new_val)],
            )
        }
        PendingOperation::SetVolumeLabel {
            disk_number,
            partition_number,
            drive_letter,
            new_label,
        } => {
            let dl_val = drive_letter
                .as_deref()
                .map(|s| s.trim().trim_end_matches(':').to_ascii_uppercase())
                .unwrap_or_default();
            let clean_label = sanitize_label(new_label, "NTFS");
            let script = format!(
                r#"$lbl = if ([string]::IsNullOrEmpty($env:MAIDISK_LABEL)) {{ "" }} else {{ $env:MAIDISK_LABEL }}
if (-not [string]::IsNullOrEmpty($env:MAIDISK_DL)) {{
    Set-Volume -DriveLetter $env:MAIDISK_DL -NewFileSystemLabel $lbl
}} else {{
    $p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
    $v = $p | Get-Volume
    Set-Volume -InputObject $v -NewFileSystemLabel $lbl
}}
"Đã đổi nhãn volume thành công.""#
            );
            run_powershell(
                &script,
                &[("MAIDISK_DL", &dl_val), ("MAIDISK_LABEL", &clean_label)],
            )
        }
        PendingOperation::InitializeDisk {
            disk_number,
            partition_style,
        } => {
            let style = partition_style.trim().to_ascii_uppercase();
            if style != "GPT" && style != "MBR" {
                return Err(format!("Chuẩn bảng phân vùng không hợp lệ: '{partition_style}'"));
            }
            let script = format!(
                r#"Initialize-Disk -Number {disk_number} -PartitionStyle {style} -Confirm:$false
"Đã khởi tạo Disk {disk_number} theo chuẩn {style}.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::ConvertDiskStyle {
            disk_number,
            target_style,
        } => {
            let style = target_style.trim().to_ascii_uppercase();
            if style != "GPT" && style != "MBR" {
                return Err(format!("Chuẩn bảng phân vùng không hợp lệ: '{target_style}'"));
            }
            let script = format!(
                r#"Clear-Disk -Number {disk_number} -RemoveData:$false -Confirm:$false
Initialize-Disk -Number {disk_number} -PartitionStyle {style} -Confirm:$false
"Đã chuyển đổi Disk {disk_number} sang chuẩn {style}.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::SetDiskOffline {
            disk_number,
            offline,
        } => {
            let val = if *offline { "$true" } else { "$false" };
            let script = format!(
                r#"Set-Disk -Number {disk_number} -IsOffline {val}
"Đã cập nhật trạng thái Online/Offline cho Disk {disk_number}.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::SetDiskReadOnly {
            disk_number,
            read_only,
        } => {
            let val = if *read_only { "$true" } else { "$false" };
            let script = format!(
                r#"Set-Disk -Number {disk_number} -IsReadOnly {val}
"Đã cập nhật chế độ Read-only cho Disk {disk_number}.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::MergePartitions {
            disk_number,
            target_partition_number,
            source_partition_number,
            merge_folder_name,
        } => {
            let safe_folder = sanitize_folder_name(merge_folder_name);
            let script = format!(
                r#"$tgt = Get-Partition -DiskNumber {disk_number} -PartitionNumber {target_partition_number}
$src = Get-Partition -DiskNumber {disk_number} -PartitionNumber {source_partition_number}
if (-not $tgt.DriveLetter -or [int]$tgt.DriveLetter -eq 0) {{ throw "Phân vùng đích chưa có ký tự ổ đĩa." }}
if (-not $src.DriveLetter -or [int]$src.DriveLetter -eq 0) {{ throw "Phân vùng nguồn chưa có ký tự ổ đĩa." }}
$tDL = ([string]$tgt.DriveLetter).Trim()
$sDL = ([string]$src.DriveLetter).Trim()
$dest = "$($tDL):\$($env:MAIDISK_FOLDER)"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$rcArgs = @(
    "$($sDL):\",
    $dest,
    "/E",
    "/COPY:DAT",
    "/XJ",
    "/MT:16",
    "/R:2",
    "/W:2",
    "/XD", "System Volume Information", "`$RECYCLE.BIN",
    "/NFL", "/NDL", "/NJH", "/NJS"
)
& robocopy.exe @rcArgs | Out-Null
$rcCode = $LASTEXITCODE
if ($rcCode -ge 8) {{
    throw "Sao chép dữ liệu bằng Robocopy gặp lỗi (mã $rcCode). Đã dừng an toàn — phân vùng nguồn $($sDL): CHƯA bị xóa."
}}
Get-Partition -DriveLetter $sDL | Remove-Partition -Confirm:$false
Start-Sleep -Milliseconds 600
$tgtNow = Get-Partition -DriveLetter $tDL
$sup = Get-PartitionSupportedSize -DiskNumber $tgtNow.DiskNumber -PartitionNumber $tgtNow.PartitionNumber
Resize-Partition -DiskNumber $tgtNow.DiskNumber -PartitionNumber $tgtNow.PartitionNumber -Size $sup.SizeMax -Confirm:$false
"Đã gộp an toàn phân vùng $($sDL): vào $($tDL):\$($env:MAIDISK_FOLDER) và mở rộng dung lượng tối đa (robocopy code $rcCode)." "#
            );
            run_powershell(&script, &[("MAIDISK_FOLDER", &safe_folder)])
        }
        PendingOperation::SetPartitionHidden {
            disk_number,
            partition_number,
            hidden,
            ..
        } => {
            let script = if *hidden {
                format!(
                    r#"$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
if ($p.DriveLetter -and [int]$p.DriveLetter -ne 0) {{
    $dl = ([string]$p.DriveLetter).Trim()
    Remove-PartitionAccessPath -DiskNumber {disk_number} -PartitionNumber {partition_number} -AccessPath "$($dl):\"
}}
try {{
    Set-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number} -IsHidden $true
}} catch {{
    # MBR disks may not support -IsHidden; removing drive letter already hides it from File Explorer.
}}
"Đã ẩn phân vùng thành công.""#
                )
            } else {
                format!(
                    r#"try {{
    Set-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number} -IsHidden $false
}} catch {{}}
$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
if (-not $p.DriveLetter -or [int]$p.DriveLetter -eq 0) {{
    Add-PartitionAccessPath -DiskNumber {disk_number} -PartitionNumber {partition_number} -AssignDriveLetter
}}
"Đã hiện lại phân vùng và cấp ký tự ổ đĩa thành công.""#
                )
            };
            run_powershell(&script, &[])
        }
        PendingOperation::AbsorbLeftUnallocated {
            disk_number,
            partition_number,
            ..
        } => {
            let script = format!(
                r#"$oldPart = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
if (-not $oldPart.DriveLetter -or [int]$oldPart.DriveLetter -eq 0) {{
    throw "Phân vùng đích chưa có ký tự ổ đĩa."
}}
$origDL = ([string]$oldPart.DriveLetter).Trim()
$oldVol = $oldPart | Get-Volume
$fs = if ($oldVol.FileSystem) {{ [string]$oldVol.FileSystem }} else {{ "NTFS" }}
$lbl = if ($oldVol.FileSystemLabel) {{ [string]$oldVol.FileSystemLabel }} else {{ "" }}
$usedBytes = [uint64]($oldVol.Size - $oldVol.SizeRemaining)

$prevPart = Get-Partition -DiskNumber {disk_number} | Where-Object {{ ($_.Offset + $_.Size) -le $oldPart.Offset }} | Sort-Object Offset | Select-Object -Last 1
$rawStart = if ($prevPart) {{ [uint64]($prevPart.Offset + $prevPart.Size) }} else {{ [uint64]1048576 }}
$oneMb = [uint64]1048576
$gapStart = [uint64]([math]::Ceiling($rawStart / $oneMb) * $oneMb)
$rawGapSize = [uint64]$oldPart.Offset - $gapStart
$gapSize = [uint64]([math]::Floor($rawGapSize / $oneMb) * $oneMb)

if ($gapSize -lt ($usedBytes + 64 * $oneMb)) {{
    throw "Vùng trống bên trái không đủ dung lượng để sao chép an toàn toàn bộ dữ liệu trên $($origDL):."
}}

$usedLetters = @(Get-Volume | Where-Object {{ $_.DriveLetter }} | ForEach-Object {{ ([string]$_.DriveLetter).ToUpper() }})
$tempDL = @('Z','Y','X','W','V','U','T','S','R','Q','P','O','N','M','L','K','J','I','H','G','F','E') | Where-Object {{ $usedLetters -notcontains $_ }} | Select-Object -First 1
if (-not $tempDL) {{
    throw "Không tìm thấy ký tự ổ đĩa tạm trống."
}}

try {{
    $newPart = New-Partition -DiskNumber {disk_number} -Offset $gapStart -Size $gapSize -DriveLetter $tempDL
}} catch {{
    $safeSize = $gapSize - (2 * $oneMb)
    $newPart = New-Partition -DiskNumber {disk_number} -Offset $gapStart -Size $safeSize -DriveLetter $tempDL
}}

$fmtParams = @{{
    Partition = $newPart
    FileSystem = $fs
    Confirm = $false
    Force = $true
}}
if (-not [string]::IsNullOrEmpty($lbl)) {{
    $fmtParams['NewFileSystemLabel'] = $lbl
}}
Format-Volume @fmtParams | Out-Null

# Wait up to 10 seconds for the newly formatted temporary volume to mount
$mounted = $false
for ($i = 0; $i -lt 20; $i++) {{
    if (Test-Path "$($tempDL):\") {{
        $mounted = $true
        break
    }}
    Start-Sleep -Milliseconds 500
}}
if (-not $mounted) {{
    Get-Partition -DriveLetter $tempDL -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false -ErrorAction SilentlyContinue
    throw "Phân vùng tạm $($tempDL): không tự gắn (mount) sau khi định dạng. Đã hủy an toàn — ổ $($origDL): gốc KHÔNG bị ảnh hưởng."
}}

$rcArgs = @(
    "$($origDL):\",
    "$($tempDL):\",
    "/E",
    "/COPY:DAT",
    "/XJ",
    "/MT:16",
    "/R:2",
    "/W:2",
    "/XD", "System Volume Information", "`$RECYCLE.BIN",
    "/NFL", "/NDL", "/NJH", "/NJS"
)
& robocopy.exe @rcArgs | Out-Null
$rcCode = $LASTEXITCODE
if ($rcCode -ge 8) {{
    Get-Partition -DriveLetter $tempDL -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false -ErrorAction SilentlyContinue
    throw "Robocopy gặp lỗi (mã $rcCode). Đã hoàn tác phân vùng tạm — phân vùng $($origDL): gốc KHÔNG bị xóa."
}}

# Delete old partition and ALWAYS re-fetch the new partition by DriveLetter (never stale PartitionNumber!)
Get-Partition -DriveLetter $origDL | Remove-Partition -Confirm:$false
Start-Sleep -Milliseconds 800
$np = Get-Partition -DriveLetter $tempDL
$sup = Get-PartitionSupportedSize -DiskNumber $np.DiskNumber -PartitionNumber $np.PartitionNumber
Resize-Partition -DiskNumber $np.DiskNumber -PartitionNumber $np.PartitionNumber -Size $sup.SizeMax -Confirm:$false
$np = Get-Partition -DriveLetter $tempDL
$np | Set-Partition -NewDriveLetter $origDL
"Đã gộp an toàn vùng trống bên trái vào ổ $($origDL): và giữ nguyên dữ liệu (robocopy code $rcCode)." "#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::ConvertFat32ToNtfs {
            disk_number,
            partition_number,
            ..
        } => {
            let script = format!(
                r#"$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
if (-not $p.DriveLetter -or [int]$p.DriveLetter -eq 0) {{ throw "Phân vùng chưa có ký tự ổ đĩa." }}
$dl = ([string]$p.DriveLetter).Trim()
& convert.exe "$($dl):" /FS:NTFS /NoSecurity /X | Out-Null
$code = $LASTEXITCODE
if ($code -ne 0) {{
    throw "Lệnh convert.exe thất bại (mã thoát $code). Đảm bảo ổ $($dl): không có tiến trình đang khóa file."
}}
"Đã chuyển đổi ổ $($dl): từ FAT32 sang NTFS không mất dữ liệu.""#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::WipePartition {
            disk_number,
            partition_number,
            passes,
            ..
        } => {
            let extra_cipher = if *passes >= 2 {
                r#"if ($p.DriveLetter -and [int]$p.DriveLetter -ne 0) {
    $dl = ([string]$p.DriveLetter).Trim()
    & cipher.exe "/w:$($dl):" | Out-Null
}"#
            } else {
                ""
            };
            let script = format!(
                r#"$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
Format-Volume -Partition $p -FileSystem NTFS -Full -Confirm:$false -Force | Out-Null
$p = Get-Partition -DiskNumber {disk_number} -PartitionNumber {partition_number}
{extra_cipher}
"Đã xóa sạch dữ liệu an toàn trên phân vùng ({passes} bước)." "#
            );
            run_powershell(&script, &[])
        }
        PendingOperation::ExtendFromRightPartition {
            disk_number,
            target_partition_number,
            donor_partition_number,
            transfer_bytes,
        } => {
            let script = format!(
                r#"$tgt = Get-Partition -DiskNumber {disk_number} -PartitionNumber {target_partition_number}
$don = Get-Partition -DiskNumber {disk_number} -PartitionNumber {donor_partition_number}
if (-not $tgt.DriveLetter -or [int]$tgt.DriveLetter -eq 0) {{ throw "Phân vùng đích chưa có ký tự ổ đĩa." }}
if (-not $don.DriveLetter -or [int]$don.DriveLetter -eq 0) {{ throw "Phân vùng nguồn chưa có ký tự ổ đĩa." }}
$tDL = ([string]$tgt.DriveLetter).Trim()
$dDL = ([string]$don.DriveLetter).Trim()
$donVol = $don | Get-Volume
$fs = if ($donVol.FileSystem) {{ [string]$donVol.FileSystem }} else {{ "NTFS" }}
$lbl = if ($donVol.FileSystemLabel) {{ [string]$donVol.FileSystemLabel }} else {{ "" }}
$usedBytes = [uint64]($donVol.Size - $donVol.SizeRemaining)
$oneMb = [uint64]1048576
$tol = [uint64](16 * $oneMb)
$transfer = [uint64]{transfer_bytes}

$supDon = Get-PartitionSupportedSize -DiskNumber {disk_number} -PartitionNumber {donor_partition_number}
if ($transfer -lt $supDon.SizeMin) {{
    if (($supDon.SizeMin - $transfer) -le $tol) {{
        $transfer = [uint64]$supDon.SizeMin
    }} else {{
        throw "Dung lượng chuyển nhỏ hơn giới hạn tối thiểu hệ thống cho phép thu nhỏ trên $($dDL): ($([math]::Round($supDon.SizeMin/1MB)) MB)."
    }}
}}
if ($transfer -lt ($usedBytes + 64 * $oneMb)) {{
    throw "Dung lượng chuyển không đủ chứa toàn bộ dữ liệu hiện có trên $($dDL): để sao chép an toàn."
}}

$usedLetters = @(Get-Volume | Where-Object {{ $_.DriveLetter }} | ForEach-Object {{ ([string]$_.DriveLetter).ToUpper() }})
$tempDL = @('Z','Y','X','W','V','U','T','S','R','Q','P','O','N','M','L','K','J','I','H','G','F','E') | Where-Object {{ $usedLetters -notcontains $_ }} | Select-Object -First 1
if (-not $tempDL) {{
    throw "Không tìm thấy ký tự ổ đĩa tạm trống."
}}

# 1. Shrink donor (D:) to exactly the transfer size (front portion next to C:)
Resize-Partition -DiskNumber {disk_number} -PartitionNumber {donor_partition_number} -Size $transfer -Confirm:$false

# 2. Create new partition in the freed space at the end of the disk
try {{
    $newDon = New-Partition -DiskNumber {disk_number} -UseMaximumSize -DriveLetter $tempDL
}} catch {{
    # Roll back donor size if creating new partition fails
    $donNow = Get-Partition -DriveLetter $dDL
    $supBack = Get-PartitionSupportedSize -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber
    Resize-Partition -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber -Size $supBack.SizeMax -Confirm:$false -ErrorAction SilentlyContinue
    throw "Không tạo được phân vùng tạm cuối ổ đĩa. Đã hoàn tác $($dDL): về nguyên trạng."
}}

$fmtParams = @{{
    Partition = $newDon
    FileSystem = $fs
    Confirm = $false
    Force = $true
}}
if (-not [string]::IsNullOrEmpty($lbl)) {{
    $fmtParams['NewFileSystemLabel'] = $lbl
}}
Format-Volume @fmtParams | Out-Null

# Wait up to 10s for new volume to mount
$mounted = $false
for ($i = 0; $i -lt 20; $i++) {{
    if (Test-Path "$($tempDL):\") {{
        $mounted = $true
        break
    }}
    Start-Sleep -Milliseconds 500
}}
if (-not $mounted) {{
    Get-Partition -DriveLetter $tempDL -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false -ErrorAction SilentlyContinue
    $donNow = Get-Partition -DriveLetter $dDL
    $supBack = Get-PartitionSupportedSize -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber
    Resize-Partition -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber -Size $supBack.SizeMax -Confirm:$false -ErrorAction SilentlyContinue
    throw "Phân vùng tạm $($tempDL): không tự gắn sau khi định dạng. Đã hoàn tác $($dDL): về nguyên trạng."
}}

# 3. Copy all data from D: to tempDL: with 16 threads
$rcArgs = @(
    "$($dDL):\",
    "$($tempDL):\",
    "/E",
    "/COPY:DAT",
    "/XJ",
    "/MT:16",
    "/R:2",
    "/W:2",
    "/XD", "System Volume Information", "`$RECYCLE.BIN",
    "/NFL", "/NDL", "/NJH", "/NJS"
)
& robocopy.exe @rcArgs | Out-Null
$rcCode = $LASTEXITCODE
if ($rcCode -ge 8) {{
    Get-Partition -DriveLetter $tempDL -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false -ErrorAction SilentlyContinue
    $donNow = Get-Partition -DriveLetter $dDL
    $supBack = Get-PartitionSupportedSize -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber
    Resize-Partition -DiskNumber $donNow.DiskNumber -PartitionNumber $donNow.PartitionNumber -Size $supBack.SizeMax -Confirm:$false -ErrorAction SilentlyContinue
    throw "Robocopy gặp lỗi (mã $rcCode). Đã tự hoàn tác $($dDL): về nguyên trạng — dữ liệu KHÔNG bị mất."
}}

# 4. Delete old front portion (adjacent to C:), extend C: online, restore drive letter D:
Get-Partition -DriveLetter $dDL | Remove-Partition -Confirm:$false
Start-Sleep -Milliseconds 800
$tgtNow = Get-Partition -DriveLetter $tDL
$supTgt = Get-PartitionSupportedSize -DiskNumber $tgtNow.DiskNumber -PartitionNumber $tgtNow.PartitionNumber
Resize-Partition -DiskNumber $tgtNow.DiskNumber -PartitionNumber $tgtNow.PartitionNumber -Size $supTgt.SizeMax -Confirm:$false
$newNow = Get-Partition -DriveLetter $tempDL
$newNow | Set-Partition -NewDriveLetter $dDL
"Đã chuyển thành công $([math]::Round($transfer/1GB, 2)) GB từ $($dDL): sang $($tDL): (giữ nguyên dữ liệu trên $($dDL):, robocopy code $rcCode)." "#
            );
            run_powershell(&script, &[])
        }
    }
}

pub fn get_disk_health_metrics() -> Result<Vec<DiskHealthMetrics>, String> {
    let script = r#"
$phys = @{}
try {
    Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
        $phys["$($_.DeviceId)"] = $_
    }
} catch {}

$items = @(Get-Disk | Sort-Object Number | ForEach-Object {
    $pd = $phys["$($_.Number)"]
    $mt = if ($pd -and $pd.MediaType -and $pd.MediaType -ne 'Unspecified') { [string]$pd.MediaType }
          elseif ($_.BusType -eq 'File Backed Virtual') { 'Virtual' } else { 'Drive' }
    $c = $null
    if ($pd) {
        try { $c = $pd | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue } catch {}
    }
    [PSCustomObject]@{
        diskNumber = [uint32]$_.Number
        friendlyName = [string]$_.FriendlyName
        mediaType = [string]$mt
        busType = [string]$_.BusType
        healthStatus = [string]$_.HealthStatus
        temperatureC = if ($c -and $null -ne $c.Temperature) { [int32]$c.Temperature } else { $null }
        temperatureMaxC = if ($c -and $null -ne $c.TemperatureMax) { [int32]$c.TemperatureMax } else { $null }
        wearPercent = if ($c -and $null -ne $c.Wear) { [uint32]$c.Wear } else { $null }
        powerOnHours = if ($c -and $null -ne $c.PowerOnHours) { [uint64]$c.PowerOnHours } else { $null }
        readErrorsTotal = if ($c -and $null -ne $c.ReadErrorsTotal) { [uint64]$c.ReadErrorsTotal } else { $null }
        writeErrorsTotal = if ($c -and $null -ne $c.WriteErrorsTotal) { [uint64]$c.WriteErrorsTotal } else { $null }
        readLatencyMaxMs = if ($c -and $null -ne $c.ReadLatencyMax) { [uint64]$c.ReadLatencyMax } else { $null }
        writeLatencyMaxMs = if ($c -and $null -ne $c.WriteLatencyMax) { [uint64]$c.WriteLatencyMax } else { $null }
        flushLatencyMaxMs = if ($c -and $null -ne $c.FlushLatencyMax) { [uint64]$c.FlushLatencyMax } else { $null }
    }
})
$items | ConvertTo-Json -Depth 4 -Compress
"#;

    let json = run_powershell(script, &[])?;
    let trimmed = json.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    // PowerShell emits a JSON object instead of array if there is only 1 disk
    if trimmed.starts_with('{') {
        let single: DiskHealthMetrics = serde_json::from_str(trimmed)
            .map_err(|e| format!("Lỗi phân tích JSON SMART: {e}"))?;
        return Ok(vec![single]);
    }
    serde_json::from_str::<Vec<DiskHealthMetrics>>(trimmed)
        .map_err(|e| format!("Lỗi phân tích JSON SMART: {e}"))
}

#[allow(dead_code)]
pub fn execute_plan(ops: &[PendingOperation]) -> ExecutionReport {
    execute_plan_with_progress(ops, |_| {})
}

pub fn execute_plan_with_progress<F>(ops: &[PendingOperation], mut on_progress: F) -> ExecutionReport
where
    F: FnMut(ExecutionProgress),
{
    let total = ops.len();
    if total == 0 {
        return ExecutionReport {
            success: true,
            total: 0,
            completed: 0,
            results: Vec::new(),
        };
    }

    if !is_elevated() {
        let msg = "Cần quyền Administrator để thực thi thay đổi ổ đĩa. Hãy bấm 'Chạy quyền Admin'."
            .to_string();
        audit::append_entry("ExecutePlan", "Kiểm tra quyền Administrator", false, &msg);
        on_progress(ExecutionProgress {
            index: 0,
            total,
            description: "Kiểm tra quyền hệ thống".to_string(),
            phase: "error".to_string(),
            message: Some(msg.clone()),
        });
        return ExecutionReport {
            success: false,
            total,
            completed: 0,
            results: vec![OperationResult {
                index: 0,
                description: "Kiểm tra quyền hệ thống".to_string(),
                success: false,
                message: msg,
            }],
        };
    }

    let mut results = Vec::new();
    let mut completed = 0;

    for (index, op) in ops.iter().enumerate() {
        let desc = describe_operation(op);
        on_progress(ExecutionProgress {
            index,
            total,
            description: desc.clone(),
            phase: "running".to_string(),
            message: None,
        });

        // Re-scan real disk state before every step to ensure safety
        let current_disks = match list_disks() {
            Ok(d) => d,
            Err(e) => {
                let msg = format!("Không thể đọc lại trạng thái ổ đĩa: {e}");
                audit::append_entry(op_kind(op), &desc, false, &msg);
                on_progress(ExecutionProgress {
                    index,
                    total,
                    description: desc.clone(),
                    phase: "error".to_string(),
                    message: Some(msg.clone()),
                });
                results.push(OperationResult {
                    index,
                    description: desc,
                    success: false,
                    message: msg,
                });
                return ExecutionReport {
                    success: false,
                    total,
                    completed,
                    results,
                };
            }
        };

        if let Err(err) = validate_operation(&current_disks, op) {
            audit::append_entry(op_kind(op), &desc, false, &err);
            on_progress(ExecutionProgress {
                index,
                total,
                description: desc.clone(),
                phase: "error".to_string(),
                message: Some(err.clone()),
            });
            results.push(OperationResult {
                index,
                description: desc,
                success: false,
                message: err,
            });
            return ExecutionReport {
                success: false,
                total,
                completed,
                results,
            };
        }

        match execute_single_op(op) {
            Ok(out) => {
                let msg = out.trim().to_string();
                let final_msg = if msg.is_empty() {
                    "Hoàn thành".to_string()
                } else {
                    msg
                };
                audit::append_entry(op_kind(op), &desc, true, &final_msg);
                completed += 1;
                on_progress(ExecutionProgress {
                    index,
                    total,
                    description: desc.clone(),
                    phase: "done".to_string(),
                    message: Some(final_msg.clone()),
                });
                results.push(OperationResult {
                    index,
                    description: desc,
                    success: true,
                    message: final_msg,
                });
            }
            Err(err) => {
                audit::append_entry(op_kind(op), &desc, false, &err);
                on_progress(ExecutionProgress {
                    index,
                    total,
                    description: desc.clone(),
                    phase: "error".to_string(),
                    message: Some(err.clone()),
                });
                results.push(OperationResult {
                    index,
                    description: desc,
                    success: false,
                    message: err,
                });
                return ExecutionReport {
                    success: false,
                    total,
                    completed,
                    results,
                };
            }
        }
    }

    ExecutionReport {
        success: true,
        total,
        completed,
        results,
    }
}

pub fn scan_volume_health(drive_letter: &str, repair: bool) -> Result<VolumeCheckResult, String> {
    let letter = normalize_drive_letter(drive_letter)?;
    let flag = if repair { "-SpotFix" } else { "-Scan" };
    if repair && !is_elevated() {
        return Err("Cần quyền Administrator để sửa lỗi hệ thống tệp.".to_string());
    }

    let script = format!(
        r#"$res = Repair-Volume -DriveLetter '{letter}' {flag}
[string]$res"#
    );
    let output = run_powershell(&script, &[])?;
    let status = output.trim().to_string();
    audit::append_entry(
        if repair { "RepairVolume" } else { "ScanVolume" },
        &format!("Kiểm tra ổ {letter}: ({flag})"),
        true,
        &status,
    );

    Ok(VolumeCheckResult {
        drive_letter: letter,
        status: status.clone(),
        repaired: repair,
        output: status,
    })
}

pub fn create_and_mount_vhdx(path: &str, size_mb: u64) -> Result<String, String> {
    if !is_elevated() {
        return Err("Cần quyền Administrator để tạo và gắn ổ cứng ảo VHDX.".to_string());
    }
    let trimmed = path.trim();
    if trimmed.is_empty() || !trimmed.to_ascii_lowercase().ends_with(".vhdx") {
        return Err("Đường dẫn phải kết thúc bằng .vhdx".to_string());
    }
    if !(128..=102_400).contains(&size_mb) {
        return Err("Dung lượng VHDX nên nằm trong khoảng 128 MB đến 102400 MB (100 GB).".to_string());
    }
    if trimmed.contains('"') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Đường dẫn chứa ký tự không hợp lệ.".to_string());
    }
    if let Some(parent) = Path::new(trimmed).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Không tạo được thư mục chứa VHDX: {e}"))?;
        }
    }

    let dp_script = format!(
        "create vdisk file=\"{trimmed}\" maximum={size_mb} type=expandable\r\nselect vdisk file=\"{trimmed}\"\r\nattach vdisk\r\nexit\r\n"
    );
    let out = run_diskpart(&dp_script)?;
    audit::append_entry(
        "CreateVHDX",
        &format!("Tạo và gắn ổ ảo {trimmed} ({size_mb} MB)"),
        true,
        "Thành công",
    );
    Ok(out)
}

pub fn dismount_vhdx(path: &str) -> Result<String, String> {
    if !is_elevated() {
        return Err("Cần quyền Administrator để ngắt kết nối ổ cứng ảo VHDX.".to_string());
    }
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('"') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Đường dẫn VHDX không hợp lệ.".to_string());
    }
    let dp_script = format!("select vdisk file=\"{trimmed}\"\r\ndetach vdisk\r\nexit\r\n");
    let out = run_diskpart(&dp_script)?;
    audit::append_entry(
        "DismountVHDX",
        &format!("Ngắt kết nối ổ ảo {trimmed}"),
        true,
        "Thành công",
    );
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_real_windows_disks_read_only() {
        let disks = list_disks().expect("PowerShell Storage query should parse cleanly");
        assert!(!disks.is_empty(), "Expected at least one disk on Windows");
        let sys = &disks[0];
        assert!(sys.size > 0, "Disk size should be positive");
        assert!(!sys.segments.is_empty(), "Disk should have at least one segment");
        println!(
            "Verified real disk {}: {} ({} bytes, {:?}, {} segments)",
            sys.number,
            sys.friendly_name,
            sys.size,
            sys.partition_style,
            sys.segments.len()
        );
    }

    #[test]
    #[ignore]
    fn test_vhdx_e2e_real_windows() {
        use crate::models::DiskSegment;
        use crate::safety::ONE_MIB;

        assert!(
            is_elevated(),
            "Run this test in an Administrator PowerShell: scripts/run-e2e-test-admin.ps1"
        );

        let vhdx_path = std::env::temp_dir()
            .join("MaiDisk-E2E-Test.vhdx")
            .to_string_lossy()
            .to_string();

        struct CleanupGuard(String);
        impl Drop for CleanupGuard {
            fn drop(&mut self) {
                let _ = dismount_vhdx(&self.0);
                let _ = std::fs::remove_file(&self.0);
            }
        }

        // Remove stale file if left over from an earlier run
        let _ = dismount_vhdx(&vhdx_path);
        let _ = std::fs::remove_file(&vhdx_path);

        let _guard = CleanupGuard(vhdx_path.clone());

        let before_nums: Vec<u32> = list_disks()
            .expect("list_disks before attach failed")
            .into_iter()
            .map(|d| d.number)
            .collect();

        create_and_mount_vhdx(&vhdx_path, 1024).expect("create_and_mount_vhdx failed");

        let disks_after = list_disks().expect("list_disks after attach failed");
        let vdisk = disks_after
            .iter()
            .find(|d| {
                !before_nums.contains(&d.number)
                    && d.partition_style == PartitionStyle::Raw
                    && !d.is_system
                    && !d.is_boot
            })
            .expect("Newly attached RAW virtual disk not found");
        let dnum = vdisk.number;
        println!("Attached test VHDX as Disk {dnum} ({} bytes)", vdisk.size);

        // 1. Initialize as GPT
        let r = execute_plan(&[PendingOperation::InitializeDisk {
            disk_number: dnum,
            partition_style: "GPT".to_string(),
        }]);
        assert!(r.success, "InitializeDisk failed: {:?}", r.results);

        // Find usable unallocated offset after GPT init
        let d1 = list_disks()
            .expect("list_disks after init failed")
            .into_iter()
            .find(|d| d.number == dnum)
            .expect("virtual disk disappeared");
        let unalloc1 = d1
            .segments
            .iter()
            .find_map(|s| match s {
                DiskSegment::Unallocated { offset, size, .. } => Some((*offset, *size)),
                _ => None,
            })
            .expect("expected unallocated segment after GPT init");
        assert!(unalloc1.1 >= 700 * ONE_MIB, "unexpected unallocated size: {}", unalloc1.1);

        // 2. Create partition #1 (400 MiB, NTFS, PartA)
        let r = execute_plan(&[PendingOperation::CreatePartition {
            disk_number: dnum,
            offset_bytes: unalloc1.0,
            size_bytes: 400 * ONE_MIB,
            drive_letter: None,
            file_system: "NTFS".to_string(),
            label: "PartA".to_string(),
            quick_format: true,
        }]);
        assert!(r.success, "CreatePartition #1 failed: {:?}", r.results);

        let d2 = list_disks()
            .expect("list_disks after CreatePartition #1 failed")
            .into_iter()
            .find(|d| d.number == dnum)
            .expect("virtual disk missing");
        let p1_num = d2
            .partitions()
            .iter()
            .find(|p| p.label.as_deref() == Some("PartA") || p.size >= 380 * ONE_MIB)
            .expect("partition #1 not found")
            .partition_number;
        let unalloc2 = d2
            .segments
            .iter()
            .find_map(|s| match s {
                DiskSegment::Unallocated { offset, size, .. } if *size >= 300 * ONE_MIB => {
                    Some((*offset, *size))
                }
                _ => None,
            })
            .expect("expected trailing unallocated space >= 300 MiB");

        // 2b. Create partition #2 (300 MiB, exFAT, PartB)
        let r = execute_plan(&[PendingOperation::CreatePartition {
            disk_number: dnum,
            offset_bytes: unalloc2.0,
            size_bytes: 300 * ONE_MIB,
            drive_letter: None,
            file_system: "exFAT".to_string(),
            label: "PartB".to_string(),
            quick_format: true,
        }]);
        assert!(r.success, "CreatePartition #2 failed: {:?}", r.results);

        let d3 = list_disks()
            .expect("list_disks after CreatePartition #2 failed")
            .into_iter()
            .find(|d| d.number == dnum)
            .expect("virtual disk missing");
        let p2_num = d3
            .partitions()
            .iter()
            .find(|p| p.partition_number != p1_num && p.file_system.as_deref() == Some("exFAT"))
            .expect("partition #2 (exFAT) not found")
            .partition_number;

        // 3. Rename #1 -> RenamedA
        let r = execute_plan(&[PendingOperation::SetVolumeLabel {
            disk_number: dnum,
            partition_number: p1_num,
            drive_letter: None,
            new_label: "RenamedA".to_string(),
        }]);
        assert!(r.success, "SetVolumeLabel failed: {:?}", r.results);

        // 4. Format #2 -> FAT32, FAT32VOL
        let r = execute_plan(&[PendingOperation::FormatVolume {
            disk_number: dnum,
            partition_number: p2_num,
            drive_letter: None,
            file_system: "FAT32".to_string(),
            label: "FAT32VOL".to_string(),
            quick: true,
        }]);
        assert!(r.success, "FormatVolume #2 to FAT32 failed: {:?}", r.results);

        // 5. Query supported size on #1 + shrink #1 to 250 MiB
        let sup = get_supported_size(dnum, p1_num).expect("get_supported_size failed");
        println!(
            "Partition {p1_num} supported size: min={} max={}",
            sup.size_min, sup.size_max
        );
        assert!(sup.size_min <= 250 * ONE_MIB, "cannot shrink to 250 MiB; min={}", sup.size_min);
        let r = execute_plan(&[PendingOperation::ResizePartition {
            disk_number: dnum,
            partition_number: p1_num,
            target_size_bytes: 250 * ONE_MIB,
        }]);
        assert!(r.success, "Shrink #1 to 250 MiB failed: {:?}", r.results);

        // 6. Delete #2
        let r = execute_plan(&[PendingOperation::DeletePartition {
            disk_number: dnum,
            partition_number: p2_num,
        }]);
        assert!(r.success, "DeletePartition #2 failed: {:?}", r.results);

        // 7. Extend #1 back to 500 MiB into freed space
        let r = execute_plan(&[PendingOperation::ResizePartition {
            disk_number: dnum,
            partition_number: p1_num,
            target_size_bytes: 500 * ONE_MIB,
        }]);
        assert!(r.success, "Extend #1 to 500 MiB failed: {:?}", r.results);

        let d_final = list_disks()
            .expect("list_disks final check failed")
            .into_iter()
            .find(|d| d.number == dnum)
            .expect("virtual disk missing");
        let p1_final = d_final
            .partitions()
            .into_iter()
            .find(|p| p.partition_number == p1_num)
            .expect("partition #1 missing at end");
        assert!(
            (p1_final.size as i64 - (500 * ONE_MIB) as i64).abs() <= (2 * ONE_MIB) as i64,
            "expected ~500 MiB, got {}",
            p1_final.size
        );
        assert_eq!(p1_final.label.as_deref(), Some("RenamedA"));
        println!("E2E VHDX test PASSED completely on Disk {dnum}!");
    }

    #[test]
    fn reads_disk_health_metrics_read_only() {
        let metrics = get_disk_health_metrics()
            .expect("get_disk_health_metrics should parse cleanly on Windows");
        assert!(!metrics.is_empty(), "Expected at least one disk health entry");
        println!(
            "SMART Disk {}: {} | Temp={:?}C | Wear={:?}% | POH={:?}",
            metrics[0].disk_number,
            metrics[0].friendly_name,
            metrics[0].temperature_c,
            metrics[0].wear_percent,
            metrics[0].power_on_hours
        );
    }
}
