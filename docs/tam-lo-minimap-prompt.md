# Tam Lộ Tranh Hùng — prompt vẽ minimap / bản thiết kế bố cục map

Ảnh này dùng cho hai việc:
1. Làm nền minimap trong game.
2. Làm bản thiết kế để đặt texture mặt đất và các file .glb cảnh vật (cây, vách đá, cầu, bãi quái…) vào đúng chỗ.

Phong cách giữ theo `docs/tam-lo-art-prompts.md` ("Sơn cốc giang hồ, chiều cuối thu").

## 1. Ảnh tham chiếu bố cục (bắt buộc đính kèm cho AI)

| File | Dùng để |
|---|---|
| `docs/tam-lo-minimap-layout.png` | Đính kèm cho AI vẽ. Ảnh không có chữ, vị trí lấy đúng từ toạ độ trong game. |
| `docs/tam-lo-minimap-layout-chu-thich.png` | Cho người xem. Có đánh số; vòng nét đứt là vách rừng tạm hiện tại. |

Tạo lại hai ảnh khi map thay đổi:

```powershell
node --experimental-strip-types tools/tamlo-minimap-layout.mjs
```

**Quy ước của ảnh:**
- Ảnh 2048×2048 px, ứng với map 160×160 m, tức 12,8 px cho mỗi mét.
- Hướng nhìn theo phe Xanh: Tổng đàn Xanh ở góc dưới trái, Tổng đàn Đỏ ở góc trên phải. Khi chơi phe Đỏ, game xoay ảnh 180°.

**Chú thích ảnh:**

| Màu / hình | Ý nghĩa |
|---|---|
| Nâu vàng | Đường đi (3 đường, rộng 12 m): 2 đường viền quanh map, 1 đường chéo giữa |
| Xanh dương chéo | Suối cạn chạy chéo, vuông góc với đường giữa |
| Tròn xám nhạt trên suối | 3 chỗ lội qua suối: giữa map và 2 góc đường viền |
| Xanh lá đậm | Rừng: 4 khu tam giác giữa các đường |
| Xanh lá tươi | 18 bụi cỏ cao để ẩn nấp (giữ đúng chỗ) |
| Nâu xám viền | Vách núi bao quanh map, không đi được |
| Đá xám nhạt ở 2 góc | Cao nguyên Tổng đàn |
| Tròn mờ ở góc | Suối hồi sinh, cũng là chỗ mua đồ |
| Lục giác | Tổng đàn |
| Tròn | Tháp: T1 là tháp ngoài, T2 là tháp trong |
| Vuông | Nhà lính phụ |
| Tròn vàng | Bãi quái rừng (mới, chưa có trong game): Xanh A–D, Đỏ E–H; to là bãi vừa, nhỏ là bãi nhỏ |
| Tròn tím | Hang boss rừng (mới, chưa có trong game): X và Y, nằm ngay trên suối |

Vách rừng hiện tại chỉ là khối tạm. AI được tự thiết kế lại vách đồi và cụm cây trong rừng, miễn theo đúng các luật ở prompt dưới. Sau đó mình sẽ đo lại vách cứng từ ảnh để làm va chạm trong game.

## 2. Prompt chính — bản đồ minh hoạ địa hình

Dùng với công cụ tạo ảnh nhận được ảnh tham chiếu: đính `tam-lo-minimap-layout.png` vào rồi dán prompt dưới. Tỉ lệ 1:1, càng to càng tốt (2048 hoặc hơn).

```
Use the attached layout image as an exact structural guide. Paint a top-down (straight orthographic overhead, no perspective, no horizon) illustrated game map of a square valley battlefield, 160 x 160 metres, keeping EVERY element of the layout at exactly the same position, size and shape: roads, river, fords, base plateaus, bushes, jungle-camp clearings and boss pits. Do not move, add or remove roads. Square image, fills the whole frame edge to edge.

Setting: "mountain valley of the martial world, late autumn afternoon". Semi-realistic, richly detailed hand-painted style, natural and believable, consistent palette: warm golden afternoon light from the upper left, cool blue-green shadows, soft cast shadows only where objects are tall.

Paint these elements:
- Roads (the tan bands): packed ochre-brown earth roads 12 m wide with worn wheel ruts, small pebbles, grass creeping at the edges. Where a road meets a base, it becomes grey granite flagstone paving.
- Two base plateaus (bottom-left and top-right corners, light stone areas): raised granite courtyards with a low crenellated stone wall around each, three gate openings where the three roads leave the base, a large ornate main hall (Tổng đàn) at the hexagon, a circular spring fountain plaza with a small shrine at the soft circle in the corner (spawn and shop), stone lanterns, tiled pavilions. Do NOT paint team colours except tiny banners.
- Towers (small circles) and barracks (small squares): paint only a small round/square stone foundation platform at each spot (the game places the 3D buildings there), clearly readable, roads pass beside them.
- River (blue diagonal band, top-left to bottom-right): shallow clear stream about 9 m wide over rounded pebbles, sandy banks, a few rocks and reeds. Three crossings (pale circles): shallow stone fords with stepping stones; the centre one where the diagonal road crosses can have a low arched stone bridge. The river has soft rocky banks, never a hard straight edge.
- Jungle (dark green areas between roads): dense forest floor with pine, bamboo groves and red-orange maple trees. Design impassable mossy rock outcrops, small cliffs and hills plus thick tree clumps inside each jungle area so that they form natural winding forest paths 5 to 8 m wide (65 to 100 px) connecting the roads, the river and every camp clearing. Never block a road, the river, a ford, a bush or a camp/boss clearing. Each jungle triangle must have at least 3 entrances from roads and 2 from the river. Keep a clearly readable contrast between walkable ground (lighter, earthy) and impassable rock/tree mass (darker, textured, with shadow).
- Bushes (bright green blobs): patches of tall wild grass and reeds exactly the same size and shape as the blobs, a little lighter than the forest.
- Jungle camps (yellow circles): small round clearings of trampled earth and grass, larger ones (bigger yellow circles) with a ring of boulders, a few bones or a small campfire, so they read as monster dens.
- Boss pits (two purple circles on the river): wide round sunken arenas on the river, ringed by large ancient carved stones and old roots, the water pooled in the middle, clearly the most important landmark in each jungle.
- Map border (brown-grey frame): tall impassable granite mountain cliffs and dense dark pine forest, darker toward the edges, framing the battlefield.
- Small decorations off the roads only: fallen logs, a ruined stone shrine in each jungle, wildflower patches, red maple leaf litter.

The two halves of the map are 180-degree rotationally symmetric in gameplay layout; decorations may differ slightly but rocks, paths and clearings must mirror.
Strictly no text, no letters, no numbers, no icons, no UI, no characters, no creatures, no buildings taller than one storey except the two main halls, no watermark, no border frame drawn around the image.
```

## 3. Biến thể tối giản cho minimap (tuỳ chọn)

Nếu ảnh ở mục 2 quá chi tiết, nhỏ lại khó đọc, dùng ảnh mục 2 làm tham chiếu thứ hai và chạy thêm:

```
Redraw the attached map as a clean, readable game minimap in the same layout and positions: simplified painted shapes, strong value contrast, roads as clear warm tan bands, river as a clean blue band with lighter fords, jungle walkable paths as muted olive green, impassable rocks and tree masses as dark charcoal-green with a subtle outline, bushes as lighter yellow-green patches, camp clearings as small light earth circles, boss pits as larger circles with a stone ring, base plateaus as light grey stone. Top-down orthographic, no text, no icons, no characters, square image.
```

## 4. Mẹo khi AI vẽ lệch

- **Hỏng bố cục:** nếu đường, suối hoặc vị trí bị dời thì tăng mức bám ảnh tham chiếu (ControlNet hay structure strength khoảng 0,6–0,8). Nếu không chỉnh được, đổi sang công cụ khác.
- **Ảnh có chữ hoặc biểu tượng:** nhắc lại "no text, no icons" và tạo lại.
- **Sai lệch nhỏ** (vài px): không sao, mình sẽ căn lại.
- **Sai lệch lớn:** đường lệch quá khoảng 1 m (13 px), hoặc mất bụi cỏ hay bãi quái, thì cần tạo lại.

## 5. Sau khi có ảnh — các bước tiếp theo

1. **Bạn gửi ảnh:** đặt vào `docs/` (ví dụ `docs/tam-lo-minimap-art.png`).
2. **Mình lấy dữ liệu từ ảnh:**
   - đo vách đá và cụm cây không đi được thành khối va chạm, thay cho vách tạm hiện tại;
   - kiểm lại bụi cỏ, bãi quái, hang boss;
   - gắn ảnh làm nền minimap.
3. **Mình lập danh sách mô hình cần tạo**, theo đúng chỗ trên ảnh, gồm: cây thông, tre, phong; các khối vách đá cỡ nhỏ, vừa, lớn; cầu đá; bậc đá lội suối; vòng đá hang boss; bãi quái; tường và cổng thành; đền nhỏ; đèn đá… Đi kèm là prompt 3 mặt theo mẫu ở `docs/tam-lo-art-prompts.md` mục B.
4. **Bạn tạo các file .glb.** Mình đặt dần vào game theo ảnh, và chụp so sánh từ trên xuống với ảnh thiết kế.
5. **Bãi quái và boss rừng là tính năng mới.** Mình sẽ làm sau, khi bạn chốt luật: loại quái, máu, phần thưởng, thời gian hồi sinh.
