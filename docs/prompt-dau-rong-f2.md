# Prompt: làm lại ĐẦU rồng cho F2 Đao khách

Code con rồng bạn viết lần trước đã được gắn vào game, ở file `src/render/vfx/thienMaDragonFx.ts`. Thân rồng, vây lưng, dải sáng, đường bay, thời gian và màu đều đã ổn, GIỮ NGUYÊN. Tôi gửi kèm ảnh chụp trong trận: phần đầu hiện tại chỉ là vài khối chóp ghép lại, nhìn từ camera trận (cao, chéo xuống khoảng 45–60°, cách 8–12m) trông như mũi tên lửa, không ra đầu rồng.

## Việc cần làm
Chỉ viết lại hàm `createDragonHeadGeometry()` (và chỉnh nhẹ chỗ đặt đầu trong `updateSlotGeometry` nếu cần) để đầu rồng nhận ra ngay là **đầu rồng phương Đông** khi nhìn từ camera trận.

## Yêu cầu hình dáng
1. **Kích thước:** đầu to hơn rõ rệt so với thân, dài khoảng 0.9–1.1m và rộng ~0.5m ở `scaleBoost = 1`. Cổ nối mượt vào vòng đầu tiên của thân (bán kính thân ở cổ ≈ 0.26m).
2. **Mõm và hàm:** mõm dài, dẹt; **hàm há rộng** (hàm dưới mở xuống ~30–40°), có vài răng nanh nhọn trắng vàng.
3. **Mắt:** 2 mắt sáng (màu trắng/vàng chói, có thể to hơn thực tế để dễ thấy), đặt hai bên trên mõm, có gờ mày nhô.
4. **Sừng:** 2 sừng dài kiểu sừng nai, cong ra sau và lên trên, có ít nhất 1 nhánh phụ mỗi bên. Sừng phải nhô cao khỏi viền đầu để nhìn từ trên xuống vẫn thấy rõ.
5. **Râu:** 2 râu dài bay ra sau, mảnh, uốn cong. Có thể làm động bằng cách cập nhật đỉnh mỗi khung hình như thân, hoặc giữ tĩnh nếu cần nhẹ.
6. **Bờm:** bờm tua lửa đỏ ở gáy và hai bên má, xòe ra sau.
7. **Bóng dáng nhìn từ trên xuống phải rõ:** mõm nhọn phía trước, hai sừng và hai râu tỏa ra sau, bờm xòe.

## Màu và vật liệu
- Giữ cùng tông và cách làm hiện tại: vertex color, `MeshBasicMaterial`, additive blending, `depthWrite: false`, `DoubleSide`.
- Đầu, mõm và sừng vàng kim sáng; mắt và răng trắng vàng chói nhất; bờm chuyển cam sang đỏ máu.
- Đầu vẫn sáng hơn theo Nhiệt đan qua `headMat.color` như hiện nay.

## Ràng buộc
- Đầu vẫn dựng bằng code (không thêm file mô hình), là **1 geometry dùng chung, 1 lần vẽ**, tối đa ~1500 tam giác.
- Hướng nhìn mặc định +Z: code hiện dùng `headMesh.lookAt(...)` để quay đầu theo đường bay. Kiểm tra đầu không bị lộn ngược (đỉnh đầu luôn hướng lên).
- Không tạo geometry hay material mới trong `trigger()` hay mỗi khung hình (trừ khi cập nhật đỉnh râu vào buffer có sẵn).
- Không sửa file nào khác ngoài `src/render/vfx/thienMaDragonFx.ts`. Không đụng `src/sim/**`.

## Tiêu chí xong (chạy và dán kết quả)
- `npm run typecheck`, `npm test`, `npm run build` đều đạt.
- Ảnh kiểm tra: mở `http://localhost:5173/?debug=1&char=daoKhach&opp=kiemKhach`, dùng F2. Chụp lúc rồng đang bay giữa đường từ camera trận mặc định, kèm 1 ảnh cận đầu rồng (góc nghiêng).
- Báo số tam giác của đầu mới.
