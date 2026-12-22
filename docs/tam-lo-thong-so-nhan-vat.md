# Thông số nhân vật hiện tại — nền cho bộ Tam Lộ

Nguồn: `src/sim/characters.ts`, `skills.ts`, `config.ts`, `tamLo/levels.ts`. Mọi chế độ hiện đều dùng bộ **v2**.
**Thời gian ghi theo giây thực** (game chạy tốc độ 0,8 → 48 tick = 1s). "CD" = hồi chiêu. "+X%" = cộng thêm X% sát thương gốc của chiêu.

## 0. Bộ riêng Tam Lộ (23a, đã áp dụng — chỉ Tam Lộ, TLC giữ số bên dưới)
- Cấm Dược 3s: chặn uống và tạm ngưng Bình Kim Sang đang hồi. Phá Khí 5s.
- Cung Thủ 1150 HP cấp 1 (+400), khiên 300. Quyền Sư HP gốc 1300 (1800). Đại Phu HP gốc 1000 (1500).
- Thương Khách: Ngũ Tinh 33%, Nhất Điểm 22%, Bạo Kích 38%.
- Quyền Sư: Khóa Chân khi Lướt 20%, trói 2s. Chưởng ghi đúng tầm 1,3m.
- Đao Khách: Thiên Mã 500, +15%/Nhiệt đan (tối đa 6); tự mất 1 Nhiệt đan mỗi 7s thực (336 tick) nếu không tung F1 (task 34); Phản Đòn **24%** (giảm từ 28%, chỉ Tam Lộ).
- Nộ (task 34): bật ở Tam Lộ giống TLC (tích giữ qua chết/hồi sinh), ngưỡng vào Nộ **50 đòn tướng** (TLC giữ 40).
- Đại Phu: Thần Chưởng 2,2s; Giải Độc / Hồi Xuân 6m; Hồi Xuân còn 8s sau khi rời vùng.
- Đại Phu Suy Nhược (26a): **7m**, hiệu lực từ **0,8s** sau khi bắt đầu ra chiêu (38 tick; chiêu vẫn kéo dài 1,5s không bị ngắt).
- Bách Phong F2: tự trừ 400 HP nhưng chỉ tính 300 vào sát thương.

Các mục dưới đây là bộ nền trước 23a.

## 1. Luật chung

| Mục | TLC (Thế Lực Chiến) | Tam Lộ (hiện tại) |
|---|---|---|
| Máu khởi đầu | HP gốc × hệ số độ khó (bảng dưới) | HP gốc **+500** |
| Lên cấp | — | tối đa cấp 18; mỗi cấp: +6% HP gốc +15 HP, +5% sát thương, −1,5% sát thương nhận (cấp 18: +85% / −25,5%) |
| Bình máu | Vô hạn, +200 HP, tự uống (~8 bình/s) | Không có; chỉ có vật phẩm (Bình Kim Sang: hồi 30% HP trong 10s, mang 3) |
| Tốc chạy | 7 m/s gốc | 7 m/s gốc |
| Tầm Cung thủ | 11m | **8,25m** |
| Trụ bắn tướng | — | phát đầu = 12% HP tối đa của tướng |

**Hệ số theo độ khó (chỉ TLC):** Dễ HP×0,3 / ST×0,3 · Thường ×0,5 / ×0,5 · Khó ×1 · Siêu khó HP×1,2, ST×1,15, +5% mọi tỉ lệ.
Bot Thường: −15 điểm % mọi tỉ lệ nội tại/né. Bot Dễ: −25 điểm (sát thương), −30 điểm (né/phản).

**Kẹp chiêu:** bấm di chuyển trong ~0,3s trước đòn đầu → cộng 1 lần kẹp vào kho (giữ 10s). Chiêu trúng kế tiếp xả ×(N+1) cho mọi đòn.

**Nộ (chung):** mỗi đòn nhận = +1 điểm, đủ 40 → Nộ 37,5s: nhận −30%, gây +40%, mọi tỉ lệ +5 điểm %.

**Hiệu ứng khi trúng (v2; tung 1 lần mỗi chiêu, ở đòn trúng đầu tiên):**

| Hiệu ứng | Tỉ lệ | Tác dụng |
|---|---|---|
| Cấm Dược | 6% | Địch không uống bình 1,9s |
| Phá Khí | 10% | Tắt mọi nội tại của địch 3,75s |
| Chiến Hồn | 10% | Đồng đội đang Nộ trong 5m: gây +10%, nhận −10% trong 6,25s |
| Khích Nộ | 6% | Tối đa 5 đồng đội chưa Nộ trong 5m: Nộ tạm gây +25%, nhận −25% trong 6,25s |
| Phá Thể | 12% | Địch nhận +15% sát thương 6,25s |

Ai có gì: Thương/Kiếm/Quyền/Đao = Cấm Dược + Phá Khí + Chiến Hồn · Cung/Ninja = Cấm Dược + Khích Nộ + Phá Thể · Đại phu = Cấm Dược + Khích Nộ · Bách Phong = Cấm Dược.

**Kinh Công (F5, mọi nhân vật):** tốc chạy ×1,6 trong 10s, CD 75s.

## 2. Tổng quan nhân vật

| Nhân vật | HP gốc | HP Tam Lộ cấp 1 | Tầm đánh | Vai trò |
|---|---|---|---|---|
| Thương Khách | 950 | 1450 | 2,2m (F1 cố định 4m) | Cận chiến, dứt điểm |
| Kiếm Khách | 950 | 1450 | 1,3m | Cận chiến, né |
| Cung Thủ | 750 + 350 khiên | 1250 + 350 khiên | 11m (Tam Lộ 8,25m) | Đánh xa |
| Ninja | 850 | 1350 | 1,3m | Sát thủ |
| Quyền Sư | 1150 | 1650 | 1,3m | Đỡ đòn, combo |
| Đao Khách | 1200 | 1700 | 1,3m (F2 cố định 9m) | Đỡ đòn, lan |
| Đại Phu | 900 | 1400 | 6m | Hỗ trợ |
| Bách Phong | 850 | 1350 | 6m | Liều máu |

Đánh thường mặc định: 50 sát thương, 1,25s/đòn (Ninja 0,63s; Bách Phong dùng F1 thay đánh thường).

## 3. Chi tiết từng nhân vật

### Thương Khách — HP 950
- **F1 Phong Lôi:** 280 sát thương, 1 đòn, tầm 4m. Ra chiêu 1,5s (trúng lúc 1,375s). CD 1s. Kẹp được.
- **Nội tại (mỗi lần F1):**
  - Ngũ Tinh 38%: +20%, lan thêm tối đa 4 địch trong 6m (280 mỗi địch). Kèm Liệt Phong 25% → +80%.
  - Nhất Điểm 27%: một đòn 1120. Không đi cùng Ngũ Tinh.
  - Bạo Kích 33%: +60%.
  - Tụ Lực 20%: +15% sát thương gốc trong 6,25s.
- **Phòng thủ:** Thiết Bích 20%, nhận ×0,75.

### Kiếm Khách — HP 950
- **F1 Kiếm Pháp:** 60 + 60 + 80 = 200. Ra chiêu 2,25s (trúng 0,63 / 0,81 / 1,06s). Không CD. Kẹp được.
- **Nội tại:**
  - Bạo Kiếm 30%: +120%. Kiếm Khí 20%: +35%.
  - Né 40% mỗi đòn. Mỗi lần né tích Tụ Kiếm: 35% sát thương vừa né, tối đa 3 lần, trần 600, giữ 10s. Cộng vào đòn trúng đầu của chiêu sau.
  - Hộ Thể 25%: nhận ×0,5.
  - Hút Máu 25%: hồi 50% sát thương vừa gây.
  - Tái Sinh 15%: đòn chí mạng → sống lại với 100 HP.
  - Khí Nộ 20% khi đánh trúng: +2 điểm Nộ.

### Cung Thủ — HP 750 + khiên 350
- **F1 Liên Tiễn:** 90 + 90 + 120 = 300, tên tự dẫn. Ra chiêu 2,5s (trúng 0,75 / 1,0 / 1,25s). Không CD. Kẹp được.
- **Nội tại:**
  - Cường Tiễn 35%: +40%. Lôi Tiễn 25%: +40%.
  - Huyết Tiễn 20%: +20% HP tối đa của bản thân thành sát thương.
  - Khắc Chế: +20% lên Kiếm Khách (20%). Nhận ×0,85 từ Đao Khách (20%).
  - Quần Chiến: +6% cho mỗi địch trong 7m, tối đa +30%.
  - Uất Khí: 40% khi bị đánh +1 điểm. Đủ 3 → chiêu sau +40%.
- **Khiên Khí:** 40% sát thương nhận vào khiên trước. Hồi 25/s (×1,2 khi Nộ). Hồi Khiên 20%: nạp đầy khi khiên < 50%. Khi Nộ: trần 420, +70 ngay lúc vào Nộ.
- **Hồi Huyết 20%:** hồi 50% đòn nhận, tối đa 300, chỉ khi HP < 50%.

### Ninja — HP 850
- **Đánh thường:** 50, 0,63s.
- **F1 Nhất Kích:** 160 (1 đòn, hoặc 2×80), 0,79s, tự lặp. Không CD.
  - Tốc Kích: đánh liên tục một mục tiêu > 7,5s (nghỉ ≤ 1,9s) → F1 nhanh ×1,4, +10% sát thương.
- **F2 Bạo Độc:** vùng 2,8m, −250 HP tối đa của địch trong 12,5s, địch nhận +7% sát thương. CD 12,5s.
  - Tiêu hết Ấn Sát: mỗi địch nhận ngay 60 × số ấn, rồi Chảy Máu (25 + 10 × số ấn) mỗi 1,25s trong 6,25s.
- **F3 Lướt:** lao tới địch trong 7m. CD 10s.
- **Nội tại F1 (chỉ ra một):** Nộ Kích 18% +200% · Bạo Kích 22% +100% (Liên Sát 25% nâng ×3) · Ám Ảnh Sát Kích 25% ×2 toàn bộ.
- **Ấn Sát:** mỗi F1 trúng +1 ấn, tối đa 5, giữ 7,5s.
- **Né Chiêu 30%:** né nguyên một chiêu, tích 50% sát thương né được vào đòn sau.
- **Phòng thủ:** Nhu Thân 20%, nhận ×0,7. Hồi Khí 15%: hồi 20% đòn nhận.
- **Nộ:** mỗi đòn nhận tính 1,25 điểm.

### Quyền Sư — HP 1150
- **F1 Lướt:** lao tới 8m, CD 1,25s.
- **F2 Quyền Liên:** 2 đòn, 1,15s, +1 combo (tối đa 5, mất sau 5s). Không bị ngắt.
  - Tổng sát thương theo combo 1→5: 200 / 250 / 300 / 350 / 450.
- **F3 Chưởng:** 250, 1,58s. Không bị ngắt.
  - Xả combo: +40 / 80 / 130 / 200 / 300%.
  - Combo 3/4/5: tỉ lệ né của địch còn ½ / ⅓ / 1/10.
  - Tầm thực tế đang là 1,3m theo tầm nhân vật, dù mô tả ghi 5m.
- **Nội tại:**
  - Khóa Chân 15% khi Lướt: trói 1,25s.
  - Nộ Chưởng 35% (55% khi combo ≥ 4): +30%, +60% khi đang Nộ.
  - Chân Vũ: F2 30% +45% (cần có combo); F3 35% +100%.
  - Đòn bị né → 35% trói địch 2,5s.
- **Phòng thủ:** Thiết Cốt 15% miễn nhiễm hoàn toàn · Kim Thân 25%, nhận ×0,7 (chỉ đòn > 50% HP hiện tại) · Hộ Thể 15%, nhận ×0,8.
- **Nộ:** mỗi đòn nhận tính 1,5 điểm; khi Nộ gây thêm ×1,1, nhận ×0,9.

### Đao Khách — HP 1200
- **Đánh thường:** 50, 1,25s.
- **F1 Đao Pháp:** 70 + 80 + 100 = 250, 2,02s.
  - Lan 60% lên mọi địch trong 2m (xả kẹp tối đa 2–3 mục tiêu).
  - Mỗi mục tiêu trúng không kẹp: +1 Nhiệt đan (tối đa 6).
- **F2 Thiên Mã Quang Huyết:** nhảy bổ 9m, 550 sát thương, +17,5% mỗi Nhiệt đan (tối đa +105%), tiêu hết đan. 2s. CD 7,5s.
- **Nội tại (cả F1 và F2):** Phá Giáp 30% +30% · Bạo Kích 20% +45% · Chân Vũ 15% +60% · Long Nộ 15% +50% (+75% khi Nộ).
- **Phản Đòn 28% (Tam Lộ: 24%):** kẻ đánh nhận 100% đòn, Đao vẫn nhận 50%. Phản Chấn 20%: phản ×2.

### Đại Phu — HP 900
- **F1 Thần Chưởng:** 200, tầm 6m, trúng lúc 0,75s, ra chiêu 3,75s. Kẹp được.
- **F2 Suy Nhược:** 1,9s, không bị ngắt. Địch trong 4m: −10% sát thương gây, +10% nhận, −10% HP tối đa, trong 10s. CD 18,75s.
- **F3 Giải Độc:** 1,9s. Đồng đội trong 4m: gỡ mọi hiệu ứng xấu, +150 HP. CD 15s.
- **Hồi Xuân Trận (nội tại):** đồng đội đứng trong 4m quá 1,25s, tối đa 6 người.
  - Gây +8%, nhận −8%, +80 HP tối đa, hồi 25 HP/s.
  - Còn lại 5s sau khi rời vùng.
- **Nội tại F1:** Chân Vũ 20% +200% · Diệu Thủ 30% +35% (Song Diệu 25% nâng +70%).
- **Phòng thủ:** Ảo Ảnh né 15% mỗi đòn. Tỉnh Nộ 8% khi bị đánh: vào Nộ ngay.

### Bách Phong — HP 850
- **F1:** 300 + số HP đã mất, tầm 6m, 2,4s (trúng 0,75s), tự lặp. Thay đánh thường.
- **F2:** nếu HP > 450 thì tự trừ 400 HP, rồi gây 250 + HP đã mất. Cùng thời gian với F1.
- **Nội tại:** Chân Vũ 30% +100% (F1/F2) · Né Chiêu 25% · Bất Tử 20%: đòn chí mạng → sống với 450 HP.

## 4. Lưu ý khi làm bộ Tam Lộ
- Chưởng của Quyền Sư đang bị tầm 1,3m giới hạn, dù mô tả ghi 5m.
- Không có bình máu, nên nội tại hồi máu (Hút Máu, Hồi Huyết, Hồi Khí, Hồi Xuân) mạnh hơn hẳn so với TLC. Cấm Dược gần như vô dụng.
- Đòn của lính và trụ không kích các nội tại "khi bị đánh": Hồi Khiên, Hồi Huyết/Hồi Khí, Uất Khí và tích Nộ.
- Thông số cấp và vật phẩm Tam Lộ nằm riêng ở `src/sim/tamLo/levels.ts` và `items.ts`, nếu cần chỉnh cùng.

## 5. Quái rừng Tam Lộ (28)
Số gốc ở `src/sim/tamLo/jungle.ts` (`JUNGLE_MONSTERS`). Từ 28 quái **mạnh dần theo thời gian**:
- Hệ số lúc quái **sinh ra** (lần đầu và mỗi lần hồi sinh), theo phút trận thực `t` (48 tick = 1s): **k = min(1,35; 0,70 + 0,035 × t)** → 0:20 ≈ 0,71 · 5:00 ≈ 0,88 · 10:00 = 1,05 · từ ~18:30 = 1,35.
- Máu tối đa = round(máu gốc × k), sát thương mỗi đòn = round(gốc × k), cú dậm Bắc Hải = round(260 × k). Áp cho mọi quái (cả Bắc Hải, Viking, Dã miêu, Dị nhân). Vàng / XP / buff không đổi.
- Quái đang sống giữ nguyên chỉ số tới khi chết rồi hồi sinh; Dị nhân nhỏ tách ra mang k của con lớn. k lưu trong trạng thái quái (`power`), có trong clone / hash / gói mạng.
- Ví dụ Sơn tặc (gốc 2600 HP, 75/đòn mỗi 1,5s): 0:20 → 1850 HP, 53/đòn; 12:00 → 2912 HP, 84/đòn. Thương Khách cấp 1 đầy máu tự đánh (đánh thường + Phong Lôi) hạ Sơn tặc 0:20 trong ~12s, còn ~90% máu.
- Mắt soi sáng (Dã miêu): bán kính **14,4m** (trước 18m), **60s** (trước 90s); vùng sáng hiện như vùng nhìn thấy thường trên mặt đất và bản đồ nhỏ (không còn mắt / vòng đánh dấu).
