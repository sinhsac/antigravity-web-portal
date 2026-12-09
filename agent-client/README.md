# MyAI PC Agent Client (Windows / macOS / Linux)

Bộ client đa nền tảng giúp kết nối máy tính cá nhân (PC ở nhà, laptop Windows/Mac/Linux đã cài `agy`) lên Web Portal **MyAI** qua WebSocket bảo mật (`wss://.../agent/ws`), không cần mở port / NAT.

## Tải file chạy trực tiếp (không cần cài Python)

Tải bản build sẵn mới nhất tại **[GitHub Releases](https://github.com/sinhsac/antigravity-web-portal/releases/latest)**:

- **Windows (x64)**: `MyAI-Agent-windows-x64.exe` — nhấp đúp chạy thẳng, tự ẩn vào System Tray (không hiện cửa sổ console).
- **macOS (Apple Silicon)**: `MyAI-Agent-macos-arm64.zip` — giải nén ra `MyAI-Agent.app`, kéo vào `Applications` và mở (chạy gọn trên thanh Menu Bar).
- **Linux (x64 — tương thích mọi CPU 64-bit, không cần AVX2)**: `MyAI-Agent-linux-x64.tar.gz` — giải nén chạy `./MyAI-Agent` (có System Tray trên desktop hoặc tự động `--headless` trên server).
- **Linux (ARM64 — Raspberry Pi / VPS ARM)**: `MyAI-Agent-linux-arm64.tar.gz` — giải nén chạy `./MyAI-Agent`.

## Khởi động cùng hệ điều hành (Start with OS)
Tích hợp sẵn ngay trong file `.exe` / `.app` / Linux binary (không cần quyền Admin/root):
- Bấm chuột phải vào biểu tượng **AGY** ở System Tray / Menu Bar → tích chọn **🚀 Khởi động cùng hệ điều hành**, hoặc
- Bấm nút **🚀 Start cùng OS** trên Dashboard cục bộ `http://127.0.0.1:43120` (hoặc chạy kèm cờ `--enable-autostart` / `--disable-autostart`).
- Cơ chế gốc theo từng HĐH: Windows Registry (`HKCU\...\Run`), macOS `LaunchAgent` (`~/Library/LaunchAgents`), Linux XDG Autostart / `systemd --user`.

Sau khi mở, biểu tượng **AGY** hiện ở khay hệ thống và tự mở Dashboard cục bộ `http://127.0.0.1:43120` để:
1. **Đăng nhập trực tiếp bằng tài khoản `hotrogiaiphapso.info`** (tự sinh & lưu Agent Key `agyk_...` riêng cho PC, không lưu mật khẩu), hoặc
2. **Dán Agent Key** tạo từ mục **🤖 Keys** trên Web Portal.

---

## Cài từ mã nguồn & tự khởi chạy cùng hệ điều hành

### Windows (chạy ngầm + tự khởi chạy cùng Windows)
1. Cài Python 3.10+ và `agy` CLI.
2. Nhấp đúp chạy `install-windows.bat`.

### macOS (Menu Bar + LaunchAgent)
```bash
chmod +x install-macos.sh
./install-macos.sh
```

### Linux (Desktop Systray hoặc systemd `--user` Headless)
```bash
chmod +x install-linux.sh
./install-linux.sh
```

### Tự build file `.exe` / `.app` / Linux binary cục bộ
```bash
pip install -r requirements.txt pyinstaller
python3 build-binary.py
```
File thực thi tạo ra nằm trong thư mục `dist/`.

## Event Logs & Tự kiểm tra cập nhật (v1.2.0+)
- **Tự kiểm tra phiên bản mới**: Agent tự động kiểm tra bản phát hành mới nhất từ GitHub Releases khi khởi động, hiển thị banner thông báo trên Dashboard cục bộ (`http://127.0.0.1:43120`) và hỗ trợ bấm kiểm tra thủ công ngay trong menu System Tray (**🔄 Kiểm tra cập nhật**) hoặc nút **🔄 Cập nhật** trên Dashboard.
- **Hỗ trợ Upload / Sửa / Tải file từ xa**: Nhận trực tiếp file đính kèm chat (ảnh chụp màn hình, log, mã nguồn tối đa 15MB) và thao tác Sửa / Upload / Download file từ Trình duyệt file trên Web Portal.
- **Event Logs**: Xem trực tiếp trên Dashboard cục bộ (`http://127.0.0.1:43120`) hoặc ngay trên Web Portal (**🤖 Keys → Event Logs**). File log xoay vòng lưu tại `~/.myai-agent/events.log`.
