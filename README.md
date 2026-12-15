# Rift Asset Studio

Công cụ Web Studio chạy **100% local** (FastAPI + React + `rembg` ONNX) phục vụ quy trình làm asset cho dự án **Vết Nứt 1000 Năm** (`E:\VetNut1000Nam_Godot`) và quy trình **NB3 Pixel Character Craft**.

## Cách dùng Hybrid (Local + Vercel)
- **Chạy trên Vercel (Online):** Tự động chuyển sang chế độ **Web AI (Browser)** — dùng `@imgly/background-removal` chạy AI tách nền ngay trong trình duyệt + `JSZip` tải ZIP (6 PNG + `rig_layout.json` + `.tres`), Chroma Key, Xóa Logo, và Sprite Sheet 8-Dir hoạt động **100% không cần server Python**.
- **Chạy trên máy cá nhân (`start.bat`):** Tự động kết nối backend FastAPI local (`rembg` + ghi file thẳng vào `E:\VetNut1000Nam_Godot\assets`).

## Cách khởi động nhanh (Local 1-Click)
Mở thư mục `E:\Tools\AssetStudio` và nhấn đúp vào **`start.bat`**.
Trình duyệt sẽ tự mở địa chỉ: `http://127.0.0.1:8765`

> **Lưu ý lần đầu dùng Tách nền AI:** Khi bấm nút *Tách Nền AI (1-Click)* lần đầu, `rembg` sẽ tự tải file model ONNX (~170MB) về `C:\Users\<User>\.u2net\`. Từ lần thứ 2 trở đi chạy hoàn toàn offline và rất nhanh.

## 5 Tab chức năng chính
1. **Prompt Studio:** Sinh prompt chuẩn cho 2 quy trình:
   - *Vết Nứt 1000 Năm (Gothic Oil & Ink)*: Quái 6 lớp A-pose, Nhân vật 5 lớp, Overworld 5 hướng, Portrait, Icon nền đen `#0b0b0d`, Khung UI 9-Patch sắt rỉ/da thuộc.
   - *NB3 Pixel Craft*: `chibi_32`, `cozy_48`, `studio_64`, `heroic_128`, tự khóa quy tắc Back-View không mắt cho hướng `N`/`NE`, single-shot `2×4`.
   - Hỗ trợ copy nhanh sang Google Flow / Gemini Web hoặc nhập Gemini API Key ở Tab 5 để tạo ảnh trực tiếp.
2. **Tách Nền & Xóa Logo:**
   - Tách nền AI offline (`isnet-general-use`, `isnet-anime`, `u2net`) + Alpha Matting.
   - Chroma Key (`#FF00FF`, `#00FF00`, `#0b0b0d`, chấm màu trực tiếp trên ảnh) + Despill + chỉ đục từ 4 biên.
   - Xóa 1-click ngôi sao Gemini góc dưới phải hoặc dùng cọ đỏ xóa logo tùy ý (Inpaint).
   - So sánh Trước/Sau, Undo, lưu thẳng vào Godot hoặc chuyển thẳng sang Tab 3 / Tab 4.
3. **Tách Lớp & Khớp Chi (Rig Slicer kiểu Photopea):**
   - Preset **Quái vật Combat (6 lớp + weapon)** và **Nhân vật / Đồng hành (5 lớp)**.
   - Tự động tách gợi ý (Auto-Segment), sau đó sửa bằng **Cọ / Tẩy / Lasso / Đặt Pivot**.
   - Khung **Preview Thở (sin) & Chặt thử chi rơi** trực tiếp.
   - Xuất ZIP hoặc ghi thẳng vào `E:\VetNut1000Nam_Godot\assets\rigs\<ten_rig>\` gồm đủ PNG **cùng kích thước canvas**, `stump backing`, `rig_layout.json` và file Godot **`.tres`**.
4. **Sprite Sheet & 8-Dir:**
   - Cắt lưới (`2×4`, `1×5`, `4×4`...), tách Chroma Key, căn chỉnh đáy chân (`Foot Planting`), tự động Mirror `5→8` hướng (`NW←NE`, `W←E`, `SW←SE`) hoặc `3→4` hướng.
   - Trình phát thử hoạt ảnh (FPS, chọn hướng) + xuất PNG & JSON Metadata.
5. **Xuất Godot / Cài Đặt:**
   - Kiểm tra trạng thái Backend/AI, đổi đường dẫn xuất Godot mặc định, lưu Gemini API Key cục bộ (`localStorage`).

## Chạy thủ công (nếu cần)
```powershell
cd E:\Tools\AssetStudio\backend
python -m uvicorn main:app --host 127.0.0.1 --port 8765
```
