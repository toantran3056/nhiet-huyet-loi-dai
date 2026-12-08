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
- Bị hạ: **4s** đầu camera đứng tại chỗ chết để xem (nhân vật nằm đó, không điều khiển).
- Tiếp **4s**: nhân vật xuất hiện đứng yên tại điểm X phe mình ở trạng thái **vô hình** (đồng đội thấy mờ, đối thủ không thấy), không di chuyển/không ra chiêu, không bị chọn làm mục tiêu, không nhận sát thương/hiệu ứng.
- Sau đó: hồi đầy máu/mana, trở lại tham chiến tại điểm X.
- **Nộ trong Thế Lực Chiến (14e)**: KHÔNG reset khi chết — bộ đếm Nộ giữ nguyên; nếu đang Nộ thì trạng thái Nộ vẫn tiếp tục đếm lùi trong lúc chết/chờ hồi sinh. Nhiệt đan giữ như luật hiện tại.

## Tính điểm
- Hạ **người chơi** hoặc **máy siêu khó**: 25 điểm. Máy **khó**: 15. Máy **thường**: 5. Máy **dễ**: 3.
- Điểm cộng cho phe của kẻ ra đòn kết liễu; "điểm cống hiến" của cá nhân = tổng điểm từ các lượt hạ của người đó.
- Bảng xếp hạng cuối trận: từng người — lượt hạ, bị hạ, sát thương gây ra, điểm cống hiến.

## Đội hình (18 mỗi phe, tối đa 18 vs 18)
1. Mặc định mỗi phe 18 máy: **1 siêu khó, 4 khó, 8 thường, 5 dễ**.
2. Mỗi người chơi trong phe thay 1 máy khó. Hết máy khó → thay máy thường, hết thường → thay máy dễ. Tổng vẫn 18.
3. Nếu một phe có **nhiều hơn phe kia ≥ 3 người chơi** thì phe đông hơn **không có máy siêu khó**; chỗ đó thay bằng máy khó nếu phe đó có ≤ 6 người chơi, nếu > 6 người chơi thì thay bằng máy thường, (hết thường) máy dễ. Phe ít người vẫn giữ máy siêu khó.
4. **Máy siêu khó** = AI khó với: +20% máu tối đa, +15% sát thương gốc, +5 điểm mọi tỉ lệ khả năng của nhân vật được phân (cộng dồn với Nộ nếu có).
5. **Nhân vật**: mục tiêu mỗi phe 3 nhân vật mỗi loại (6 loại × 3 = 18). Người chơi chọn tự do không giới hạn. Máy được phân lần lượt vào loại đang **ít nhất** trong phe (hoà thì theo thứ tự cố định của danh sách nhân vật) cho tới đủ 18. Phân bổ deterministic theo seed trận.

## AI trong chế độ này
- **Khó/siêu khó**: tư duy cục bộ — đồng đội ở gần (≤ ~10m) thì phối hợp dồn mục tiêu, ở xa thì đánh đơn lẻ; đánh đối thủ ở gần; ưu tiên mục tiêu dễ hạ nhất lúc đó (máu thấp, không né, đang bị đồng đội đánh). Chiến thuật playbook theo nhân vật (12c) giữ nguyên.
- **Thường**: đánh tự do, ưu tiên máy dễ của đối thủ trước.
- **Dễ**: ưu tiên đánh máy dễ; gặp máy khó/siêu khó/người chơi ở gần thì bỏ chạy.
- AI không đọc RNG/lệnh tương lai (như 12c). Trong 10s chờ và 4s vô hình AI không ra lệnh.

## Giao diện
- Góc trên chính giữa: điểm 2 phe gọn, chữ đủ to + đồng hồ đếm ngược 9:00 (trong 10s chờ hiển thị đếm ngược mở cổng).
- Kết thúc: banner chúc mừng phe thắng + bảng xếp hạng (cột: tên, nhân vật, hạ, bị hạ, sát thương, cống hiến), sắp theo cống hiến.
- Chọn chế độ "Thế Lực Chiến" khi tạo trận offline và tạo phòng online.

## Ràng buộc kỹ thuật
- Sim deterministic, state mới vào clone/hash/wire; server dùng chung sim.
- 36 nhân vật cùng lúc: phải giữ FPS chấp nhận được (LOD/giảm hiệu ứng phụ ở xa, pool) và sim/rollback đủ nhanh cho online.
- Chế độ Lôi đài hiện có KHÔNG được đổi hành vi.
