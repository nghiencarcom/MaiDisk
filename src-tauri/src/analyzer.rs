use crate::models::{FolderItem, LargeFileItem, SpaceAnalysisResult};
use std::fs::{self, Metadata};
use std::path::Path;
use std::time::Instant;

const MAX_ITEMS: usize = 50;
const MAX_LARGEST_FILES: usize = 20;

#[cfg(windows)]
fn is_reparse_or_symlink(meta: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    meta.file_type().is_symlink() || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

#[cfg(not(windows))]
fn is_reparse_or_symlink(meta: &Metadata) -> bool {
    meta.file_type().is_symlink()
}

fn push_large_file(top: &mut Vec<LargeFileItem>, name: String, path: String, size_bytes: u64) {
    if top.len() < MAX_LARGEST_FILES {
        top.push(LargeFileItem {
            name,
            path,
            size_bytes,
        });
        top.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    } else if size_bytes > top[MAX_LARGEST_FILES - 1].size_bytes {
        top[MAX_LARGEST_FILES - 1] = LargeFileItem {
            name,
            path,
            size_bytes,
        };
        top.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    }
}

fn scan_recursive(path: &Path, top_files: &mut Vec<LargeFileItem>) -> (u64, u64, u64) {
    let mut size = 0u64;
    let mut files = 0u64;
    let mut dirs = 0u64;

    let Ok(entries) = fs::read_dir(path) else {
        return (0, 0, 0);
    };

    for entry in entries.flatten() {
        let entry_path = entry.path();
        // Use symlink_metadata to avoid following symlinks/junctions (prevents infinite loops)
        let Ok(meta) = fs::symlink_metadata(&entry_path) else {
            continue;
        };
        if is_reparse_or_symlink(&meta) {
            continue;
        }
        let ft = meta.file_type();
        if ft.is_dir() {
            dirs += 1;
            let (sub_size, sub_files, sub_dirs) = scan_recursive(&entry_path, top_files);
            size = size.saturating_add(sub_size);
            files = files.saturating_add(sub_files);
            dirs = dirs.saturating_add(sub_dirs);
        } else if ft.is_file() {
            let fsize = meta.len();
            size = size.saturating_add(fsize);
            files += 1;
            let name = entry.file_name().to_string_lossy().to_string();
            let full = entry_path.to_string_lossy().to_string();
            push_large_file(top_files, name, full, fsize);
        }
    }

    (size, files, dirs)
}

pub fn analyze_directory(root: &str) -> Result<SpaceAnalysisResult, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("Đường dẫn không hợp lệ.".to_string());
    }
    let normalized = if trimmed.len() == 2 && trimmed.ends_with(':') {
        format!("{trimmed}\\")
    } else if trimmed.len() == 1 && trimmed.as_bytes()[0].is_ascii_alphabetic() {
        format!("{}:\\", trimmed.to_ascii_uppercase())
    } else {
        trimmed.to_string()
    };

    let root_path = Path::new(&normalized);
    if !root_path.exists() {
        return Err(format!("Không tìm thấy đường dẫn: {normalized}"));
    }

    let started = Instant::now();
    let entries = fs::read_dir(root_path)
        .map_err(|e| format!("Không thể đọc thư mục {normalized}: {e}"))?;

    let mut items = Vec::new();
    let mut largest_files = Vec::new();
    let mut total_bytes = 0u64;
    let mut total_files = 0u64;
    let mut total_dirs = 0u64;
    let mut subdirs = Vec::new();

    for entry in entries.flatten() {
        let entry_path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&entry_path) else {
            continue;
        };
        if is_reparse_or_symlink(&meta) {
            continue;
        }
        let ft = meta.file_type();
        let name = entry.file_name().to_string_lossy().to_string();
        let full = entry_path.to_string_lossy().to_string();

        if ft.is_dir() {
            subdirs.push((name, full, entry_path));
        } else if ft.is_file() {
            let sz = meta.len();
            total_bytes = total_bytes.saturating_add(sz);
            total_files += 1;
            push_large_file(&mut largest_files, name.clone(), full.clone(), sz);
            items.push(FolderItem {
                name,
                path: full,
                size_bytes: sz,
                file_count: 1,
                dir_count: 0,
                is_dir: false,
            });
        }
    }

    // Parallel multi-core scan of top-level subdirectories (up to 8 worker threads)
    if !subdirs.is_empty() {
        let worker_count = subdirs.len().min(8);
        let chunk_size = subdirs.len().div_ceil(worker_count);
        let partial_results: Vec<(Vec<FolderItem>, Vec<LargeFileItem>)> = std::thread::scope(|s| {
            let handles: Vec<_> = subdirs
                .chunks(chunk_size)
                .map(|chunk| {
                    s.spawn(move || {
                        let mut local_items = Vec::with_capacity(chunk.len());
                        let mut local_top = Vec::new();
                        for (name, full, path) in chunk {
                            let (sz, fc, dc) = scan_recursive(path, &mut local_top);
                            local_items.push(FolderItem {
                                name: name.clone(),
                                path: full.clone(),
                                size_bytes: sz,
                                file_count: fc,
                                dir_count: dc,
                                is_dir: true,
                            });
                        }
                        (local_items, local_top)
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap_or_default()).collect()
        });

        for (local_items, local_top) in partial_results {
            for item in local_items {
                total_bytes = total_bytes.saturating_add(item.size_bytes);
                total_files = total_files.saturating_add(item.file_count);
                total_dirs = total_dirs.saturating_add(item.dir_count + 1);
                items.push(item);
            }
            for lf in local_top {
                push_large_file(&mut largest_files, lf.name, lf.path, lf.size_bytes);
            }
        }
    }

    items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    items.truncate(MAX_ITEMS);

    Ok(SpaceAnalysisResult {
        root_path: normalized,
        total_bytes,
        total_files,
        total_dirs,
        elapsed_ms: started.elapsed().as_millis() as u64,
        items,
        largest_files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzes_temp_directory_tree_accurately() {
        let base = std::env::temp_dir().join(format!("maidisk-analyzer-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("alpha")).unwrap();
        fs::create_dir_all(base.join("beta").join("nested")).unwrap();

        fs::write(base.join("alpha").join("small.bin"), vec![1u8; 1024]).unwrap();
        fs::write(base.join("beta").join("nested").join("big.bin"), vec![2u8; 8192]).unwrap();
        fs::write(base.join("root.bin"), vec![3u8; 2048]).unwrap();

        let res = analyze_directory(base.to_str().unwrap()).expect("analysis should succeed");
        let _ = fs::remove_dir_all(&base);

        assert_eq!(res.total_bytes, 1024 + 8192 + 2048);
        assert_eq!(res.total_files, 3);
        assert_eq!(res.total_dirs, 3); // alpha, beta, nested
        assert_eq!(res.items[0].name, "beta");
        assert_eq!(res.items[0].size_bytes, 8192);
        assert_eq!(res.largest_files[0].name, "big.bin");
        assert_eq!(res.largest_files[0].size_bytes, 8192);
    }
}
