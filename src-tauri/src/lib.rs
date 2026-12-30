mod analyzer;
mod audit;
mod benchmark;
mod engine;
mod models;
mod planner;
mod safety;

use models::{
    AuditLogEntry, BenchmarkResult, DiskHealthMetrics, DiskInfo, ExecutionReport,
    PendingOperation, SpaceAnalysisResult, SupportedSizeInfo, SystemStatus, VolumeCheckResult,
};
use tauri::Emitter;

#[tauri::command]
fn get_system_status() -> SystemStatus {
    SystemStatus {
        is_admin: engine::is_elevated(),
        os_version: engine::get_os_version(),
        log_path: audit::get_log_path().to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn relaunch_as_admin(app: tauri::AppHandle) -> Result<(), String> {
    engine::relaunch_as_admin()?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn list_disks() -> Result<Vec<DiskInfo>, String> {
    tauri::async_runtime::spawn_blocking(engine::list_disks)
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
async fn get_disk_health_metrics() -> Result<Vec<DiskHealthMetrics>, String> {
    tauri::async_runtime::spawn_blocking(engine::get_disk_health_metrics)
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
async fn get_supported_size(
    disk_number: u32,
    partition_number: u32,
) -> Result<SupportedSizeInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engine::get_supported_size(disk_number, partition_number)
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
fn simulate_operations(
    disks: Vec<DiskInfo>,
    operations: Vec<PendingOperation>,
) -> Result<Vec<DiskInfo>, String> {
    planner::simulate_plan(&disks, &operations)
}

#[tauri::command]
async fn apply_operations(
    app: tauri::AppHandle,
    operations: Vec<PendingOperation>,
) -> Result<ExecutionReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engine::execute_plan_with_progress(&operations, |prog| {
            let _ = app.emit("execution-progress", &prog);
        })
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ nền: {e}"))
}

#[tauri::command]
async fn scan_volume(drive_letter: String, repair: bool) -> Result<VolumeCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || engine::scan_volume_health(&drive_letter, repair))
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
async fn create_vhdx(path: String, size_mb: u64) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || engine::create_and_mount_vhdx(&path, size_mb))
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
async fn dismount_vhdx(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || engine::dismount_vhdx(&path))
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
fn get_audit_logs() -> Vec<AuditLogEntry> {
    audit::read_entries(200)
}

#[tauri::command]
async fn analyze_directory(path: String) -> Result<SpaceAnalysisResult, String> {
    tauri::async_runtime::spawn_blocking(move || analyzer::analyze_directory(&path))
        .await
        .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[tauri::command]
async fn run_disk_benchmark(
    drive_letter: String,
    test_size_mb: u64,
) -> Result<BenchmarkResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        benchmark::run_disk_benchmark(&drive_letter, test_size_mb)
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ nền: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_system_status,
            relaunch_as_admin,
            list_disks,
            get_disk_health_metrics,
            get_supported_size,
            simulate_operations,
            apply_operations,
            scan_volume,
            create_vhdx,
            dismount_vhdx,
            get_audit_logs,
            analyze_directory,
            run_disk_benchmark,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mai Disk");
}
