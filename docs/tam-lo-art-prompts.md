# Tam Lộ Tranh Hùng — prompt tạo texture và mô hình map

## Định hướng mỹ thuật: "Sơn cốc giang hồ, chiều cuối thu"
- Hai tổng đàn trên hai cao nguyên đá ở góc, tường thành bao quanh, 3 cổng ra 3 đường. Rừng thấp hơn đường, vách đồi đá rêu ngăn cách. Một con suối cạn chảy chéo qua giữa map, cắt ngang đường giữa.
- Chất liệu chung: đá granite xám phong hoá, gỗ nâu sẫm lâu năm, ngói gốm xám đen, phụ kiện đồng, rêu xanh ở chân. Màu phe chỉ ở cờ/đèn (game tô).
- Ánh sáng nắng chiều vàng ấm, bóng xanh mát. Cây: thông xanh, tre, phong đỏ.
- Phong cách bán tả thực, chi tiết, khớp nhân vật và tháp hiện có.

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
Art direction (keep identical across the whole set): semi-realistic ornate Chinese wuxia game art; materials are weathered grey granite, dark aged brown wood, dark charcoal-grey ceramic roof tiles, bronze fittings, light green moss at the base. Any flags/cloth/lantern glass in plain white/light grey (team color, tinted in game). Original design, not copied from any existing game.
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
