# MyAI PC Agent Client (Windows / macOS / Linux)

Bộ client đa nền tảng giúp kết nối máy tính cá nhân (PC ở nhà, laptop Windows/Mac/Linux đã cài `agy`) lên Web Portal **MyAI** qua WebSocket bảo mật (`wss://.../agent/ws`), không cần mở port / NAT.

## Tính năng
- **Đa nền tảng**: Windows, macOS, Linux (có cả chế độ `--headless` cho máy Linux không màn hình).
- **Chạy ngầm + System Tray**: biểu tượng khay hệ thống đổi màu theo trạng thái (🟢 Online, 🔵 Đang chạy AGY, 🟡 Đang kết nối, 🔴 Offline).
- **Dashboard cục bộ & Event Logs (`http://127.0.0.1:43120`)**: xem trực tiếp mọi sự kiện kết nối / thực thi + tự động lưu file log xoay vòng tại `~/.myai-agent/events.log`.
- **Xác thực linh hoạt qua `hotrogiaiphapso.info`**:
  1. **Đăng nhập trực tiếp 1 lần** bằng tài khoản `hotrogiaiphapso.info` ngay trên Dashboard cục bộ → tự động tạo & lưu **Agent Key (`agyk_...`)** riêng cho máy (không lưu mật khẩu trên PC).
  2. Hoặc tạo **Agent Key** trong mục **🤖 Keys** trên Web Portal rồi dán vào PC Client (có thể thu hồi bất kỳ lúc nào).

## Cài đặt nhanh

### Windows (chạy ngầm không hiện cửa sổ đen + tự khởi chạy cùng Windows)
1. Cài Python 3.10+ và `agy` CLI.
2. Nhấp đúp chạy `install-windows.bat`.
3. Biểu tượng **AGY** xuất hiện ở System Tray → bấm chuột phải chọn **Mở Dashboard & Event Logs** (hoặc mở `http://127.0.0.1:43120`) để ghép nối.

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

### Chạy thủ công / truyền tham số trực tiếp
```bash
pip install -r requirements.txt
python3 tray_app.py --server wss://myai.hotrogiaiphapso.info/agent/ws --key agyk_YOUR_KEY --name "PC Nha"
```

### Đóng gói thành file thực thi độc lập (`.exe` / `.app` / binary)
```bash
pip install pyinstaller
python3 build-binary.py
```
File build xong nằm trong `dist/MyAI-Agent(.exe)`.
