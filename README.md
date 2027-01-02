# Mai Disk

**All-in-One Windows Disk Partition Manager** built with **Rust + Tauri v2 + React + TypeScript + Tailwind CSS**.

## Download (Tải về)

Tải bản cài đặt mới nhất tại [GitHub Releases](https://github.com/nghiencarcom/MaiDisk/releases/latest):

| Kiến trúc | Setup EXE *(Khuyến nghị — cài vào `C:\Program Files\Mai Disk`, tự chạy Admin)* | Portable EXE *(chạy trực tiếp)* |
| --- | --- | --- |
| **64-bit (x64)** | `Mai.Disk_1.0.0_x64-setup.exe` | `Mai.Disk_1.0.0_x64-portable.exe` |
| **32-bit (x86)** | `Mai.Disk_1.0.0_x86-setup.exe` | `Mai.Disk_1.0.0_x86-portable.exe` |

> Lưu ý: Với bản **Portable**, nếu muốn thao tác trên ổ `D:`, hãy đặt file `.exe` trên ổ `C:` hoặc dùng bộ cài **Setup EXE**.

## Tính năng chính / Key Features

- **Quản lý phân vùng trực quan (Drag & Drop):** Kéo thả đổi kích thước, vẽ vùng trống mới, gộp phân vùng, xem trước Trước → Sau trước khi áp dụng.
- **Tạo / Xóa / Format / Resize / Split 1-Click:** Hỗ trợ NTFS, exFAT, FAT32 (tự kiểm soát giới hạn 32 GB của Windows).
- **Mở rộng C: từ D: (1-Click):** Chọn chính xác dung lượng mong muốn bằng thanh trượt, ô nhập GB, hoặc nút chọn nhanh (`+50/+100/+150/+200 GB`, `Max`); sao chép dữ liệu đa luồng bằng `robocopy /MT:16 /XJ` kèm tự động rollback nếu có lỗi.
- **Gộp an toàn & hấp thụ vùng trống bên trái (`AbsorbLeftUnallocated`).**
- **Chuyển đổi không mất dữ liệu FAT32 → NTFS**, **Secure Wipe**, **Đổi ký tự ổ đĩa**, **Đổi nhãn**, **Ẩn/Hiện**, **Khởi tạo & chuyển đổi MBR ↔ GPT** (ổ trống).
- **Tích hợp tiện ích:** Space Analyzer (đa luồng Rust), Disk Benchmark (Seq & 4K IOPS), Kiểm tra sức khỏe SMART & `Repair-Volume`, VHDX Sandbox, Audit Log.
- **Giao diện sáng/tối & đa ngôn ngữ (Tiếng Việt / English).**
- **An toàn mặc định:** Khóa bảo vệ phân vùng hệ thống/EFI/MSR/Recovery, chặn tự xóa ổ chứa app đang chạy, và thực thi qua hàng đợi với UAC `requireAdministrator`.

## Development & Build

```bash
npm install
npm run tauri dev      # Development mode
npm run build          # Frontend type-check & Vite build
npm run tauri build    # Build release .exe, .msi & NSIS setup.exe
```

Run Rust tests:

```bash
cd src-tauri
cargo test
```

## Trang tải chính thức & Hướng dẫn tiếng Việt

- **Tải Mai Disk (Windows 64-bit & 32-bit, Setup & Portable):** https://maivideo.top/tools/mai-disk
- **Hướng dẫn mở rộng ổ C từ ổ D không mất dữ liệu:** https://maivideo.top/huong-dan/mo-rong-o-c-tu-o-d-windows-khong-mat-du-lieu
- **Công cụ liên quan:** [Mai Clean (Dọn dẹp đa nền tảng)](https://maivideo.top/tools/mai-clean) · [Mai Login (Anti-Detect Browser NO-CDP)](https://maivideo.top/tools/mai-login) · [Tổng hợp Tools Mai Video](https://maivideo.top/tools)
