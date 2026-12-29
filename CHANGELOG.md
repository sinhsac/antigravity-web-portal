# Changelog

Mọi thay đổi quan trọng của **Antigravity Web Portal & MyAI PC Agent** đều được ghi nhận tại đây và tự động đính kèm vào phần mô tả của **GitHub Releases**.

## [v1.6.0] - 2026-12-29

### 📸 Nâng cấp Camera theo đúng phần cứng thiết bị (`extended_camera_capture`)
- **`action="list"` trả đầy đủ năng lực phần cứng:** Liệt kê toàn bộ độ phân giải JPEG máy hỗ trợ (`supportedSizes`, Megapixels, `maxResolution`, hỗ trợ đèn Flash) và tự tính 4 preset `low` / `medium` / `high` / `max` khớp cảm biến thực tế.
- **Tùy chỉnh chất lượng khi chụp:** Hỗ trợ `quality` (`low` / `medium` / `high` / `max` hoặc độ phân giải chính xác như `"1920x1080"`, `"4032x3024"`), `width`/`height`, `jpegQuality` (`10..100`), `cameraId` và `flash` (`off` / `auto` / `on`).
- **Tự tối ưu ảnh preview cho MCP:** Luôn lưu ảnh gốc độ phân giải đầy đủ vào Workspace (`.myai-captures/`), đồng thời tự tạo ảnh preview nhẹ (`<= 1280px`) nếu file gốc > 1.8MB để AGY nhìn thấy ảnh ngay qua MCP mà không nghẽn đường truyền.

### 🌐 Nâng cấp Trình duyệt Android & Chrome (`extended_browser`)
- **Phát hiện & mở trực tiếp bằng Google Chrome:** Thêm `<queries>` cho Android 11+ (`com.android.chrome`, Samsung Internet, Firefox, Edge, Brave), thêm `action="list_browsers"` và `engine="chrome"` để mở URL trực tiếp trong app **Google Chrome** trên điện thoại (kèm nút **Chrome** trong tab Browser).
- **Tự động hóa trình duyệt Chromium WebView đầy đủ (chạy được cả ở nền):** Thêm tự động tạo offscreen Chromium WebView khi app đang chạy nền, bổ sung các action `navigate` (chờ JS render xong và trích text/links/inputs), `get_content`, `click`, `type`, `scroll`, `back`, `forward`, `reload`, `eval`, `screenshot` và `fetch`.

### 💻 Nâng cấp Shell trên Extended Agent (`extended_shell` & Tab Shell/Logs)
- **Mở rộng `extended_shell`:** Hỗ trợ truyền `stdin`, tùy chỉnh `timeoutSec` (`5..120s`), chọn `shell` (`sh`, `bash`, `powershell`, `cmd`), truyền biến môi trường `env` (tự gắn `$WORKSPACE`), và đọc đồng thời `stdout`/`stderr` trên 2 luồng tránh treo buffer trên Android.
- **Tích hợp thanh gõ lệnh Shell trực tiếp trên Android App:** Gõ & chạy lệnh shell ngay tại tab **💻 Shell/Logs** trên điện thoại.

---

## [v1.5.1] - 2026-12-29

### 🔒 Vá lỗi bảo mật Workspace Jail (Phòng thủ đa lớp: Server + MCP + `/files` + Android + Desktop B)
- **Khóa chặt mọi thao tác đọc/ghi/duyệt/xóa/tải/upload/chụp ảnh trong thư mục Workspace đã cấu hình và các thư mục con của nó:**
  - Tạo module `src/workspaceJail.js` xác thực đường dẫn cho cả POSIX (Android/Linux/macOS) và Windows, chặn hoàn toàn `..` path traversal, prefix spoofing (`/Download` vs `/Download2`), đọc/ghi ngoài thư mục gốc, và cấm xóa/đổi tên chính thư mục gốc Workspace.
  - Áp dụng bắt buộc trên toàn bộ lớp Server (`server.js` — `/api/system/*`, `/api/extended/rpc`, `/api/bridge/extended/*`, `/api/chat/stream`) và MCP Server (`src/mcpExtendedServer.js` — tất cả tool `extended_*`), luôn lấy `defaultCwd` của thiết bị B làm gốc Workspace chuẩn.
  - Củng cố phòng thủ trực tiếp trên thiết bị B bằng chuẩn hóa canonical path (chặn cả symlink thoát ra ngoài Workspace): `FileWorkspaceTools.kt`, `CameraTool.kt`, `BrowserTool.kt` trên Android và `extended_agent.py` trên Desktop.
- **Khóa giao diện `/files` trong phạm vi Workspace trên Extended Agent:**
  - Giới hạn Breadcrumbs bắt đầu từ `🏠 <Workspace>`, vô hiệu hóa nút `⬆ Lên` tại thư mục gốc Workspace và gỡ bỏ các lối tắt ngoài Workspace (`/Download`, `/DCIM`, `/etc`, `/var/log`, `/`).

### 📁 Trình quản lý File (`/files`) cho Extended Agent & Vòng đời MCP tự động
- **Duyệt & chỉnh sửa file trực tiếp trên Extended Agent tại `/files`:** Tự động hiển thị thiết bị Extended (Android / PC B) khi online (và tự ẩn/chuyển về máy chính khi ngắt kết nối).
- **Tự động bật/tắt MCP `myai-extended`:** Khi Extended Agent kết nối sẽ tự chạy `agy mcp enable myai-extended` và trả đủ 9 tools; khi ngắt kết nối sẽ tự ẩn tool ngay và tự `agy mcp disable myai-extended` sau 15 giây debounce.

---

## [v1.5.0] - 2026-12-29

### 🚀 Streamable HTTP MCP Server (`myai-extended` — `/api/mcp/extended`)
- **Chuyển giao tiếp `AGY (Agent A)` ↔ `Extended Agent (B)` sang chuẩn MCP Streamable HTTP (2025-03-26):**
  - Bỏ hoàn toàn việc nhồi lệnh `curl` & token dài dòng vào prompt.
  - Cung cấp 9 MCP tool gốc cho `agy`: `extended_status`, `extended_list_files`, `extended_read_file` *(tự trả ảnh multimodal nếu là PNG/JPG/WEBP/GIF)*, `extended_write_file`, `extended_file_ops`, `extended_camera_capture` *(trả ảnh chụp camera trực tiếp vào context)*, `extended_browser` *(open/fetch/eval/screenshot trả ảnh trực tiếp)*, `extended_usb_otg` *(list/request_permission/send)* và `extended_shell`.
  - Xác thực cô lập theo từng Agent A (`X-Agent-Key` cho PC Agent A hoặc `X-Local-Mcp-Token` loopback cho Local Server) và tự động ánh xạ đúng Extended Agent B đang gắn 1-1.
- **Tự động đăng ký MCP vào `agy`:** Cả Local Server (`server.js`) và PC Agent A (`agent-client/agent_core.py`) tự động chạy `agy mcp add --type http ... myai-extended` để `agy` nhận bộ tool `extended_*` ngay lập tức mà không cần cấu hình tay.

---

## [v1.4.2] - 2026-12-29

### 🐛 Sửa lỗi trạng thái OFFLINE & giật màn hình trên Extended Agent
- **Sửa lỗi nhận gói bắt tay `welcome` từ WebSocket Hub:** Cả Android Extended Agent (`AgentForegroundService.kt`) và Desktop Extended Agent (`extended_agent.py`) trước đó chỉ bắt `hello_ack` trong khi server trả về `welcome`, khiến trạng thái không chuyển sang `ONLINE` dù đã kết nối.
- **Chặn triệt để vòng lặp reconnect & giật màn hình:** Thêm `connGen` (generation counter) để bỏ qua hoàn toàn callback `onClosed`/`onFailure` từ các socket cũ đã bị thay thế, hủy timer reconnect cũ trước khi tạo mới, và gộp (coalesce) cập nhật UI Android chỉ vẽ lại khi trạng thái/log thực sự thay đổi.

### ✨ Giao diện Android Extended Agent mới (Light Mode • Menu Bar 4 Tab • Nút chọn thư mục)
- **Giao diện sáng (Light Theme) hiện đại & rõ nét:** Ép nền sáng (`#F4F7FB` + thẻ `#FFFFFF` bo góc), chữ tương phản cao, hiển thị rõ trạng thái `🟢 ONLINE` và Agent A đang gắn.
- **Tách biệt 4 màn hình qua thanh Menu Bar dưới đáy:** `🏠 Trang chủ`, `⚙ Cấu hình` (riêng biệt), `🌐 Browser` (WebView toàn chiều cao, không làm giật trang chính) và `📋 Logs`.
- **Nút `📂 Chọn thư mục Workspace trên máy`:** Mở trực tiếp trình chọn thư mục gốc của Android (Storage Access Framework `OpenDocumentTree`) để duyệt và chọn bất kỳ thư mục nào làm Workspace cho Agent A.

---

## [v1.4.1] - 2026-12-29

### 🐛 Sửa lỗi Android APK & Nâng cấp kiến trúc 1-1 (`Agent A` ⟵ `Extended Agent B`)
- **Khắc phục triệt để lỗi cài APK không hiện icon / nút Mở trên Android:** Sửa sai tên category trong `AndroidManifest.xml` từ `CATEGORY_LAUNCHER` sang chuẩn `android.intent.category.LAUNCHER` và bọc khởi tạo `WebView` an toàn.
- **Giao diện chọn & gắn trực tiếp vào 1 Agent chính (Agent A) ngay trên Android App & Desktop Extended:**
  - Đăng nhập `hotrogiaiphapso.info` → tải danh sách **Agent A** của tài khoản → chọn đúng 1 **Agent A** + chọn thư mục **Workspace** trên điện thoại → bấm **🔗 Gắn & Kết nối vào Agent A**.
  - Thêm nút **🔌 Quét OTG** ngay trên màn hình chính Android để kiểm tra thiết bị USB cắm qua cổng OTG và xin quyền USB trực tiếp.
- **Tự động hợp nhất 1-1 trên Server (`parentAgentId`):** Khi chat trên **Agent A**, Server tự động kích hoạt cầu nối với **Extended Agent B** đang gắn vào A (không cần chọn tay lại mỗi lần), và hiển thị trực quan `Agent A ⟵ Extended B` trên `/agents`.

---

## [v1.4.0] - 2026-12-29

### 📱 Extended Agent (Android APK & Desktop EXE) + Server Unified Bridge (A ↔ B)
- **Kiến trúc thống nhất Primary Agent (A) ↔ Extended Agent (B) qua Server (`src/bridgeService.js`, `/api/bridge/extended/*`):**
  - Cho phép chạy `agy` trên máy A (VPS hoặc PC cài `agy`) nhưng chỉ định **Workspace làm việc trên thiết bị B** (điện thoại Android hoặc máy tính B không cài `agy`).
  - Máy chủ cấp **Bridge Token giới hạn theo từng phiên chạy (`X-Bridge-Token`)**, cô lập hoàn toàn theo chủ sở hữu tài khoản, tự động thu hồi khi phiên kết thúc.
  - Hỗ trợ đầy đủ gọi RPC từ A → B (Files/Workspace, Browser, Camera, USB OTG, Shell) kèm kéo/đẩy file nhị phân (`/download`, `/upload`) giữa A và B.
- **Ứng dụng Android Extended Agent (`android-extended-agent/` → APK kèm version + commit ID):**
  - Chạy nền bền bỉ bằng `ForegroundService`, tự động kết nối lại WebSocket, ghép nối nhanh bằng tài khoản `hotrogiaiphapso.info` (`user` hoặc `admin`).
  - Cung cấp đầy đủ công cụ gốc Android: **Workspace & Files**, **Camera2 API** (chụp ảnh camera trước/sau lưu về Workspace), **Browser WebView** (`browser_open`, `browser_fetch`, `browser_eval`, `browser_screenshot`), **USB OTG Host (`UsbManager`)** (`usb_otg_list`, xin quyền USB & gửi/nhận dữ liệu bulk OTG), và **Shell**.
- **Desktop Extended Agent (`extended-agent/` → Windows `.exe` & Linux `.tar.gz` kèm version + commit ID):**
  - Nhẹ, không cần cài `agy`, có Dashboard cục bộ tại `http://127.0.0.1:43125` để chọn Workspace chia sẻ cho AGY + hỗ trợ Files, Browser, Camera, Serial/USB và Shell.
- **Web Portal nâng cấp (`/`, `/agents`):**
  - Thêm bộ chọn **🔗 Extended Workspace (Thiết bị B)** + đường dẫn Workspace trên B ngay trong khung Chat.
  - Thêm tab **📱 Extended Tools** để thử Camera / Browser / USB OTG trực tiếp từ Web Portal.
  - Thêm tab **📲 Tải App & QR** hiển thị mã **QR Code quét tải APK trực tiếp** trên điện thoại kèm version & commit ID.

---

## [v1.3.2] - 2026-12-29

### 🛡️ Media Guard 3 Lớp (Chống & Truy vết lỗi HTTP 400 Media trên Windows/Mac/Linux)
- **Lớp 1 — Kiểm tra file ngay khi đính kèm / upload (`app.js`, `media_guard.py`, `mediaGuard.js`):** Tự động kiểm tra dung lượng `0 byte`, kiểm tra `magic bytes` thật (PNG, JPEG, WEBP, GIF, HEIC, PDF, DOCX/XLSX/PPTX, MP3/WAV/MP4/WEBM), phát hiện file Office khóa tạm (`~$...`) hoặc mã hóa OLE2, phát hiện ảnh hỏng/cắt cụt (bằng `createImageBitmap` trên trình duyệt và Pillow `Image.verify()/load()` trên Agent). Nếu phát hiện file lỗi, hệ thống báo ngay trên UI và tự động chèn cảnh báo vào prompt để AGY không gọi `read_file` làm hỏng cuộc trò chuyện.
- **Lớp 2 — Quét sẵn đường dẫn file media trong prompt trước khi chạy `agy`:** Tự kiểm tra các file ảnh/tài liệu trên ổ đĩa được nhắc tới trong prompt; nếu file bị rỗng, hỏng hoặc đang bị phần mềm khác khóa (`PermissionError` trên Windows), tự động gắn `[SYSTEM MEDIA GUARD]` cảnh báo trước cho AGY.
- **Lớp 3 — Tự động truy vết khi dính lỗi `400 INVALID_ARGUMENT`:** Khi `agy` trả về lỗi `Unable to process input: the file or media data is empty, corrupted, or malformed`, Agent tự động đối chiếu các lệnh `read_file` gần nhất + `transcript.jsonl`, chỉ đích danh file nghi gây lỗi kèm lý do cụ thể và nút **+ Mở cuộc trò chuyện mới** ngay trong khung chat.

### 👥 Hỗ trợ đa tài khoản `user` ngang hàng & Cô lập hoàn toàn
- **Hỗ trợ tài khoản quyền `user` từ `hotrogiaiphapso.info` (`ALLOW_REMOTE_USERS=true`):** Cho phép tài khoản `user` đăng nhập Web Portal, tự ghép nối PC Agent và tạo/thu hồi Agent Key riêng.
- **Cô lập ngang hàng theo đúng chủ sở hữu:** Mọi tài khoản (`admin` hay `user`) chỉ nhìn thấy và điều khiển các Remote PC Agent, Agent Key, Event Logs, Prompt Queue và Scheduled Cron thuộc về chính tài khoản của mình.
- **Tách riêng metadata người dùng (`data/users/meta-<hash>.json`)** và ẩn các mục quản trị VPS (`P2PSync`, `Thông báo/Webhooks`, `Restart PM2`) trên giao diện đối với tài khoản `user`.

---

## [v1.3.1] - 2026-12-10

### 🐛 Sửa lỗi nghiêm trọng (Critical Bug Fixes)
- **Xử lý dứt điểm lỗi treo trạng thái chờ AI sau `INTERRUPTED` hoặc khi bấm Dừng (`■`):**
  - **Đồng bộ & thu dọn Zombie Run trên WebSocket Hub (`agentHub.js`):** Khi PC Agent khởi động lại hoặc kết nối lại với danh sách `activeRuns` không còn chứa phiên cũ (do bị `interrupted`), máy chủ tự động kết thúc ngay phiên treo thay vì giữ vô thời hạn sau khi xóa `graceTimer`.
  - **Giải phóng toàn bộ cây tiến trình (`killpg` / `taskkill /T`) & Watchdog hậu `result`:** Cả `agent_core.py` (PC Agent) và `agyService.js` (Local Server) chạy `agy` trong process group riêng, tự động dọn tiến trình con giữ ống `stdout`/`stderr` sau 3 giây kể từ sự kiện `result`/`INTERRUPTED`, và leo thang `SIGTERM` → `SIGKILL` khi bấm Dừng.
  - **Mở khóa nút Dừng (`■`) tức thì (0ms) trên giao diện Chat (`app.js`):** Cho phép nhập tin nhắn mới hoặc tạo cuộc trò chuyện mới ngay lập tức mà không bị kẹt hay tự nối lại vào phiên vừa hủy.
- **Khắc phục lỗi `404` khi thêm vào Hàng đợi (`Prompt Queue`) sau khi `git pull`:**
  - Bổ sung cơ chế `fs.watch` tự động reload tiến trình PM2 (`myai-agy`) khi `server.js` / `src/*.js` được cập nhật trên ổ đĩa (sau `git pull`) ngay khi máy chủ rảnh.
  - Hiển thị thanh cảnh báo + nút **🔄 Khởi động lại PM2 ngay** 1 chạm cho Admin khi phát hiện phiên bản Frontend mới hơn Backend đang chạy trong RAM, kèm hàng đợi dự phòng ngay trên trình duyệt nếu PM2 chưa kịp reload.

---

## [v1.3.0] - 2026-12-09

### 🚀 Tính năng mới nổi bật (New Features)
- **1-Click Remote Agent Self-Update (Xác thực SHA-256):** Cập nhật trực tiếp các máy PC Agent từ xa ngay trên trang `/agents` của Web Portal (hoặc từ System Tray / Dashboard `127.0.0.1:43120`). Tự động tải đúng gói cài đặt theo hệ điều hành/kiến trúc, đối chiếu mã băm `SHA256SUMS.txt` và khởi động lại dịch vụ nền an toàn.
- **Interactive Live Web Terminal (`xterm.js` + PTY):** Bổ sung chế độ **⚡ Live PTY** bên cạnh Quick Shell — mở phiên PTY tương tác hai chiều thời gian thực (`bash`/`zsh` trên Linux & macOS, `PowerShell`/`cmd` trên Windows) hỗ trợ màu ANSI, `htop`, `vim`, `tail -f`, tự co giãn khung nhìn (`TIOCSWINSZ`) mà không cần mở cổng SSH.
- **Đường hầm xem trước Localhost từ xa (HTTP Port Preview Tunnel `/preview/:agentId/:port/*`):** Truy cập trực tiếp ứng dụng Web/API đang chạy tại `127.0.0.1:<port>` (VD: `:3000`, `:5173`, `:8080`) trên máy chủ hoặc bất kỳ PC Agent nào ngay từ trình duyệt / iPhone Safari qua WebSocket bảo mật.
- **Hàng đợi tác vụ (Prompt Queue):** Cho phép nhập và xếp hàng các yêu cầu tiếp theo (`⏳`) ngay trong lúc `agy` đang bận xử lý; tự động chạy nối tiếp và stream trực tiếp ngay khi lượt hiện tại hoàn tất.
- **Lập lịch chạy AGY tự động (Scheduled Cron Studio `/prompts`):** Hẹn giờ cho `agy` tự thực thi định kỳ theo giờ hằng ngày (`HH:MM`), chu kỳ mỗi `N` phút hoặc biểu thức Cron 5 trường chuẩn trên máy chủ / PC từ xa, kèm tùy chọn bắn cảnh báo Push Event / Webhook khi hoàn tất.
- **Git Status, Unified Diff & Commit/Rollback ngay trong File Manager (`/files`):** Thêm bảng **🌿 Git** hiển thị nhánh hiện tại, số file thay đổi, xem diff màu trực quan (`+`/`-`), hoàn tác (`Discard`) từng file và `Commit` / `Commit & Push` 1 chạm.
- **Truyền file lớn theo Chunk (tới 512MB) & Nén tải cả thư mục dạng `.zip`:** Nâng cấp cơ chế upload/download qua WebSocket theo từng gói 1MB (không nghẽn RAM hay giới hạn 15MB cũ) và thêm nút **📦 Tải ZIP** cho mọi thư mục trên `/files`.
- **Hỗ trợ thêm kiến trúc `linux-arm64`:** Phát hành sẵn gói `MyAI-Agent-linux-arm64.tar.gz` cho Raspberry Pi, Orange Pi và máy chủ ARM64.

### 🔒 Bảo mật & Độ ổn định (Security & Reliability)
- **Khóa chặt Dashboard cục bộ `127.0.0.1:43120`:** Bổ sung chống DNS Rebinding (kiểm tra `Host` header), chống CSRF (`Origin` + token phiên ngẫu nhiên `X-Local-Token`), che (mask) `agent_key` trên API trạng thái và ép quyền `0700`/`0600` cho `~/.myai-agent/config.json`.
- **Chuẩn hóa GitHub Actions lên Node 24 & Tự sinh mô tả Release chi tiết:** Nâng cấp toàn bộ actions (`checkout@v7`, `setup-python@v7`, `upload-artifact@v7`, `download-artifact@v8`, `action-gh-release@v3`), xuất `SHA256SUMS.txt` và tự động tổng hợp Release Notes chi tiết cho mỗi phiên bản.

---

## [v1.2.1] - 2026-12-09

### 🐛 Sửa lỗi (Bug Fixes)
- Cố định runner build Linux về `ubuntu-24.04` thay vì `ubuntu-latest` (Ubuntu 26.04 biên dịch Python với `-march=x86-64-v3` / AVX2), khắc phục triệt để lỗi `Illegal instruction (core dumped)` trên các CPU x86_64 không có tập lệnh AVX2.
- Sửa nhận diện phiên headless trên Linux trong `autostart.py` để tạo đúng dịch vụ `systemd --user` và bổ sung `~/.local/bin` vào `PATH`.
