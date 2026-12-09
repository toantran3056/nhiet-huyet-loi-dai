# Thế Lực Chiến — đặc tả chế độ chơi (nguồn sự thật cho các task 14x)

Thời gian ghi theo BASE (60 nhịp = 1s).

## Bản đồ
- Hệ toạ độ: tâm khu chính tại (0,0). Trục X = chiều dài.
- **Khu chính** 75m (X) × 45m (Z): x ∈ [-37.5, 37.5], z ∈ [-22.5, 22.5].
- **Khu chờ** mỗi bên 20m (X) × 25m (Z) (14e: nới từ 10×15), nối vào giữa cạnh ngắn: trái x ∈ [-57.5, -37.5], phải x ∈ [37.5, 57.5], z ∈ [-12.5, 12.5].
- **Cổng thành** ở cạnh khu chính tiếp giáp khu chờ: rộng 7m (z ∈ [-3.5, 3.5]) tại x = ±37.5, cao 5m. Phần tường còn lại của cạnh đó chặn (khu chờ chỉ thông ra khu chính qua cổng).
- **Điểm tập trung X**: tâm khu chờ, (±47.5, 0). Phe 0 bên trái, phe 1 bên phải.
- Tường thành bao toàn bộ viền đen (khu chính + 2 khu chờ), cao gấp đôi tường lôi đài hiện tại. Mặt sàn toàn bộ lát gạch xám. Cổng thành thiết kế đẹp (cổng gỗ/sắt có vòm, cột, mái), đóng lúc vào trận, mở (hai cánh) khi bắt đầu.

## Nhịp trận
- Vào trận: mọi người đứng ở khu chờ phe mình quanh điểm X. Cổng đóng **10s** (600 nhịp) — không ai qua được cổng, không đánh được nhau (hai khu chờ cách nhau xa nên tự nhiên không chạm; vẫn chặn sát thương giữa hai phe trong giai đoạn này).
- Hết 10s: cổng mở, trận chính thức bắt đầu, kéo dài **9 phút** (32400 nhịp). Một hiệp duy nhất.
- Hết 9 phút: phe nhiều điểm hơn thắng (bằng điểm = hoà).

## Chết & hồi sinh
- Bị hạ: **4s** (240 nhịp) đầu nằm tại chỗ chết (người chơi có camera tự do tại chỗ để xem, không điều khiển).
- Tiếp theo (14f): nhân vật xuất hiện đứng yên tại điểm X phe mình ở trạng thái **vô hình** (đồng đội thấy mờ ~35%, đối thủ không thấy) — **người chơi giữ 4s (240 nhịp, tổng 8s)**, **máy mọi cấp 8s (480 nhịp, tổng 12s)**. Trong thời gian này không di chuyển/không ra chiêu, không bị chọn làm mục tiêu, không nhận sát thương/hiệu ứng.
- Sau đó: hồi đầy máu/mana, trở lại tham chiến tại điểm X.
- **Nộ trong Thế Lực Chiến (14e)**: KHÔNG reset khi chết — bộ đếm Nộ giữ nguyên; nếu đang Nộ thì trạng thái Nộ vẫn tiếp tục đếm lùi trong lúc chết/chờ hồi sinh. Nhiệt đan giữ như luật hiện tại.

## Tính điểm
- Hạ **người chơi** hoặc **máy siêu khó**: 25 điểm. Máy **khó**: 15. Máy **thường**: 5. Máy **dễ**: 3.
- Điểm cộng cho phe của kẻ ra đòn kết liễu; "điểm cống hiến" của cá nhân = tổng điểm từ các lượt hạ của người đó.
- Bảng xếp hạng cuối trận: từng người — lượt hạ, bị hạ, sát thương gây ra, điểm cống hiến.

## Đội hình (N = 1–18 mỗi phe, mặc định 18, tối đa 18 vs 18)
1. Đội hình gốc 18 máy mỗi phe: **1 siêu khó, 4 khó, 8 thường, 5 dễ**. Hai phe luôn cùng quân số **N** (1–18, mặc định 18), chọn được ở màn cấu hình TLC offline và trong phòng chờ online.
   - Với **N < 18**: bỏ bớt lần lượt **máy dễ trước, rồi thường, rồi khó, rồi siêu khó** (ví dụ N=13 → 1 siêu khó, 4 khó, 8 thường, 0 dễ; N=5 → 1 siêu khó, 4 khó; N=1 → 1 siêu khó).
2. Sau đó áp dụng luật người chơi thay máy trên đội hình đã thu nhỏ: mỗi người chơi trong phe thay 1 máy khó (hết khó → thường → dễ → siêu khó). Tổng người + máy mỗi phe = **N**; số người mỗi phe không vượt quá **N** (không cho vào phe đã đủ N người; ở phòng online không cho giảm N dưới số người đang có ở một phe).
3. Nếu một phe có **nhiều hơn phe kia ≥ 3 người chơi** thì phe đông hơn **không có máy siêu khó**; chỗ đó thay bằng máy khó nếu phe đó có ≤ 6 người chơi, nếu > 6 người chơi thì thay bằng máy thường, (hết thường) máy dễ. Phe ít người vẫn giữ máy siêu khó.
4. **Sức mạnh theo cấp (chỉ áp dụng ở Thế Lực Chiến; Lôi đài không đổi)**:
   - **Máy dễ (14f)**: ×0.5 máu tối đa, ×0.4 sát thương gốc gây ra (giảm 60%).
   - **Máy thường (14f)**: ×0.65 máu tối đa, ×0.6 sát thương gốc gây ra (giảm 40%).
   - **Máy khó**: giữ nguyên thông số gốc (×1 máu tối đa, ×1 sát thương gốc).
   - **Máy siêu khó (14a)**: +20% máu tối đa (×1.2), +15% sát thương gốc (×1.15), +5 điểm mọi tỉ lệ khả năng của nhân vật được phân (cộng dồn với Nộ nếu có).
   - Các hệ số sát thương này áp cùng chỗ với Nộ, nhân với các hệ số khác như hiện có.
5. **Nhân vật (14h)**: mục tiêu mỗi phe 3 nhân vật mỗi loại (6 loại × 3 = 18). Người chơi chọn tự do không giới hạn. Danh sách nhân vật được xáo trộn theo seed; máy được phân lần lượt vào loại đang **ít nhất** trong phe với tie-break ngẫu nhiên theo seed (thay vì thứ tự cố định). Nhóm **siêu khó + khó** trong cùng phe ưu tiên mỗi máy một nhân vật khác nhau (5 con / 6 loại) trước khi chia phần máy còn lại. Trận offline tự sinh seed ngẫu nhiên mỗi trận; trận online dùng seed từ máy chủ.

## AI trong chế độ này
- **Khó/siêu khó**: tư duy cục bộ — đồng đội ở gần (≤ ~10m) thì phối hợp dồn mục tiêu, ở xa thì đánh đơn lẻ; đánh đối thủ ở gần; ưu tiên mục tiêu dễ hạ nhất lúc đó (máu thấp, không né, đang bị đồng đội đánh). Chiến thuật playbook theo nhân vật (12c) giữ nguyên.
- **Thường**: đánh tự do, ưu tiên máy dễ của đối thủ trước.
- **Dễ**: ưu tiên đánh máy dễ; gặp máy khó/siêu khó/người chơi ở gần thì bỏ chạy.
- AI không đọc RNG/lệnh tương lai (như 12c). Trong 10s chờ và 8s vô hình (4s với người chơi) AI không ra lệnh.
- **Cá tính AI từng bot (14g)**: mỗi máy có hồ sơ riêng tất định theo `(seed trận, id bot)` (tách biệt khỏi RNG `world`) làm lệch hợp lý độ trễ phản ứng (0–12 nhịp), chu kỳ/pha quyết định, ngưỡng máu bỏ chạy/đánh trả, khoảng cách chiến đấu ưa thích, dây xích đuổi, thời gian chạy tối đa, độ liều, sườn trái/phải và nhiễu tie-break chọn mục tiêu. Đồng đội đứng quá sát (< 1.6m) được đẩy giãn nhẹ và máy dễ bỏ chạy toả theo nhiều hướng khác nhau. Sau khi đổi trạng thái chạy ↔ đánh phải giữ tối thiểu 30–70 nhịp (theo từng bot) trừ khi máu tụt mạnh để chống lắc qua lại. Giữ ngân sách < 1 ms/nhịp cho 35 AI.

## Giao diện & Hiển thị
- Góc trên chính giữa: điểm 2 phe gọn, chữ đủ to + đồng hồ đếm ngược 9:00 (trong 10s chờ hiển thị đếm ngược mở cổng).
- Kết thúc: banner chúc mừng phe thắng + bảng xếp hạng (cột: tên, nhân vật, hạ, bị hạ, sát thương, cống hiến), sắp theo cống hiến.
- Chọn chế độ "Thế Lực Chiến" khi tạo trận offline và tạo phòng online; cấu hình quân số mỗi phe (1–18, mặc định 18) ở màn chọn offline và ngay trong phòng chờ online.
- **Đổi thể thức ngay trong phòng chờ online (16a)**: chủ phòng chuyển đổi qua lại Lôi đài (5v5) ↔ Thế Lực Chiến (1–18 mỗi phe) mà không cần rời phòng; huỷ trạng thái Sẵn sàng của mọi người và cập nhật sảnh; sang TLC xoá bot thủ công của Lôi đài; sang chế độ ít chỗ hơn ở một phe sẽ chuyển người thừa sang phe còn chỗ (từ chối nếu cả 2 phe không đủ chỗ).
- **Hào quang phe theo cấp (14f)**: mỗi nhân vật đang sống (hoặc đồng đội đang `respawnHidden`) có vòng/đĩa bụi mờ dưới chân + quầng mềm quanh thân theo màu phe (Xanh xanh / Đỏ đỏ), chỉ vẽ 1 `InstancedMesh` gộp (không tạo geometry mỗi frame, nối `vfxIntensity` và `secondaryFx`). Cỡ tăng dần: Dễ < Thường < Khó < Siêu khó = Người. Khó/Siêu khó/Người có nhịp rực lửa và hạt lửa nhỏ bốc lên (bỏ hạt khi ở xa camera hoặc tắt `secondaryFx`); Dễ/Thường tĩnh nhẹ. Ẩn với đối thủ đang vô hình, mờ theo nhân vật với đồng đội vô hình.
- **Tên trên đầu (14f)**: giữ nguyên cỡ chữ 6px, font vừa, chữ sáng gần trắng pha nhẹ màu phe + bóng tối mỏng 1px + nền viên thuốc tối bán trong suốt, tắt hiệu ứng gây nhoè/subpixel; khi chồng nhau giảm opacity tên xa camera; ẩn tên quá xa (> 26m) trừ người chơi, mục tiêu đang chọn/hover và đồng đội gần (≤ 12m). Giữ viền sáng mục tiêu 13k.
- **Bảng xếp hạng Tab & phím Q đổi mục tiêu (14g)**: trong Thế Lực Chiến, phím **Tab** bật/tắt bảng xếp hạng tạm thời (cùng 7 cột với bảng cuối trận, điểm 2 phe ở đầu, dòng bản thân nổi bật, cập nhật trực tiếp tối đa ~4 lần/giây bằng DOM tái sử dụng; dùng được cả lúc chờ cổng, đang chết hoặc vô hình; chặn hành vi mặc định trình duyệt). Phím chuyển mục tiêu trong TLC đổi sang **Q** (Lôi đài vẫn dùng Tab) và cập nhật hướng dẫn phím trên HUD.
- **Chữ nổi giao tranh nhỏ hơn (14g)**: chỉ áp cho TLC — số sát thương/hồi máu cỡ −50% (`×0.5`), chữ hiệu ứng/khả năng (`Bạo Kích`, `Combo`, `+Nhiệt đan`, `Né`…) cỡ −40% (`×0.6`), dùng viền bóng mảnh 1px dễ đọc và thu hẹp bước xếp chồng theo cỡ mới. Lôi đài giữ nguyên cỡ cũ.

## Ràng buộc kỹ thuật
- Sim deterministic, state mới vào clone/hash/wire; server dùng chung sim.
- 36 nhân vật cùng lúc: phải giữ FPS chấp nhận được (LOD/giảm hiệu ứng phụ ở xa, pool) và sim/rollback đủ nhanh cho online.
- Chế độ Lôi đài hiện có KHÔNG được đổi hành vi.

## Boss (15c)
Chỉ xuất hiện ở chế độ **Thế Lực Chiến** (offline + online); Lôi đài không có boss. Mỗi phe sở hữu 1 **Boss Lớn** + 1 **Boss Nhỏ** (id `100..103`, không tính vào 18 đấu sĩ/phe và không vào bảng xếp hạng).

### Luật chung
- **Thực thể sim tất định**: hành vi boss nằm hoàn toàn trong sim step (`world.bosses`), không đi qua AI controller client/server; state đầy đủ nằm trong `cloneWorld`, `snapshotWorld`, `hashWorld` và giao thức wire để rollback/tái kết nối khớp hệt server.
- **Kích thước & hình ảnh**: Boss Lớn **×2** nhân vật thường (bán kính `0.90m`, tầm đánh `3.6m`); Boss Nhỏ **×1.5** (bán kính `0.675m`, tầm đánh `2.25m`). Tên trên đầu `"Boss Lớn"` / `"Boss Nhỏ"` theo màu phe, **thanh máu luôn hiện** và hào quang phe dưới chân theo cỡ.
- **Phe & sát thương**: chỉ đối phương gây sát thương được cho boss và boss chỉ đánh đối phương. Sát thương lên boss tuân theo luật hiện có (Nộ, Đại phu Suy Nhược, hiệu ứng vũ khí/kẹp/xả); boss không có Nộ, không né (`0%`), không chịu trạng thái đặc biệt ngoài sát thương và Suy Nhược/Trúng Độc/Khóa Chân.
- **Đánh thường**: cận chiến, 1 mục tiêu, chu kỳ **180 nhịp (3s)**, **25% chí mạng** theo RNG sim (gây giá trị crit thay cho dame thường).
- **Kích hoạt Skill AoE**: nếu boss bị đánh liên tục **480 nhịp (8s)** (tính gộp nhiều đối phương, đòn bị né/phản không tính) với khoảng cách giữa 2 lần trúng liên tiếp **≤ 120 nhịp (2s)**, boss tung skill AoE (clip **180 nhịp / 3s**, gây sát thương ở khoảnh khắc chạm) rồi đặt lại bộ đếm chuỗi về `0`. Khoảng trống **≥ 121 nhịp** làm đứt chuỗi.

### Boss Lớn
- **Chỉ số**: HP **120000**, đánh thường **600**, chí mạng **1000**, không hồi sinh.
- **Vị trí & di chuyển**: đứng phía sau điểm tập trung X trong khu hồi sinh phe mình (`x = -54.0, z = 0` với Xanh; `x = +54.0, z = 0` với Đỏ) để không chắn lối ra cổng. Không bao giờ rời khu hồi sinh (`x ∈ [-57.5, -37.5]` / `[37.5, 57.5]`, `z ∈ [-12.5, 12.5]`).
- **Tập tính**: không chủ động tấn công; chỉ đánh trả đối phương **đã gây sát thương cho nó** và **đang ở trong khu hồi sinh**, đuổi trong khu rồi quay về chỗ đứng khi hết mục tiêu.
- **Skill Long Nham**: gây tổng **3500** sát thương chia đều cho số đối phương đang có mặt trong khu hồi sinh đó (`3500 / N`, tối thiểu 1 người; không có ai thì không gây sát thương).
- **Điều kiện thắng**: hạ được Boss Lớn phe nào thì **phe đó thua ngay lập tức**, trận kết thúc với lý do `"Hạ Boss Lớn"` trên màn kết quả.

### Boss Nhỏ
- **Chỉ số**: HP **18000**, đánh thường **400**, chí mạng **750**.
- **Khu hoạt động**: hình chữ nhật sâu **20m** × rộng **25m** bắt đầu từ mép cổng ra bản đồ chính — Xanh `x ∈ [-37.5, -17.5], z ∈ [-12.5, 12.5]` (chỗ đứng tâm `(-27.5, 0)`); Đỏ `x ∈ [17.5, 37.5], z ∈ [-12.5, 12.5]` (chỗ đứng tâm `(+27.5, 0)`). Không bao giờ ra khỏi khu này.
- **Tập tính**: chủ động tấn công đối phương lọt vào khu hoạt động (ưu tiên kẻ gần nhất / đang đánh nó), đuổi trong khu; đối phương ra khỏi khu thì bỏ đuổi và quay về tâm khu.
- **Skill Băng Phiến**: gây tổng **1500** sát thương chia đều cho số đối phương trong bán kính **10m** quanh Boss Nhỏ (`1500 / N`).
- **Hồi sinh & thưởng**:
  - Hồi sinh đầy máu tại chỗ đứng sau **2100 nhịp (35s)**.
  - Mọi đối phương đã gây sát thương cho nó trong **360 nhịp (6s)** trước lúc chết nhận buff **900 nhịp (15s)**: `+100` HP tối đa (và `+100` HP hiện tại), `+5%` sát thương, `+5%` phòng thủ (hạ lại lúc còn buff sẽ làm mới thời gian, không cộng dồn).
  - Phe hạ được **+150 điểm**, cộng **+150 cống hiến** cho nhân vật ra đòn cuối trên bảng xếp hạng và hiện kill feed `"X hạ Boss Nhỏ +150"`.

### AI bot với Boss
- Coi Boss Nhỏ địch là mục tiêu phụ khi không có đối thủ trong **12m** và đang ở gần khu của nó; bot **Khó/Siêu khó** đôi khi chủ động đi hạ Boss Nhỏ địch.
- Chỉ nhắm Boss Lớn địch khi đang ở trong khu hồi sinh địch và không có đối thủ trong **12m**; không bot nào đẩy vào khu hồi sinh địch trước **phút thứ 3** (`tlcWaitTicks + 10800` nhịp).
- Bot **Dễ** tránh ở trong khu hồi sinh địch khi Boss Lớn địch sắp tung Long Nham (chuỗi bị đánh `> 360` nhịp hoặc đang tung skill).
