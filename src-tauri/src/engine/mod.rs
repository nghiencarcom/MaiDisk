#[cfg(windows)]
mod windows;

#[cfg(windows)]
pub use windows::{
    create_and_mount_vhdx, dismount_vhdx, execute_plan_with_progress, get_disk_health_metrics,
    get_os_version, get_supported_size, is_elevated, list_disks, relaunch_as_admin,
    scan_volume_health,
};

#[cfg(not(windows))]
mod stub {
    use crate::models::{
        DiskHealthMetrics, DiskInfo, ExecutionProgress, ExecutionReport, PendingOperation,
        SupportedSizeInfo, VolumeCheckResult,
    };

    pub fn is_elevated() -> bool { false }
    pub fn get_os_version() -> String { std::env::consts::OS.to_string() }
    pub fn relaunch_as_admin() -> Result<(), String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn list_disks() -> Result<Vec<DiskInfo>, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn get_disk_health_metrics() -> Result<Vec<DiskHealthMetrics>, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn get_supported_size(_d: u32, _p: u32) -> Result<SupportedSizeInfo, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn execute_plan_with_progress<F>(_ops: &[PendingOperation], _on_progress: F) -> ExecutionReport
    where
        F: FnMut(ExecutionProgress),
    {
        ExecutionReport { success: false, total: 0, completed: 0, results: Vec::new() }
    }
    pub fn scan_volume_health(_l: &str, _r: bool) -> Result<VolumeCheckResult, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn create_and_mount_vhdx(_p: &str, _s: u64) -> Result<String, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
    pub fn dismount_vhdx(_p: &str) -> Result<String, String> { Err("Chỉ hỗ trợ trên Windows.".to_string()) }
}

#[cfg(not(windows))]
pub use stub::*;
