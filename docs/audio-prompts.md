# Danh sách âm thanh cần tạo, kèm prompt

## Cách dùng
1. Copy prompt tiếng Anh (cột **Prompt**) dán vào công cụ AI tạo âm thanh, ví dụ ElevenLabs Sound Effects hay Stable Audio. Các công cụ này hiểu tiếng Anh tốt hơn.
2. Đặt **Thời lượng** đúng như ghi, nếu công cụ cho chỉnh.
3. Tải về mp3, đổi tên **đúng mã**, bỏ vào thư mục:
   - Hiệu ứng: `public/audio/sfx/<mã>.mp3`
   - Nhạc: `public/audio/music/<mã>.mp3`
4. Nên tạo **2–4 biến thể** cho âm lặp nhiều (đánh, bước chân, vút…), đặt tên `<mã>_1.mp3`, `<mã>_2.mp3`, … Game sẽ chọn ngẫu nhiên để đỡ nhàm.
5. F5 trình duyệt là nghe được. Âm nào to hoặc nhỏ quá thì tạo file `public/audio/sfx/volumes.json`, ví dụ `{ "hit": 0.7, "footstep": 0.4 }` (1.0 = mặc định).
6. Âm nào chưa có file thì game im lặng ở chỗ đó. Riêng `kep_window` vẫn dùng tiếng "ting" tạm cho đến khi bạn bỏ file vào.

**Mẹo:** tiếng va chạm và vũ khí nên cắt sát đầu file (không có khoảng lặng ở đầu), nếu không sẽ bị trễ so với hình.

---

## 1. Chiến đấu

| Mã | Dùng khi | Thời lượng | Prompt |
|---|---|---|---|
| `whoosh_light` | vung đòn đánh thường | 0.3s | `Quick light whoosh of a long spear swung through the air, sharp and clean, no impact, close mic, game sound effect` |
| `whoosh_heavy` | mỗi cú quét/vung lớn của Phong Lôi | 0.5s | `Heavy powerful whoosh of a large polearm sweeping in a wide arc, deep air rush with a slight metallic ring, martial arts film style, no impact` |
| `dash` | bắt đầu mỗi cú lao vụt | 0.4s | `Explosive fast dash whoosh, a warrior bursting forward at blinding speed, sharp wind tear with a short airy tail, wuxia game sound effect` |
| `hit` | đòn trúng thường | 0.35s | `Solid spear strike hitting armored body, punchy meaty impact with short metallic clank, no blood, crisp, game hit sound effect` |
| `hit_crit` | đòn bạo kích | 0.6s | `Critical hit impact, very heavy spear strike on armor, loud metallic clang with a bright high ring and a deep thump, satisfying, game sound effect` |
| `kep_window` | **báo cửa sổ kẹp mở (rất quan trọng)** | 0.15s | `Very short bright crystal ting, single clean high bell ping, instant attack, no reverb tail, UI cue sound` |
| `kep` | kẹp thành công | 0.3s | `Short crisp tactile click with a tiny rising chime, satisfying success cue, clean, instant attack, game UI sound effect` |
| `whiff` | xịt (bấm sớm) | 0.35s | `Dull failed swing, soft hollow whoosh that fizzles out, low and muted, disappointing miss sound effect` |
| `kep_lost` | mất kho kẹp | 0.5s | `Soft descending glassy shimmer fading away, energy dissipating, gentle negative cue, game sound effect` |
| `kep_release` | **xả kẹp (cú to nhất)** | 1.5s | `Massive release of stored energy, huge deep boom with a thunder crack, followed by a resonant temple bell ring, epic wuxia ultimate attack impact` |
| `slam` | cú bổ trời giáng chạm đất | 1.0s | `Heavy polearm slamming into stone ground from above, ground-shaking deep thud, short rumbling thunder and cracking stone, debris, epic impact` |
| `jump` | bật nhảy lên cao | 0.4s | `Warrior leaping high into the air, quick upward whoosh with cloth flapping, light and agile, wuxia jump sound effect` |
| `land` | đáp đất | 0.4s | `Martial artist landing on snowy stone ground, firm boot thud with a soft crunch of snow, short, game sound effect` |
| `footstep` | mỗi bước chạy | 0.2s | `Single running footstep on snow-covered stone pavement, soft crunch with light boot impact, armor rattle very subtle, close mic` (tạo 4 biến thể) |
| `potion` | uống bình máu | 0.8s | `Drinking a small healing potion, quick gulp from a ceramic bottle followed by a soft magical sparkle chime, game sound effect` |

## 2. Giọng nhân vật (tùy chọn, nên có cho sống động)

| Mã | Dùng khi | Thời lượng | Prompt |
|---|---|---|---|
| `attack_voice` | hô khi ra Phong Lôi | 0.6s | `Young male warrior battle shout, short fierce kiai cry, energetic, martial arts style, no words` (2–3 biến thể) |
| `hurt_voice` | bị trúng đòn | 0.4s | `Young male warrior short pain grunt when struck, restrained, no words` (3 biến thể) |
| `death_voice` | gục ngã | 1.0s | `Young male warrior defeated cry, falling exhale, dramatic but not gory, no words` |

## 3. Trận đấu và giao diện

| Mã | Dùng khi | Thời lượng | Prompt |
|---|---|---|---|
| `countdown` | mỗi nhịp 3-2-1 | 0.3s | `Single deep wooden drum hit, traditional Chinese tanggu drum, short and punchy` |
| `fight` | chữ "Chiến!" | 1.2s | `Loud Chinese gong crash with a powerful drum hit, start of battle, epic, short decay` |
| `ko` | hạ gục | 1.5s | `Dramatic finishing blow sting, deep gong hit with a heavy whoosh and a short orchestral stab, victory moment` |
| `round_win` | thắng hiệp | 2s | `Short triumphant Chinese traditional music sting, erhu and dizi flourish with drums, victorious, 2 seconds` |
| `round_lose` | thua hiệp | 2s | `Short sad Chinese traditional music sting, slow guzheng descending notes, defeat, 2 seconds` |
| `ui_click` | bấm nút | 0.1s | `Soft wooden click with a tiny jade chime, elegant UI button press` |
| `ui_hover` | rê chuột qua nút | 0.08s | `Very soft subtle paper rustle tick, gentle UI hover sound` |

## 4. Hiệu ứng bổ sung (cho đợt hiệu ứng sắp tới)

| Mã | Dùng khi | Thời lượng | Prompt |
|---|---|---|---|
| `fx_fire` | tóe lửa | 1.0s | `Burst of magical fire sparks, whooshing flame flare with crackling embers, wuxia skill effect` |
| `fx_lightning` | tia chớp | 1.0s | `Sharp electric lightning strike, crackling thunderbolt zap with a short thunder boom, magical attack` |
| `fx_whirlwind` | lốc xoáy | 1.5s | `Spinning whirlwind of wind and energy, swirling rushing air that rises and fades, martial arts skill effect` |

## 5. Nhạc nền (thư mục `public/audio/music/`)

| Mã | Dùng khi | Thời lượng | Prompt |
|---|---|---|---|
| `bgm_menu` | màn tiêu đề, chọn nhân vật | 1–2 phút, lặp | `Calm majestic Chinese wuxia theme, guzheng and dizi flute with soft strings, snowy mountain town mood, peaceful but heroic, seamless loop` |
| `bgm_battle` | trong trận | 2–3 phút, lặp | `Energetic Chinese martial arts battle music, fast taiko and tanggu drums, erhu melody, pipa, intense heroic duel, seamless loop` |
| `victory` | màn kết quả thắng | 5–8s | `Triumphant Chinese orchestral victory fanfare, gongs and drums, short, uplifting ending` |
| `defeat` | màn kết quả thua | 5–8s | `Melancholic Chinese traditional ending, solo erhu slow phrase, short, gentle defeat` |

**Nhạc lặp:** nếu công cụ có tùy chọn "seamless loop" thì bật. Nếu không, game sẽ tự lặp lại từ đầu.
