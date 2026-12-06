# Chỉ dẫn cho AI: làm 1 skill mới (thao tác nhân vật + hiệu ứng) từ video mẫu

> Người dùng sẽ điền các ô `[...]` và gửi kèm video. Bạn (AI nhận việc) hãy XEM VIDEO KỸ trước khi viết code.

## 0. Yêu cầu của người dùng
- Nhân vật: Đao Khách
- Tên skill (tiếng Việt): `[...]` — phím mặc định: `[F2/F3/F4/F5]`
- Sát thương / tầm / hồi chiêu / có kẹp được không: `[... hoặc "tự đề xuất, cân bằng với các skill hiện có"]`
- Ghi chú thêm: `[...]`

## 1. Việc đầu tiên: phân tích video thành bảng thời gian
Trước khi code, viết ra (và đưa vào báo cáo) một bảng theo **nhịp sim 60/giây** (game đang chạy tốc độ 0.8, nhưng mọi con số trong code
vẫn tính theo nhịp gốc 60/giây):
| Pha | Nhịp bắt đầu–kết thúc | Thân người làm gì | Vũ khí làm gì | Hiệu ứng (màu, hình, to/nhỏ, bay đi đâu) | Âm thanh |
- Ghi rõ: nhịp **commit** (lúc chiêu chắc chắn ra, không huỷ được), từng nhịp **trúng đòn**, có lướt/di chuyển không và bao xa.
- Tổng thời lượng skill nên 0.7–2.0 giây; đòn trúng đầu tiên ≥ 15 nhịp sau khi bấm nếu skill kẹp được (cửa sổ kẹp = 22 nhịp trước hit đầu).

## 2. Dự án — đọc trước
Repo: `C:\Toan\Antigravity\HKGHpvp` (Vite + TypeScript + three.js 0.187 + postprocessing, vitest). Đọc `PLAN.md` (phần tiến độ cuối).
Kiến trúc tách 2 lớp, **không được trộn**:
- **Sim (luật trận, tất định)** `src/sim/**`: chạy 60 nhịp/giây, chạy cả trên server online (authoritative + rollback).
  - CẤM `Math.random`, `Date`, `performance`, three.js trong sim. Ngẫu nhiên dùng RNG của world (xem cách `variants` của `quyenLien`/`nhatKich` chọn clip).
  - Mọi thời gian là **số nguyên nhịp**.
- **Render (chỉ hình ảnh)** `src/render/**`, `src/game/presenter.ts`: đọc trạng thái sim + sự kiện (`SimEvent`), vẽ nhân vật/hiệu ứng. Không được thay đổi kết quả trận.

## 3. Các chỗ cần sửa để thêm skill
1. **Định nghĩa skill**: `src/sim/skills.ts` — thêm `SkillDef` (xem `types.ts`: `duration`, `commitTick`, `range`, `cooldown`, `mpCost`,
   `canKep`, `hits: [{tick, damage}]`, `variants?`, `effect?` (dash/poison), `visual?`) và đăng ký vào `SKILLS`.
   Hành vi mới không có sẵn (ví dụ đẩy lùi, làm chậm, đa mục tiêu) → thêm vào `src/sim/combat.ts` một cách tối giản + test.
2. **Gắn cho nhân vật**: `src/sim/characters.ts` — mảng `skills: [F1..F5]` của nhân vật đó (procs/passive nếu cần).
3. **Tên + mô tả**: `src/i18n/vi.ts` — `skill.<id>` (tên) và `skilldesc.<id>` (1 dòng ≤15 chữ, dùng cho tooltip thanh skill),
   `charinfo.*` nếu có phần giới thiệu nhân vật.
4. **Hoạt ảnh thân người** — chọn 1 trong 2 cách:
   - (a) **Clip Mixamo** (khuyên dùng khi video là động tác võ thật): người dùng tải FBX vào `docs/anims/newchar/<nhân vật>/`;
     khai báo trong `tools/retarget-char-specs.mjs` với `warp.knots = [[nhịpSim, giâyTrongFBX], ...]` để khớp khoảnh khắc chạm
     của động tác vào đúng nhịp trúng đòn; chạy `node tools/retarget-mixamo.mjs --char <dir>` → `public/anims/<charId>-<clip>.json`.
     Chỉ commit file JSON đã sinh; KHÔNG commit FBX; chỉ giữ lại các JSON của clip mới (revert các file bị sinh lại ngoài ý muốn).
   - (b) **Hoạt ảnh viết bằng code** (keyframe) trong `src/render/character/anims.ts` như `phongLoi`.
   Sau đó: thêm tên clip vào `CharacterAnimName` + `ANIM_TICK_LENGTHS` (`anims.ts`), map clip trong
   `src/render/character/characterModels.ts` (`anims: [...]`) và `SKILL_ANIMS` / `skillToAnim` trong `src/game/presenter.ts`.
   Di chuyển cơ thể chỉ để nhìn (lướt ra sau lưng đối thủ, nhảy lên...) làm bằng offset hình ảnh như `kiemPhapDashOffset` (anims.ts),
   phải trả về đúng vị trí sim khi kết thúc hoặc bị huỷ.
5. **Hiệu ứng (VFX)**: `src/render/vfx/` (`vfxSystem.ts`, `skillFx.ts`, `swordFx.ts`, `fireballs.ts`, `spears.ts`, `afterimage.ts`,
   `bladeTrail.ts`, `shaders.ts`); kích hoạt trong `presenter.ts` theo sự kiện `castStart` / `commit` / `hit` (xem các nhánh
   `ev.skillId === '...'`). Quy tắc:
   - Hiệu ứng "cơ bản" (cho biết đòn trúng, hướng đánh) luôn bật; hiệu ứng "phụ" cầu kỳ (bóng mờ, vết nứt, tia lấp lánh, cầu lửa lớn)
     phải kiểm `getSecondaryFxEnabled()` (`src/game/fxSettings.ts`) để người chơi tắt được.
   - Hiệu năng: 5v5 có thể 10 người cùng ra chiêu. Tái sử dụng geometry/material (pool), không tạo mới mỗi khung; giới hạn số hạt;
     dọn sạch khi hết hiệu ứng và khi `dispose`. Bóng mờ dùng mức LOD thấp nhất (xem `afterimage.ts`). Hiệu ứng không đổ bóng.
   - Thời gian hiệu ứng dùng `dt` game-time mà presenter truyền vào (đã nhân tốc độ game) để khớp với hoạt ảnh.
6. **Âm thanh** (nếu có file): `public/audio/...` + manifest; dùng `audio.playSfx(...)` trong presenter như các skill khác.
7. **AI máy**: `src/game/ai.ts` — cho bot biết khi nào dùng skill (tầm, hồi chiêu); giữ đơn giản.

## 4. Cân bằng (tham khảo)
Thiết Thương F1 6 hit tổng 280; Kiếm khách F1 60/60/80; Cung thủ F1 100/100/150 tầm 11m; Ninja F1 160; Quyền sư F2 150→400 theo combo,
F3 250 (+tới 240% theo combo). Máu 800–1100. Skill mới không được vượt trội rõ rệt.

## 5. Kiểm chứng bắt buộc (chạy, dán kết quả rút gọn vào báo cáo)
- `npm run typecheck` exit 0; `npm test` toàn bộ pass — thêm test trong `src/sim/__tests__/` cho: thời lượng cast, nhịp và sát thương
  từng hit, tầm, hồi chiêu, (nếu có) kẹp/whiff.
- `npm run build` exit 0.
- Xem bằng mắt: dev server `npm run dev -- --port 5176 --strictPort`, trang xem hoạt ảnh
  `http://localhost:5176/?view=char&lineup=1&ids=<charId>&anim=<clip>&tick=<N>&yaw=0.6&dist=4` — chụp ≥6 mốc nhịp (đầu, commit,
  từng hit, cuối) và đối chiếu với các khung tương ứng trong video. Vũ khí phải nằm trong nắm tay, không xuyên sàn quá 5cm.
- Trong trận: `http://localhost:5176/?debug=1` (đối thủ người nộm) — ra skill vài lần, kiểm tra hiệu ứng, số sát thương, không lỗi console.
- Không làm hỏng các skill/nhân vật khác (chạy lại toàn bộ test).

## 6. Không được
- Không sửa luật/skill khác ngoài phạm vi; không đổi tốc độ game, cửa sổ kẹp chung, netcode.
- Không commit / push (người quản lý sẽ kiểm tra rồi đưa lên). Không đưa file gốc lớn (FBX, mesh thô) vào git.
- Lưu ý: thay đổi trong `src/sim/**` cần deploy lại server online — ghi rõ trong báo cáo nếu có.

## 7. Báo cáo cuối
Bảng thời gian (mục 1), danh sách file đã sửa, con số cân bằng, kết quả lệnh kiểm chứng, đường dẫn ảnh chụp, những điểm còn khác
video hoặc chưa chắc chắn.
