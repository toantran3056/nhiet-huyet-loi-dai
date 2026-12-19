# Tam Lộ Tranh Hùng — prompt tạo texture và mô hình map

## Định hướng mỹ thuật: "Sơn cốc giang hồ, chiều cuối thu"
- Hai tổng đàn trên hai cao nguyên đá ở góc, tường thành bao quanh, 3 cổng ra 3 đường. Rừng thấp hơn đường, vách đồi đá rêu ngăn cách. Một con suối cạn chảy chéo qua giữa map, cắt ngang đường giữa.
- Chất liệu chung: đá granite xám phong hoá, gỗ nâu sẫm lâu năm, ngói gốm xám đen, phụ kiện đồng, rêu xanh ở chân. Màu phe chỉ ở cờ/đèn (game tô).
- Ánh sáng nắng chiều vàng ấm, bóng xanh mát. Cây: thông xanh, tre, phong đỏ.
- Phong cách bán tả thực, chi tiết, khớp nhân vật và tháp hiện có.

## 0. Trạng thái file 3D (cập nhật sau 24a–24b)

**Đang dùng trong game** (`public/models/`):
| File | Nguồn | Ghi chú |
|---|---|---|
| `tl-thap.glb`, `tl-tong-dan.glb` | đã có | trụ, tổng đàn |
| `tl-linh-can.glb`, `tl-linh-xa.glb`, `tl-xe-cong-thanh.glb` | đã có | lính 3 loại |
| `tl-quai-coc.glb` | `models-src/coc.glb` | Cóc (A) |
| `tl-quai-son-tac.glb` | `st.glb` | Sơn tặc (B), clip Đao |
| `tl-quai-huyet-lang.glb` | `hl.glb` | Huyết lang (C) |
| `tl-quai-xich-ung.glb` | `db.glb` | Xích tinh ưng (D), clip Quyền |
| `tl-quai-thuc-nhan-hoa.glb` | `tnh.glb` | Thực nhân hoa (E) |
| `tl-quai-bac-hai.glb` | `bhcc.glb` | Bắc Hải cung chủ (G), clip Kiếm |
| `tl-quai-viking.glb` | `viking.glb` | Viking (H), clip Đao |
| `tl-quai-da-mieu.glb` | `dm.glb` | Dã miêu (I) |

**Đang tạm mượn / dựng bằng code** (nên có file riêng, prompt ở mục D):
- Dị nhân (F) lớn và nhỏ: mượn `boss-to.glb` / `boss-nho.glb` của chế độ khác.
- Mắt canh (ward): khối hình dựng bằng code.
- Cây trên map: dựng bằng code, trông thô — prompt ở mục E.

**Không còn cần:** mục A (texture mặt đất) và mục B (tường, cây, đá, đèn…). Map hiện dùng ảnh nền vẽ sẵn + cây/đá/bụi dựng bằng code, nên các file `tl-tex-*`, `tl-sprite-*`, `tl-tuong`… `tl-dinh-dong` không phải làm nữa. Giữ lại hai mục này để tham khảo nếu sau này muốn thay cảnh.

## A. Texture mặt đất (AI ảnh 2D)

Đoạn chung:
```
Seamless tileable texture, perfectly repeating on all four edges, viewed straight top-down (orthographic, no perspective, no horizon). Even flat diffuse lighting, no cast shadows, no highlights, no vignette, no text, no objects that stand out as unique landmarks. Natural, realistic but slightly painterly game texture, consistent warm late-autumn palette, high detail, square image.
```

| # | File | Prompt riêng |
|---|---|---|
| 1 | `tl-tex-co.png` | `Subject: lush short meadow grass seen from above, dense blades in mixed greens with a slight golden-autumn tint, a few tiny clover leaves and very sparse small white wildflowers, small patches of darker soil.` |
| 2 | `tl-tex-rung.png` | `Subject: forest floor seen from above: dark rich soil, soft green moss patches, scattered fallen pine needles and a few red-orange maple leaves, small twigs and tiny roots. Darker and cooler than a meadow.` |
| 3 | `tl-tex-duong.png` | `Subject: packed earth dirt road seen from above, warm ochre-brown compacted soil, small scattered pebbles, faint footprints and very subtle wheel ruts, a few dry grass tufts. No straight lines across the tile.` |
| 4 | `tl-tex-da-lat.png` | `Subject: ancient Chinese courtyard paving of irregular rectangular grey granite flagstones, weathered and slightly uneven, thin moss and grass in the gaps, a few chipped corners. Stones of varied size, no obvious repeating pattern.` |
| 5 | `tl-tex-vach-da.png` | `Subject: natural layered granite rock face texture, grey with warm brown streaks, horizontal strata and cracks, small moss patches in crevices. Neutral enough to wrap onto steep cliffs and slopes.` |
| 6 | `tl-tex-soi-suoi.png` | `Subject: shallow riverbed seen from above: rounded smooth pebbles of grey, beige and brown, wet sand between them, a few dark wet stones. Slightly darker and cooler tone, as if under clear shallow water.` |
| 7 | `tl-tex-bo-suoi.png` | `Subject: riverbank transition: mix of damp sand, small gravel and sparse short grass tufts, a few pebbles, earthy beige-grey tones.` |

Ảnh phụ lá/cỏ (nền đen tuyền), thay [..] bằng A/B/C → `tl-sprite-co.png`, `tl-sprite-thong.png`, `tl-sprite-phong.png`:
```
Sprite sheet on a pure solid black background (#000000), no shadows, no gradient: 6 separate clusters of [A: tall wild grass blades, green with golden tips] [B: pine needle clusters] [C: red-orange maple leaf clusters], each cluster isolated with clear space around it, front view, crisp edges, game foliage sprites.
```

## B. Mô hình (ảnh 3 mặt → Hunyuan3D → .glb)

Đoạn chung:
```
Orthographic 3-view turnaround sheet of ONE object, for 3D model reconstruction. Three views side by side on a single image, left to right: FRONT view, exact SIDE view (90° left profile), BACK view. Same scale, same height, aligned on the same ground line, evenly spaced, not overlapping. Pure flat white background, even soft studio lighting, no cast shadows, no ground plane, no perspective distortion. No text, no labels, no watermark, no extra objects. Consistent design in all views.
Art direction (keep identical across the whole set): semi-realistic ornate Chinese wuxia game art; materials are weathered grey granite, dark aged brown wood, dark charcoal-grey ceramic roof tiles, bronze fittings, light green moss at the base. Any flags/cloth/lantern glass in plain white/light grey (team color, tinted in game).
```

| # | File | Prompt riêng |
|---|---|---|
| 1 | `tl-tuong.glb` | `Subject: one straight modular fortress wall segment. Proportions: 8 long, 4 tall, 2 thick. Granite block wall with crenellated walkway top (merlons), dark tile coping, a small wooden drainage spout, moss at the base. Both short ends are flat cut faces so segments can join seamlessly. For this object FRONT shows the long face.` |
| 2 | `tl-thap-goc.glb` | `Subject: a square corner bastion tower for the same fortress wall. Footprint 5 by 5, height 7. Granite base matching a 4-tall wall, a small wooden watch pavilion on top with upturned-eave tiled roof, one white banner pole. Wall joins on two adjacent sides at 4 height.` |
| 3 | `tl-cong.glb` | `Subject: a grand fortress gate for the same wall. 12 wide, 8 tall, 3 deep. Open archway 5 wide and 5 tall in the middle (no doors, passage fully open), granite gatehouse with a two-tier tiled roof, bronze studded beam above the arch, two white banners. Left and right ends are flat faces at 4 height to join the wall.` |
| 4 | `tl-bac-the.glb` | `Subject: a wide granite stair ramp leading up a 1.5-high plateau edge. 8 wide, 6 deep, rising 1.5. Broad shallow steps, carved stone balustrades on both sides ending in small lion-head posts, moss in the joints.` |
| 5 | `tl-cay-thong.glb` | `Subject: an old Chinese mountain pine tree, 9 tall, gnarled twisting trunk, layered flat horizontal foliage pads (classic ink-painting pine silhouette), deep green needles, a few exposed roots. Foliage pads clearly separated with gaps.` |
| 6 | `tl-cay-tre.glb` | `Subject: a dense clump of about 9 bamboo stalks, 7 tall, base 2.5 wide, green-yellow segmented culms leaning slightly outward, light leaves near the top, a few dry leaves at the base.` |
| 7 | `tl-cay-phong.glb` | `Subject: a medium autumn maple tree, 7 tall, sturdy dark trunk with a wide rounded crown of red-orange leaves made of distinct leaf clusters, a few gaps showing branches.` |
| 8 | `tl-da-nho.glb` | `Subject: a small natural granite rock, 0.8 wide, 0.5 tall, rounded weathered edges, light moss on top.` |
| 9 | `tl-da-vua.glb` | `Subject: a medium natural granite boulder, 2 wide, 1.5 tall, angular cracks, layered strata, moss on top, a small fern at its base.` |
| 10 | `tl-da-lon.glb` | `Subject: a large flat-topped rock outcrop / cliff chunk, 5 wide, 3 tall, 3 deep, steep layered granite faces, grass and moss on the flat top. Used to build cliffs, sides must look good from every angle.` |
| 11 | `tl-den-da.glb` | `Subject: a traditional stone lantern, 1.6 tall, carved granite with a small roof cap, white paper/glass window in the light chamber.` |
| 12 | `tl-cot-co.glb` | `Subject: a tall flagpole with a long vertical white banner, 5 tall, carved stone base, bronze finial on top, banner gently waving.` |
| 13 | `tl-dinh-dong.glb` | `Subject: a large bronze incense cauldron (three-legged ding), 1.5 tall, green-bronze patina, carved patterns, two handles, a little smoke-stained rim.` |

Mức trong game (Quản lý tự giảm): tường/cổng 6–10k tam giác, cây 3–5k, đá 0,5–2k, trang trí 1–2k. Tổng đồ hoạ map thêm < ~4MB, giữ 60 FPS máy tầm trung.

## C. Quy trình làm map
1. Bản đồ bố cục 2D (cao nguyên, vách, suối, rừng, bụi cỏ, lối đi) → người dùng duyệt một lần.
2. Theo lớp: nền texture trộn → địa hình độ cao/vách → vật thể lớn → chi tiết nhỏ → ánh sáng/sương; mỗi lớp có ảnh kiểm.
3. Biến thể xoay/co/đổi sắc, cây thành cụm dày giữa thưa ngoài, rêu theo hướng sáng.
4. Kiểm từ góc camera thật trong trận.

## D. Mô hình còn thiếu (ảnh 3 mặt → Hunyuan3D → .glb, đặt vào `docs/models-src/`)

Dùng lại "Đoạn chung" của mục B, **nhưng với nhân vật/quái** thay câu "Art direction…" bằng:
```
Art direction: semi-realistic stylized Chinese wuxia game character, matching chibi-leaning proportions of the existing heroes (slightly large head and hands). Character stands in a relaxed A-pose (arms 30–40° away from the body, legs slightly apart, fingers straight) so it can be auto-rigged. No weapon in the hands unless stated, no cape touching the ground, no loose hair covering the face.
```

| # | File nguồn | Dùng cho | Prompt riêng |
|---|---|---|---|
| 1 | `dn.glb` | Dị nhân lớn (F), cao ~2,2m, 1200 HP, khi chết tách 5 con nhỏ | `Subject: a hulking wild mountain hermit-beastman, 2.2 tall, broad hunched shoulders, long ape-like arms reaching the knees, bare muscular grey-green skin with pale stone-like patches and cracks, tattered dark hemp loincloth and rope belt with bone charms, wild white mane, small glowing amber eyes, bare clawed feet. Looks like it could crumble into several smaller creatures.` |
| 2 | `dn-nho.glb` | Dị nhân nhỏ (F), cao ~1,3m, 250 HP | `Subject: a small agile imp version of the same beastman, 1.3 tall, same grey-green cracked stone-patch skin and white mane, thinner limbs, oversized clawed hands, tiny hemp loincloth, mischievous crouching stance (still A-pose arms).` |
| 3 | `mat-canh.glb` | Mắt canh (ward), cao ~0,9m, cắm xuống đất | `Subject: a small wooden spirit-watch totem staked into the ground, 0.9 tall, 0.35 wide: a carved dark wooden post with a pointed bottom spike, a bronze ring band, and on top one large carved open eye with a pale jade iris inside a round bronze frame, two short white paper talisman strips hanging from the sides. Static object, no character.` |

Quản lý tự xử lý sau khi có file: giảm tam giác (quái 10–15k, mắt canh ≤ 2k), gắn khung xương 33 xương cho Dị nhân (mượn clip Quyền Sư), đổi tên thành `tl-quai-di-nhan.glb`, `tl-quai-di-nhan-nho.glb`, `tl-mat-canh.glb` trong `public/models/`. Không commit file nguồn trong `docs/models-src/`.

## E. Cây (thay cây dựng bằng code — ảnh 3 mặt → Hunyuan3D → .glb, đặt vào `docs/models-src/`)

Cây hiện dựng bằng code (khối nón xanh, tán tròn đỏ/cam) trông thô cứng. Cần 6 loại dưới đây. Cây được lặp lại hàng trăm lần trên map nên
mỗi cây phải **đơn giản, ít chi tiết nhỏ lẻ**, tán thành từng mảng khối rõ ràng (nhìn từ trên cao xuống vẫn đẹp), không dây leo/lá rời lơ lửng.

Dùng "Đoạn chung" của mục B, thay câu "Art direction…" bằng:
```
Art direction: stylized hand-painted low-poly game tree in a Chinese wuxia mountain valley, late autumn. Clean chunky shapes, foliage grouped into a few large soft clumps with painted color variation (no individual leaves, no thin floating parts), simple sturdy trunk and 2–4 main branches, flat painterly colors with gentle light-to-dark gradient from top to bottom. The tree must read clearly from a high top-down 45° game camera. Single tree only, standing upright on a flat ground point, no grass base, no rocks, no pot.
```

| # | File nguồn | Dùng cho | Prompt riêng |
|---|---|---|---|
| 1 | `cay-thong.glb` | Thông núi cao — cây chính trong rừng, mép map | `Subject: a tall Chinese mountain pine, 9 tall, slightly leaning trunk with reddish-brown flaky bark, 4–5 flat layered foliage pads stacked up the trunk like an ink-painting pine, deep blue-green needles in soft clumps, crown narrower at the top.` |
| 2 | `cay-thong-non.glb` | Thông non thấp — xen kẽ cho rừng đỡ đều | `Subject: a young conical fir/pine, 5 tall, dense rounded tiers of dark green foliage forming a soft cone, short straight brown trunk visible only at the base.` |
| 3 | `cay-phong-do.glb` | Phong đỏ — điểm màu trong rừng | `Subject: an autumn Japanese maple tree, 6 tall, dark curved trunk splitting into 3 branches, wide umbrella crown made of 5–7 big soft clumps of crimson-red leaves, slightly darker red underneath.` |
| 4 | `cay-ngan-hanh.glb` | Ngân hạnh vàng cam — điểm màu ấm | `Subject: an autumn ginkgo tree, 7 tall, straight grey-brown trunk, rounded oval crown of large soft clumps of golden-yellow to orange leaves.` |
| 5 | `cay-lieu.glb` | Liễu rủ bờ suối — dọc sông giữa map | `Subject: a riverside weeping willow, 6 tall, thick gnarled short trunk, long drooping curtains of yellow-green foliage grouped into a few thick hanging masses that stop well above the ground.` |
| 6 | `cay-bui.glb` | Cây bụi thấp — mép bụi cỏ, chân vách đá | `Subject: a low round shrub, 1.4 tall, 2 wide, dense soft foliage clumps in olive green with a few orange-tinted leaves, no visible trunk.` |

Quản lý tự xử lý sau khi có file: giảm tam giác (mỗi cây ≤ 1 500, bụi ≤ 600), gộp vật liệu, xoay đứng thẳng, đặt gốc tại (0,0,0),
đổi tên thành `tl-cay-*.glb` trong `public/models/`, thay cây code bằng instancing các model này (giữ nguyên vị trí/va chạm/bụi ẩn nấp),
xem bằng mắt trước/sau. Không commit file nguồn trong `docs/models-src/`.
