use crate::models::BenchmarkResult;
use crate::safety::normalize_drive_letter;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

const SEQ_CHUNK: usize = 1024 * 1024; // 1 MiB
const RAND_CHUNK: usize = 4096; // 4 KiB
const RAND_OPS: usize = 512;

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn xorshift64(state: &mut u64) -> u64 {
    let mut x = *state;
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    *state = x;
    x
}

fn round1(val: f64) -> f64 {
    (val * 10.0).round() / 10.0
}

pub fn run_benchmark_in_dir(
    dir: &Path,
    label: &str,
    test_size_mb: u64,
) -> Result<BenchmarkResult, String> {
    if !(4..=512).contains(&test_size_mb) {
        return Err("Dung lượng test benchmark phải từ 4 MB đến 512 MB.".to_string());
    }
    if !dir.exists() {
        return Err(format!("Không tìm thấy thư mục: {}", dir.display()));
    }

    let bench_path = dir.join(format!(".maidisk-bench-{}.tmp", std::process::id()));
    let _guard = TempFileGuard(bench_path.clone());
    let total_bytes = test_size_mb * (SEQ_CHUNK as u64);
    let overall_start = Instant::now();

    // Deterministic non-zero buffer so compressed filesystems don't cheat
    let mut write_buf = vec![0u8; SEQ_CHUNK];
    let mut seed = 0x9E37_79B9_7F4A_7C15u64;
    for chunk in write_buf.chunks_exact_mut(8) {
        chunk.copy_from_slice(&xorshift64(&mut seed).to_le_bytes());
    }

    // 1. Sequential Write (1 MiB blocks + sync_all)
    let seq_w_start = Instant::now();
    {
        let mut f = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&bench_path)
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::PermissionDenied {
                    format!(
                        "Không có quyền ghi tệp benchmark trên {}: — hãy chạy Mai Disk với quyền Administrator hoặc chọn ổ khác.",
                        dir.display()
                    )
                } else {
                    format!("Không tạo được tệp benchmark tạm: {e}")
                }
            })?;
        for _ in 0..test_size_mb {
            f.write_all(&write_buf)
                .map_err(|e| format!("Lỗi ghi tuần tự: {e}"))?;
        }
        f.sync_all().map_err(|e| format!("Lỗi đồng bộ dữ liệu ghi: {e}"))?;
    }
    let seq_w_secs = seq_w_start.elapsed().as_secs_f64().max(0.0001);
    let seq_write_mbps = (test_size_mb as f64) / seq_w_secs;

    // 2. Sequential Read (1 MiB blocks)
    let mut read_buf = vec![0u8; SEQ_CHUNK];
    let seq_r_start = Instant::now();
    {
        let mut f = OpenOptions::new()
            .read(true)
            .open(&bench_path)
            .map_err(|e| format!("Không mở được tệp benchmark để đọc: {e}"))?;
        for _ in 0..test_size_mb {
            f.read_exact(&mut read_buf)
                .map_err(|e| format!("Lỗi đọc tuần tự: {e}"))?;
        }
    }
    let seq_r_secs = seq_r_start.elapsed().as_secs_f64().max(0.0001);
    let seq_read_mbps = (test_size_mb as f64) / seq_r_secs;

    let max_blocks = (total_bytes / (RAND_CHUNK as u64)).max(1);
    let rand_write_buf = vec![0x5Au8; RAND_CHUNK];
    let mut rand_read_buf = vec![0u8; RAND_CHUNK];

    // 3. Random 4K Write
    let mut rng_w = 0xD1B5_4A32_D192_ED03u64;
    let rand_w_start = Instant::now();
    {
        let mut f = OpenOptions::new()
            .write(true)
            .open(&bench_path)
            .map_err(|e| format!("Lỗi mở tệp ghi ngẫu nhiên: {e}"))?;
        for _ in 0..RAND_OPS {
            let block_idx = xorshift64(&mut rng_w) % max_blocks;
            f.seek(SeekFrom::Start(block_idx * (RAND_CHUNK as u64)))
                .map_err(|e| format!("Lỗi seek ghi 4K: {e}"))?;
            f.write_all(&rand_write_buf)
                .map_err(|e| format!("Lỗi ghi 4K: {e}"))?;
        }
        f.sync_all().map_err(|e| format!("Lỗi sync ghi 4K: {e}"))?;
    }
    let rand_w_secs = rand_w_start.elapsed().as_secs_f64().max(0.0001);
    let rand_total_mb = (RAND_OPS * RAND_CHUNK) as f64 / (SEQ_CHUNK as f64);
    let rand4k_write_mbps = rand_total_mb / rand_w_secs;
    let rand4k_write_iops = (RAND_OPS as f64) / rand_w_secs;

    // 4. Random 4K Read
    let mut rng_r = 0x94D0_49BB_1331_11EBu64;
    let rand_r_start = Instant::now();
    {
        let mut f = OpenOptions::new()
            .read(true)
            .open(&bench_path)
            .map_err(|e| format!("Lỗi mở tệp đọc ngẫu nhiên: {e}"))?;
        for _ in 0..RAND_OPS {
            let block_idx = xorshift64(&mut rng_r) % max_blocks;
            f.seek(SeekFrom::Start(block_idx * (RAND_CHUNK as u64)))
                .map_err(|e| format!("Lỗi seek đọc 4K: {e}"))?;
            f.read_exact(&mut rand_read_buf)
                .map_err(|e| format!("Lỗi đọc 4K: {e}"))?;
        }
    }
    let rand_r_secs = rand_r_start.elapsed().as_secs_f64().max(0.0001);
    let rand4k_read_mbps = rand_total_mb / rand_r_secs;
    let rand4k_read_iops = (RAND_OPS as f64) / rand_r_secs;

    Ok(BenchmarkResult {
        drive_letter: label.to_string(),
        test_size_mb,
        seq_write_mbps: round1(seq_write_mbps),
        seq_read_mbps: round1(seq_read_mbps),
        rand4k_write_mbps: round1(rand4k_write_mbps),
        rand4k_write_iops: rand4k_write_iops.round(),
        rand4k_read_mbps: round1(rand4k_read_mbps),
        rand4k_read_iops: rand4k_read_iops.round(),
        elapsed_ms: overall_start.elapsed().as_millis() as u64,
    })
}

pub fn run_disk_benchmark(drive_letter: &str, test_size_mb: u64) -> Result<BenchmarkResult, String> {
    let dl = normalize_drive_letter(drive_letter)?;
    let root = format!("{dl}:\\");
    run_benchmark_in_dir(Path::new(&root), &dl, test_size_mb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_real_8mb_benchmark_and_cleans_temp_file() {
        let dir = std::env::temp_dir();
        let expected_file = dir.join(format!(".maidisk-bench-{}.tmp", std::process::id()));
        let res = run_benchmark_in_dir(&dir, "TEMP", 8).expect("benchmark should succeed");
        assert!(res.seq_write_mbps > 0.0);
        assert!(res.seq_read_mbps > 0.0);
        assert!(res.rand4k_write_iops > 0.0);
        assert!(res.rand4k_read_iops > 0.0);
        assert!(!expected_file.exists(), "temp benchmark file must be cleaned up");
        println!(
            "Benchmark TEMP (8MB): Seq R={} MB/s, Seq W={} MB/s, 4K R={} IOPS, 4K W={} IOPS",
            res.seq_read_mbps, res.seq_write_mbps, res.rand4k_read_iops, res.rand4k_write_iops
        );
    }
}
