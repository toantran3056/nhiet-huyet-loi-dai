# Câu hỏi làm rõ trước khi bắt đầu

Phần A có thể nhờ Gemini phân tích (cơ chế game gốc). Phần B là quyết định của bạn.
Mỗi câu nên trả lời **cụ thể, có số nếu được** (giây, ms, %).

## A. Cơ chế chiến đấu trong game gốc (nhờ Gemini phân tích)

**Q1. Điều khiển cơ bản**
- a) Chọn mục tiêu bằng cách nào: click trái vào đối thủ, phím Tab, hay tự động?
- b) Bấm skill khi đối thủ ở xa: nhân vật tự chạy lại gần rồi mới ra chiêu, hay ra chiêu tại chỗ và trượt?
- c) Đánh thường có tự lặp liên tục (auto-attack) sau khi chọn mục tiêu không? Nếu có thì chu kỳ mỗi đòn bao nhiêu giây?
- d) Di chuyển chỉ bằng click chuột, hay có cả WASD/phím mũi tên?
- e) Camera: góc nhìn chéo từ trên xuống, xoay bằng chuột phải, zoom bằng cuộn? Góc mặc định khoảng bao nhiêu độ?

**Q2. Thao tác kẹp chính xác**
- a) Ngoài click đất, bấm thẳng skill khác (không click) có hủy được pha thu chiêu không?
- b) Đánh thường có bị kẹp hay làm mồi kẹp được không?
- c) "Kẹp máu" cụ thể là gì: uống bình khi đang chạy vẫn chạy tiếp, hay uống bình hủy được thu chiêu?
- d) Có thao tác kẹp nào khác phổ biến không (đổi vũ khí, ngồi/đứng, bấm phím Esc...)?
- e) Người chơi canh nhịp kẹp chủ yếu dựa vào gì: âm thanh, ánh sáng, con số sát thương bật lên, hay cảm giác tay?

**Q3. Chiêu nhiều hit**
- a) Một chiêu có nhiều đòn thì hiện nhiều con số riêng, hay một số tổng?
- b) Kẹp giữa chừng chiêu nhiều hit thì có mất các hit sau không, hay sát thương được tính hết ngay từ đầu?
- c) Sát thương có "bay" theo hiệu ứng (độ trễ đến mục tiêu) hay trúng ngay lập tức?

**Q4. Nhịp độ và con số**
- a) Thời gian chiêu điển hình (giây) và tốc độ chạy của nhân vật?
- b) Mỗi chiêu có cooldown riêng không, khoảng bao nhiêu?
- c) Nội lực (MP) có quan trọng trong PvP không, có hết MP giữa trận không?
- d) Một trận solo người chơi giỏi thường kéo dài bao lâu?

**Q5. Máu và bình máu trong PvP**
- a) Bình máu hồi ngay lập tức hay hồi dần? Có cooldown giữa hai lần uống không?
- b) "Máu siêu thị" khác máu thường thế nào?
- c) Có giới hạn số bình mang vào trận không?

**Q6. Các yếu tố khác**
- a) Có né, trượt, chí mạng không? Tỉ lệ đại khái?
- b) Có hiệu ứng khống chế (choáng, đẩy lùi, làm chậm) không? Bị trúng đòn có bị khựng không?
- c) Có va chạm giữa hai nhân vật không, hay đi xuyên qua nhau?

## B. Quyết định của bạn

**Q7. Nhân vật đầu tiên.** Mình sẽ thiết kế một nhân vật **mới** mang phong cách bạn muốn, không sao chép Tử Hào. Hãy mô tả điều bạn thích ở Tử Hào:
- Vũ khí là gì?
- Giới tính, dáng người, màu chủ đạo, trang phục, tóc, phụ kiện?
- Phong thái chiến đấu: nhanh nhẹn, uy mãnh, hay phiêu dật?
Kèm ảnh tham khảo nếu có. Bạn cũng đặt luôn tên cho nhân vật mới.

**Q8. Bản đồ.** Quảng trường thành mới lấy cảm hứng từ không khí Huyền Bột Phái: sân lát đá, tường bao, cổng, mái cong, đèn lồng, cờ, cây.
- Có tuyết như ảnh không, hay mùa xuân hoa đào?
- Ban ngày hay hoàng hôn?
- Kích thước sân khoảng 40×40m (chạy hết một cạnh mất ~6–7 giây) có ổn không?

**Q9. Đồ họa 100% code hay được dùng asset miễn phí?**
- Phương án mặc định là 100% code, nhẹ và đồng bộ phong cách. Nhân vật dựng bằng code sẽ đẹp ở mức "chibi mềm mại", nhưng khó đạt độ chi tiết của model do họa sĩ làm tay.
- Nếu cho phép dùng asset **CC0 (miễn phí, được phép dùng tự do)** làm phần nền, chất lượng có thể cao hơn. Bạn chọn bên nào?

**Q10. Độ khó của kẹp.** Cửa sổ kẹp nên rộng cỡ nào? Ví dụ:
- Dễ: ~150ms.
- Như gốc: ~100ms (kẹp sớm 0,1s là xịt).
- Khó: ~60ms.

**Q11. Luật trận.** Hết máu là thua. Có giới hạn thời gian không (ví dụ 99s, hết giờ ai nhiều % máu hơn thắng)? Có đấu nhiều hiệp (Bo3) không?

**Q12. Ngôn ngữ và âm thanh.** UI tiếng Việt? Có cần nhạc nền không, hay chỉ cần hiệu ứng âm thanh?

**Q13. Tên game.** Bạn muốn đặt tên gì? (Không dùng "Hiệp Khách Giang Hồ".)
