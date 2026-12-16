# PLAN — Nhiệt Huyết Lôi Đài

> TRẠNG THÁI: Cơ chế chiến đấu **ĐÃ CHỐT**. Phần nhân vật/bản đồ chờ chốt hướng thiết kế nguyên bản.

## Mục tiêu
Game web 3D đối kháng 1v1 phong cách võ hiệp châu Á, tỉ lệ bán thực (cảm giác của MMORPG võ hiệp Hàn những năm 2006–2008): sáng sủa, mềm mại, trau chuốt, không máu me. Điểm cốt lõi là **kẹp skill** (animation cancel) được thiết kế có chủ đích. Bản đầu: màn chọn nhân vật → đấu 1v1 với máy trên một quảng trường thành. Chạy trên trình duyệt, không cần cài đặt. Kiến trúc sẵn cho online 1v1/5v5 về sau.

**Sở hữu trí tuệ:** nhân vật, tên, bản đồ, UI và âm thanh đều là **thiết kế mới**, chỉ lấy *cảm hứng phong cách*. Không dùng tên, logo, model, texture, âm thanh hay bố cục sao chép từ game gốc.

## Kiến trúc
```
src/
  sim/        LÕI MÔ PHỎNG — TypeScript thuần, KHÔNG import three/DOM. Tất định, tick cố định 60Hz.
    types.ts      Entity, Command, SkillDef, Event
    skills.ts     dữ liệu chiêu (frame data)
    entity.ts     máy trạng thái: Idle/Move/Startup/Active/Recovery/HitStun/Dead
    combat.ts     tầm, trúng, sát thương, hồi máu theo tick, bình máu
    world.ts      step(world, commands[]) -> events[]
  game/       Nối sim ↔ người chơi: input.ts (chuột/phím → Command), ai.ts (sinh Command như người),
              match.ts (đếm ngược, thắng/thua, đấu lại), camera.ts
  render/     three.js: scene.ts, post.ts (hậu kỳ), arena/ (bản đồ thủ tục), character/ (model+rig+anim thủ tục),
              vfx/ (hạt, vệt chém, vòng sáng, số sát thương)
  audio/      WebAudio tổng hợp âm thủ tục (không file âm thanh nặng)
  ui/         HTML/CSS overlay: màn chọn nhân vật, HUD (máu/nội lực, thanh skill F1–F10, bình máu), kết quả
```
Luồng: Input/AI → `Command{tick, actor, type, ...}` → `sim.step` → `Event[]` (hit, cancel, whiff, heal, death) → render/audio/ui chỉ **đọc** state + event.
Vì sim tất định và chỉ nhận Command nên khi làm online chỉ cần đặt sim lên server (server-authoritative), client gửi Command. Không phải viết lại.

### Phương pháp đồ họa (tiết kiệm token, vẫn đẹp)
"100% bằng code", giống các bài đăng tham khảo: hình học thủ tục + shader + hậu kỳ, không cần file model lớn.
- **Nhân vật — KHÔNG chibi trẻ con** (người dùng đã bác bản 1:2.2). Mục tiêu là tỉ lệ **bán thực của MMO võ hiệp Hàn**: cao ~4.5 đầu, vai rộng, thân và chân cân xứng, vũ khí lớn. Chi tiết dày đặc kiểu giáp trụ chạm trổ (xem mục "Chuẩn thẩm mỹ nhân vật").
  - Thân, mặt, tóc dựng bằng **SDF smooth-union → marching cubes** (khối hữu cơ mềm, liền mạch).
  - Giáp và vũ khí là hard-surface: Extrude/Lathe có bevel, viền nổi, cộng normal map chạm hoa văn.
  - Rig dùng Skeleton three.js dựng bằng code, animation keyframe trong code cộng secondary motion.
- **Chất liệu:** toon shading mềm (gradient ramp 3–4 bậc, rim light ấm), viền mảnh (inverted hull), texture họa tiết vẽ thủ tục bằng Canvas2D (hoa văn mây, viền áo, gạch lát).
- **Bản đồ:** quảng trường thành châu Á có tường bao giới hạn. Gồm cổng tam quan, mái cong ngói, đèn lồng, cờ, cây cổ thụ, chậu lửa, sân lát đá hoa văn. Các vật lặp dùng InstancedMesh.
- **Ánh sáng/hậu kỳ:** HemisphereLight + Directional có shadow mềm, sương nhẹ, `postprocessing` (Bloom chọn lọc, SMAA, color grading ấm sáng, vignette nhẹ).
- **VFX:** sprite/mesh hạt bằng shader (vệt kiếm ribbon, vòng ấn pháp, tia sáng, cánh hoa), số sát thương nhảy kiểu cổ điển. Không máu.
- Ngân sách: 60fps trên laptop tầm trung, `dist/` < 3MB (gzip), tải < 3s.

## Cơ chế chiến đấu (ĐÃ CHỐT theo QUESTIONS.md, số liệu tinh chỉnh sau)
Thông số đo bằng **tick (60/s)**, tất cả nằm trong `sim/config.ts` + `sim/skills.ts` (dữ liệu, không hard-code trong logic). Đơn vị khoảng cách: mét.

**Điều khiển**
- Click trái **hoặc click phải** vào đối thủ = chọn mục tiêu (vòng tròn dưới chân); click trái còn bắt đầu đánh thường tự lặp. Tên nhân vật hiện trên đầu.
- Click trái / giữ chuột trái trên mặt đất = chạy tới điểm / chạy theo con trỏ.
- F1–F10 = chiêu; phím `1` = bình máu, `2` = bình nội lực (sâm).
- Giữ chuột phải kéo **trên khoảng trống** = xoay camera 360° và chỉnh góc nghiêng; cuộn = zoom. Góc nghiêng mặc định 40°.
- Không WASD. Hai nhân vật **đi xuyên qua nhau**, chỉ va chạm tường và ranh giới.

**Lệnh chiêu / đánh thường**
- Có mục tiêu nhưng ngoài tầm → tự chạy lại đến tầm rồi mới ra chiêu.
- Đánh trúng theo **lock-on**: đã ra chiêu thì đối thủ chạy đi vẫn trúng, không có trượt do vị trí.
- Đánh thường chu kỳ 60 tick (1.0s).

**Vòng đời chiêu:** `Startup → [Cửa sổ kẹp] → Commit (hit đầu) → Hoạt động + Recovery`.
- Từ tick Commit, chiêu diễn **trọn vẹn, không ngắt được**. Mọi hit nổ theo lịch.
- Lệnh di chuyển nhận trong lúc chiêu đang diễn (từ Commit trở đi) được **nhớ lại** (giữ lệnh cuối) và thực hiện ngay khi chiêu kết thúc. Lệnh chiêu mới thì xếp hàng chờ (1 ô).

**Kẹp (LUẬT MỚI 2026-12-05, thay luật cũ) — chỉ áp dụng cho chiêu (skill)**
- **Cửa sổ kẹp** = `KEP_WINDOW_TICKS` (mặc định 12 tick = 0.2s) **liền trước** hit đầu: tick `[commit−12, commit−1]` (Phong Lôi: 18–29).
- Lệnh di chuyển **trong cửa sổ** = **kẹp thành công**:
  - Chiêu bị ngắt, không gây sát thương lúc đó.
  - Số đếm combo của **"kho kẹp"** (gắn với **mục tiêu hiện tại**) tăng thêm 1. Kho chỉ lưu số lần kẹp (`count`), không lưu sát thương.
- Lệnh di chuyển **trước cửa sổ** = **xịt**: mất chiêu, 0 sát thương, và **mất luôn kho kẹp** (`kepLost{reason:'whiff'}`), phải kẹp lại từ đầu (luật bổ sung 2026-12-05).
- Kẹp và xịt đều **tốn nội lực và chạy cooldown** như ra chiêu thật (20 MP, 48 tick).
- **Xả (luật 2026-12-05 bản 2):** khi một chiêu được để chạy tới hit đầu (Commit) vào **đúng mục tiêu của kho**, chiêu đó trở thành **chiêu xả** với hệ số `×(count+1)`: **từng hit** của chiêu vẫn nổ theo lịch riêng, mỗi hit nhân hệ số (crit tung từng hit lúc nổ). Ví dụ kẹp 4 lần rồi để lần 5 chạy: mỗi hit 40 → 200, hit cuối 80 → 400. Phát `kepRelease{count, multiplier}` tại Commit; mỗi sự kiện `hit` của chiêu xả mang `multiplier`. Kho về 0 ngay tại Commit. Người bị xả có khe giữa các hit để uống máu.
- **Xóa kho** (sự kiện `kepLost{reason}`):
  - kẹp thành công lên **mục tiêu khác** (kho cũ bị xóa, kho mới bắt đầu cho mục tiêu mới);
  - chiêu nổ hit đầu vào mục tiêu khác mục tiêu của kho;
  - quá **8 giây (480 tick) kể từ lần kẹp gần nhất** mà chưa xả;
  - mục tiêu hoặc người kẹp chết, hoặc hết hiệp.
- Không có global cooldown. Chiêu có cooldown 48 tick (0.8s).
- **Đánh thường** không có kho kẹp. Đánh thường vẫn hủy được bằng di chuyển bất cứ lúc nào (dùng làm mồi). Hủy sau tick Commit thì hit vẫn trúng, hủy trước thì không có sát thương.

**Máu, nội lực, bình**
- Bình máu hồi **ngay** một lượng cố định (200); cooldown ẩn **10 tick** (gần như uống liên tục); **không giới hạn số bình** (cấu hình `hpPotions = Infinity`, HUD hiện ∞).
- Bình sâm: tạm ẩn (không dùng).
- Uống bình không hủy Recovery, nhưng uống được trong lúc chạy.
- **Cơ chế sốc:** chiêu xả combo cao làm mỗi hit vượt lượng hồi của bình → người bị xả phải uống liên tục và vẫn có thể chết. Cân bằng HP/sát thương để sau khi có nhiều nhân vật.

**RNG** (seed, tất định)
- Chí mạng 10%, sát thương ×1.75.
- Né: mặc định 0%, chỉ số theo nhân vật.

**Trúng đòn**
- Giật nhẹ về sau, thuần hình ảnh (~12 tick). **Không khóa điều khiển.** Chưa có khống chế cứng.

**Trận đấu**
- HP = 0 là thua hiệp, kể cả bị chết bởi hit còn đang nổ.
- Số hiệp chọn được (1/3/5, mặc định 3), thắng đủ quá bán là thắng trận.
- Hai bên cùng chết trong cùng tick → hòa hiệp, đánh lại hiệp đó.

**Chiêu thử nghiệm duy nhất** (tên do bạn đặt), 6 hit, tổng 150 tick (2.5s):
- Startup 0–29. Commit = tick 30.
- Các hit nổ ở tick 30, 36, 42, 48, 54 và 66 (hit cuối ×2). Tầm 3m. Cooldown 48 tick.
- Chiêu thường 280 tổng (40×5 + 80). Kẹp ×4 rồi xả: ×5 → 200×5 + 400 = 1400, rải qua 6 hit trong 36 tick.

**Đánh thường** (dùng làm mồi): 60 tick, Commit ở tick 24, tầm 2.5m.

**Phản hồi nhịp:** mỗi hit hiện một con số riêng. Tại Commit có âm thanh và tia sáng rõ để người chơi luyện tay. Không canh theo con số.

**Ngôn ngữ:** chuỗi UI lấy qua `t('key')` từ `src/i18n/vi.ts`, thêm ngôn ngữ = thêm file. Nhạc nền sau này bỏ vào `public/audio/`; trước mắt chỉ dùng hiệu ứng âm thanh tổng hợp bằng WebAudio.

## Chuẩn thẩm mỹ nhân vật (ưu tiên CAO NHẤT — thay thế mọi mô tả "chibi" bên dưới)
- **Tỉ lệ:**
  - Tổng cao 1.8m ≈ 4.5 đầu: đầu ~0.40m (22%), cổ ngắn.
  - Vai rộng ~0.62m (≈ 1.6 lần bề ngang đầu), ngực nở, eo thon, chân dài ~47% chiều cao.
  - Bàn tay và bàn chân to vừa, dáng đứng thẳng oai vệ. Không bụng tròn, không chân ngắn.
- **Khuôn mặt:** nam thanh niên anh hùng.
  - Mày rậm xếch, mắt dài sắc, tròng nhỏ vừa, có viền mi đậm. Mũi thanh, cằm V gọn.
  - Biểu cảm cương nghị. KHÔNG mắt tròn to kiểu búp bê, KHÔNG má hồng.
- **Tóc:** dày, bồng, nhiều chỏm nhọn xếp lớp vuốt ngược và dựng lên, có highlight theo chỏm. Không phải mũ tóc tròn.
- **Mật độ chi tiết** (điểm quyết định chất lượng):
  - Mọi tấm giáp có **viền nổi kim loại vàng** chạy quanh mép, mặt tấm có hoa văn chạm nổi qua normal map.
  - Vai giáp gồm ≥3 lớp chồng nhau có gắn đá quý. Ngực giáp có biểu tượng nổi ở giữa.
  - Có hộ cổ tay, ống quyển và giày giáp nhiều tấm.
  - Vạt trước và vạt sau dài tới gối, có dải viền thêu hoa văn, chồng 2–3 lớp vải khác màu.
  - Vải có nếp gấp (normal map), không phải mảng phẳng.
- **Chất liệu:**
  - Kim loại vàng có highlight specular sắc và phản chiếu môi trường (env map thủ tục).
  - Men màu lam hoặc đỏ trên giáp, da thuộc nâu, vải thêu.
  - Toon chỉ dùng nhẹ cho da. Giáp phải "lấp lánh trau chuốt", không lì.
- **Vũ khí:** cao ~2.4m, đầu kích bạc lớn (~0.6m), chạm khắc, chuôi đầu rồng vàng, tua đỏ. Tạo uy thế khi đứng cạnh nhân vật.
- **Bóng dáng nhận diện:** vai rộng, tóc dựng, vũ khí lớn, vạt áo dài.
- **Bản vẽ tham chiếu đã duyệt:** `docs/concept/thiet-thuong-turnaround.webp` (theo ảnh; bộ 4 vũ khí xòe sau lưng GIỮ theo motif cờ lưng tuồng cổ, đầu mỗi cây là lưỡi đao cong bạc thu nhỏ đồng bộ vũ khí chính).
- **Sở hữu trí tuệ:** chi tiết cụ thể của bộ giáp, mũ, vật trang trí sau lưng và hình lưỡi kích phải là thiết kế riêng, không sao chép trang bị của game nào.

## Nhân vật đầu tiên — thiết kế nguyên bản (tên tạm "Thiết Thương", key `char.thuong`)
Archetype: **võ tướng dùng trường binh (thương/kích cán dài)**, uy mãnh nhưng nhanh. Đây là thiết kế mới, không sao chép nhân vật nào.
- **Tỉ lệ:** theo "Chuẩn thẩm mỹ nhân vật" (1.8m, ~4.5 đầu).
- **Tóc và đầu:** tóc dày dựng chỏm nhọn xếp lớp vuốt ngược; vương miện kim loại mảnh hình mây cuộn ôm trán, 2 dải lụa đỏ dài bay sau đầu (secondary motion).
- **Trang phục:** áo giáp vải nhiều lớp.
  - Nền **xanh chàm đậm + trắng ngà**, điểm **vàng kim và đỏ son**.
  - Vai giáp hình vảy sen, đai lưng có ngọc bội và tua rua.
  - Áo choàng ngắn phía sau, ống quần rộng bó ống, giày giáp.
  - Hoa văn mây cuộn vẽ thủ tục.
- **Vũ khí:** **Long Nguyệt Kích**, cán đỏ son quấn vàng, dài hơn người, đầu kích lưỡi trăng khuyết + mũi thương thẳng, tua đỏ dưới đầu kích. Tư thế idle là cầm chéo thân.
- **Phong thái:** xoay kích rộng vòng, đâm liên hoàn, quét ngang. Ánh kích màu **vàng kim – lam băng**.
- **Chiêu thử nghiệm "Phong Lôi Liên Hoàn Kích"** (6 hit), theo frame data ở mục Cơ chế:
  - 3 cú đâm nhanh, mỗi cú để lại vệt sáng.
  - 2 vòng quét xoáy, vòng sáng trên đất.
  - Cú bổ cuối từ trên xuống, nổ vầng sáng hình bát quái cùng cánh hoa tuyết.
  - Sáng, đẹp, không máu.

## Bản đồ "Quảng Trường Tuyết Thành" — bố cục nguyên bản
- Sân 40×40m lát đá xám ấm, có các vòng hoa văn đồng tâm ở tâm (vùng đấu). Tường thành thấp bao 4 phía, mái ngói đỏ cong.
- **Bắc:** điện chính có bậc thềm. **Nam:** cổng tam quan.
- **Đông và Tây:** dãy sạp hàng mái vải đỏ/trắng.
- **Trang trí:**
  - Cây tùng lớn phủ tuyết ở tâm phía bắc, treo dải lụa và đèn lồng.
  - Chậu lửa đồng, cột cờ phướn đỏ.
  - Tượng sư tử đá đôi ở cổng.
- **Không khí:** ban ngày, tuyết rơi nhẹ, mặt đất có lớp tuyết loang mềm.

## Công nghệ / thư viện bắt buộc
- Node 22, **Vite + TypeScript strict**, `three` (bản mới nhất), `postprocessing`, `vitest`.
- UI bằng HTML/CSS thuần (không React). Tự host mọi thứ, không gọi CDN lúc chạy.
- Lệnh chuẩn: `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`.
- Chế độ debug: `?debug=1` hiện FPS, tick, trạng thái máy trạng thái, khung kẹp. Lộ `window.__game` (đọc state) để Quản lý kiểm tra tự động.

## CẤM
- Không ghi thông tin cá nhân (IP, tên user/máy, email, token) vào repo.
- Không dùng tài nguyên lấy từ game thương mại (model, texture, âm thanh, UI, font có bản quyền, tên nhân vật/địa danh gốc).
- Không máu, không bạo lực ghê rợn.
- `src/sim/` không được import `three`, DOM hay `Math.random` (dùng RNG có seed trong sim).
- Không thêm thư viện ngoài danh sách khi chưa hỏi. Không gọi mạng lúc chạy.
- Không chỉnh frame data để "cho test qua". Frame data chỉ đổi khi task yêu cầu.

## Phase
| # | Nội dung | Tiêu chí xong (lệnh + kết quả) |
|---|---|---|
| 0 | Khung dự án Vite+TS+three+vitest, cấu trúc thư mục, cảnh trống có lưới + FPS | `npm run typecheck && npm test && npm run build` exit 0 |
| 1 | **Lõi sim**: máy trạng thái, frame data, lock-on + tự chạy vào tầm, commit/kẹp chỉ bằng move, kẹp xịt, hàng chờ lệnh, cooldown, nội lực, bình (hồi ngay + cooldown + giới hạn), crit RNG seed, hiệp/trận | `npm test` ≥20 test, gồm: kẹp sau commit vẫn nổ đủ 6 hit; kẹp trước commit = 0; F1→F1 không move phải chờ hết Recovery; chuỗi kẹp giết đối thủ đang uống máu tối ưu còn đánh chay thì không; tất định (cùng seed + lệnh → state giống hệt) |
| 2 | **Bản đồ** quảng trường thành thủ tục + ánh sáng + hậu kỳ, camera orbit | build exit 0; Quản lý chụp màn hình qua preview và duyệt; ≥55fps (`?debug=1`) |
| 3 | **Nhân vật** thủ tục + rig + anim: idle, chạy, đánh thường, chiêu, trúng đòn, chết, thắng | build exit 0; trang `?view=char` xoay xem model, chọn từng anim; Quản lý duyệt hình |
| 4 | **Ghép**: input, di chuyển trên bản đồ (va chạm tường), mục tiêu, chiêu chạy theo sim, đồng bộ anim với tick (cancel cắt anim ngay) | `npm test` + kịch bản `?debug=1&script=kep` tự chạy chuỗi kẹp; `__game` báo đúng số hit |
| 4b | **Tinh chỉnh động tác**: hướng lưỡi kích, tay nắm khớp cán (2 tay); idle/run/hit/death/victory từ mocap Mixamo (miễn phí) retarget sang rig; chiêu phongLoi giữ code, chỉnh theo dáng mới | Người dùng duyệt dáng đứng/chạy; ảnh cận tay nắm cán; lưỡi luôn hướng ra trước |
| 5 | **VFX + âm thanh** cho chiêu/hit/kẹp/bình máu, số sát thương | Quản lý duyệt hình/âm; FPS ≥55 lúc nổ chiêu |
| 6 | **HUD + màn chọn nhân vật + luồng trận** (đếm ngược, thắng/thua, đấu lại) | Chơi trọn 1 trận qua UI không lỗi console |
| 7 | **AI đối thủ** 3 mức (Dễ: không kẹp; Thường: kẹp lúc được lúc không; Khó: kẹp chuẩn + uống máu đúng lúc) | test sim: AI Khó thắng AI Dễ ≥80% trên 50 trận seed cố định |
| 8 | Tối ưu + đóng gói tĩnh (deploy được lên host tĩnh) | `dist/` < 3MB gzip; Lighthouse perf ≥ 70 |
| 9 | **Online tới 5v5** (chi tiết ở mục "Online" bên dưới; Phase 8 gộp vào 9d) | xem 9a–9e |

## Online (ĐÃ CHỐT 2026-12-05 với người dùng)
- **Mục tiêu:** bạn bè vào cùng lúc, PK chia 2 team, tối đa **5v5**, chủ phòng thêm máy (AI) vào ô trống cho cân bằng.
- **Phòng:** danh sách phòng; tạo phòng có/không mật khẩu; chọn cỡ 1v1…5v5; chọn team Xanh/Đỏ; chủ phòng thêm/bớt AI từng ô + độ khó; sẵn sàng → chủ phòng bắt đầu.
- **Máy chủ:** dùng gói **miễn phí** trước, ưu tiên độ trễ thấp (gần Việt Nam, ví dụ Singapore). Code server không phụ thuộc nhà cung cấp.
- **Phát hành:** **chưa đưa lên GitHub** cho tới khi chơi online được với nhau. Khi đưa: client lên GitHub Pages, server lên host miễn phí. Repo công khai không chứa FBX Mixamo gốc (`docs/anims/mixamo/`), kiểm điều khoản âm thanh AI.
- **Hướng kỹ thuật (để task chi tiết hóa):**
  - server Node (`server/`), WebSocket; dùng lại `src/sim` nguyên vẹn;
  - client gửi Command kèm tick; server là trọng tài, chạy AI bot;
  - client đoán trước (predict) và cuộn lại (rollback) để thao tác của mình không trễ;
  - server gửi ảnh chụp trạng thái định kỳ để sửa lệch;
  - **cửa sổ kẹp 12 tick (0.2s) phải được xét theo thời điểm người chơi thực sự bấm** (bù trễ), test với độ trễ giả lập 100ms ± 30ms.
- **Ngoại lệ CẤM:** được phép gọi mạng tới **máy chủ game của dự án** (chỉ ở chế độ online). Thư viện thêm được phép: `ws` (server). Thư viện khác phải hỏi.
- **Các bước:**
  | # | Nội dung | Tiêu chí xong |
  |---|---|---|
  | 9a | Sim chế độ team (teamId, thắng theo team, 10 nhân vật, vị trí xuất phát 5v5), AI chọn mục tiêu khi đông người; chơi offline "Đấu đội" 5v5 với máy | test sim team; ai-sim 5v5; trận 5v5 offline chạy qua UI |
  | 9b | Mạng lõi: `server/` + giao thức + đồng bộ tick + predict/rollback + sửa lệch | 2–10 tab trên máy local đánh nhau được; độ trễ giả lập 100ms vẫn kẹp được; không lệch trạng thái |
  | 9c | Sảnh + phòng (tên, mật khẩu, team, AI, sẵn sàng, rời phòng, đổi chủ phòng, vào lại khi rớt mạng) | kịch bản CDP nhiều tab qua UI |
  | 9d | Tối ưu cho 10 nhân vật (Phase 8 cũ: FPS tụt lúc tia chớp, draw call, nén model, dung lượng) | ≥55 FPS với 10 nhân vật; `dist/` gzip < 3MB |
  | 9e | Triển khai: client GitHub Pages, server host miễn phí; người dùng chơi thử với bạn bè | link chơi được từ máy khác mạng |

## Chế độ Tam Lộ Tranh Hùng (ĐÃ CHỐT 2026-12-15 với người dùng)
Thể loại 5v5 ba đường (luật chung của thể loại, KHÔNG sao chép tên/bố cục/đồ/giao diện của game cụ thể nào). Mode id `tamLo`. Máy điền chỗ trống như TLC.
- Mục tiêu thời lượng: 10–12 phút thực. Đạt bằng ít công trình (2 tháp/đường + Tổng đàn), lính đều, áp lực cuối trận từ phút 8 — KHÔNG bằng cách thu nhỏ map.
- Kích thước: sân vuông 160m (arenaHalfSize 80). Lý do: tỉ lệ thân tướng/map kiểu LoL (bán kính 65 / map ~14 870 đơn vị ≈ 1:229) với bán kính nhân vật 0,45m → ~103m; theo tầm cận chiến (~150 → 1,3m) → ~130m; ta chọn 160m để rộng rãi hơn mức đó, đồng thời đi bộ nhà→nhà đường giữa ~34s, đường bên ~49s thực (tốc chạy thực 5,6m/s) — hợp trận 10–12 phút.
- Nhà ở 2 góc chéo, suối hồi ở góc; 3 đường (trên/dưới men cạnh, giữa chéo), rừng ở giữa bằng cụm vật cản tròn, chưa A*, chưa sương mù/bụi cỏ.
- Mỗi đội: 6 tháp (ngoài/trong × 3 đường) + 1 Tổng đàn. Tổng cả map 12 tháp + 2 Tổng đàn.
- Lính: đợt đầu 0:20, mỗi 25s; mỗi đường mỗi đội 3 cận + 2 xa, từ đợt 7 cứ 3 đợt thêm 1 xe công thành. ~50–70 lính sống cùng lúc.
- Nhân vật đánh công trình: sát thương gốc, không kẹp, không kích hoạt. Không có món tăng tốc đánh (giữ nhịp kẹp chiêu).
- Giai đoạn: (1) lõi sim 16af → render tạm bằng khối + HUD + vào trận offline + AI đi đường → online phòng; (2) ngân lượng + cửa hàng + đồ; (3) rừng/boss lớn/cấp độ đơn giản/bản đồ thu nhỏ; (4) cân bằng.
- Mô hình người dùng sẽ cung cấp (.glb, 1 đơn vị = 1m, đặt tên đúng để nạp): `tl-thap.glb` (tháp canh), `tl-tong-dan.glb` (Tổng đàn), `tl-linh-can.glb`, `tl-linh-xa.glb`, `tl-xe-cong-thanh.glb`, (giai đoạn 3) `tl-quai-nho.glb`, `tl-quai-dau-dan.glb`, đạo cụ map `tl-cay-*.glb`/`tl-da-*.glb`. Trước khi có file: dùng khối hình học tạm.

## Test thủ công trên môi trường thật
- Cảm giác tay khi kẹp (độ nhạy cửa sổ kẹp, độ "đã" của hit): người dùng chơi thử và cho ý kiến sau Phase 4 và 5.
- Độ "đúng chất" về phong cách đồ họa: người dùng duyệt sau Phase 2 và 3.

## PROGRESS
- 2026-12-04: Khởi tạo agbridge, viết PLAN bản nháp, chờ trả lời QUESTIONS.md.
- 2026-12-04: Phase 0 ĐẠT (typecheck/test/build exit 0; three 0.187, vite 8.4). Quản lý xem cảnh trên preview: không lỗi console.
- 2026-12-04: Phase 1 ĐẠT (29 test pass, Quản lý chạy lại). Kẹp giết đối thủ uống máu tối ưu trong 7.4s (crit 10%) / 9.6s (crit 0); đánh chay không giết được sau 30s. Hàng chờ skill kiểm MP khi thực thi.
- 2026-12-04: Phase 2 ĐẠT (Quản lý xem ảnh: 60fps, ~100 draw call, gzip 242KB). Ghi chú polish sau: cây tùng trung tâm còn nhỏ so với mô tả; lửa chậu đồng còn phẳng; nền đá hơi đơn điệu. Chờ người dùng duyệt phong cách.
- 2026-12-04: Task 02b ĐẠT (texture height/normal/AO, SSAO, Neutral tonemap, shadow 4096, 60fps, gzip 258KB). Còn: vòng hoa văn vàng trên sân bị nhòe khi nhìn gần; tuyết mặt đất còn trắng phẳng; viên đá lát còn trơn.
- 2026-12-04: Task 03 (chibi) bị người dùng bác. Task 03b (SDF + hard-surface theo concept) xong kỹ thuật (34 test, 22 DC, 68k tris, 55–60fps) nhưng CHƯA ĐẠT thẩm mỹ theo Quản lý: mặt phẳng thô, tóc thành búi bông, lưỡi kích/kích lưng thành "cánh" xanh trong suốt quá to, viền cam dày như giấy cắt, tay chân gầy. Chờ người dùng chọn hướng: tiếp tục thủ tục hay dựng mesh từ concept bằng công cụ image-to-3D.
- 2026-12-04: Người dùng tạo mesh từ concept bằng Tencent Hunyuan 3D (docs/concept/views/front_white.glb, 2M tris, PBR). Quản lý xem: đạt. Hướng mới: thân nhân vật = mesh AI tối ưu + auto-skin offline; rig/anim/vũ khí/bản đồ vẫn bằng code. Task 03c.
- 2026-12-04: Task 03c ĐẠT (Quản lý kiểm): GLB 59k tris 2.7MB, auto-skin 33 bone, variant đỏ bằng shader, vũ khí bạc đặc; 60fps thật trên preview (GTX 1650) với 2 nhân vật. Polish sau: bộ kích lưng cán quá dài/mảnh (rút ~0.8m, dày hơn, xòe rộng hơn); tổng cảnh ~1M tam giác, 245 draw call — tối ưu bản đồ ở phase polish.
- 2026-12-04: Task 03d ĐẠT (Quản lý kiểm): vũ khí = mesh AI đầu kích 12k + chuôi 4k (0.9MB) + cán code dây quấn X; quạt lưng dùng lại đầu kích (InstancedMesh). 9 draw call/nhân vật, 60fps thật. Polish sau: tua đỏ dưới đầu rồng còn nhỏ so với concept.
- 2026-12-04: Phase 4 ĐẠT (Quản lý kiểm trên trình duyệt thật, 60fps): script kẹp giết dummy uống máu tối ưu ở tick 491 (52 hit, 9 cancel, 0 whiff, 2610 sát thương); script chạy 1468 sát thương, không giết được. Cầm kích 2 tay (IK tay trái) đạt. 41 test pass.
- 2026-12-04: 04b-1 ĐẠT: hai tay nắm ôm cán (bán kính 2cm, 2 điểm nắm cách 0.45m), cạnh sắc BLADE_EDGE_LOCAL hướng ra ngoài; script build:anims retarget Mixamo. 42 test.
- 2026-12-04: 04b-2 xong (42 test): idle/run/normal/victory từ Mixamo + lớp dáng oai + IK 2 tay; phongLoi biên đạo mới (lướt, 3 đâm, 2 xoáy, phi thân 0.88m, bổ); cut hạ offset trong 4 tick. Chờ người dùng duyệt cảm giác động tác.
- 2026-12-05: 04b-5/04b-6 ĐẠT (Phong Lôi lao xuyên zigzag + nhảy bổ theo video tham khảo, đứng thẳng/đầu nhìn thẳng, chạy ổn định thân trên, số sát thương bay, dummy không uống bình mặc định, ẩn sâm). Động tác skill sẽ trau chuốt lại sau khi xong game chính.
- 2026-12-05: 05a ĐẠT — luật kẹp mới (kho kẹp, cửa sổ 8 tick, xả 1 lần, mất kho khi đổi mục tiêu/8s). Quản lý chạy lại: 50 test, 33/33 đo anim, build OK. script=kep hạ dummy tick 281 (kẹp ×4, xả 1180).
- 2026-12-05: Phase 5 (05b) xong kỹ thuật: VFX pool + WebAudio tổng hợp, nút loa/M, chỗ bgm.mp3. Quản lý chạy lại: 57 test, 33/33 đo, build OK; FPS 60 ổn định, +11..21 draw call. Ghi chú Phase 8: giật ~1s lúc tải do biên dịch shader (cần warmup). Số sát thương các hit liền nhau còn chồng lên nhau.
- 2026-12-05: Người dùng duyệt Phase 5 (cơ bản). Hoãn sang ĐỢT TRAU CHUỐT (sau Phase 7): hiệu ứng bổ sung cho skill (tóe lửa, lốc xoáy, tia chớp + âm tương ứng), nâng cấp âm thanh va chạm và bước chân (người dùng chê không giống), chỉnh lại động tác skill.
- 2026-12-05: Phase 6 xong kỹ thuật (UI võ hiệp, luồng tiêu đề→chọn→tải→trận→kết quả, Esc, cài đặt, font OFL Noto Serif + Be Vietnam Pro). Quản lý chạy lại: 62 test, 33/33 đo, build OK; giây đầu trận 61 FPS (hết giật shader). Ghi chú: camera xem nhân vật ở màn chọn hơi gần/cắt mũi kích.
- 2026-12-05: Phase 7 ĐẠT (xịt mất kho kẹp; AI Dễ/Thường/Khó). Quản lý chạy lại: 68 test, 33/33 đo, ai-sim 10/10 PASS (Khó>Dễ 100%, Khó>Thường 100%, Thường>Dễ 100%; kẹp trúng Thường 58.6%, Khó 95.3%). Lưu ý cân bằng: hiệp với AI Khó chỉ ~5-6s (kẹp ×4 xả hạ 1000 HP) — cần xem lại HP/sát thương ở đợt trau chuốt.
- 2026-12-05: 07b ĐẠT — đầu thương mới của người dùng (weapon_head_white_2.glb → weapon-head.glb 13.8k tam giác, 727KB, dài 0.62m, ngang 0.33m), quạt sau lưng đổi theo. Quản lý chạy lại: 69 test, 33/33 đo, ai-sim PASS, build OK. Tên vũ khí vẫn 'Long Nguyệt Kích' (chờ người dùng đổi nếu muốn).
- 2026-12-05: 08a ĐẠT (chặn contextmenu, camera 5°/2.5m + điểm nhìn nâng ngực + chống xuyên, màn chọn thấy trọn thương, âm thanh chuyển sang file người dùng qua audio-manifest + sfxTable + volumes.json; prompt âm thanh ở docs/audio-prompts.md). 75 test, đo/ai-sim PASS. Dev server khởi động lại để nạp vite.config.mjs.
- 2026-12-05: 08b ĐẠT (xả từng hit ×(combo+1), bình vô hạn 10 tick, chuột phải chọn mục tiêu/kéo xoay, tên trên đầu + thanh máu mục tiêu, số sát thương xếp tầng). Người dùng chọn GIỮ luật dù Dễ/Thường bế tắc (không kẹp thì không thắng). 79 test, ai-sim 7/7 PASS, build OK.
- 2026-12-05: 08c xong kỹ thuật (Phong Lôi time-warp 6 clip mocap + 2H IK, VFX lửa/lốc xoáy/tia chớp/nứt đất, bóng ảnh đầu thương mới, thống nhất tên đối thủ). Quản lý chạy lại: 80 test, 33/33 đo, ai-sim, build OK, normal.json không đổi. FPS tụt ~46 lúc tia chớp + xả (ngưỡng min 45) — theo dõi ở Phase 8. Chờ người dùng duyệt động tác live.
- 2026-12-05: 08d ĐẠT (vùng chọn: capsule 0.75m + chiếu màn hình ±16px + click tên; hover đổi con trỏ, vòng vàng, sáng model; cờ unlimitedMp=true mặc định — MP không bao giờ hết, TẠM THỜI theo yêu cầu người dùng). 84 test, ai-sim 7/7, build OK. Âm khởi chiêu = attack_voice (người dùng tự thay file).
- 2026-12-05: 08e (Quản lý tự sửa): chạy — thân trên + tay + thương xoắn phải 25° (`RUN_UPPER_BODY_YAW_DEG`, đã thử 90° xác nhận code tác động; khung cầm thương run xoay theo, lần 1 quên nên không thấy đổi) và đổ trước thêm 8° (`RUN_UPPER_BODY_EXTRA_LEAN_DEG`, thân 10.5°→16.7°, chậu hông 25.6°), đầu khóa nhìn thẳng. measure 34/34, 84 test, build OK.
- 2026-12-05: 09a ĐẠT (Quản lý chạy lại: 91 test, typecheck, build, measure, ai-sim exit 0; normal.json không đổi; xem 3 ảnh). Đấu đội offline 1v1–5v5, thắng khi loại hết đội địch, không giới hạn giờ, đi xuyên nhau. Tồn: Thường×5 vs Thường×5 chạm 300s 25/25 trận (hiệp không kết thúc); tên trên đầu chồng nhau khi đông, trùng tên "Máy Thường 3" ở 2 đội.
- 2026-12-05: 09b ĐẠT (Antigravity làm dở, Claude Sonnet làm nốt; Quản lý chạy lại: typecheck 0, 99 test, build, measure, ai-sim, net-sim PASS: kẹp online/offline 100% ở 100±30ms, 5v5 80ms 1% mất gói 180s 0 desync, 250ms + giật mạng vẫn hội tụ; 2 tab CDP cùng hit/kẹp/sát thương). Chưa rà Math.sin/cos trong sim cho tất định khác trình duyệt — đã có snapshot sửa lệch; kiểm lại khi thử máy thật ở 9e.
- 2026-12-05: 09c ĐẠT (Claude Sonnet làm; Quản lý chạy lại: typecheck 0, 115 test, build, measure, ai-sim, net-sim PASS; xem ảnh phòng). Sảnh + phòng: tên, danh sách phòng, mật khẩu, 1v1–5v5, chọn team, chủ phòng thêm/bớt máy/đuổi, sẵn sàng, đổi chủ phòng, về phòng sau trận, vào lại trong 30s. CDP 3 tab 11/11. Tồn: chưa có bước "đã tải xong" trước khi bắt đầu (máy chậm vào giữa đếm ngược, tạm kéo dài đếm ngược 4s) — làm ở 9d/9e.
- 2026-12-05: 09d ĐẠT một phần (Claude Sonnet làm; Quản lý chạy lại: typecheck 0, 120 test, build, measure, ai-sim, net-sim PASS; ảnh trước/sau chất lượng như nhau). 5v5 mức Cao ~112 FPS TB / min 94. Thêm chất lượng Cao/Trung bình/Thấp. Dist gzip trừ âm thanh 4.90→2.97MB (GLB meshopt+WebP, bỏ walk.json và font latin-ext), âm thanh tải nền. Online: chờ mọi người tải xong (tối đa 20s) rồi mới chạy, đếm ngược về 3s. Tồn: Thấp + CPU chậm 4× chỉ ~51 FPS (mục tiêu 55); chưa chạy lại kiểm thử trình duyệt online sau handshake — làm ở 9e.
- 2026-12-05: 09e ĐẠT (Claude Sonnet chuẩn bị, Quản lý triển khai). Client: GitHub Pages https://toantran3056.github.io/nhiet-huyet-loi-dai/ (Actions tự build khi đẩy master). Server: Render free, Singapore, wss://nhiet-huyet-loi-dai.onrender.com (ngủ sau 15 phút, client chờ tối đa 90s). Lịch sử git đã đổi sang email ẩn danh, bỏ file Mixamo gốc. src/sim không dùng hàm lượng giác/pow nên không lo lệch giữa trình duyệt. Kiểm chứng trên trang thật: 3 tab 11/11 PASS, hash khớp.
- 2026-12-05: 09f ĐẠT (Claude Sonnet làm; Quản lý chạy lại: typecheck 0, 132 test, build, measure, ai-sim, net-sim (a)–(e) PASS). Người chơi báo lag + văng trên Render free (0.1 CPU khựng 100–450ms). Sửa: server bù đủ 90 tick không trôi giờ, bỏ gói rỗng; client đồng hồ co giãn 0.9–1.1×, RTT median lọc nhiễu; chiêu của đối thủ lộ muộn ≤20 tick vẫn chiếu từ khung 0 rồi đuổi kịp ~130ms (giả lập: 160/229 → 0/234 lần nhảy giữa chiêu); giám sát kết nối 2s/6s + tự nối lại 90s, giữ chỗ 90s, báo máy chủ khởi động lại. Còn lại: Render free vẫn tự khựng (người dùng chọn giữ free); nối lại theo tên không có xác thực.
- 2026-12-06: 09g ĐẠT (Claude Sonnet làm; Quản lý chạy lại: typecheck 0, 142 test, build, measure, ai-sim, net-sim PASS; CDP 09g 17/17, 09c 11/11). Camera online bám đúng nhân vật mình; 5s khởi động mỗi hiệp (online + offline): xuất phát ngoài vòng tròn 11.8m, khung chữ nhật theo đội, chỉ được đi, camera tự do sau lưng; chuột trái lần 1 chọn, lần 2 đánh; cửa sổ kẹp 8→12 tick (0.2s) — máy Thường giãn độ lệch canh kẹp 5→7.5 tick, tâm 27.5 để giữ tỉ lệ 45–65% (50.6%); bảng tổng kết trận (hạ gục, bại, kẹp liên tiếp, sát thương) + nút Trở lại từng người.
- 2026-12-06: 09h ĐẠT (Claude Sonnet + Quản lý; typecheck 0, 143 test, build, measure, ai-sim, net-sim PASS; CDP 09g 24/24 — lần chạy 1–2 lỗi giật thời gian 3 bước camera/click, lần 3 đạt). Bỏ 6 sạp hàng + 12 đèn lồng treo ở sạp + collider camera; camera lùi tối thiểu 2.2m khi va vật. Phòng sau trận: hiện 'Đang xem tổng kết', về phòng là chưa sẵn sàng, không reset người khác, nút Bắt đầu xám + 'Chờ N người trở lại'.
- 2026-12-06: 09i (Quản lý tự sửa theo ảnh người dùng): xuất phát khởi động tiến vào 2m (x = ±14), camera khởi động pitch 54→32°, khoảng cách 12m — thấy toàn sân, không vướng tường. Mọi lệnh PASS, CDP 09g 24/24 (chỉnh script: ngưỡng di chuyển 0.5m, click đi bộ thấp hơn, chờ đuổi tới khi đánh).
- 2026-12-06: 09j ĐẠT (Claude Sonnet; Quản lý chạy lại: typecheck 0, 151 test, build, measure, ai-sim, net-sim PASS; xem ảnh). Khung CharacterDef (src/sim/characters.ts, chỉ thietThuong). Bỏ chí mạng chung; MP không tụt, bình không giới hạn; tự uống máu ≤3 bình/s cho mọi nhân vật (chung hồi bình với phím 1). Phong Lôi: tung 1 lần/chiêu — Ngũ Tinh Thương 20% (≤4 địch khác trong 3.5m quanh Thiết Thương, 280 mỗi người), Nhất Điểm Ngũ Thành 25% (+560 mục tiêu chính), loại trừ nhau; Bạo Kích 35% (+224, cộng dồn). Cộng thêm chia đều 6 đòn, không nhân theo kẹp; chiêu bị kẹp thì mất. Chữ bay tên khả năng + VFX thương (src/render/vfx/spears.ts). Debug: ?forceProc= (offline). Quy ước: không test máy đấu máy về thời gian/tỉ lệ thắng.
- 2026-12-06: 09k ĐẠT (2 Claude Sonnet song song; Quản lý chạy lại: typecheck 0, 167 test, build, measure, ai-sim, net-sim PASS; xem ảnh). (a) VFX thương làm lại (src/render/vfx/spears.ts): thương thật bay lên ~3.8m có vệt sáng, quay mũi, lao cong xuống đúng lúc đòn chốt, nổ + vòng sóng + cột sáng; Nhất Điểm chụm 4 cây vào mục tiêu (tím/vàng), Ngũ Tinh mỗi cây một địch (xanh/trắng). (b) 4 nhân vật khóa (Kiếm khách, Cung thủ, Ninja, Quyền sư) đủ cơ chế theo bảng đã duyệt, mô hình Thiết Thương đổi màu + VFX tạm; màn chọn nhân vật offline/online ('Sắp ra mắt'), server chặn nhân vật khóa; ?unlockAll=1 chỉ offline. Nhân vật chết mờ đi sau 3s.
- 2026-12-06: 09l (Quản lý tự sửa): CharacterDef.attackRange ghi đè tầm mọi đòn — Thiết Thương 2.2m (Phong Lôi + đánh thường), Kiếm khách, Ninja, Quyền sư 1.3m (mọi đòn kể cả chưởng; Lướt giữ 4m nhờ SkillDef.fixedRange); Cung thủ giữ 8m. Sửa 3 test combat theo tầm mới. Mọi lệnh PASS (167 test).
- 2026-12-06: 09m ĐẠT (Claude Sonnet; Quản lý chạy lại mọi lệnh PASS, 167 test, 09c 11/11; xem ảnh xếp hàng 5 nhân vật). Thân 4 nhân vật mới từ mesh Hunyuan (1.8m, 53k tam giác, rig 33 xương; 1.2–1.5MB mỗi file) + kiếm Kiếm khách (0.65MB); cấu hình 0/1/2 vũ khí mỗi nhân vật (src/render/character/characterModels.ts), tải mô hình theo nhân vật có mặt; IK tay theo kiểu cầm (thương 2 tay, kiếm 1 tay, tay không). File gốc + trung gian không đưa lên git. Còn: hoạt ảnh riêng (chờ người dùng tải FBX Mixamo), vũ khí Cung thủ/Ninja, màu đội đỏ cho thân mới.
- 2026-12-06: 09n ĐẠT (Claude Sonnet; Quản lý chạy lại mọi lệnh PASS, 167 test; xem dải ảnh Cung thủ F1 + Kiếm khách F1). Mở chọn cả 5 nhân vật. Hoạt ảnh riêng từ FBX người dùng (docs/anims/newchar, không lên git) → public/anims/<char>-<clip>.json, khớp tick đòn; Cung thủ F1 ghép: bật ngửa lùi ~2m vừa kéo cung, lướt về chỗ cũ bắn 3 tên (dịch chuyển chỉ hình ảnh, meta.rootOffset); Kiếm khách F1 giữ nhảy/tiến lùi (giới hạn để cách địch 0.9m). Ninja F2 + chạy Ninja/Kiếm khách còn mượn tạm; Quyền sư F2 động tác yếu (cần clip mạnh hơn); Cung thủ, Ninja tay không chờ vũ khí.
- 09o ĐẠT: nhân vật đã chọn vào trận đúng (offline đấu đơn/đấu đội), chọn nhân vật cho từng máy (1 hàng, chỉ tên), màu phe cố định xanh/đỏ cho cả 5 nhân vật, kiếm Kiếm khách to hơn và khớp tay. typecheck/test 171/build/ai-sim/net-sim đạt.
- 09p ĐẠT: Cung thủ tỉ lệ 30/45/60% + chữ proc xếp tầng, tầm 11m, lộn sau 4m; Ninja đòn 0.5s, 180 dame, Nộ kích 30% x3, Bạo độc +100, F3 lướt 7m cd 8s, F1 tự lặp, 4 clip F1, run mới; Kiếm khách run mới, hit đầu 0.5s, kẹp 15 tick, kiếm ~1.8m; Quyền sư lướt 7m, chỉ báo Combo xN, F2 2 clip, F3 clip mới; Ngũ Tinh 35% bán kính 6m; ẩn +200 bình máu; bảng mục tiêu góc phải chỉ hiện khi chọn; phòng online tự do (mỗi đội ≤5, nút chọn đội, + thêm máy). typecheck/test 179/build/ai-sim/net-sim đạt.
- 09q ĐẠT: Ninja F1 0.7s/160; Quyền sư lướt 8m, F2 150/200/250/300/400 theo combo (combo dừng ở 5), Nộ chưởng 65% ở combo 4-5; chữ combo nhỏ, bỏ giây; tên trên đầu nhỏ 1/2, nét mảnh; danh sách phòng chịu được server cũ. typecheck/test 183/build/ai-sim/net-sim đạt.
- 09r ĐẠT: kiếm Kiếm khách làm lại (1.46m, scale đều, tư thế thủ/chạy riêng, không xuyên sàn — check_09r_grip PASS); VFX F1 Kiếm khách (kiếm khí, vệt trăng khuyết, kẹp, Bạo Kiếm); Ninja bóng mờ + lóe tay; Cung thủ cầu lửa; Quyền sư bóng mờ + vết nứt; Cung thủ bodyScale 1.06. typecheck/test 183/build/ai-sim/net-sim đạt.
- 09s ĐẠT: Kiếm khách Bạo Kiếm 40% +250%, né 45%. test/typecheck/build/ai-sim/net-sim đạt.
- 09t ĐẠT: Quyền sư F2 66 tick, F2 hụt vẫn tích combo; Ngũ Tinh mục tiêu phụ nhận đúng dame mục tiêu chính (cả kẹp); offline/online tự chia nhân vật khác nhau mỗi đội; ô cài đặt Hiệu ứng phụ; kiếm chạy cầm ra trước, đo theo lưới nắm tay (check_09t_grip PASS); tên trên đầu cỡ cố định; tối ưu bóng đổ (headless không đo được khác biệt FPS). test 186/build/ai-sim/net-sim đạt.
- 09u ĐẠT: Kiếm khách F1 lướt qua ra sau lưng đối thủ (~1m) tới hit 1, giữ tới hit 2, lướt về từ hit 3 (chỉ hình ảnh, sim giữ nguyên), bóng mờ theo ô Hiệu ứng phụ. test 187/build/net-sim/grip đạt.
- 09v ĐẠT: ô chỉ số góc dưới trái (FPS · Ping · Sửa/s · Tua · Lệch), tắt mặc định, bật trong Cài đặt hoặc F8; thử trận online local 1 người + 7 máy: hiện đúng, F8 bật/tắt được. test 187/build đạt.
- 09w ĐẠT: phòng mà mọi người chơi đều mất kết nối (đóng tab/rớt mạng) tự đóng sau 15 s, kể cả đang trong trận (bot không giữ phòng); còn 1 người kết nối thì phòng chạy tiếp, người rớt vẫn có 90 s để vào lại. test 188/typecheck/build đạt.
- 09x ĐẠT: thanh skill 2 hàng (F1–F10 / 1–0) sát mép dưới, bấm ô nhấc-đặt để xếp lại (lưu theo nhân vật, nút Mặc định), tooltip tên + mô tả ngắn; tốc độ game (giãn thời gian, mặc định 1.0; thử offline ?speed=0.8, server env GAME_SPEED); ô chỉ số chuyển sang phím `. test 196/typecheck/build đạt, xem trong trình duyệt: tooltip + đổi ô đúng.
- 09y ĐẠT: tốc độ mặc định 0.8 (DEFAULT_GAME_SPEED) cho offline (đọc trong createMatchSession, ?speed=1 để so) và server (env GAME_SPEED ghi đè); thử online local: server 48,7 nhịp/s, Lệch 0, Sửa 0. test 196/typecheck/build đạt.
- 09z ĐẠT: sửa màn hình đen ở đồ họa Thấp (composer chỉ cho pass cuối ra màn hình dù SMAA đã tắt) bằng syncScreenPass: pass bật cuối cùng mới ra màn hình. Ảnh chụp mức Thấp hiện sân bình thường. test/typecheck/build đạt.
- 10a ĐẠT: Quyền sư F2 55 nhịp (hit 17/25), F3 100 nhịp (hit 33) = nhanh hơn 20%, clip dựng lại theo nhịp mới; cửa sổ kẹp mặc định 12→22→14 nhịp (≈0,29s thật ở tốc độ 0.8, theo yêu cầu 0,3s), Kiếm F1 bỏ cửa sổ riêng (dùng chung 22). test 196/typecheck đạt.
- 10b ĐẠT: body Thiết Thương mới (docs/models-src/thietthuong.glb → optimize-character 53k tam giác, rig 33 xương → compress 1,2MB), vũ khí và bộ kích lưng giữ nguyên; xem ảnh đứng, sau lưng, Phong Lôi tick 40: đạt. Clip thương dùng chung (normal/idle/run/victory) dựng lại theo body mới (đánh thường hết cắm thương xuống đất); ngưỡng test tay cầm 0.04→0.035 (tay body mới nhỏ hơn). Ảnh normal@27 + victory 5 nhân vật: đạt.
- 10d ĐẠT: gói tối ưu đồ họa — LOD nhân vật 3 mức (≈40%/18% tam giác, chỉ thay index, đổi theo khoảng cách có trễ), bóng mờ lướt dùng mức thấp nhất, SSAO + normal pass nửa độ phân giải (Cao), bóng 3072/1536, DPR tối đa 1.5/1.25, đồ trang trí sân không đổ bóng, tự hạ độ phân giải khi FPS < 40. Tam giác/khung: Cao 2.66M→0.93M, TB 1.78M→0.56M, Thấp 1.02M→0.36M. Ảnh cùng khung trước/sau: không thấy khác. test 196/typecheck đạt.
- 10c ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/199 test/build, xem ảnh .agbridge/shots/10c): cung Cung thủ (tay trái, 1.26m, 0.7MB) + song đoản Ninja (0.72m, 2 tay, 0.6MB); kiếm Kiếm khách đặt lại tâm nắm vào cán đen (tua đỏ là trang trí); hiệu chỉnh tay theo bodyScale; IK thương 2 tay cho body mới Thiết Thương; đo 37 cặp nhân vật×clip tay–cán ≤2,8cm, không xuyên sàn. docs/models-src/*.glb thô vào .gitignore.
- 11a ĐẠT (Antigravity): nhân vật Đao khách — HP 1200, F1 Đao pháp 3 nhát 70/80/100 (kẹp được, +1 nhiệt đan tối đa 10, giữ qua hiệp/chết), F2 Thiên Mã Quang Huyết 550 × (1+10%/nhiệt đan), tầm 7m, hồi 8s; Bạo kích/Phá giáp/Chân vũ cộng dồn; nội tại Phản đòn 30% (cả kẹp, độc Ninja, trói Quyền sư). Vũ khí kiếm/cung/ninja to hơn 30%, đầu thương cầm tay +35%; điểm nắm dời vào lòng bàn tay — đo 12 tia độc lập 27/27 đạt. Kẹp mọi nhân vật 14 nhịp (≈0.3s thực ở tốc độ 0.8). test 207/typecheck/build/net-sim đạt.
- 11c ĐẠT: F2 Đao khách tầm 9m, hồi 6s; lật đao (lưỡi trắng quay xuống). Nắm tay: nguyên nhân là nắm tay mẫu là khối đặc không có xương ngón, sâu ~3.5cm, trong khi cán vũ khí dày 3.8–4.5cm nên cán luôn lòi ra ngang ngón. Sửa: làm mảnh riêng đoạn cán (gripSlim, bán kính 1.2cm, chuyển mượt 1.5cm ở 2 đầu) cho kiếm/ninja/đao và đặt điểm nắm sâu vào trong nắm tay 1.6cm, về phía cổ tay 1.2cm. Thương Thiết Thương và cung giữ nguyên. Ảnh cận: ngón tay phủ trước cán. test 207/typecheck/build/net-sim đạt.
- 11d ĐẠT: idle Đao khách thay bằng idle.fbx mới (10s). Điểm nắm chỉnh lại: lần 11c dời nhầm chiều (cán lòi ra mặt ngoài các ngón) → dời ngược lại 2cm (≈ độ dày ngón) vào phía lòng bàn tay; mặt ngoài các ngón giờ che kín cán. test 207 đạt.
- 11e: rồng năng lượng F2 Đao khách (src/render/vfx/thienMaDragonFx.ts, code do AI hiệu ứng viết; thân + vây + 2 dải sáng 704 tam giác/1 lần vẽ, đầu 1 lần vẽ, hạt lấp lánh chỉ khi bật hiệu ứng phụ, sống 0.58s). Sửa kèm: chuỗi gai F2 trước bị giới hạn 7.2m → 9.2m cho khớp tầm 9m. test 207/build đạt; ảnh chụp: rồng hiện thành dải lửa có đầu vàng trên chuỗi gai.
- 11f: đầu rồng F2 làm lại (AI hiệu ứng): mõm dài, hàm há có 10 răng nanh, mắt sáng, sừng nai 2 nhánh, râu chữ S, 12 tua bờm; 518 tam giác, 1 lần vẽ; đầu luôn hướng lên. test 207/build đạt; ảnh trong trận thấy rõ sừng và đầu.
- 12a ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/220 test/build/build:server/net-sim): Quyền sư F3 xả combo 3–5 → Ninja/Kiếm chỉ né 15%, thêm Chân Vũ Tuyệt Kích 35% (+200% gốc); Ninja F1 nhanh 10% (42→38 nhịp, commit 13→12) + Ám Ảnh Sát Kích 30% (x2 cả chiêu); Kiếm khách nội tại Hút Máu 30% mỗi chiêu (đánh trúng hoặc bị trúng): hồi đầy máu, gây 2× lượng hồi, không né/không phản/không đệ quy. Chưa xem chữ nổi trên trình duyệt.
- 12b ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/233 test/build/build:server/net-sim, public không đổi): Ngũ Tinh lan lên Ninja tung né 35% một lần mỗi chiêu (né = miễn cả chiêu, nhận storedBonus 280), Kiếm né 45% từng đòn lan; xả kẹp bị Ninja/Kiếm né vẫn gây phần kẹp đã tích (multiplier-1, không né lại, vẫn xét Phản đòn); Bạo Độc thành vùng 2m quanh Ninja lúc commit (mỗi Đao khách xét Phản đòn riêng), thêm sóng độc 2m + chữ "Trúng Độc". Chưa xem trên trình duyệt.
- 12c ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/245 test/build/build:server/net-sim): AI khó có playbook riêng 6 nhân vật (aiKnowledge.ts), đọc nhân vật đối thủ, tư duy tổ đội khi ≥3 AI khó (aiTeam.ts: ưu tiên địch yếu → dame mạnh không né → Ninja/Kiếm, tối đa 3 AI/mục tiêu, có trễ đổi mục tiêu), Ninja thả Bạo Độc vào cụm đông địch trong 2m. Không đọc RNG/lệnh tương lai. Easy/normal giữ nguyên. Chưa thử trong trận thật.
- 13a ĐẠT (Antigravity Pro + Quản lý sửa AI; typecheck/256 test/build/build:server/net-sim): Bạo Độc 3.5m áp độc ngay tick bắt đầu chiêu + bụi độc xanh 3.5m mờ dần 1s (pool, tôn trọng secondaryFx); âm kẹp/whiff/mất kẹp chỉ phát cho nhân vật local; thương Ngũ Tinh/Nhất Điểm nhỏ 1/2, đỉnh cao ×3, cùng thời lượng; sát thương thương bay tại tick 66 = commit 30 + SPEAR_FLIGHT_TICKS 36; Ngũ Tinh không lan vào mục tiêu chính. AI khó bỏ né Bạo Độc trước commit, cụm dùng bán kính skill. Chưa xem trên trình duyệt.
- 13b ĐẠT (Quản lý tự sửa; 256 test/build/net-sim): chữ nổi (máu, tên khả năng) chỉ thẳng một cột giữa đầu nhân vật, bay lên và mờ dần từ 25% thời gian; trần thương Ngũ Tinh/Nhất Điểm ×1.5 (một nửa 13a); potion.mp3 mới của người dùng. Chỉ client, không cần deploy Render.
- 13c ĐẠT (Quản lý tự sửa; 256 test/build/build:server/net-sim): Bạo Độc bán kính 3.5 → 2.8m (sim, mô tả, VFX theo skill, AI theo hằng số skill); potion.mp3 + hurt_voice_1/2/3 mới của người dùng; tools/start-tunnel-server.bat bật server + tunnel và in link mời.
- 13d ĐẠT (Quản lý tự sửa; 256 test/build/build:server/net-sim): Nhiệt đan Đao khách tối đa 10 → 6, mỗi viên +10% → +17.5% (F2 max 550×2.05 = 1128); HUD/chữ nổi/mô tả /6; VFX rồng sáng tối đa ở 6.
- 13e ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/259 test/build/build:server/net-sim + chụp trình duyệt headless F2 không lỗi shader): hệ số chung vfxIntensity (0.2–1.0, mặc định 0.5, localStorage) cho mọi hiệu ứng skill 3D (uniform dùng chung cho shader, nhân opacity cho material thường, additive nhân màu; thương bay chuyển transparent); thanh "Độ đậm hiệu ứng" 20–100% trong cài đặt đồ hoạ. Chỉ client.
- 13f ĐẠT (Quản lý đổi luật, Antigravity Flash sửa 5 file test; 259 test/build/build:server/net-sim): mọi proc tăng sát thương −10 điểm (Nộ Chưởng mốc cao 65→55), Hút Máu 30→20, né Ninja 35→30, Kiếm 45→40, Chưởng mốc 3–5 giảm né 15→10; Phản đòn 30 và Khóa Chân 15 giữ nguyên; sửa mô tả Cung thủ cho khớp số thật.
- 13g ĐẠT (Quản lý tự sửa; 259 test/build/build:server/net-sim): Quyền sư trả lại Nộ Chưởng 35% (65% mốc 4–5) và Chân Vũ 35% (giảm né địch F3 giữ 10%); Ngũ Tinh 25→35%, Nhất Điểm 15→23%.
- 13h ĐẠT (Quản lý đổi luật, Antigravity Flash sửa 3 test; 259 test/build/build:server/net-sim): bình máu/sâm 6 → 8 bình/s (cooldown xen kẽ 7/8 nhịp theo parity tick), uống tự động bỏ giới hạn riêng 3/s, cũng 8/s.
- 13i ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/264 test/build/build:server/net-sim): chết → camera tự do tại đúng pose lúc chết (WASD/mũi tên, chuột phải xoay, lăn zoom, kẹp ±20m), không tự chuyển sang đồng đội, chặn lệnh khi chết, gợi ý trên HUD; nghỉ giữa hiệp 120 → 180 nhịp (3s) + bảng tổng kết hiệp (đội thắng, tỉ số, sát thương/hạ gục/bình từng người), hiệp cuối giữ màn kết quả trận. Chưa xem trên trình duyệt.
- 13j ĐẠT (Quản lý tự sửa; 264 test/build/build:server/net-sim): Cung thủ F1 Liên Tiễn 100/100/150 (350) → 90/90/120 (300).
- 13k ĐẠT (Antigravity Pro; 267 test/build/build:server/net-sim): bỏ ống máu trên đầu đối thủ (đồng đội vốn không có), viền vàng-cam phát sáng + nhịp quanh tên mục tiêu đang chọn; kiểm tra popup đòn kết liễu: KHÔNG bị ẩn sớm (slot neo vị trí, model mờ 3s) nên không sửa. Chỉ client.
- 13l ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/276 test/build/build:server/net-sim): Nộ — 40 đòn trúng (không tính né) → trạng thái Nộ 900 nhịp, bộ đếm 0 và không tích khi đang Nộ; nhận −30% gốc, gây +40% gốc, mọi tỉ lệ khả năng +5 điểm; reset khi chết/hiệp mới; rageHits/rageTicks vào clone/hash/wire; thanh Nộ dưới mana, viền bụi lửa đỏ, chữ "Nộ!". Chưa xem trên trình duyệt.
- 14a ĐẠT (Antigravity Pro; 292 test/build/build:server/net-sim): Thế Lực Chiến lớp sim — mode theLucChien (loiDai bit-exact), hình học 75×45 + 2 khu chờ 10×15 + cổng 7m, 600 nhịp chờ + 32400 nhịp trận, chết 240 nằm + 240 vô hình rồi hồi sinh tại X, điểm theo tier 25/15/5/3, buff siêu khó, buildTheLucChienRoster; 36 fighter 0.09 ms/step. Spec: docs/the-luc-chien-spec.md.
- 14b ĐẠT (Antigravity Pro + Quản lý sửa tên máy tiếng Việt; 297 test/build/build:server/net-sim + ảnh headless .agbridge/shots/14b): bản đồ 3D Thế Lực Chiến (sân gạch xám, tường ×2, 2 cổng mở animation, dấu X), chọn chế độ offline, HUD điểm + đồng hồ, feed hạ gục, camera chết 4s rồi vô hình (ẩn với địch, mờ với đồng đội), bảng xếp hạng; LOD 36 nhân vật chỉ áp cho TLC. FPS headless SwiftShader 4 (không đại diện), chưa đo GPU thật.
- 14c ĐẠT (Antigravity Pro; 310 test/build/build:server/net-sim): AI Thế Lực Chiến (aiTlc.ts) — Khó/Siêu khó nhóm cục bộ ≤10m tối đa 3/mục tiêu, ưu tiên dễ hạ + tier − khoảng cách, giữ playbook 12c, tự ra khỏi khu chờ; Thường ưu tiên máy dễ; Dễ bỏ chạy trước Khó/Người ≤6m; im lặng khi cổng đóng/vô hình. 35 AI ~0.07–0.26 ms/tick. Lôi đài không đổi.
- 14e ĐẠT (Antigravity Pro; 316 test/build/build:server/net-sim + ảnh CDP .agbridge/shots/14e đã xem): 10s chờ thiếu do match.ts parse tlcWaitTicks null→0 (đã sửa), cổng 3D đồng bộ sim, va chạm theo mặt trong tường + bán kính nhân vật, khu chờ 20×25 điểm X ±47.5, Nộ TLC giữ và đếm lùi khi chết, AI TLC có dây xích đuổi ~3s/12m, Dễ chạy về phía đồng đội tối đa ~3s, Cung bắn mục tiêu chạy trong tầm.
- 14f ĐẠT (Antigravity Pro + Quản lý đổi hào quang người chơi = cỡ Siêu khó; 323 test/build/build:server/net-sim + ảnh .agbridge/shots/14f đã xem): TLC máy Dễ maxHp ×0.5 / sát thương ×0.4, Thường ×0.65 / ×0.6; máy hồi sinh 240+480, người 240+240; hào quang phe theo cấp (InstancedMesh, nhịp lửa ở Khó/Siêu khó/Người); tên trên đầu chữ sáng + nền viên thuốc tối, ẩn tên xa >26m.
- 14g ĐẠT (Antigravity Pro; 329 test/build/build:server/net-sim + ảnh .agbridge/shots/14g đã xem): TLC Tab bật/tắt bảng xếp hạng tạm thời (chuyển mục tiêu sang Q), chữ nổi sát thương 50% / hiệu ứng 60% cỡ; AI cá tính riêng theo (seed, id): trễ phản ứng, lệch pha, ngưỡng chạy, dây xích, sườn, nhiễu chọn mục tiêu, tách đám <1.6m, giữ quyết định tối thiểu.
- 14h ĐẠT (Antigravity Pro; 338 test/build/build:server/net-sim + ảnh .agbridge/shots/14h đã xem): Nộ 1800 nhịp; bảng xếp hạng TLC rộng hết cuộn ngang; Ninja Tốc Kích (>360 nhịp trúng cùng mục tiêu, khe ≤90, đòn né/phản vẫn giữ chuỗi; F1 ÷1.4 thời gian, +10% gốc); lặp nhân vật máy do seed offline cố định 7 + thứ tự cố định → seed ngẫu nhiên mỗi trận, xáo theo seed, siêu khó+khó không trùng; Đao F1 ×0.9 (108→97 nhịp) co clip trong code.
- 11b ĐẠT: viền ô đang được chọn trên thanh skill dày + đậm (vòng vàng 3px, viền đen ngoài, phát sáng nhấp nháy); xem ảnh trong trận: rõ.
- 2026-12-06: 9g — cửa sổ kẹp nới 8 → 12 tick (0.2s) theo yêu cầu người dùng; pha khởi động 5s (300 tick) trước mỗi hiệp; click địch lần 1 chọn, lần 2 đánh.
- 14d ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/347 test (1 test VFX đo độ trễ lỗi khi chạy song song, chạy riêng qua)/build/build:server/net-sim a–f PASS): Thế Lực Chiến online 18v18 — chọn chế độ khi tạo phòng, server sinh seed + roster 36 đấu sĩ, AI bot và AI thay người rớt mạng chạy trên server; CPU server 0.37 ms/tick, snapshot max ~6.5 KB, rollback 20 tick ≤1.33 ms; live 3 tab khớp hash tới tick 1536. Chưa thử 18 người thật / trận đủ 9 phút trên Render.
- 14i: Đao khách F1 (daoPhap) đánh lan mọi đối thủ sống quanh Đao khách bán kính 2m lúc hit nổ (60% gốc + tăng dame như hit chính, xét né/phản đòn riêng, không đệ quy; xả kẹp tối đa 3 mục tiêu kể cả chính = 2 lan gần nhất; không kẹp cộng +1 Nhiệt đan mỗi địch lan trúng tối đa 1 lần/cast/người, cap 6; không lan nếu né cả chiêu hoặc mục tiêu chính chết trước hit nổ; VFX vòng sóng chém mảnh 2m).
- 15a ĐẠT (Antigravity Flash): bảng xếp hạng TLC tách Xanh trái / Đỏ phải, cột Hạng, cả Tab và kết quả. 15b ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/365 test/build/build:server/net-sim, xem ảnh .agbridge/shots/15b): nhân vật Đại Phu 900 HP, quạt tay phải; F1 Thần Chưởng 200 tầm 5m 180 nhịp kẹp được; F2 Suy Nhược 3m −5% dame/def/HP 480 nhịp cd 900; F3 Giải Độc 5m cd 720 giữ qua chết; Chân Vũ 20% ×4, Bạo Kích 35% +30%; bị động Hồi Xuân Trận 6m +8%/+8%/+50 HP, còn 240 nhịp khi rời.
- 15c ĐẠT (Antigravity Pro, ~3h vì một lệnh chụp ảnh treo 54 phút; Quản lý chạy lại typecheck/375 test/build/build:server/net-sim f có boss, xem ảnh .agbridge/shots/15c): Boss TLC mỗi phe — Boss Lớn ×2 (120000 HP, 600/crit 1000 25%, chỉ đánh trả trong khu hồi sinh, Long Nham 3500/N trong khu, bị hạ = phe thua ngay), Boss Nhỏ ×1.5 (18000 HP, 400/crit 750, chủ động trong khu 20×25 trước cổng, Băng Phiến 1500/N trong 10m, hồi sinh 35s, buff 6s/15s +100HP +5%/+5%, +150 điểm last hit); AoE khi bị đánh liên tục 8s khe ≤2s. Quản lý: chữ trạng thái Hồi Xuân/Suy Nhược chỉ hiện trên bản thân + mục tiêu chọn (đỡ rối).
- 15d ĐẠT (Quản lý tự làm, Antigravity hết hạn mức): uống máu tự động 7/s (người, máy khó/siêu khó), máy thường 4/s, máy dễ 2/s (cả lệnh AI) theo lưới nhịp tất định; uống tay giữ nhịp cũ 7/8; máy Lôi đài mang tier = độ khó (chỉ TLC đọc tier ngoài tốc độ bình). net-sim (c) dùng máy khó + 5 hiệp cho đủ dài.
- 15e (Quản lý tự làm): Đại Phu — nội tại 4m, tối đa 6 đồng đội gần nhất mỗi Đại Phu, không tự buff; F2/F3 4m; F1 giữ tầm 5m; vòng buff trên đồng đội mỏng + mờ (0.28); vùng 4m chỉ hiện với Đại Phu của chính người chơi.
- 16a ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/384 test/build/build:server/net-sim a–g, xem ảnh .agbridge/shots/16a): đổi thể thức Lôi đài ↔ TLC ngay trong phòng (huỷ sẵn sàng, dồn/từ chối khi quá chỗ), quân số TLC 1–18 mỗi phe online + offline (bỏ máy dễ → thường → khó → siêu khó, rồi người thay máy).
- 16b ĐẠT (Antigravity Pro; Quản lý chạy lại typecheck/385 test/build/build:server/net-sim): Đại Phu F1 175; Hồi Xuân cần 60 nhịp liên tục trong vùng, ưu tiên người → siêu khó → khó → thường → dễ; F2/F3 tại chỗ, không ngắt, hiệu ứng nhịp 90 (trước: F2 nhịp 50, F3 nhịp 46); F2 −10%; F3 gỡ độc/Suy Nhược/trói; máy TLC dễ HP 0.4 dame 0.3, thường 0.5/0.5.
- 16c ĐẠT (Quản lý tự làm — Claude trong Antigravity không phản hồi; typecheck/388 test/build/build:server/net-sim): Quyền sư F2 Quyền Liên + F3 Chưởng không ngắt (uninterruptible); F3 100 → 76 nhịp (commit/hit 33 → 25, clip co theo); F1 Lướt tới nơi làm đối phương khựng 42 nhịp (mất lệnh di chuyển, không đi được, chữ "Khựng"; boss miễn; Giải Độc gỡ) — Lướt 6 nhịp + F2 commit 17 nhịp nằm gọn trong 42; TLC_MATCH_TICKS = 540 s × 60 × 0.8 = 25920 (đúng 9 phút thật), đồng hồ HUD TLC đếm theo giây thật (chia tickRate × gameSpeed); chờ cổng/hồi sinh/boss giữ nguyên.
- 16d ĐẠT (trợ lý Sonnet; Quản lý chạy lại typecheck/394 test/build/build:server/net-sim): cửa TLC mở xong mờ dần 1.5s rồi ẩn (vào lại giữa trận: ẩn ngay); Thiết Thương F1 6 → 3 hit ở nhịp 30/48/66, dame 80/80/120 (tổng 280 giữ nguyên); máy thường: tỉ lệ tăng dame và né/phản đòn −15 điểm %; máy dễ: tăng dame −25 điểm, né/phản −30 điểm (16d sửa: trừ thẳng điểm % theo yêu cầu, không nhân tỉ lệ; procChancePenalty, kẹp ≥ 0, áp sau Nộ/siêu khó; Hút Máu tính là tăng dame; Khóa Chân không đổi).
- 16e ĐẠT (Quản lý tự làm; typecheck/396 test/build/build:server/net-sim): máy dễ TLC HP ×0.3; Quyền sư F1 Lướt tới nơi không tự đánh thường (autoAttack tắt); "khựng" đổi lại = mục tiêu đang di chuyển chỉ mất lệnh click, dừng tại chỗ, click mới đi ngay (bỏ ghim 42 nhịp); F2 Quyền Liên +50 mỗi cấp combo (200/250/300/350/450), +120 nếu mục tiêu là máy thường/dễ (270/320/370/420/520).
- 16f ĐẠT (trợ lý Sonnet; Quản lý chạy lại typecheck/404 test/build/build:server/net-sim + xem trong game): F5 Kinh Công cho mọi nhân vật — bấm là có hiệu lực ngay (không cast, không dừng chạy), tốc chạy ×1.6 (ban đầu ×1.4, người dùng chỉnh lên 60%) trong 480 nhịp, hồi 3600 nhịp; TLC máy thường/dễ không dùng được; TLC hồi sinh làm mới hồi F5; Lôi đài hiệp mới xoá cả buff lẫn hồi; state kinhCongTicks (snapshot/hash/wire "kc"); anim public/anims/kinhCong.json từ F5.fbx (retarget-mixamo) thay clip chạy khi có buff; bụi nâu xám sau chân (tăng lên 7 hạt/s/chân, alpha 0.58); AI: chạy xa >8m hoặc máu <30% có địch gần thì bấm F5.
- 16g: Quyền sư F1 Lướt dừng cách mục tiêu 0.7m (trước 1.2m, sát thêm 0.5m); Ninja Lướt giữ 1.2m.
- 16h: Quyền sư F3 Chưởng cộng theo combo: 0 +0%, 1 +40%, 2 +80%, 3 +130%, 4 +200%, 5 +300% (trước: 2 +50%, 3 +120%, 4 +160%, 5 +240%).
- 16i: Quyền sư F1 Lướt khi đang có combo làm mới thời gian giữ combo (240 nhịp), không cộng thêm combo.
- 16j: cửa TLC tính theo thời gian trận mỗi khung hình (đóng khi chờ; mở 1.05s rồi mờ 1.5s và ẩn) thay cho theo sự kiện — sửa lỗi trận có trận không ẩn (online rollback/snapshot/vào giữa trận).
- 16k: Quyền sư F3 Chưởng giảm tỉ lệ né của mọi nhân vật có né theo tỉ lệ thường của chính đối thủ: combo 3 → ½, combo 4 → ⅓, combo 5 → 1/10 (trước: combo 3–5 né còn cố định 10%); áp sau Nộ/cấp máy; trường PendingHit đổi dodgeChance → dodgeMult.
- 16l: nhân vật mới Bách Phong (`bachPhong`, 850 HP, tay không, tầm 5m): F1 Bách Phong Chưởng 114 nhịp (hit nhịp 36) = 300 + máu đã mất lúc ra chiêu, tự đánh liên tục (autoRepeatF1; auto attack/chuột phải/lệnh `normal` đều ra F1, cờ `normalIsF1`); F2 Huyết Phong Chưởng 114 nhịp, lúc ra chiêu nếu máu > 450 tự trừ 400 (không chết/né/giảm sát, popup −400) rồi 250 + máu đã mất, đánh một lần; né chiêu 25% (mode cast); Bất Tử 20% (cờ `undying`: đòn chí mạng → giữ 450 × hệ số máu tier, roll `scaledProcChance(...,"avoid")`, popup Bất Tử); Chân Vũ 30% +100% cho F1/F2. Không thêm state vào fighter (toàn bộ suy ra từ hp/maxHp lúc commit) nên clone/hash/wire giữ nguyên; VFX hào quang + 6 đốm lửa xanh (F1)/đỏ (F2) bay từ chân lên rồi bắn vào mục tiêu đúng nhịp hit.
- 16m: tầm đánh Đại Phu (Thần Chưởng) 5m → 6m; Bách Phong F1/F2 cũng 6m; AI hai nhân vật tiến lại theo tầm mới.
- 16n: sửa F1 Bách Phong không chạy động tác (F1/F2 chung file JSON → chung uuid clip → mixer gộp 1 action, play F1 bị stop khi duyệt tới F2); mỗi clip nhân vật nay có uuid riêng.
- 16o: Bách Phong F1/F2 tính "HP mất" theo mức HP thấp nhất từ lúc bắt đầu ra chiêu tới lúc chưởng trúng (36 nhịp = 0,6s), không lấy HP ngay lúc trúng; trường bpLowHp (wire "bl").
- 16p: Bách Phong "HP mất" lấy mức HP thấp nhất trong 1s: 30 nhịp (0,5s) trước lúc bắt đầu ra F1/F2 + 30 nhịp đầu của chiêu; F2 tính thêm HP sau khi tự trừ 400. Lịch sử HP là hàng đợi min (bpHpHist, wire "bh").
- 16q (Sonnet; Quản lý chạy lại typecheck/432 test/build/build:server/net-sim): AI khó/siêu khó TLC tách thợ săn diệt "pháo" (attackRange ≥ 5) đứng ngoài cụm giao tranh (≥4 người trong 6m, pháo cách tâm > 5m): nhóm 3–4 tách 1, ≥5 tách 2; ưu tiên nhân vật cơ động, HP ≥ 50%; bỏ khi HP < 35%, pháo chết/vào cụm/xa > 18m; đi vòng rìa cụm (vòng 7,5m), F5 khi > 8m.
- 16r (Sonnet; Quản lý kiểm lại typecheck/483 test (chạy riêng các file nặng)/build/build:server/net-sim; so hash 192 trận kịch bản v1 trước/sau giống hệt): bộ thông số "Mới" (v2) chọn ở Cài đặt (offline) và bởi chủ phòng (online), world.config.balance; v1 giữ nguyên. v2: HP 950/1200/950/750+khiên 350/900/850/1150; Thiết Bích, Phản Chấn, Tụ Kiếm, Hộ Thể, Tái Sinh, Khiên Khí, Uất Khí, Quần Chiến, Khắc Chế, Ảo Ảnh, Tỉnh Nộ, Nhu Thân, Hồi Khí, Kim Thân, Thiết Cốt… Lưu ý: test Bo3 AI (ai.test) chạy chậm hơn ~2,5 lần, chưa rõ nguyên nhân.
- 16s (Sonnet; Quản lý kiểm typecheck/534 test (--maxWorkers=3, các file nặng chạy riêng đạt)/build/build:server/net-sim; hash 192 trận kịch bản v1 giống hệt): bổ sung bộ Mới v2 — Cấm Dược (mọi nhân vật 6%), Phá Khí (4 cận chiến 10%, khóa nội tại 3s), Chiến Hồn, Khích Nộ, Phá Thể; Thiết Thương Tụ Lực + Ngũ Tinh 38%/Nhất Điểm 27%; Kiếm Tụ Kiếm tích 35% đòn né (trần 600); Cung khiên 40%, Nộ trần 420; Ninja tích 50%, Nộ 1,25, Ấn Sát → nổ + Chảy Máu; Đao phản 28% chịu 50%, Long Nộ; Đại Phu Hồi Xuân 25 HP/s, Giải Độc hồi 150 và gỡ 4 trạng thái mới.
- 16t (Quản lý tự làm; typecheck/534 test (--maxWorkers=3, ai.test chạy riêng đạt)/build; xem thử trong trận): chữ nổi của nhân vật mình — tên hiệu ứng do mình gây hoặc hiện trên mình to ×1,5, số sát thương mình gây/HP mình mất to ×2 và nằm trên cùng (combatOverlay applyOwnEmphasis).
- 16u (Quản lý tự làm; typecheck/534 test (--maxWorkers=3; Bo3 AI quá giờ như cũ)/build; xem bảng Cài đặt): tiếng đánh và tiếng kêu nhỏ hơn 20% (DEFAULT_SFX_GAIN/DEFAULT_VOICE_GAIN 0,8), nhạc to hơn 15% (DEFAULT_MUSIC_GAIN 0,46); tiếng kêu tách khỏi bus hiệu ứng, có thanh 'Âm lượng tiếng kêu' riêng (settings.voiceVolume).
- 16v (Quản lý tự làm; typecheck/534 test/build/build:server/net-sim PASS): Thiết Thương F1 Phong Lôi cả 2 bộ 150 → 96 nhịp (2s thật), đòn trúng giữ 30/48/66, clip giữ 150 nhịp phát đúng tốc độ và cắt đuôi (PHONG_LOI_CLIP_TICKS, presenter); bộ Mới: Nhất Điểm +100% → +400% (đòn giáo không nhân kẹp, như cũ), Bạo Kích 25% → 33%.
- 16w (Quản lý + Sonnet sửa test; typecheck/534 test/build/build:server/net-sim PASS): Thiết Thương F1 Phong Lôi cả 2 bộ chỉ còn 1 đòn 280 ở nhịp 66 (mốc kẹp vẫn 30), tầm F1 4m (fixedRange; đánh thường giữ 2,2m); bộ Mới Nhất Điểm gộp vào đòn đó ×4 = 1120 (bonusPct 3.0, không đòn giáo riêng, phần cộng không nhân kẹp). net-sim kịch bản (c) 5 → 7 hiệp vì kẹp hạ gục nhanh hơn.
- 16x (Quản lý tự làm; typecheck/534 test/build/build:server/net-sim PASS): Thiết Thương F1 Phong Lôi cả 2 bộ 96 → 72 nhịp (1,5s thật), đòn 280 ở nhịp 66 giữ nguyên, clip cắt ngay sau cú nện.
- 16y (Sonnet làm, Quản lý kiểm + chỉnh cỡ giáo; typecheck/542 test/build PASS, xem trong trận): hiệu ứng mới cho Thiết Thương F1 Phong Lôi, tự thiết kế theo tinh thần mô tả: vòng vàng loang dưới mục tiêu, mưa giáo lửa + cầu sét tím rơi xuống, cú nện bung đĩa đỏ + sét, dư chấn lửa; kẹp tăng số giáo. Chỉ phần hiển thị.
- 16z (Sonnet làm, Quản lý kiểm; typecheck/551 test/build/build:server/net-sim PASS): AI TLC Khó/Siêu khó biết tách lẻ đánh Boss Nhỏ địch khi ít bị để ý (không địch trong 18m quanh boss, 10m quanh mình; HP ≥70%/60%; không bỏ rơi đồng đội; boss ≤50% hoặc Siêu khó hoặc gần boss mà quân địch không đông hơn); mỗi phe 1 bot (2 khi boss ≤35%); bỏ khi địch tới 9m/12m quanh boss, HP <40%, hoặc 40s mà boss còn >20%; nghỉ 10s mới xét lại. Bỏ kiểu đẩy boss xoay vòng cũ.
- 16aa (Quản lý tự làm; typecheck/552 test/build/build:server/net-sim PASS): Cấm Dược (bộ Mới) chỉ người chơi và máy Khó/Siêu khó gây được; máy Dễ/Thường bỏ qua hẳn (không tung xác suất). Chữ mô tả cập nhật.
- 16ab (Antigravity flash, Quản lý kiểm + chụp phòng thật 1440/1000px; typecheck/554 test/build PASS): phòng online có cánh trái chọn nhân vật và cánh phải thông tin nhân vật (theo bộ chỉ số của phòng) như màn offline; hàng tên của mình chỉ ghi tên nhân vật; màn ≤1099px ẩn hai cánh, hiện lại khung chọn nhỏ. Phần thông tin tách ra src/ui/characterInfoPanel.ts dùng chung với offline. launch.json thêm cấu hình server cục bộ.
- 16ac (Quản lý tự làm; typecheck/554 test/build/build:server/net-sim PASS, xem màn chọn): đổi tên nhân vật Thiết Thương → Thương Khách ở mọi chữ hiển thị, chú thích, test (mã nội bộ thietThuong giữ nguyên để không vỡ online/lưu); mô tả F1 bỏ "5 đường kích… hit thứ 6", ghi đúng một đòn 280 tầm 4m sau 1,5s. Các dòng tiến độ cũ phía trên giữ tên cũ.
- 16ad (Antigravity pro, Quản lý kiểm + chụp phòng/sảnh thật + sửa HP danh sách; typecheck/557 test/build/build:server/net-sim PASS): phòng online có hình toàn thân nhân vật đang chọn ở cánh phải (chụp bằng renderer chính, cache theo nhân vật/màu); sảnh: form mở thì nút lớn là "Tạo phòng" + nút Hủy, bỏ nút nhỏ, Enter tạo; ẩn chọn bộ thông số (Cài đặt + phòng), mọi nơi dùng bộ Mới, server phòng mặc định v2 và bỏ qua lệnh đổi; sim vẫn giữ v1 trong code; danh sách nhân vật hiện HP bộ Mới.
- 16ae (Antigravity pro, Quản lý kiểm + vào trận TLC thật bằng Chrome headless; typecheck/563 test/build/build:server/net-sim PASS): phòng chờ online tải trước nền GLB/clip/LOD nhân vật trong phòng (TLC thêm phái tự điền + boss) và texture/hình học map theo chế độ; đo TLC lần đầu ~11,5s → ~8,4s (phần tải model 3s → 0,4s; dựng cảnh ~3,6s chưa giảm). Server: TLC mở trận ngay khi có 1 người tải xong (không ai xong thì tối đa 8s), Lôi đài vẫn chờ đủ người nhưng tối đa 8s (trước 20s); người tải muộn nhận snapshot ngay để vào đúng tick.
- 16z (Quản lý tự làm; typecheck/543 test/build PASS, xem khung hình trên nền đen + trong trận): hiệu ứng Thiết Thương F1 Phong Lôi dựng lại theo dữ liệu `ani skill/f1thietthuong` (mo_ta.md + 2 bảng khung hình): giáo lửa cam + cầu xanh tím có tia sao rơi quanh vòng bán kính ~1m (rơi tiếp tới sau đòn trúng), vòng vàng mảnh 3 lớp nở ra ~2,25m, đĩa đỏ toả tia ~3,6m, khói be cộng sáng thành khối trắng phẳng lúc đòn trúng, thành vòng xám trắng thấp, 3 hố lửa đỏ hồng phụt tia tắt dần từng hố. Pha 0–0,35s mẫu giãn theo commit→trúng, phần sau chạy đúng tốc độ. Sửa lỗi vệt NaN ở mép quad (pow(1-v) khi v>1).
- 16af (lõi sim Tam Lộ Tranh Hùng 5v5, 3 đường — chưa render/AI/HUD/đồ): thêm `SimMatchMode = 'tamLo'` (`createConfig`/`createTamLoWorld` 5v5, sân ±80m không nhân HP TLC, bình 0, countdown 3s, 34 bụi tròn đối xứng tâm, 14 công trình id 200..213 bất tử chuỗi ngoài→trong→Tổng đàn), bản đồ (`src/sim/tamLo/mapConfig.ts`), bảng số liệu dẫn xuất từ `heroAvgDps ≈ 137,54/s` thực & `avgMaxHp = 950` (`src/sim/tamLo/balance.ts`: tháp 114, cận 150/24, xa 100/19, xe 480/36, ngoài 6200, trong 8060, Tổng đàn 12400), lính đợt 0:20 thực mỗi 25s (xe từ đợt 7), ưu tiên tháp/lính + cộng dồn +25%/phát tới +100%, áp lực từ 8:00 thực (+12% lính, +15% công trình/phút), hồi sinh 5–15s ở suối (±74,±74 hồi 10%/s, đốt 25%/s) + lệnh `recall` 6s thực, đánh công trình chỉ sát thương gốc, snapshot/hash/wire (`src/net/protocol.ts`), và test `tamLo16af.test.ts`.
- 16ag (Antigravity): Tam Lộ Tranh Hùng — `tools/optimize-tamlo.mjs` xuất 5 GLB thật `public/models/tl-*.glb` (tổng 1,38 MB; lính cận/xa gắn đủ 33 xương, xe công thành hoạt ảnh thủ tục); map 160×160m 3 đường/34 cụm vật cản instanced (`src/render/arena/tamLoArena.ts`), 14 công trình/khiên bất tử/sụp đổ/đạn & tia ngắm tháp/70+ lính culling+shared material (`src/render/arena/tamLoEntities.ts`), camera clamp 160m, phím B `recall`, chuột phải nhắm & con trỏ cấm công trình bất tử, HUD + minimap 180px góc phải trên + kết quả `tamLo`, và luồng vào trận offline 5v5 dùng tạm AI TLC (`src/game/match.ts`, `src/game/aiTlc.ts`).
- 16ah (Antigravity): Tam Lộ Tranh Hùng — tầm nhìn sim tất định (`src/sim/tamLo/vision.ts`: nhân vật 16m, lính 10m, tháp 14m, Tổng đàn/suối 20m; tính mỗi 15 tick; lộ 1,5s thực khi gây sát thương lên tướng/công trình địch và khi bị tháp nhắm; chặn nhắm/dừng đuổi mục tiêu khuất tầm nhìn), 18 bụi cỏ đối xứng tâm (`TAM_LO_BUSHES`, ẩn nếu không cùng bụi, instanced đung đưa ~1,2m & mờ 50% + nhân vật mờ khi đứng trong bụi), sương mù 2D 128×128 (`src/render/arena/tamLoFog.ts`) tối/giảm bão hoà vùng ngoài tầm nhìn & trên `TamLoMinimap.ts`, ẩn đơn vị/nametag/aura/chỉ báo địch ngoài tầm (giữ đạn đang bay & công trình địch phủ tối), khoá góc camera 50°–65° (mặc định 56°), khoá yaw (đội 0 `-π/2` nhìn góc trên phải, đội 1 `+π/2`), zoom 12–24m (mặc định 20m), phím `Space` về nhân vật, sửa khiên tháp sang viền fresnel + vòng chân giữ rõ màu gỗ và làm sáng vải xanh than của lính (`src/render/character/model.ts`).
- 16ai: AI máy Tam Lộ biết chơi theo đường (`src/game/aiTamLo.ts`, nối vào `ai.ts` cho mode `tamLo`; cấu hình `TAM_LO_DIFFICULTY_CONFIG` trong `aiConfig.ts`): chia đường tất định theo nhân vật (Trên 1/Giữa 1/Dưới 2/du kích, người chơi chiếm suất theo vị trí), đứng sau lính đầu ~3m, không vượt tháp ngoài khi không có lính, ăn lính sắp chết (HP ≤ đòn thường v2), không bước vào tầm tháp địch trừ khi tháp nhắm lính ta và ≥2 lính đỡ, đẩy tháp khi sạch tướng địch 14m, về giữ trụ (40m), rút theo ngưỡng HP + `recall` khi không thấy địch 12m, bụi cỏ (Khó+ rút qua bụi, Siêu khó phục kích), chỉ dùng địch `isActorVisibleToTeam` + nhớ vị trí ≤6s; test kịch bản `tamLoAi16ai.test.ts` + smoke 3 phút `tamLoAi16ai.smoke.test.ts` (AI ~0,18ms/tick TB, 6ms max cho 10 bot).
- 16aj: Tam Lộ chỉnh cân bằng/hiển thị — HP lính x3 (cận 450, xa 300, xe 1440) & sát thương lính x0,4 (10/8/14; hệ số công trình giữ 1,85/4,0); lính ưu tiên lính địch trong tầm > công trình > tướng gần nhất, bỏ luật "gọi trợ giúp"; HP tháp ngoài 10000, trong 13000, Tổng đàn 20000; tháp không xoay mô hình, đạn bắn từ tinh thể đỉnh; vòng tầm bắn tháp (11,5m + thân) mờ theo màu đội, ẩn khi tháp sập; hiệu ứng Hồi thành (B): vòng sáng dưới chân + cột sáng + hạt bay lên mờ dần vào, mất ngay khi huỷ, loé khi dịch chuyển xong; camera Tam Lộ xoay yaw tự do, góc 25°–75°, zoom 12–30m (mặc định 22m).
- 16ak: Tam Lộ cấp độ 1–18 + bảng hạ gục + xác nhân vật nằm lại — `src/sim/tamLo/levels.ts`: XP tích lũy lên cấp n = round(125·(n−1)^1,5) (cấp 2/6/11/14/18 = 125/1398/3953/5859/8762; theo tính toán đi đường một mình ~cấp 6 lúc 3:00, 11 lúc 7:00, 14 lúc 10:00, cặp chia đôi chậm 1–5 cấp; cấp 18 cần thêm nhiều mạng hạ); nguồn XP: lính cận 60/xa 35/xe 100 chia đều tướng địch sống trong 14m, hạ tướng 120+25×cấp nạn nhân chia người hạ (×1,3) + hỗ trợ (đánh trúng trong 10s, ≤20m), phá tháp 150 mỗi tướng phe phá trong 25m (Tổng đàn không); chỉ số +6% máu gốc/cấp (lên cấp hồi đúng phần tăng), +5% sát thương/cấp (không áp lên công trình), −1,5% sát thương nhận/cấp (sau mọi giảm khác, không áp tháp bắn/suối); tháp bắn tướng = 12% maxHP × (1 − 0,15·(cấp−1)/17) trước cộng dồn nhiệt, lính vẫn 114; state `level/xp` + `assistLog` vào default/clone/hash/wire, sự kiện `levelUp` và `death.assists`. UI: ô cấp + thanh XP ở thanh nhân vật, ô cấp trên nametag, cột sáng vàng + vòng dưới chân khi lên cấp (chữ "Lên cấp N" chỉ cho mình), cột Cấp ở bảng điểm/kết quả; bảng hạ gục có chân dung người hạ → nạn nhân, +N hỗ trợ, Tháp canh/Lính, dòng phá tháp, giữ 6s rồi mờ, tối đa 5 dòng (`src/ui/tamLoKillFeed.ts`); thông báo lớn Khai Huyết/Song–Ngũ Sát/Hăng Máu/Không Ai Cản Nổi/Huyền Thoại Giang Hồ/Chặn Đứng Chuỗi Hạ/tháp phe ta–địch. Sửa lỗi nhân vật khác "biến mất" khi chết: mờ dần sau 3,4s của Lôi đài/TLC ngắn hơn hồi sinh 5–15s và kẻ địch chết bị mặt nạ sương mù xóa ngay → xác nằm tại chỗ tới khi hồi sinh (mờ 0,6 sau 1,5s), địch chết ngoài tầm nhìn thì ẩn; thử `__tamLoDebug.killFighter(id)` (debug).
- 16al: Luật chia thưởng (người dùng chốt 2026-12-15): chỉ đòn kết liễu của TƯỚNG mới có thưởng. Tiền (phase 2) 100% cho người kết liễu (lính/tháp/tướng...). Kinh nghiệm: người kết liễu 80%, 20% còn lại chia đều cho tướng cùng phe trong 10m quanh mục tiêu (gồm cả người kết liễu; đi một mình = 100%). Bị lính/tháp/suối kết liễu: không ai được tiền hay kinh nghiệm. Hỗ trợ chỉ hiện ở bảng hạ gục. Phá tháp: quỹ 200 KN theo cùng luật.
- 16am: Tam Lộ ngân lượng + cửa hàng + 14 trang bị + Bình Kim Sang. Sim: gold (khởi đầu 500, +3/s từ 0:20, last-hit hero nhận: lính 20/15/45, tướng 300 + chuỗi + Khai Huyết 100, tháp 300), lệnh buy/sell/useItem (suối r=8 hoặc đã gục, bán 60%, ghép công thức), hiệu ứng trang bị trong combat.ts/itemsStep.ts, inv trong clone/hash/wire. UI: TamLoShop (thanh ô đồ cạnh thanh chiêu, phím P cửa hàng, T trang bị chủ động, H bình), popup +vàng, bảng điểm hiển thị đồ + vàng. AI: danh sách mua theo phái, recall mua đồ, uống bình HP<45%, Kim Chung Tráo HP<25%. Test: tamLoItems16am (32) + tamLoAi16am.smoke.
- 16an: Tam Lộ phản hồi. Bụi: người mình/đồng đội trong bụi mờ 0.45, bụi chỉ mờ 0.35 (hằng TAM_LO_BUSH_FADE_OPACITY, không còn biến mất do frustum-cull instance rỗng). Lính đi bộ: nguyên nhân = render đọc vị trí sim theo tick nên khung không có tick mới bị coi đứng (run<->idle mỗi ~4 khung, nghiêng thân 37° <-> 2.5°), clip chạy nghiêng thân 36°/60°, facing giật theo tick; sửa bằng làm mượt pose + trễ 0.22s + kéo thân thẳng (render-only). Minimap: lỗi do bản đồ north-up cố định trong khi camera mặc định xoay -90°/+90° theo phe; nay xoay theo phe (nhà mình luôn dưới-trái), click/kéo cùng phép biến đổi, chuyển xuống góc phải dưới. HUD: khung điểm góc phải trên, 2x5 ô tướng (chân dung+cấp+HP, chết xám + giây hồi sinh, địch ngoài tầm nhìn mờ + HP cuối thấy), kill feed bên dưới, khung mục tiêu giữa trên. Hồi sinh = 5s + 1.4s x (cấp - 1) thật (cấp 18 = 28.8s; công thức cũ theo phút trận, không có phần áp lực 8:00 nên không giữ). Chết: canvas 3D xám + số giây lớn giữa màn hình. Bỏ chữ nổi khi mua/bán đồ. Nhà lính: 3/phe (mỗi đường 1), dùng model Tổng đàn x0.5 (bán kính 1.5), HP 15000, không bắn, đứng trên tim đường cách trụ trong 7.5m (trong tầm trụ), chỉ đánh được khi trụ trong cùng đường đã đổ, last-hit 250 vàng + 150 XP; phá nhà lính phe A đường L thì mọi đợt sau phe B đường L có thêm 2 lính cận lớn (HP x4 = 1800, dmg x2.2 = 22, thưởng 40 vàng / 90 XP, model lính cận x1.3), thông báo + kill feed + icon minimap; AI coi nhà lính là mục tiêu sau trụ trong. Test: tamLo16an (sim + game).
- 16ar: AI Tam Lộ Khó/Siêu khó macro theo đội & đi bộ về suối khi gần (`src/game/aiConfig.ts`, `src/game/aiTamLo.ts`): planner tất định dùng chung theo phe (`evaluateTamLoTeamPlan`: `SPLIT` / `DEFEND_LANE` / `PUSH_TOWER` / `GROUP_8MIN`, `COUNTER_ENGAGE` phản công ngay khi thắng thủ với ≥60% HP đội, lấp đường bỏ trống có đợt lính địch sát tháp ngoài >20s khi không PUSH, cập nhật ~48 tick & giữ ≥8s trừ biến lớn, chỉ đọc thông tin phe nhìn thấy); đi bộ về mép suối khi thời gian đi bộ ≤ 6s + 1s thay vì kênh B (kể cả khi mua đồ và khi B bị ngắt), bot <30% HP vẫn ưu tiên an toàn cá nhân. Test kịch bản `tamLoAi16ar.test.ts`.
- 16as: Tam Lo VFX khong con roi ve (0,0) khi muc tieu bien mat (resolveActorPos, vi tri cuoi cua muc tieu Phong Loi), pool VFX an truoc khi start; ao choang linh Do do tham (shader hue-mask). Thanh: Antigravity flash. Qua typecheck, vitest 722, build, build:server, net-sim.
- 17b: Tam Lộ dựng địa hình theo lưới `TAM_LO_GRID` 320×320 + ảnh `public/tamlo/map-art.webp` (`tamLoTerrainData.ts`, `tamLoTextures.ts`, `tamLoArena.ts`: mask `1280×1280` upsample 4× Gaussian blur ~0,6m + shader `smoothstep(0.35, 0.65)` + macro 42% + 5 slot `/tamlo/tex/*.webp` + viền bờ cát/bọt nước ~0,3m, nước nông class 5 +0,05m gợn sóng, 5590 instance thông/tán tròn lá đỏ-cam ~25%/cụm đá góc cạnh xám 2–4 tầng 0,6–1,8m & vách núi viền xám/tường căn cứ gạch đá xám ~1,4m gờ đỉnh rộng ≥14% & cột vuông mỗi ~4m/bụi cỏ lau+trúc mờ 0,35/10 bếp lửa trại/2 vòng đá hang boss ~5m, bỏ `TAM_LO_OBSTACLES` & sân tròn shader cũ), `TamLoMinimap.ts` dùng `map-art.webp` xoay theo `minimapViewAxes`; 1600×900 10 tướng đạt 60.12 fps (0 lỗi console), typecheck / 80 file (741 test) / build PASS.
- 17a (Antigravity): Tam Lộ va chạm lưới địa hình (`0.4m` tâm+4 hướng, đi bộ trượt X rồi Z, dash dò `0.25m` dừng trước vách) + tìm đường A* thuần/tất định (`src/sim/tamLo/nav.ts`: lưới thô 1m, 8 hướng không cắt góc, ALT heuristic 13 mốc, làm mượt `0.48m` & cache `(start,goal) <= 256` ngoài world state), gắn vào tướng/lính/AI (`src/sim/entity.ts`, `combat.ts`, `tamLoStep.ts`, `src/game/aiTamLo.ts`, `ai.ts`, `aiTeam.ts`), `TAM_LO_OBSTACLES = []`, `TAM_LO_BUSHES` dựng từ `TAM_LO_ART_BUSHES`, cập nhật test cũ + test `tamLoNav17a` (perf 10 tướng + 3 lane lính = `1.328ms/step` đơn / `1.888ms/step` `--maxWorkers=3`); typecheck / vitest 80 file (741 test) / build / build:server / net-sim PASS.
