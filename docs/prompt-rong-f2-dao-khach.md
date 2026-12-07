# Prompt: thêm con rồng vào hiệu ứng F2 Đao khách (Thiên Mã Quang Huyết)

Bạn đang làm việc trong repo game web 3D "Nhiệt Huyết Lôi Đài" (TypeScript + three.js, Vite). Đọc `docs/brief-skill-moi.md` trước để nắm quy ước làm hiệu ứng skill.

## Việc cần làm
Giữ NGUYÊN toàn bộ hiệu ứng F2 hiện tại của Đao khách (vầng trăng chém vàng→đỏ máu + chuỗi gai năng lượng trồi lên từ mặt đất chạy từ chân Đao khách tới mục tiêu, dài tới 9m). CHỈ THÊM một con rồng năng lượng bay lướt phía trên các đợt sóng/gai đó, theo ảnh chụp skill hiện tại và hình vẽ minh họa vị trí con rồng mà tôi gửi kèm.

## Code liên quan
- `src/render/vfx/vfxSystem.ts`
  - Interface: `triggerThienMaQuangHuyet(fromX, fromZ, toX, toZ, nhietDan)`.
  - Phần cài đặt: tìm `triggerThienMaQuangHuyet(fromX, fromZ, toX, toZ, nhietDan): void {`.
  - Hàm được gọi đúng nhịp trúng đòn của F2 (nhịp 58 / 96 của chiêu).
- Chuỗi gai đất hiện tại: số gai = `min(22, max(7, round(dist × 2.4)))`. Gai thứ `u` (0→1 dọc đường đi) xuất hiện trễ `u × 0.14s`, sống 0.42s, cao 0.65→1.5m (nhân `scaleBoost` theo số Nhiệt đan).
- `src/game/presenter.ts`, nhánh `ev.skillId === 'thienMaQuangHuyet'`: nơi gọi hiệu ứng. Không cần sửa.

## Yêu cầu về con rồng
1. **Đường bay:** rồng bay từ phía Đao khách tới mục tiêu, dọc theo đường gai, cao khoảng 1.8–2.6m (trên đỉnh gai). Thân uốn lượn hình sin nhẹ (rồng phương Đông: thân dài, có đầu, sừng, râu, vảy/vây lưng; không cánh).
2. **Thời gian:** đầu rồng xuất phát cùng lúc gai đầu tiên. Đầu tới mục tiêu khoảng 0.15–0.2s sau gai cuối. Thân kéo theo như dải ruy băng. Rồng tan dần (mờ + tỏa tia sáng) trong khoảng 0.25s sau khi đầu tới mục tiêu. Tổng không quá ~0.7s.
3. **Màu:** cùng tông với skill hiện tại: vàng kim ở đầu, chuyển dần sang đỏ máu ở đuôi. Dùng additive blending và phát sáng (bloom) như các hiệu ứng khác trong file.
4. **Nhiệt đan:** rồng to hơn và sáng hơn theo `nhietDan` (0..10), tái dùng cách tính `scaleBoost` sẵn có.
5. **Hình học:** dựng bằng code, không thêm file mô hình mới.
   - Thân: một dải mesh dọc đường cong (ví dụ TubeGeometry hoặc dải quad bám theo một CatmullRomCurve3 được cập nhật mỗi khung hình), thêm 2–3 lớp vệt sáng đi kèm.
   - Đầu: một mesh đơn giản (khối/cone ghép).
   - Tạo sẵn và tái sử dụng (pool) như các hiệu ứng khác; không `new` geometry hay material trong mỗi lần trigger hoặc mỗi khung hình.
6. **Hiệu năng:**
   - Phần rồng chính không quá ~3000 tam giác, tối đa 2 lần vẽ thêm.
   - Các chi tiết phụ (hạt lấp lánh, vệt khói) chỉ chạy khi `secondaryFx` bật, giống các khối `if (!secondaryFx) return;` sẵn có.
   - Đặt layer giống các hiệu ứng khác (`layers.set(2)`), `castShadow = false`, `frustumCulled = false` nếu cần.
7. **Không đổi:** không sửa logic trận đấu (`src/sim/**`), sát thương, thời gian hay tầm chiêu.

## Tiêu chí xong (chạy và dán kết quả)
- `npm run typecheck` → không lỗi
- `npm test` → toàn bộ test đạt
- `npm run build` → thành công
- Ảnh chụp kiểm tra: mở `http://localhost:5173/?debug=1&char=daoKhach&opp=kiemKhach`, dùng F2 khi đứng cách đối thủ khoảng 6–8m. Chụp 3 khung: lúc gai đầu trồi, giữa đường bay, và lúc đầu rồng chạm mục tiêu. Một lần với 0 Nhiệt đan, một lần với 10 Nhiệt đan.
- Báo cáo ngắn: các file đã sửa, số tam giác và số lần vẽ thêm của rồng.
