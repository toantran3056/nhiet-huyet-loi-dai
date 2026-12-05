# Nhiệt Huyết Lôi Đài

Game đối kháng 3D chạy trên trình duyệt (Three.js + Vite + TypeScript). Đấu 1v1 với máy hoặc đấu đội tối đa 5v5, có chế độ online qua phòng chơi.

**Chơi ngay:** https://toantran3056.github.io/nhiet-huyet-loi-dai/

Lưu ý: máy chủ online dùng gói miễn phí nên sẽ "ngủ" sau khoảng 15 phút không ai chơi. Lần vào online đầu tiên có thể phải chờ khoảng 1 phút để máy chủ thức dậy.

## Điều khiển

- Chuột trái: chạy / đánh
- Chuột phải: chọn địch, kéo để xoay camera
- Tab: đổi mục tiêu (trận đội)
- F1: Phong Lôi
- 1: uống bình máu
- M: bật/tắt âm thanh
- Esc: tạm dừng

## Chạy trên máy

Cần Node.js 22.

```
npm i
npm run dev       # client, http://localhost:5173
npm run server    # máy chủ online, ws://localhost:8787
npm test          # chạy test
```

## Triển khai

- Client: GitHub Pages, build bằng `.github/workflows/pages.yml` (biến repo `GAME_SERVER_URL` là địa chỉ `wss://...` của máy chủ).
- Máy chủ: Render (xem `render.yaml`), biến môi trường `ALLOWED_ORIGINS` giới hạn nguồn truy cập.

## Ghi công

- Âm thanh: tạo bằng Google Gemini.
- Mô hình nhân vật: tạo bằng Tencent Hunyuan 3D, tối ưu và gắn xương bằng code; vũ khí và bản đồ dựng bằng code.
- Hoạt ảnh: một phần dựa trên Adobe Mixamo, đã chuyển đổi và chỉnh sửa cho game (không kèm file gốc).
- Phông chữ: Noto Serif và Be Vietnam Pro (giấy phép OFL).
- Thư viện: three, postprocessing, ws, vite.
