# MyAI • Antigravity (`agy`) Web Portal (`myai.hotrogiaiphapso.info`)

Web chat & điều khiển máy chủ trực tiếp thông qua **Antigravity CLI (`agy`)**, xác thực và đồng bộ dịch vụ trực tiếp với **hotrogiaiphapso.info** (PHP MongoDB JWT API).

## Tính năng chính
- **Xác thực dùng chung với `hotrogiaiphapso.info`**: Đăng nhập qua `POST https://hotrogiaiphapso.info/login`, kiểm tra phiên qua `GET /me`, thu hồi JWT server-side qua `POST /logout`.
- **Khóa chặt chỉ quyền `admin` (Admin-Only)**: Cưỡng chế cứng trong mã nguồn ([src/auth.js](src/auth.js)), mọi tài khoản không phải `role = admin` hoặc bị vô hiệu hóa đều bị từ chối (HTTP `403`) và thu hồi JWT ngay lập tức. Không index công cụ tìm kiếm (`robots.txt` + `X-Robots-Tag: noindex, nofollow, noarchive`).
- **Chạy ẩn (Background Execution) & Tự nối lại stream (Live Re-Attach)**: Nếu bạn tắt trình duyệt, khóa điện thoại hoặc chuyển sang cuộc trò chuyện khác, `agy` vẫn tiếp tục chạy ngầm trên máy chủ đến khi xong. Khi mở lại cuộc trò chuyện, giao diện tự động nối lại stream trực tiếp để xem tiếp tiến trình. Chỉ dừng khi bạn bấm nút **■ Dừng**.
- **Chat Streaming thời gian thực với `agy`**:
  - Stream văn bản Markdown + highlight code + nút Copy.
  - Hiển thị trực tiếp các **Tool Call** (`run_command`, `read_file`, `edit_file`, `write_file`...) và **Thinking**.
  - Chọn **Model** (`agy models`), **Mode** (`Full Auto`, `Auto`, `Accept Edits`, `Plan`), **Effort**, **Workspace (CWD)**, nút **Dừng** bất cứ lúc nào.
- **Lịch sử chat đầy đủ & Đồng bộ**:
  - Tự động đọc và tiếp tục (`--conversation`) mọi cuộc trò chuyện của `agy` (cả tạo từ web lẫn tạo từ SSH/CLI).
  - Ghim, đổi tên, tìm kiếm, xóa và đồng bộ metadata lên MongoDB của `hotrogiaiphapso.info` (`/data/myai_conversations`).
- **Tương tác máy chủ trực tiếp**:
  - **Quick Terminal (`>_ Shell`)** hoặc gõ `/sh <lệnh>` ngay trong ô chat để chạy bash tức thì.
  - **File Browser** duyệt thư mục & xem nhanh file, chuyển CWD một chạm.
  - **Server & Quota Panel**: xem CPU/RAM/Disk, PM2 processes, AGY Quota (`agy usage`), và trạng thái dịch vụ `hotrogiaiphapso.info`.

## Vận hành
```bash
# Khởi động / khởi động lại bằng PM2
pm2 start /var/www/html/sites/sunbabe/public_html/myai.hotrogiaiphapso.info/ecosystem.config.cjs
pm2 save
pm2 logs myai-agy
```

## Kích hoạt Apache & SSL cho `myai.hotrogiaiphapso.info`
1. Trỏ DNS **A record** `myai.hotrogiaiphapso.info` → `45.119.215.82`.
2. Chạy lệnh:
```bash
sudo bash /var/www/html/sites/sunbabe/public_html/myai.hotrogiaiphapso.info/setup-apache.sh
```
