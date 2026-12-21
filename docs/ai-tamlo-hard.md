# Kiểm toán AI Khó Tam Lộ Tranh Hùng (18b)

Tài liệu kiểm toán luồng quyết định hiện tại của bot độ khó `hard` / `superHard` trong Tam Lộ trước khi tái thiết kế thành một bộ quyết định thống nhất.

## 1. Sơ đồ luồng quyết định mỗi tick (hiện trạng)

```
ai.ts:nextCommands()
  ├─ tamLoBrain.nextCommands() -> nextCommandsCore() [aiTamLo.ts:3770-4692]
  │    ├─ (0) Chống kẹt 16 tick [3817-3827] & phát hiện đứng yên [3268-3299]
  │    ├─ (1) Tầm nhìn/nhớ 6s [2737], vai trò đội [2820], evaluateTamLoTeamPlan [2192]
  │    ├─ (2) Bảo vệ kênh Recall (mỗi tick) [3919-3938] -> issueSafeMove / return []
  │    ├─ (3) KHẨN CẤP né trụ/suối (mỗi tick) [3941-3962] -> findThreateningEnemyStructure -> issueSafeMove
  │    ├─ (4) Máu < retreatHpFrac | healingToFull [3970-4028] -> recall / walkHome
  │    ├─ (4a) Soft-recall < softRecallHpFrac [4031-4060] -> đặt healingToFull = true
  │    ├─ (4b) Về mua đồ [4063-4105] -> recall / walkHome
  │    ├─ (5) Đánh giá lại macro (11/10 tick hoặc urgent <=10m hoặc mất mục tiêu) [4108-4345]
  │    │      -> computeTamLoCombatAdvantage [548] + decideSmartEngage [3592] / evaluateTamLoChase [1547]
  │    │      -> đặt macroMode: fight | disengage | defend | push | roam_gank | search_bush | ambush | lane
  │    ├─ (6) Thực thi macroMode [4357-4502]
  │    │      ├─ fight / defend(<=11m) -> execCombat() -> hardNextCommandsFromObs() [ai.ts:1290]
  │    │      └─ các chế độ khác -> issueSafeMove() [2924] / skill lên công trình
  │    ├─ (7) Lane mặc định [4504-4683]: farm lính, đứng sau lính -3m, tuần tra lắc 120t, tách đồng đội
  │    └─ (+) shopper.commands() [1223]: buy / useItem(potion <45%, active <25%)
  └─ kinhCongCommand() [ai.ts:2794-2812]: ép F5 khi move/chase và >8m hoặc <30% HP
```

## 2. Mọi nơi phát lệnh di chuyển / đánh / chiêu / mục tiêu

| Vị trí (hàm & dòng) | Lệnh phát | Điều kiện kích hoạt |
|---|---|---|
| `createTamLoShopper().commands` (`aiTamLo.ts:1223`) | `buy`, `useItem` | Ở suối hoặc HP `< 45%` (bình), `< 25%` + bị nhắm (Kim Chung Tráo) |
| Bảo vệ kênh Recall (`aiTamLo.ts:3919`) | `move` | `recallTicks > 0` và địch `<= 8.5m` / bị trụ đe / mới trúng đòn `< 12t` |
| Thoát trụ khẩn cấp (`aiTamLo.ts:3941`) | `move` | `s.targetId === self.id` hoặc `d <= towerDangerRadius(s)` (`12.925m`) |
| Rút lui & Soft/Shop Recall (`aiTamLo.ts:3970,4031,4063`) | `recall`, `move`, `skill(kinhCong)` | `hpFrac < 0.30/0.35`, `healingToFull`, `softRecall < 0.45/0.50`, đủ tiền |
| `macroMode === 'fight'` (`aiTamLo.ts:4357`) | qua `execCombat` | Kẹp lọc lại `GAP_CLOSER_SKILLS` nếu mục tiêu trong vòng trụ; thêm F5 |
| `macroMode === 'disengage'` (`aiTamLo.ts:4389`) | `move`, `skill(kinhCong)` | `issueSafeMove` tới trụ nhà / bụi an toàn |
| `macroMode === 'defend'/'push'/'roam'/'search'/'ambush'` (`aiTamLo.ts:4396-4502`) | `execCombat` / `move` / `skill` / `target` | Thủ trụ (`<=11m` gọi `execCombat`), đẩy trụ, đảo gank, soi bụi, phục kích |
| `lane` mặc định (`aiTamLo.ts:4504-4683`) | `target`, `skill`, `move` | Last-hit/xả chiêu lính, đứng sau lính `-3m`, tuần tra `120t`, tách `16t` |
| `issueSafeMove` (`aiTamLo.ts:2924`) | `move` | Nếu `tick <= stuckUntilTick`: đi ngang vuông góc theo `stuckSign`; ngược lại `steerTamLoDestination` |
| `hardNextCommandsFromObs` (`ai.ts:1290-2184`) | `target`, `potion`, `move`, `skill` | Kẹp move (`1472`), hủy đánh thường mồi (`1485`), lướt khi `chase` (`1563`), né ngang khi địch cast (`1589`), đổi vị trí ngẫu nhiên `repositionChance=0.45` (`2148`), áp sát `pickDirectionalPoint`/`pickFlankBehindPoint` (`1636,1900`), thả diều (`1964`) |
| `kinhCongCommand` (`ai.ts:2794`) | `skill('kinhCong')` | Đang `move`/`chase` và `nearest > 8m` hoặc `hp < 30% && nearest < 8m` |

## 3. Các ngưỡng đang dùng (chính)

- **Vòng trụ (`aiTamLo.ts:106,462,467`)**: `effectiveStructureAttackRadius = 11.5 + 0.675 = 12.175m`; `TAM_LO_TOWER_SAFE_MARGIN = 0.75m` → `towerDangerRadius = 12.925m`; lặn trụ cũ (`1636`): `kill && survive && ticksToKill <= 30 && hp > towerShot * 2.2` (~26% HP); ngưỡng né trong `pickBestVisibleHeroTarget` (`3041`): `e.hp > 220`.
- **Giao tranh & Lợi thế (`aiTamLo.ts:109,548,3592`)**: `TAM_LO_ENGAGE_TRIGGER_RADIUS = 10.0m` (`11.2m` nếu có kẹp, `15m` nếu địch `<=45%` HP); `advantage = hpRatio - 1 + 0.45*countDiff + 0.5*nearAllyTower - 0.6*nearUnsafeEnemyTower`; vào/ra đều quanh `engageAdvantageThreshold = -0.05` (trễ `+0.25` khi đang `fight`); `chaseCommitTicks = 144/120`, `bigChange = ±25% HP`.
- **Chiến đấu (`aiConfig.ts:97,265`, `aiKnowledge.ts:79`)**: `reactionDelayTicks = [8, 14]`, `repositionChance = 0.45`, `cancelNormalBait = true` (`38%` hủy sớm trước commit), `sidestepOnOpponentCast = true`, `cungThu.kiteTriggerRange = 5.2m`, `daiPhu/bachPhong.kiteTriggerRange = 0`.

## 4. Các cặp tầng mâu thuẫn gây lỗi

1. **Thoát trụ khẩn cấp (`aiTamLo:3941`) ↔ `fight`/`execCombat` (`aiTamLo:4357`, `ai:1290`) & `clampSafeTamLoPoint` (`aiTamLo:733`)**:
   - Không có biên trễ quanh `12.925m`: tầng (3) đẩy ra `14.425m`, nhưng ngay khi bot vừa bước ra `12.93m`, tầng (3) ngừng chạy. `macroMode` vẫn kẹt ở `'fight'` (cam kết `144t`), nên `execCombat` lại phát lệnh `move` (bị clamp sát mép `12.925m`) hoặc `skill` khiến sim tự vào `state = 'chase'` (`sim/combat.ts:2041`) chạy thẳng vào vòng trụ. Lặp vô hạn → lắc quanh mép vòng trụ, ăn đòn từ địch đang chạy.
   - `aiTamLo:4367` chỉ chặn `GAP_CLOSER_SKILLS`, bỏ lọt `skill` thường và nhánh `chase` trong `ai.ts:1563` (`luot`/`luotNinja`).
2. **Macro `fight` / `softRecall` (`aiTamLo:3592,4031,4179`) ↔ tầm & nhịp thực chiến (`ai.ts:1485,1589,2148`)**:
   - `combatCheckRange = 10.0m` nhỏ hơn tầm `cungThu` (`11m`): `cungThu` thả diều ra `10.2m` thì mất `heroTarget`, quay về `'lane'` chạy ngược lên, tới `9.9m` lại bật `'fight'` lùi lại.
   - `softRecall` (`4034`) bật `healingToFull = true` khi địch lùi ra `>12m` ở mức `<45%` HP, ép chạy về nhà dù đang solo ngang kèo.
   - Dùng `hpRatio` thô (`allyHp/enemyHp`) làm tướng máu giấy (`cungThu` 750+350, `ninja` 850) tự thấy bất lợi `-29%..-37%` trước `daoKhach` (1200) ngay khi vừa chạm mặt đầy máu.
3. **Di chuyển trong `hardNextCommandsFromObs` (`ai.ts:1474,1513,1603,1636,1900,2148`) ↔ ổn định hướng (`aiTamLo:2924,3817`)**:
   - `execCombat` bỏ qua `issueSafeMove` / `steerTamLoDestination`, phát `move` trực tiếp với góc ngẫu nhiên (`rng.chance(0.5) ? 1 : -1`), hủy `normal` giữa chừng (`normalBaitCasts`), né ngang `1.1m` vô ích trước đòn lock-on (`sidestepOnOpponentCast`), và `repositionChance = 0.45` ngay cả khi đang trong tầm tung chiêu → đảo chiều liên tục mỗi `0.2–0.4s`.
   - `pickFlankBehindPoint` (`ai.ts:460`) của `kiemKhach` lấy góc sau lưng đối thủ: khi đối thủ quay mặt theo, điểm đích lật `180°` liên tục.
   - `anti-stuck` (`aiTamLo:3817`) kiểm tra `moved < 0.25m` trong lúc đứng đánh/nhảy kẹp và ép đẩy ngang `14` tick.
4. **Giữ khoảng cách đánh xa (`ai.ts:1957,1998,2072`, `aiKnowledge.ts:102`) ↔ tốc độ & tầm chiêu địch**:
   - `cungThu` chỉ lùi khi địch vào `< 5.2m` (đã lọt vào tầm `phongLoi` 4m / sát thủ); `daiPhu` (6m) và `bachPhong` (6m) không hề có logic lùi (`kiteTriggerRange = 0`), đứng yên ăn trọn combo cận chiến.
5. **Thoát lưới vòng trụ mà không có trễ**: `towerDangerRadius` dùng một mép duy nhất (`11.5 + 0.675 + 0.75`), vào/ra cùng một ngưỡng → khi đối thủ đứng ngay trong mép, bot ra-vào mép liên tục; lệnh tự đuổi (`state = 'chase'` của sim) vẫn chạy sau khi tầng macro đã bỏ mục tiêu.
6. **Đường rút**: `steerTamLoDestination` chọn "nút giao" (0,0)/(66,-66) cho quãng > 34m ngay cả khi vòng qua nửa bản đồ (rút về suối có lúc chạy sang góc đường dưới); rút về "điểm neo trụ" rồi đứng im ở đó khi địch vẫn đuổi.

## 5. Thiết kế mới (đã làm) — MỘT bộ quyết định cho `hard`/`superHard`

`nextCommandsCore` → `nextCommandsHard` (chỉ `hard`/`superHard`; `easy`/`normal` vẫn đi luồng cũ). Mỗi tick:
`assessEnemyTowersForHard` (an toàn trụ) → `decideTamLoHardState` (chọn chế độ, theo thứ tự cố định) → thực thi đúng một chế độ.

| Chế độ | Vào | Ra | Cam kết |
|---|---|---|---|
| SỐNG CÒN | lợi thế ≤ −25%, hoặc HP ≤ 30% có địch ≤ 16m, hoặc đang bị tướng địch nhắm trong tầm của nó (+2m) mà lợi thế ≤ −10%, hoặc trụ địch nhắm/đứng trong vòng trụ không lặn được, hoặc HP < `retreatHpFrac` | ngoài tầm xa nhất của địch + 3m **và** ngoài vòng trụ địch **và** hết cam kết **và** không cần hồi máu | ≥ 90 tick (1,5s sim) mỗi lần kích hoạt lại |
| GIAO TRANH (1 mục tiêu khoá) | lợi thế ≥ +10% (≥ +25% trong 3s thực sau khi vừa thoát SỐNG CÒN; ≥ −10% khi mục tiêu là kẻ đang đánh công trình nhà ≤ 12m hoặc kẻ đang nhắm đánh mình), hoặc lặn trụ hợp lệ | lợi thế ≤ −10% (≤ −25% → SỐNG CÒN), mục tiêu vào vòng trụ không lặn được, mất tầm nhìn | ≥ 36 tick |
| MỤC TIÊU | còn lại: thủ trụ (di chuyển), đẩy trụ, tụ quân, đi rừng/hỗ trợ, phục bụi, farm lane | — | `planCommitTicks` của kế hoạch cũ |

**Lợi thế** (`computeTamLoHardAdvantage`): tỉ lệ sức mạnh (HP+khiên hiện tại / maxHP, nhân √(sát thương/phòng thủ theo cấp+đồ)) − 1, +0,45×chênh số tướng, ±0,12 lính trong 10m, +0,5 nếu đối thủ đứng trong vòng trụ nhà (trụ thật sự bắn nó), −0,6 nếu dưới trụ địch không lặn được, +0,15 khởi xướng 1v1 khi mình ≥ 65% HP và tỉ lệ ≥ 0,88.

**An toàn trụ — một hàm**: `getEnemyTowerSafeRadius` (mọi công trình địch còn bắn): vào = tầm bắn + 1,5m (`TAM_LO_TOWER_SAFE_MARGIN`), khi đã phải lui = tầm bắn + 4m (`towerExitRadius`) trong ≥ 120 tick (`TAM_LO_TOWER_HOLD_TICKS`, làm mới mỗi tick đối thủ còn trong vòng). `clampSafeTamLoPoint`, `collectAvoidCircles`, `steerTamLoDestination`, `findThreateningEnemyStructure` đều đọc qua hàm này. Lặn trụ hợp lệ (`canDiveEnemyTower`): ≥ 2 lính ta trong vòng trụ, hoặc đối thủ chết trong ≤ 1,2s bằng sát thương có sẵn (`estimateAvailableBurstDamageInWindow`) và bot > 50% HP. Đối thủ chạy vào vòng trụ mà không lặn được → bỏ khoá ngay, lui ra ≥ 4m ngoài vòng, giữ ≥ 2s. Từ 18d việc lui ra dùng **một đích chung** cho mọi vòng trụ đang đứng trong (`towerEscapeDest`, xem mục 7), không còn điểm lui riêng từng trụ.

**GIAO TRANH**: bộ Lôi Đài `hardNextCommandsFromObs` chạy với `ManagedCombatPolicy` — chỉ chọn chiêu/đánh thường/kẹp; mọi lệnh đi bộ lấy từ `pickHardSpacingMoveDest`/`pickHardKepMoveDest`. Tắt trong chế độ này: đổi vị trí ngẫu nhiên (`repositionChance`), hủy đánh thường mồi, né ngang mù, áp sát góc ngẫu nhiên/vòng ra sau lưng, chờ phản xạ ngẫu nhiên. Chiêu chỉ tung khi đã trong tầm (không để sim tự "chase"); chiêu lướt (`luot`, `luotNinja`, `thienMa`) chỉ khi điểm đáp không vào vòng trụ cấm.
- Đánh xa (tầm ≥ 5m) — `updateRangedSpacingMode` (một máy trạng thái dùng chung cho đi bộ, chặn ra chiêu, bỏ chiêu ở cửa sổ kẹp): bắn trong [0,80R; R]; lùi khi < 0,78R (hoặc < 0,85R mà địch đang áp sát), thôi lùi ở 0,92R; tiến khi > R − 0,2, thôi tiến ở 0,9R; bị áp sát < 0,45R mà không nhanh hơn → đứng bắn. Lúc đang bị áp sát chỉ kẹp tích tầng (bỏ cast trong cửa sổ kẹp, không "whiff"), ≥ 3 tầng mới đứng xả.
- Thương khách vs cận chiến: giữ ~3,3m (lùi < 2,65m, thôi lùi 3,3m); đã có ≥ 1 tầng kẹp mà đối thủ cận chiến trong 4,2m thì xả luôn (tích thêm chỉ đổi đòn lấy không).
- Cận chiến: tiến tới ~0,65 tầm khi ngoài tầm, trong tầm thì đứng đánh (không đi qua lại).

**SỐNG CÒN**: đích rút được cam kết (`pickHardRetreatDestination`: tính lại khi tới nơi hoặc mỗi 2s thực): 18m về phía nhà dọc đường gần nhất (qua trụ nhà), gần nhà thì suối; ưu tiên đồng minh khoẻ đứng phía sau. Không quay đầu trừ đòn kết liễu chắc chắn (sát thương combo đang có ≥ HP+khiên đối thủ, đã trong tầm; chỉ mượn lệnh chiêu, không mượn lệnh đi). Về thành/đi bộ về chỉ khi không có địch ≤ 18m, không có địch ≤ 26m đang áp sát, và không có kẻ đuổi vừa khuất tầm nhìn (thấy ≤ 2,5s trước, ≤ 20m, vận tốc hướng vào mình); kênh về thành bị huỷ nếu địch ≤ 8,5m hoặc ≤ 14m đang áp sát.

**Ngưỡng/cờ thêm và lý do**
- `TAM_LO_REENGAGE_COOLDOWN_TICKS = 144` (+25% trong 3s sau SỐNG CÒN): chống "rút rồi lại quay đầu" khi lợi thế dao động quanh +10% ngay lúc vừa an toàn.
- `TAM_LO_DUEL_INITIATIVE_BONUS = 0.15`: 1v1 cân bằng đầy máu đạt +10% để vào giao tranh (nếu không, hai tướng đầy máu đứng nhìn nhau).
- Lợi thế dùng HP hiện tại/maxHP, khiên là phần cộng thêm: chia cho maxHP+maxKhiên khiến Cung thủ đầy máu tự thấy −32% và bỏ chạy.
- `steerTamLoDestination`: bỏ nút giao nếu đường vòng > 1,6 lần đường thẳng (áp cho mọi độ khó: sim đã có A*).
- Bị tấn công thì không có vùng trung lập (đánh trả nếu ≥ −10%, không thì SỐNG CÒN): trước đó bot đi farm/về lane trong khi bị đánh, rồi lại đổi sang rút → đổi hướng liên tục (thấy trong phiên Chrome).
- Bảo hiểm: ngoài GIAO TRANH, nếu sim còn tự đuổi một tướng địch thì bot ra lệnh dừng.

## 6. Kiểm chứng
`src/game/__tests__/tamLoAi18b.test.ts` — 5 tình huống dựng tay (≤ 12s thực mỗi cái, 1 bot vs 1 đối thủ theo kịch bản, không lính). Số đo ở báo cáo 18b.

## 7. 18d — rời căn cứ địch, nhiều trụ, giới hạn truy đuổi, thủ nhà trước làn lính

**Lỗi người chơi gặp**: bot đuổi vào căn cứ, đánh Tổng đàn rồi chạy ra theo lối có trụ còn sống, kẹt ở mép tầm 2 trụ đến chết.
- **Nguyên nhân 1**: `pickHardRetreatDestination` chọn đường gần nhất theo khoảng cách tới đường. Sâu trong căn cứ ba đường gặp nhau nên có thể chọn đúng đường còn trụ.
- **Nguyên nhân 2**: `mustEscapeTower`/`pullBackTower` mỗi tick tính điểm lui cho **một** trụ. Đứng giữa hai trụ thì điểm lui đổi qua lại giữa hai trụ, và ở mép vòng trụ thì cờ bật/tắt theo từng tick.
- **Nguyên nhân 3**: không có giới hạn đuổi vào sâu căn cứ.

**Rời căn cứ địch** (`TAM_LO_ENEMY_BASE_RADIUS` = 36m tính từ nhà địch; trụ trong cách nhà ~28–30m):
- `planTamLoBaseExitRoutes` dựng 3 lối ra, mỗi lối là một đường. Mỗi lối đi qua các waypoint A* của sim (`tamLoNextWaypoint`) tới cổng lối cách nhà địch 46m. Lối được chấm điểm tới điểm cách nhà địch 85m, tức là qua cả vị trí trụ ngoài.
- Độ phơi (`tamLoRouteTowerExposure`) là số mét đi trong vòng nguy hiểm (tầm bắn + 1,5m) của các trụ địch còn sống và không có lính đỡ:
  - Vòng mà bot đang đứng trong tính hệ số 0,3.
  - Vùng suối địch tính hệ số 3.
  - Trụ có ≥ 2 lính ta đỡ tính 0.
- `pickTamLoBaseExitRoute`: chọn lối ít phơi nhất (lối có trụ đã vỡ = 0), hoà thì chọn lối ngắn nhất. Nếu lối nào cũng có trụ thì chọn lối phơi ít nhất và vẫn cam kết.
- Lối ra được **cam kết** (`baseExit`): đi tuần tự từng waypoint và không tính lại trong khi đang đi. Cam kết chỉ kết thúc khi bot cách nhà địch > 42m (`TAM_LO_ENEMY_BASE_LEAVE_RADIUS`, có trễ), hoặc khi bot bỏ lối quá 1s thực (ví dụ quay lại GIAO TRANH).
- Lối sạch thì ra lệnh `move` thẳng theo waypoint, vì A* của sim đi đúng đường đó.

**Dùng lối ra khi**:
- SỐNG CÒN trong căn cứ địch, kể cả nhánh đi bộ khi không về thành được.
- MỤC TIÊU trong căn cứ địch, trừ khi đủ cả 4 điều kiện sau thì được ở lại:
  - HP ≥ 50%
  - không vừa bỏ đuổi (4s)
  - không phải lui trụ, không được giao thủ nhà
  - đang có kế hoạch đẩy trụ hoặc có công trình đánh được ngay (chưa bất tử, an toàn)

**Nhiều trụ ngoài căn cứ** (`towerEscapeDest`):
- Chọn một điểm gần nhất ra khỏi **mọi** vòng trụ cùng lúc: dò 24 hướng × 3–21m, đi được, không cắt vòng trụ mới, ưu tiên hướng về nhà.
- Giữ điểm đó tới khi tới nơi (≤ 1m) hoặc tối đa 3s thực (`isTowerEscapeActive`). Vì vậy khi đã ra khỏi mép vòng, cờ trụ tắt cũng không làm bot quay vào. Đây là một trạng thái giữ duy nhất cho cả SỐNG CÒN lẫn MỤC TIÊU.
- `pickHardRetreatDestination` ngoài căn cứ: trong các đường gần (≤ 14m), chọn đích 18m về nhà có độ phơi ít nhất, rồi mới tới đường gần nhất.

**Giới hạn truy đuổi** (trong `decideTamLoHardState`, trước bước GIAO TRANH):
- Không đuổi mục tiêu ở trong vạch trụ trong (≤ 30m từ nhà địch, `TAM_LO_ENEMY_CORE_RADIUS`) hoặc trong vùng suối địch (≤ bán kính suối + 4m). Ngoại lệ: giết chắc ngay (đang trong tầm, combo sẵn ≥ HP+khiên, bot > 50% HP) **và** lối ra sạch trụ.
- Bỏ đuổi thì ghi `chaseDropTick`, nhờ đó MỤC TIÊU rời căn cứ theo lối đã cam kết.

**Tổng đàn bất tử** (luật mới: chỉ đánh được khi đã vỡ ít nhất 1 nhà lính cùng phe):
- `findPushableEnemyStructure`, `pickNextPushStructure` và nhánh đẩy trong `executeObjectiveMode` đều đã lọc `isStructureInvulnerable`.
- Test (b) xác nhận bot không bao giờ nhắm hay đánh Tổng đàn bất tử.

**Thủ nhà trước làn lính lớn** (kế hoạch đội, `findDefendCandidate`):
- `measureTamLoWaveThreat` đo làn lính địch đang đánh hoặc đứng trong tầm công trình:
  - trọng số: xe 3, lính cận lớn 2,5, lính thường 1
  - sát thương công trình/giây thực = dmg × hệ số công trình của lính × hệ số theo thời gian
  - thời gian tới khi vỡ = HP / sát thương đó
- **Kích hoạt**:
  - Tổng đàn/nhà lính: trọng số ≥ 3.
  - Trụ trong: trọng số ≥ 8.
  - Trụ bất kỳ: vỡ trong < 25s với trọng số ≥ 4.
- **Số người thủ** = max(tướng địch gần + 1, ⌈trọng số/5⌉ (+1 nếu gấp hoặc là nhà lính/Tổng đàn)). Trần theo loại công trình: Tổng đàn 5, nhà lính 4, trụ trong 3, trụ ngoài 2.
- **Ưu tiên**: cộng tối đa 30 theo trọng số, +40 nếu vỡ trong < 25s. Thủ nhà nằm trên đẩy trụ / farm / đi rừng nhưng dưới SỐNG CÒN.
- Làn lính lớn lên thì gọi thêm người ngay (major interrupt).
- Kế hoạch thủ chỉ vì lính (`defend_wave`) kết thúc ngay khi hết lính trong 16m và không có tướng địch trong 22m, nên bot không đứng canh nhà.
- Bot được giao thủ nhà lính/Tổng đàn/trụ trong mà đi bộ lâu hơn (về thành 6s + đi từ suối + 2s) sẽ về thành nếu chỗ đứng an toàn.

**Kiểm chứng** `src/game/__tests__/tamLoAi18d.test.ts`: 6 tình huống dựng tay, mỗi tình huống ≤ 10s thực, không chạy AI-vs-AI. Chrome: `.agbridge/verify_18d.mjs` (ảnh `.agbridge/shots/18d-escape.png`).

## 8. 19c — đi dài an toàn (MỤC TIÊU), không quên địch trong 12m, phối hợp phục kích (AMBUSH)

Toàn bộ thay đổi nằm **bên trong** kiến trúc 1 bộ quyết định (`decideTamLoHardState`: SỐNG CÒN → GIAO TRANH → MỤC TIÊU) và 1 hàm an toàn trụ (`getEnemyTowerSafeRadius`), không thêm tầng ra lệnh di chuyển song song.

**1. Đường đi an toàn khi di chuyển dài (> 20m trong MỤC TIÊU & luồn phục kích)**:
- `planTamLoSafeNavRoute` (`src/game/aiTamLo.ts`): chạy A* trọng số trên lưới 1m (`160×160`) bám tường địa hình, vật cản, suối địch và tính chi phí:
  - **Cấm** vòng bắn trụ địch còn sống (`getEnemyTowerSafeRadius` > 0, trừ khi được phép lặn trụ hoặc đang thoát ra ngoài) và bụi bị cấm (`forbidAllBushes` / `suspectedBushes`).
  - **Phạt nặng** vùng quanh tướng địch đang thấy hoặc vừa thấy trong 4s (`TAM_LO_ENEMY_NAV_MEMORY_TICKS = 192` nhịp, bán kính = `enemyNavThreatRange` + 4m — tính cả tầm 8,25m của Cung Thủ trong mode `tamLo`).
  - **Phạt nhẹ** (+1,65) lane đang có đợt lính địch nhìn thấy khi bot đi một mình (`soloMinionPenalty`).
  - **Ưu tiên đường khuất**: giảm hệ số bước đi qua rừng phe mình hoặc bụi an toàn xuống `TAM_LO_STEALTH_COST_MULT = 0,78` (`1 / 0,78 = 1,282 ≤ 1,30`, đảm bảo lộ trình khuất dài hơn tối đa không quá 30%).
- Làm mượt waypoint theo từng đoạn `≤ 8,5m` có kiểm tra an toàn để `tamLoNextWaypoint` của sim đi đúng đường vòng.
- **Nhớ lộ trình & chỉ lập lại khi có thông tin mới** (`safeNavRoute`): giữ cache giữa các tick; chỉ lập lại khi đích lệch > 3,5m, cấu hình trụ/bụi thay đổi, hoặc có tướng địch mới xuất hiện / dịch chuyển `>= 2,8m` cắt ngang các đoạn còn lại của lộ trình. Gặp địch mới chặn đường -> đánh giá lại ngay (chuyển GIAO TRANH nếu đủ điều kiện, hoặc đổi lộ trình vòng qua).

**2. Không quên đối thủ trong tầm mắt (12m) & cấm nhảy bụi**:
- `decideTamLoHardState`: mọi tướng địch đang thấy trong `enemyAwarenessRadiusM = 12,0m` luôn được phân loại có lý do (`awarenessDecision` / `awarenessReason`: `'fight'` vào GIAO TRANH, `'retreat'` vào SỐNG CÒN, hoặc `'space'` giữ khoảng cách / rỉa an toàn khi bất lợi nhẹ ở dải trung lập hoặc địch đứng cạnh trụ địch).
- Khi có địch đang thấy trong 12m, đặt `forbidAllBushes = true` trên `clampSafeTamLoPoint`, `collectAvoidCircles`, `pickSmoothKiteDest` (kể cả khi đi vòng qua tường trong GIAO TRANH), `tryBrushMemory` và `lanerBushAmbush` — cấm tuyệt đối vào bụi, **chỉ trừ** bụi nằm đúng hướng rút an toàn trong `SỐNG CÒN` (`pickRetreatDestination`, `allowedBushId`) hoặc bot `Phục` đã ngồi sẵn trong bụi phục kích trước đó.
- `predictTamLoEnemyPosition`: mục tiêu đang lock hoặc địch gần (`<= 15m`) vừa khuất (vào bụi hoặc sương) được nhớ `TAM_LO_VANISH_MEMORY_TICKS = 216` nhịp (4,5s thực, ≥ 4s) với vị trí dự đoán theo vận tốc, **không tụt về MỤC TIÊU / farm lính** ngay khi khuất:
  - **Đang có lợi thế / trong GIAO TRANH**: giữ chế độ `GIAO TRANH`; nếu khuất vào bụi thì chuyển trạng thái `SEARCH_BUSH` bám mép bụi phía chặn hướng thoát về trụ địch (`pickBushExitGuardDest`, cận chiến khoẻ vào mép bụi dò lộ, đánh xa / thận trọng giữ mép ngoài bụi không bước mù, dùng chiêu tự định tâm AoE nếu sẵn sàng và giữ tìm tối thiểu 144 nhịp / hết 4,5s nhớ trước khi thôi); nếu khuất vào sương thì tiếp tục truy đuổi vị trí dự đoán (chỉ dừng trước vòng trụ địch không an toàn).
  - **Bất lợi trước mối đe doạ vừa khuất** (`advantage <= -0,10` hoặc máu < 45%): chủ động vào `SỐNG CÒN` rút ra hẳn ngoài tầm đánh + 2,5m tính từ bụi/vị trí đó.
- **Bị đánh bởi kẻ không thấy (bụi / sương)**: `observeEvents` ghi nhận `recentHitSources` (bộ nhớ `TAM_LO_RECENT_ATTACKER_TICKS = 192` nhịp = 4s) cho mọi đòn/chiêu gây sát thương từ tướng địch (không phụ thuộc `targetId` hiện tại) kết hợp hướng đạn `world.pendingHits` ngoài bụi qua `inferHiddenAttackerLocation` để suy ra nguồn đe doạ hợp lệ và coi như "vừa thấy địch" tại vị trí/bụi đó → phản ứng trong `<= 1` nhịp (`0,02s ≪ 0,5s`), vào ngay `GIAO TRANH` (tiến tới xử lý / tìm bụi) hoặc `SỐNG CÒN` (rút xa khỏi tầm đe doạ) theo lợi thế, tuyệt đối không tiếp tục `MỤC TIÊU`/farm một cách vô tư.
- **Cân bằng tầm đánh & lặn trụ theo thông số 19a**: cập nhật `effectiveRange(..., mode)` đồng bộ tầm Cung thủ `8,25m` (cả khi đánh lính/công trình và kẹp/giữ khoảng cách `[0,85R; 0,965R]` tránh tự trói chân `2,5s` trước cận chiến chưa dứt điểm được), bổ sung cửa sổ dứt điểm `1,5s` cho tướng khoẻ lặn trụ (`>= 70%` HP, `> 2,2x` phát trụ), và hiệu chỉnh `evaluateTamLoChase` với lượng máu khởi điểm +500 của 19a.

**3. Phục kích phối hợp (`AMBUSH`, chỉ Hard / SuperHard)**:
- Tích hợp vào `evaluateTamLoTeamPlan` (dưới `DEFEND_LANE` / `PUSH_TOWER`, trên `GROUP_8MIN` / `SPLIT`), dùng thông tin phe nhìn thấy, hoàn toàn tất định (không `Math.random`).
- **Chọn mục tiêu**: tướng địch đơn độc (không đồng đội địch trong 24m, ngoài vùng trụ địch / căn cứ địch), máu ≤ 70% hoặc đẩy sâu (`progressRatio ≤ 0,56`) hoặc vào nửa rừng phe ta, gần bụi (≤ 18m) hoặc rừng phe ta; cần 2–3 bot rảnh máu ≥ 55% trong ≤ 35m và bot `Phục` tới nơi trong ≤ 8s (đo bằng độ dài `planTamLoSafeNavRoute`).
- **Vai trò**: **Mồi** (`baitId`) giữ áp lực trên lane không bỏ tầm; 1–2 **Phục** (`ambusherIds`) đi đường khuất (rừng/bụi) qua `planTamLoSafeNavRoute` tới bụi/góc sườn hoặc sau lưng địch rồi đứng chờ.
- **Lao ra đồng thời (`spring`)**: khi mọi `Phục` đã vào điểm chờ với địch trong tầm lao ra, hoặc địch tự bước vào vùng phục (≤ 7,2m), toàn nhóm chuyển đồng loạt vào GIAO TRANH (`ambushBurstActive = true`: tung chiêu khống chế / tiếp cận `luot`, `luotNinja`, `baoDoc`, `suyNhuoc` trước, bỏ nhá kẹp rỗng đòn mở đầu, `Mồi` giữ tối đa 22 nhịp nếu `Phục` còn đang khép góc để đòn đầu tiên của 2 bot khớp trong `≤ 1s`).
- **Huỷ trong `≤ 1` nhịp (≤ 0,02s ≪ 1s)** kèm khoá lặp lại `30s` (`1440` nhịp): quá 12s chưa vào vị trí, địch rút về trụ / ra khỏi vùng (`>= 4,2m` về trụ hoặc vào vòng trụ / `> 22m`), xuất hiện thêm địch làm lợi thế < `+10%`, hoặc có bot tham gia rơi vào `SỐNG CÒN`.

**Kiểm chứng**: `src/game/__tests__/tamLoAi19c.test.ts` (7 test tình huống ≤ 15s sim cho 4a–4f + ≥4s vanish + bị đánh từ bụi/sương + cooldown/tất định) và phiên Chrome `.agbridge/verify_19c.mjs` (ảnh `.agbridge/shots/19c-ambush.png`).


## 9. 20b — chấm điểm mục tiêu liên tục & thoát hiểm không chui ngõ cụt

Mọi thứ nằm trong bộ quyết định sẵn có (`nextCommandsHard` → `decideTamLoHardState` → GIAO TRANH / SỐNG CÒN), không thêm nhánh đè lệnh. Chỉ áp dụng cho `hard`/`superHard`; dễ/thường không đổi. Hằng số ở đầu `src/game/aiTamLo.ts` (`TAM_LO_TARGET_*`, `TAM_LO_ESCAPE_*`, `TAM_LO_NON_TARGET_*`).

### 9.1 Chấm điểm mục tiêu (mỗi lần lớp quyết định chạy)

- **Ứng viên**: mọi tướng địch nhìn thấy trong `12m` + mọi kẻ vừa đánh mình (`recentHitSources`).
- **Điểm** (`scoreHardTarget`): `100 − 6·d` + `(1 − %máu)·140` (+90 nếu máu hiệu dụng ≤ 300) + 120 nếu kẹp của mình đang dồn trên nó + 100 nếu dính tốc kích + 15 nếu hết né + **sát thương nó gây cho mình trong 2s** (`min(180, dmg/maxHp·600)`) + 25 nếu nó đang nhắm mình + 30 nếu trong tầm đánh (ngoài tầm: `−4/m`) − 80 nếu đứng dưới trụ địch mà mình không được vào. Nhật ký sát thương lấy từ `observeEvents` (cửa sổ `96` nhịp = 2s thật).
- **Đổi mục tiêu** (`reviewHardTarget`, thứ tự ưu tiên):
  1. **Bị rút máu bởi kẻ khác**: mất > `15%` máu tối đa trong 2s do địch *không phải* mục tiêu → đổi sang kẻ gây sát thương nhiều nhất (nếu nó đang ẩn thì bỏ khoá để đánh giá lại lợi thế).
  2. **Mục tiêu ngoài tầm**: mục tiêu cách ≥ tầm đánh + `4m` (hoặc biến mất) và có địch khác đang đánh mình *trong tầm* → đổi ngay.
  3. **Điểm tốt hơn**: đã giữ mục tiêu ≥ `36` nhịp và ứng viên tốt nhất có điểm ≥ `1,25×` mục tiêu hiện tại.
  Mỗi lần đổi gia hạn cam kết giao tranh; lúc phục kích bung (`spring`) thì giữ mục tiêu phục kích.
- **Lợi thế** (`computeTamLoHardAdvantage`) tính mọi địch trong `12m`, kể cả kẻ đang ẩn vừa đánh mình (đặt tại vị trí nhớ cuối).
- **Tiếp cận mục tiêu né địch khác**: các nhánh tiếp cận trong `pickHardSpacingMoveDest` đi vòng giữ `≥ 3m` với địch không phải mục tiêu nếu đường vòng dài thêm `≤ 4m` (`planTamLoDetourAroundEnemies`); không vòng được thì đi thẳng. Chiêu lướt tiếp cận không được cắt qua vòng `3m` của địch khác.

### 9.2 Thoát hiểm (SỐNG CÒN — `pickHardRetreatDestination`)

- **Ứng viên**: điểm trên làn nhà cách `18m` về phía nhà, điểm `≤ 18m` dọc đường nav tới bệ hồi máu / trụ nhà an toàn gần nhất, đồng minh khoẻ phía sau; nếu kẻ đuổi gần (≤ 15m) thêm các điểm "bước tránh" 16 hướng lệch `≥ 100°` khỏi kẻ đuổi, cự ly 10/15m.
- **Mỗi ứng viên được kiểm**:
  - **Chặng đầu** (theo đường nav thật của sim) phải lệch `≥ 100°` khỏi hướng tới kẻ đuổi (khi kẻ đuổi ≤ 15m); đường nav phải tới được (không lặp waypoint qua khe hẹp).
  - **Không sát biên**: khoảng cách tới biên (mép bản đồ hoặc vành rừng/đá nối với mép, trường khoảng cách chamfer tính sẵn) `≥ 6m`. Ngoại lệ "biên là đường về nhà": trong `36m` quanh nhà, hoặc điểm đi dọc làn nhà (được đẩy khỏi biên tối đa 5m).
  - **Không ngõ cụt** (`evaluateTamLoEscapePoint`): loang 4 hướng bán kính `10m` (ô 1m) từ điểm đích, bỏ các ô gần kẻ đuổi/vị trí mình hơn điểm đích; cần `≥ 2` ô thoát ở rìa vùng loang và không quay về phía mình (lệch > 70°).
- **Chọn** theo tầng: chặng đầu đúng hướng + thoát được → bước tránh đúng hướng + thoát được → đường về nhà thoát được → bất kỳ điểm thoát được → chặng đầu đúng hướng + không sát biên → điểm tới được + không sát biên → bất kỳ.
- **Bụi**: chỉ trốn vào bụi có `≥ 2` lối ra (16 tia, thăm dò 2m ngoài rìa bụi; lối bị địch chặn nếu địch trong 4,5m hoặc gần lối hơn tâm bụi).
- **Lập lại kế hoạch**: giữ đích tối thiểu 2s, trừ khi trúng đòn từ hướng khác hoặc kẻ đuổi trong 10m đang đứng chắn hướng đích (kiểm mỗi 12 nhịp).
- **Chi phí**: kết quả loang / lối bụi được cache theo toạ độ làm tròn 1m, theo khung `24` nhịp (tối đa 4096 mục); trường khoảng cách biên tính một lần. Đủ rẻ cho 10 bot ở 60Hz.

**Kiểm chứng**: `src/game/__tests__/tamLoAi20b.test.ts` — unit cho đường vòng / loang ngõ cụt / biên / lối bụi; (a) đuổi A, B đánh từ bên cạnh → đổi sang B trong ≤ 72 nhịp, không quay lại A; (b) đi tới A giữ ≥ 3m với C chắn giữa đường; (c) bị đuổi về phía một túi cây thật → không chui vào; (d) bị đuổi ép về biên → mọi đích ≥ 6m tới biên; (e) hai địch ngang điểm → ≤ 1 lần đổi trong 3s. Các tình huống tự dò vị trí trên lưới hiện tại nên vẫn chạy khi lưới bản đồ đổi.


## 10. 21b — vào bụi tìm địch, ra chiêu trong bụi bị lộ, Bách Phong trượt

### 10.1 Lộ khi ra chiêu trong bụi (sim, `revealBushAttackerOnAction` trong `src/sim/combat.ts`)
- Tướng đứng trong bụi mà ra **bất kỳ chiêu nào** (đánh thường, chiêu gây sát thương, chiêu vùng quanh mình, buff bản thân như Kinh Công) thì bị lộ **72 nhịp (1,5s)** qua `revealActorToTeam`.
- Lộ cho đội địch nếu đội đó có tướng / lính / công trình còn sống trong **12m** (`TAM_LO_BUSH_ACTION_REVEAL_RADIUS`); chiêu có mục tiêu là địch thì luôn lộ cho đội của mục tiêu.
- Gọi lúc bắt đầu ra chiêu (`startCast`), lúc ra đòn (`triggerCommit`) và với buff tức thời (`instantBuff`). Không thêm state mới (dùng `revealTicks` / `visibleMask` sẵn có trong clone/hash/wire). Uống bình máu không tính là chiêu.
- **Lộ = chọn được**: trong lúc lộ, `isActorVisibleToTeam` đúng → hiện trên màn hình, click/Q chọn được (`handleTargetCommand`), đòn có mục tiêu khoá được, AI coi là "thấy". Hết lộ mà vẫn trong bụi thì khoá bị huỷ như luật bụi cũ (`clearInvisibleTamLoTargets` / `resolveTarget`).

### 10.2 AI khó vào bụi tìm địch (`src/game/aiTamLo.ts`, nhánh `search_bush` của GIAO TRANH)
- **Điều kiện vào**: địch vừa khuất vào bụi, điểm thấy cuối cách bot **≤ 8m** và khuất **≤ 72 nhịp** trước (`TAM_LO_BUSH_CHASE_RADIUS_M`), hoặc bot vừa bị địch đó đánh từ bụi (`recentHitSources`, 4s); và bot có lợi thế: máu ≥ 45% và lợi thế của lớp quyết định ≥ 0. Mỗi lần khuất (khoá theo `id + tick` ghi nhận cuối) mở **1 cửa sổ 72 nhịp** (`TAM_LO_BUSH_CHASE_TICKS`); mỗi đòn mới từ bụi mở lại cửa sổ.
- **Vào**: tới điểm thấy cuối (nếu nằm trong bụi), hoặc điểm đầu tiên trong bụi theo hướng địch đang đi, hoặc điểm gần nhất bên trong bụi (`pickBushChaseEntryPoint`). Chỉ bụi đó được phép (`allowedBushId`), mọi bụi khác vẫn cấm. Tới nơi thì bước nhỏ quanh điểm vào (không đứng yên).
- **Trong bụi**: bot đứng trong bụi thấy cả bụi (luật vision cũ: cùng chỉ số bụi). Đứng trong bụi **20 nhịp** (> 1 lần cập nhật vision 15 nhịp) mà không thấy → địch đã rời bụi → hết cửa sổ (`TAM_LO_BUSH_CHASE_INSIDE_TICKS`).
- **Thấy lại** → đánh tiếp bình thường; mục tiêu đứng trong bụi thì bụi đó được phép trong lúc đánh (không bị luật "cấm bụi khi có địch trong 12m" đẩy ra). Nếu bot chỉ thấy địch nhờ đứng chung bụi (không phải lộ do ra chiêu), mọi lệnh di chuyển khi đánh bị giữ trong bụi đó và bot đánh xa không lùi giữ khoảng cách (`stayInBushIdx`).
- **Hết cửa sổ / không đủ lợi thế để vào**: canh lối thoát về phía trụ địch ở ngoài mép bụi, **có di chuyển** (đổi điểm canh ±0,7 rad quanh mép mỗi 40 nhịp hoặc khi tới nơi), tới khi hết bộ nhớ khuất 4,5s. **Bất lợi** (lợi thế ≤ −0,10 hoặc máu < 45%): SỐNG CÒN lùi ra khỏi tầm như 19c.
- **Không đứng yên ở mép bụi**: đứng yên (dịch < 0,35m) **18 nhịp** (< 0,5s) khi đang nhớ địch trong bụi → đang vào thì coi là kẹt và chuyển sang canh; đang canh thì đổi điểm canh (`TAM_LO_BUSH_EDGE_IDLE_TICKS`).
- Dễ/thường không đổi.

### 10.3 Bách Phong trượt cứng đờ (render)
- **Nguyên nhân** (tái hiện bằng `.agbridge/probe_21b_bots.mjs`, đọc clip mỗi khung): bot đi kiểu nhảy cóc — lệnh đi ngắn 1–6 nhịp, đứng 1–2 nhịp, rồi đi tiếp. Presenter đổi clip theo trạng thái sim từng khung, nên mỗi bước nhảy `play('run')` reset clip chạy về nhịp 0 và mỗi nhịp đứng đổi sang idle: chân không bao giờ qua được mấy khung đầu của clip chạy trong khi thân vẫn trượt đi. Lỗi chung cho mọi tướng (Bách Phong bị nhiều vì hay đứng dịch từng chút).
- **Sửa** (`src/render/character/locomotion.ts`, dùng trong `presenter.ts`): giữ clip chạy qua khoảng đứng ngắn (`RUN_LINGER_SEC = 0,2s`) và khi thân vẫn đang di chuyển trên màn hình (≥ 1 m/s), nên clip chạy giữ nhịp; dừng thật thì về idle sau 0,2s. Ra chiêu / chết / thắng vẫn ưu tiên như cũ; clip khác (ví dụ trúng đòn) không bị ghi đè.

**Kiểm chứng**: `src/sim/__tests__/tamLo21b.test.ts` (buff trong bụi lộ 72 nhịp cho địch trong 12m, chọn được rồi mất; không có địch trong 12m thì không lộ; đánh thường từ bụi lộ như 19a), `src/game/__tests__/tamLoAi21b.test.ts` (vào bụi ≤ 1,5s và đánh lại; không đứng yên ở mép > 0,5s; bất lợi không vào — vị trí bụi tìm trên dữ liệu bụi hiện tại), `src/game/__tests__/bachPhongAnim21b.test.ts` (clip chạy ≤ 0,2s sau F1 / kẹp / F2 + Chân Vũ / Kinh Công / Bất tử; đi nhảy cóc giữ 1 clip chạy liên tục). Ảnh: `.agbridge/verify_21b.mjs` → `.agbridge/shots/21b-bush-chase.png`, `.agbridge/shots/21b-bachphong-run.png`.

## 11. 21d — AI khó quyết đoán: lợi thế nhóm, dồn sát thương, giữ trụ nhà, đẩy trụ sau giao tranh

Tất cả nằm trong lớp quyết định sẵn có của `src/game/aiTamLo.ts` (chỉ `hard`/`superHard`; dễ/thường không đổi): `computeTamLoHardAdvantage`, `decideTamLoHardState`, chấm điểm 20b (`scoreHardTarget` / `reviewHardTarget`), `canDiveEnemyTower`, nhánh MỤC TIÊU. Hằng số ở đầu file (`TAM_LO_GROUP_*`, `TAM_LO_TEAM_*`, `TAM_LO_HOME_TOWER_*`, `TAM_LO_PUSH_*`, `TAM_LO_SCORE_*`).

### 11.1 Lợi thế nhóm (`computeTamLoGroupStrength`)
- **Điểm giao tranh**: vị trí mục tiêu nếu ≤ 14 m, không thì vị trí bản thân.
- **Sức mạnh một phe** = Σ HP hiệu dụng × DPS của các tướng còn sống trong 14 m quanh điểm giao tranh, cộng tướng (HP ≥ 30%, không về thành) đi tới kịp trong ≤ 3 s theo tốc chạy hiện tại.
  - HP hiệu dụng = (HP + khiên) / hệ số thủ theo cấp và đồ.
  - DPS = DPS chuỗi chiêu gốc × hệ số sát thương theo cấp và đồ.
- **Lính**: chỉ tính sát thương thật lên tướng (HP lính × 10/8 dmg/s cho cận chiến/tầm xa).
  - Lính địch chỉ tính khi đang nhắm một tướng ta và trụ ta không bắn nó (`isEnemyMinionThreatToTeam`; cũng dùng cho thiên lệch lính ±0,12 của điểm cũ).
  - Lính ta tính khi nhắm tướng địch.
- **Trụ nhà** được tính khi điểm giao tranh nằm trong vòng trụ, hoặc khi ta đứng trong vòng + 4 m và điểm giao tranh trong vòng + 9 m.
  - Trụ bắn tướng địch gần nó nhất, hoặc tướng nó đang bắn; tướng ẩn trong bụi/sương ngoài vòng không tính.
  - Thời gian bắn dự kiến T = HP hiệu dụng địch / DPS ta, kẹp vào [2, 4] s.
  - Số phát = ⌊T⌋ + 1; mỗi phát = 12% maxHp (giảm theo cấp), tăng nhiệt +25%/phát (tối đa +100%).
  - Lượng sát thương này trừ thẳng vào HP hiệu dụng của tướng đó.
- **Tỷ lệ và điểm nhóm**:
  - `ratio` = sức mạnh ta / sức mạnh địch.
  - `groupAdv` = ratio − 1 nếu ratio ≥ 1, ngược lại 1 − 1/ratio; kẹp [−2, 2].
- **Điểm lợi thế cuối** = max(điểm cũ, groupAdv − 0,6 nếu cạnh trụ địch không an toàn).
  - Sàn này chỉ áp dụng khi phe ta có ≥ 2 tướng (HP ≥ 20%) trong giao tranh, hoặc trụ nhà đang góp sức.
  - 1v1 ngoài trụ giữ nguyên điểm cũ, nên các ngưỡng −0,25 / −0,10 / +0,10 không đổi.
- **Áp đảo** (`outnumber`): ≥ 2 tướng ta (HP ≥ 20%) đấu 1 tướng địch, hoặc ratio ≥ 1,6.
  - Khi áp đảo, không vào SỐNG CÒN vì một kẻ rượt (bỏ qua mọi trigger trừ trụ địch bắn mình hoặc kẻ tấn công núp sau trụ địch).
  - Ngoại lệ: HP ≤ 20% và không có đồng minh trong 6 m.
  - Một cuộc rút lui đang chạy dừng ngay; ngưỡng vào GIAO TRANH hạ xuống −0,10.
- **Phục kích 19c**: không dựng phục kích với kẻ đã sát ≥ 2 bot ta (≤ 9 m) — đánh luôn. Phục kích đang dựng sẽ "bung" ngay khi ≥ 2 người tham gia đã ≤ 9 m từ mục tiêu hoặc mục tiêu đang đánh một người trong nhóm.

### 11.2 Dồn sát thương & lặn trụ ngắn
- **Dồn sát thương** (`isTeamFocusKill`):
  - Điều kiện: tổng sát thương có sẵn trong 2,5 s (chiêu đang sẵn, tính cả đường đi, `estimateAvailableBurstDamageInWindow`) của các tướng ta trong 10 m quanh địch ≥ HP + khiên của nó.
  - Chấm điểm 20b: +260 cho mục tiêu giết được ngay, +90 nếu đồng minh trong 10 m đang đánh nó, +150 nếu nó đứng trong vòng trụ ta.
  - Đổi mục tiêu: chuyển sang mục tiêu giết được ngay lập tức (bỏ qua 36 nhịp giữ) nếu mục tiêu hiện tại không giết được và mục tiêu mới ≤ tầm + 4 m.
  - Vào/giữ GIAO TRANH với mục tiêu này bất kể ngưỡng lợi thế.
- **Lặn trụ nhóm** (`estimateTeamFinishUnderTower`, gọi đầu `canDiveEnemyTower`): các tướng ta trong 10 m quanh mục tiêu (≥ 2 người, gồm bản thân) phải thỏa cả ba:
  - giết được nó trong ≤ 2 s;
  - tổng HP của họ ≥ 2 × sát thương trụ trong 2 s (3 phát có nhiệt);
  - mỗi người lặn còn HP > sát thương trụ 2 s + DPS mục tiêu × 2 s.
- **Giữ cú lặn đã bắt đầu**: đã nhắm mục tiêu và ở ≤ 6 m thì chỉ cần 80% HP mục tiêu là đủ, để không bật/tắt theo từng nhịp.
- **Rời trụ**: mục tiêu chết thì không còn điều kiện lặn, nên lớp trụ cũ (`survive_tower`) kéo bot ra khỏi vòng ngay.

### 11.3 Giữ trụ nhà
- **Điều kiện "giữ trụ"**:
  - bot ở trong vòng trụ ta + 4 m;
  - HP > 25%;
  - kẻ đe dọa thấy được (đang đánh mình, hoặc tướng địch gần nhất) ở trong vòng + 9 m;
  - không có kẻ bắn ẩn;
  - trụ địch không bắn mình.
- **Khi giữ trụ**:
  - Chỉ vào SỐNG CÒN khi lợi thế (đã tính trụ) ≤ −0,25, cả với kẻ đang đánh mình.
  - Một cuộc rút lui đang chạy chỉ dừng nếu HP ≥ 40%.
  - Không bỏ đi hồi máu theo ngưỡng thường khi địch còn gần.
- **Ưu tiên mục tiêu**:
  - Tướng địch trong vòng trụ ta (hoặc đang bị trụ bắn) được +150 điểm và luôn được vào GIAO TRANH.
  - Tướng đứng ngoài vòng + 3 m mà không đánh mình thì không đuổi ra.
- **Chăn lính khi có tướng địch ≤ 20 m (MỤC TIÊU)** (`leashToOwnTower`):
  - lệnh đi ra ngoài vòng bị kéo về vòng − 1 m;
  - mục tiêu lính ngoài vòng + 1,5 m bị bỏ;
  - không phát lệnh đi < 0,6 m.

### 11.4 Đẩy trụ sau giao tranh (`updatePostFightPush`)
- **Bắt đầu**: ≥ 2 tướng địch chết trong 12 s do phe ta giết hoặc hỗ trợ (sự kiện `death`), và ≥ 3 tướng ta còn sống trong 20 m.
- **Mục tiêu**: trụ/Tổng đàn địch gần nhất (không bất tử) có ≥ 1 lính ta trong vòng + 3 m.
  - Nếu trụ đã an toàn (lính ta đang chịu đòn, `isEnemyTowerSafeToEnter`) thì đánh trụ.
  - Nếu chưa, đứng ngay ngoài vòng nguy hiểm + 1 m chờ lính.
- **Dừng** khi một trong các điều kiện sau xảy ra (lý do ghi trong `getHardDebug().pushMode`):
  - một tướng địch đã chết sắp hồi sinh (`respawnTicks` ≤ 8 s);
  - HP nhóm (đồng minh trong 20 m) < 40%;
  - quá 45 s.
- **Ưu tiên**: GIAO TRANH và SỐNG CÒN vẫn đứng trước; đẩy trụ nằm trong MỤC TIÊU, trước kế hoạch đội.

### 11.5 Đi nhảy cóc của bot khó
Dò 10 bot khó, 3 phút sim, seed 17/23/31; mẫu đếm là đi 1–6 nhịp → đứng 1–2 nhịp → đi.
- **Theo sau đợt lính (MỤC TIÊU)**: điểm đích chỉ nhích ~0,6 m mỗi 8 nhịp, bot tới nơi rồi đứng.
  - Sửa trong `issueSafeMove`: bot khó đang đứng, ở MỤC TIÊU, bỏ qua đích < 1,6 m (`TAM_LO_HOP_DEADBAND_M`). Bot đứng chờ rồi đi một mạch.
- **Chăn lính dưới trụ (11.3)**: lệnh "dừng" xen lệnh đi tạo nhảy cóc mỗi nhịp.
  - Sửa: bỏ lệnh đi < 0,6 m; chỉ một lệnh dừng khi lệnh cũ còn dẫn ra ngoài vòng.
- **Còn lại**: GIAO TRANH bám mục tiêu chậm (bộ thực thi đòn phát bước ~0,46 m mỗi 4 nhịp). Phần này nằm trong `ai.ts`, ngoài phạm vi; về hình ảnh đã được che bởi hysteresis chạy của 21b.

**Kiểm chứng**: `src/game/__tests__/tamLoAi21d.test.ts`. Bộ điều khiển khó thật lái bot; một não "bóng" đọc lớp quyết định. Vị trí được tìm trên dữ liệu bản đồ hiện tại.
- (a) 3 bot HP 62–70% bị 1 địch đầy máu rượt ngoài trụ: không ai vào SỐNG CÒN, cả 3 đánh trả ≤ 1 s.
- (b) 3 bot vs địch 40% trong vòng trụ địch: lặn, giết, cả nhóm ra khỏi vòng ≤ 2 s sau khi giết.
- (c) bot 70% trong vòng trụ nhà vs 6 lính + 1 tướng: không rút, không ra quá vòng + 4 m, đánh tướng ≤ 1 s sau khi nó vào vòng/đánh mình.
- (d) giết 2 tướng, 3 bot còn sống: bật chế độ đẩy và đánh trụ có lính ta.
- (e) bot 15% một mình bị rượt: vẫn SỐNG CÒN ≤ 0,5 s.

### 11.6 Khớp với nav 21c
- `tamLoNavPolyline` truyền `world.structures` vào `tamLoNextWaypoint`. Liên quan: lộ trình thoát căn cứ, `pointAlongNavRoute`.
- Các kiểm tra đường đi của chính bot (`isTamLoSegmentClear(self…)`) đổi sang `isTamLoNavSegmentClear`, có tính vòng công trình và đống đổ nát.
- `collectAvoidCircles` thêm một vòng quanh công trình đã sập: `tamLoStructureBlockRadius` + bán kính thân + 0,25 m.

## 12. 22b: Đánh trụ khi lính ta đỡ đòn, Về thành (B) an toàn

### 12.1 Đánh trụ địch dưới che chắn của lính (`updateTowerSiege` / `executeTowerSiege`)
Chạy trong MỤC TIÊU (đi đường, đẩy 21d), trước bước rút khỏi vòng trụ đang giữ. Kế hoạch đội quan trọng (DEFEND_LANE, PUSH_TOWER có chờ tập hợp, AMBUSH) vẫn đứng trước. Debug: `getHardDebug().siege`.
- **Vào** trụ gần nhất trong 22 m khi đủ cả năm điều kiện (`isTamLoTowerSiegeOpen`):
  - trụ không bất tử;
  - trụ đang bắn lính ta;
  - trong vòng có ≥ 2 lính ta, hoặc 1 lính ≥ 50% HP;
  - không tướng địch nhìn thấy, hoặc nhớ trong 3 s, trong 12 m quanh trụ (`TAM_LO_SIEGE_HERO_RADIUS_M`, `TAM_LO_SIEGE_HERO_MEMORY_TICKS`);
  - HP bot ≥ 40% (`TAM_LO_SIEGE_ENTER_HP`).
- **Rời ngay** khi một trong các điều kiện sau xảy ra:
  - trụ chuyển sang bắn bot;
  - trụ sắp chuyển (`isTamLoTowerAboutToSwitch`: không còn lính, hoặc lính cuối < 25% HP);
  - có tướng địch trong 12 m quanh trụ;
  - HP < 35% (`TAM_LO_SIEGE_LEAVE_HP`).
- **Chống chập chờn**: các quyết định khác (vào, hoặc rời vì hết điều kiện che chắn) giữ ít nhất 36 nhịp (`TAM_LO_SIEGE_HOLD_TICKS`). Sau khi rời, bot tiếp tục đi ra khỏi vòng nguy hiểm + 1 m của trụ đó trong 36 nhịp.
  - Lý do: ở mép vòng, các điều kiện bật tắt liên tục làm bot đi ra đi vào.
- **Chỗ đứng**: phía lính ta (theo trọng tâm lính), không gần trụ hơn lính ta gần nhất. Đến tầm thì phát đòn: kỹ năng sát thương với cấu hình khó, đòn thường/kỹ năng đánh công trình với cấp khác. Bước cuối để sim tự áp sát quanh thân trụ.
- **Rời đi**: chạy tới vòng nguy hiểm + 2 m, theo hướng ra xa trụ.
- **Lý do ngưỡng**:
  - 40% vào / 35% ra tạo khoảng trễ;
  - 12 m và 3 s là tầm một tướng địch tới kịp để chặn trong lúc trụ đổi mục tiêu;
  - "lính cuối < 25% HP" là khoảng một phát trụ, nên bot ra trước khi trụ quay sang.

### 12.2 Về thành an toàn (`isHardRecallSafe`, `hardSafeRecallPoint`)
Bot khó chỉ bấm B khi đủ cả bốn điều kiện:
- không tướng địch nhìn thấy trong 22 m (`TAM_LO_SAFE_RECALL_VIS_M`);
- không địch nhớ được (mất dấu hoặc kẻ đánh ẩn) trong 18 m trong 4 s gần nhất (`TAM_LO_SAFE_RECALL_MEM_M`, `TAM_LO_SAFE_RECALL_MEM_TICKS`);
- đứng trong vùng an toàn (`inOwnSafeZone`), là một trong các chỗ sau:
  - gần bệ hồi sinh;
  - trong vòng một trụ ta còn sống;
  - sau tuyến trụ ta, tức gần nhà hơn trụ ta gần nhất 2 m;
- khoảng cách tới địch gần nhất (thấy hoặc nhớ) ≥ tốc độ chạy của nó (tính cả Khinh công) × 6 s về thành + 4 m (`TAM_LO_SAFE_RECALL_MARGIN_M`).
  - Lý do: địch không kịp chạy tới cắt B.

Nếu chưa đủ điều kiện, bot đi tới điểm an toàn trước: trụ ta còn sống gần nhất không xa nhà hơn bot, lùi 4 m về phía nhà (`TAM_LO_SAFE_RECALL_BACK_M`); không có thì về bệ. Quy tắc này dùng cho cả rút SỐNG CÒN lẫn về mua đồ.

**Trong lúc đang vận B**: tướng địch xuất hiện trong 18 m (`TAM_LO_RECALL_CANCEL_ENEMY_M`) thì bot hủy B.
- Địch > 10 m: đi tiếp tới điểm an toàn kế tiếp. Gần hơn: chạy theo đường rút khó cũ.
- Sau một lần B bị hủy, bot không B lại tại chỗ; phải đi ≥ 8 m (`TAM_LO_RECALL_RETRY_MOVE_M`) hoặc vào vòng trụ ta trước.

Bot dễ và thường không đổi.

### 12.3 Kiểm chứng (`src/game/__tests__/tamLoAi22b.test.ts`, mỗi kịch bản ≤ 15 s sim)
- (a) 3 lính ta trong vòng trụ đỏ, trụ đang bắn lính, không tướng địch: bot đánh trụ trúng ở nhịp 93 (< 2 s), trụ mất máu, trụ không bắn bot lần nào.
- (b) như (a) nhưng có tướng địch đứng cách trụ 6 m: bot không vào vòng (gần nhất 14,4 m so với vòng 12,2 m).
- (c) đang đánh trụ, đợt lính sập (lính cuối 10% HP): bot ra khỏi vòng, trúng tối đa 1 phát trụ.
- (d) bot 20% HP ở giữa bản đồ, địch thấy được ở 15 m: không B tại chỗ, đi về qua trụ ta. Không có lần B nào khi địch trong 22 m hoặc ngoài vùng an toàn.
- (e) bot 20% HP trong vòng trụ ta, không địch trong 22 m: B ngay nhịp đầu.
- Test cũ chỉnh theo luật mới (không nới ngưỡng):
  - 16aq: địch 20 m chưa được B; B khi địch rời đi hẳn và hết trí nhớ 4 s. Bot đánh trụ được đặt thật sự trong tầm đánh (chỗ cũ cách tâm 4,5 m nằm ngoài tầm, trước đây test chỉ qua nhờ bot bật Khinh công chạy khỏi trụ).
  - 16ar: điểm "giữa bản đồ vẫn B" đổi thành "trong vòng trụ ngoài giữa của ta".

## 25. Đi rừng (vai trò `roam`) và cắm Mắt canh

Mã: `src/game/aiTamLoJungle.ts` (hàm thuần), lớp gọi trong `createTamLoAiBrain` (`runJungleLayer`, `maybeWardCommand`), số liệu theo độ khó ở `TAM_LO_JUNGLE_CONFIG` (`aiConfig.ts`). Kiểm thử: `src/game/__tests__/tamLoAi25.test.ts`.

- **Chọn người đi rừng:** bot (không bao giờ là người chơi) có điểm đặc tính rừng cao nhất trong số bot đang trong trận; các bot còn lại chia đường theo `LANE_AFFINITY`. Điểm lấy từ dữ liệu kỹ năng thật (v2 Tam Lộ): dọn nhanh AoE/DoT 25/nguồn, hồi máu/khiên 15/nguồn (trần 30), khống chế 10/nguồn (trần 20), lướt 15 / nhảy xa 10, máu gốc ±8, dồn sát thương ≤8. Hiện tại: ninja 56, quyenSu 51, daoKhach 51, daiPhu 48, kiemKhach 37, thietThuong 33, cungThu 29, bachPhong 19. Vai trò khóa sau 20 s nên người đi rừng chết/rời trận thì không ai thay.
- **Thứ tự ưu tiên (mỗi chu kỳ tính lại):** mục tiêu lớn G/H → gank → xâm lăng (khó trở lên) → Dã miêu ≤10 m → cuối trận đi cùng nhóm đồng minh đông nhất → dọn bãi theo lộ trình. Chạy sau các nhánh khẩn cấp/giao tranh/thủ trụ/đẩy trụ/kế hoạch đội; không có việc thì về logic du kích cũ.
- **Lộ trình:** bắt đầu bằng bãi buff (B Xanh hoặc E Đỏ), tối đa 4 bãi, kết thúc sát đường muốn gank (chi phí = quãng đi + 3 × khoảng cách tới đường). Dễ: chuỗi cố định B, A, C, D, E, F. Bãi chỉ vào lộ trình khi hồi sinh trước lúc tới nơi + 10 s (lần đầu trước 1:00: chờ tới 60 s, vừa chờ vừa đổi chỗ để không đứng yên).
- **Đánh bãi:** chiêu AoE/độc khi ≥2 quái trong bán kính; tướng xa đánh lùi trong vòng xích; buff/boss có tướng địch ≤14 m thì giữ chiêu dồn tới khi đủ kết liễu.
- **28 — Bắt đầu / không bỏ dở bãi** (`estimateTamLoCampFight`, `shouldStartTamLoCamp`, `shouldHoldTamLoCamp`; kiểm thử `tamLoAi28.test.ts`): ước tính dọn bãi = quái chết lần lượt từ ít máu nhất với DPS gốc × cấp × đồ × 0,8; mỗi quái đánh mình tới khi chết (sát thương đã nhân hệ số k, cả cú dậm Bắc Hải; Dị nhân lớn tính thêm 5 con nhỏ). Dọn bãi một mình (lộ trình / xâm lăng / bãi cạnh đường) chỉ **bắt đầu** khi sát thương nhận dự kiến < 70% (máu + khiên hiện tại + bình máu dùng được trong lúc đánh, 30%/bình/10 s); không đạt thì bỏ bãi đó khỏi lộ trình 20 s. Đã vào trận với bãi thì **giữ** tới khi xong nếu bãi còn ≤35% tổng máu, hoặc phần còn lại vẫn qua luật bắt đầu; chỉ buông khi máu < 20% hoặc có tướng địch ≤10 m (hoặc ≤16 m đang lao tới). Luật giữ chạy trước các nhánh rút lui / về thành mềm / về mua đồ — chính các nhánh này (ngưỡng về thành mềm 45–50%, rút 30–35%) trước đây kéo bot bỏ bãi giữa chừng.
- **Gank:** mục tiêu trên đường (≤10 m) và lấn qua giữa bản đồ, hoặc ≤60% máu, hoặc đang thắng đồng đội (máu hơn 15%); khoảng cách ≤40 m (thường 30, siêu khó 45, dễ 20), máu mình ≥50%, hồi 20 s giữa hai lần (thường 35, dễ 90), chỉ khởi phát khi đang ở trong rừng (cách đường ≥8 m) và mục tiêu xa hơn 12 m; bỏ nếu mục tiêu dưới trụ mà không lặn được (luật lặn trụ cũ). Khó/siêu khó còn có kế hoạch phục kích đội (19c).
- **Theo dõi & xâm lăng (khó/siêu khó):** nhớ lần cuối thấy người đi rừng địch (30 s). Thấy cách bãi địch ≥45 m, mình ≥60% máu, sức 1v1 không kém, không tướng địch nào ≤25 m quanh bãi, bãi không chạm vòng trụ địch → vào ăn bãi địch ≤40 m, cắm mắt ở lối vào. Thấy người đi rừng địch ≤18 m quanh một đường → bot đường đó lùi về nửa sân nhà 10 s.
- **Mục tiêu lớn:** 45 s trước khi G/H (hồi) sinh, người đi rừng tới điểm chờ cạnh hố (7–10 m, có đường thẳng vào hố), cắm mắt; khó/siêu khó thêm 2 đồng minh gần nhất không bị ép (≤45 m, ≥50% máu). Đánh khi đồng minh ≥ số địch thấy, máu nhóm ≥50%, đủ người: Viking 2, Bắc Hải 3 (cuối trận 2). Thua quân số/máu nhóm <40% → bỏ 15 s.
- **Cuối trận:** từ 12:00 hoặc sau lần hạ Bắc Hải đầu tiên: đi cùng nhóm đông nhất, chỉ dọn bãi ≤15 m quanh nhóm/mình. Bot đường được dọn bãi nhà ≤15 m khi hết lính quanh mình (≤20 m), không có tướng địch ≤15 m, ≥60% máu và không phải bãi người đi rừng đang tới.
- **Mắt canh (thường trở lên):** cửa hàng mua khi ở suối (người đi rừng giữ 2, bot đường 1). Cắm: đuổi theo địch vừa biến vào bụi ≤7 m → cắm vào bụi; người đi rừng cắm quanh hố G/H và lối vào rừng địch khi xâm lăng; bot đường qua giữa đường cắm bụi sông/bên hông (cách đường 3–20 m) khi quanh mình 20 m chưa có mắt. Mỗi bot hồi 20 s, không cắm trong 10 m quanh mắt đồng minh, điểm cắm qua cùng hàm kiểm tra của sim (`isTamLoWardSpotValid`). Dễ: không mua, không cắm.

## 29. Thủ nhà dứt khoát: thứ tự ưu tiên và quy tắc cam kết

**Lỗi người chơi gặp**: đoàn lính lớn của địch đã sát nhà chính mà bot khó cứ đi tới đi lui.
Dựng lại bằng tay (`src/game/__tests__/tamLoAi29.test.ts`): 8 lính đỏ (2 xe) trong 20 m quanh Tổng đàn xanh, đã vỡ trụ trong giữa và nhà lính giữa, 5 bot ở suối / cạnh nhà / trụ trong trên / trụ trong dưới / giữa bản đồ, ghi lệnh mỗi nhịp.

**Nguyên nhân (trước khi sửa, 12 s)**: số lần quay > 90° là 3 / 20 / 167 / 267 / 1; các bot đứng cạnh nhà gần như không đánh lính.
- **Nhánh MỤC TIÊU "thủ nhà" ↔ "farm lane" giành nhau mỗi nhịp.** Nhánh thủ (`DEFEND_LANE`) chỉ ra lệnh khi bot cách công trình > 10,5 m (chạy vào). Vào trong 10,5 m thì rơi xuống nhánh farm lane. Nhánh farm đuổi lính / đi về đường của mình và kéo bot ra ngoài 10,5 m, rồi nhánh thủ lại kéo vào. Ý định đổi `DEFEND` ↔ `FARM_LANE` từng nhịp.
- **Nhánh `defendInfo`** (tướng địch đánh công trình) có ngưỡng riêng 12,5 m / 9,5 m, cũng rơi xuống farm lane.
- **Kế hoạch đội đổi qua lại.**
  - Đích thủ đổi giữa nhà lính trên và Tổng đàn. Cả hai đều là "công trình căn cứ" nên mỗi lần đổi là một ngắt lớn.
  - Danh sách người thủ được xếp lại theo khoảng cách mỗi lần tính.
  - Sau khi giết một tướng địch, kế hoạch lật `DEFEND_LANE` → `PUSH_TOWER` (phản công) → `DEFEND_LANE` (lính vẫn ở nhà) **mỗi nhịp**.
- **Khoá mục tiêu tướng lật mỗi nhịp** (`drained_by_other`): hai tướng địch cùng đánh bot, nên kẻ "không phải mục tiêu" luôn gây > 15% máu. Bot đổi sang nó, nhịp sau đổi lại.
- **Đứng ở mép tầm**: lệnh "đánh" (sim tự đuổi) xen lệnh "bước tới" mỗi nhịp.

**Thứ tự ưu tiên (bot khó)**: SỐNG CÒN → GIAO TRANH → (MỤC TIÊU:) rời căn cứ địch → thoát vòng trụ địch → **THỦ NHÀ** → đánh trụ có lính đỡ → về thành mềm / mua đồ → phục kích / giữ khoảng cách → đẩy trụ → rừng → farm lane. Giữ bãi rừng (28) không chạy khi đã được giao thủ.

**THỦ NHÀ** (`updateHardDefense` + `executeHardDefense`, một trạng thái chung cho mọi nguồn):
- **Nguồn, theo thứ tự**:
  1. kế hoạch đội giao `DEFEND_LANE`;
  2. tướng địch đánh công trình mà bot được chọn đi thủ;
  3. bot đang đứng trong vùng một công trình bị đe doạ.
- **Một hàm đo đe doạ** `evaluateTamLoStructureThreat`: kế hoạch đội và bot cùng đọc hàm này, không còn hai cách ước tính cho cùng một điều kiện.
- **Vùng thủ**: tầm bắn công trình (nhà lính 12 m), lính tính đe doạ tới +4 m.
- **Đi tới**: điểm giữa công trình và tâm đoàn lính, trong vòng − 3,5 m. Điểm được cam kết, tính lại tối đa 1 lần/giây và chỉ khi lệch > 3 m.
- **Tại chỗ**: bật khi ≤ vòng, tắt khi > vòng + 7 m (`TAM_LO_DEFENSE_SITE_EXIT_EXTRA_M`).
- **Đánh lính**: ưu tiên xe / lính đang đánh công trình / lính sắp chết. Giữ một mục tiêu tới khi nó chết, ra khỏi vùng + 1,5 m hoặc khuất tầm nhìn.
- **Chiêu**: dùng chiêu vùng (độc / Suy Nhược) khi ≥ 3 lính trong vùng ảnh hưởng. Chiêu sát thương dùng khi vùng có ≥ 3 lính.
- **Không đuổi ra ngoài**: điểm đứng bị kẹp trong vòng + 1 m. Khi sim đang tự đuổi mục tiêu thì không ra lệnh bước.
- **Kết thúc**: hết được giao và không còn đe doạ 1,5 s (`TAM_LO_DEFENSE_THREAT_GRACE_TICKS`).
- **Đổi công trình**: cần ≥ 1 s trên công trình cũ. Không đổi khi đang dọn lính tại chỗ, trừ khi lời gọi là Tổng đàn / nhà lính còn mình đang giữ trụ.

**Quy tắc cam kết / trễ (chung)**:
- `updateTamLoDecisionLatch`: trạng thái bật/tắt với ngưỡng vào ≠ ngưỡng ra. Chỉ đổi sau `TAM_LO_DECISION_COMMIT_TICKS` (1 s thực), trừ lý do khẩn cấp.
- **GIAO TRANH**:
  - cam kết `TAM_LO_ENGAGE_MIN_COMMIT_TICKS` 36 → 48 nhịp (1 s thực);
  - giữ mục tiêu trước khi đổi vì "điểm tốt hơn" `TAM_LO_TARGET_MIN_HOLD_TICKS` 36 → 48;
  - đổi vì bị rút máu chỉ sau 1 s và chỉ khi kẻ kia gây sát thương > 1,25 lần mục tiêu hiện tại.
- **Kế hoạch đội**:
  - công trình đang thủ được cộng `TAM_LO_DEFEND_STICKY_PRIORITY` = 60 điểm;
  - người đã được giao giữ chỗ trước người mới;
  - ngưỡng máu: vào thủ ≥ 40%, đã thủ thì ở lại tới 30% (`TAM_LO_DEFEND_JOIN_HP_FRAC` / `TAM_LO_DEFEND_STAY_HP_FRAC`);
  - phản công (`counter_engage`) chỉ khi không còn công trình nào bị đe doạ.
- **Sau sửa** (cùng tình huống, 10 s):
  - mỗi bot quay > 90° tối đa 2 lần;
  - bot thủ tại chỗ đang ra đòn / trúng lính 88–100% thời gian;
  - máu dao động 37–43% không làm bot rời vị trí thủ.

## 30. Dùng chiêu thay vì đánh thường (lính, quái, trụ, tướng)

**Lỗi người chơi gặp**: thủ trụ, lính địch đang đánh trụ, bot khó Cung thủ chỉ bắn đánh thường vào lính.

**Đo** (`src/game/__tests__/tamLoAi30.harness.ts`, dựng tay ≤ 12 s, seed cố định, không AI đấu AI dài): mỗi nhân vật × kịch bản
(a) trụ ngoài giữa đủ máu + 7 lính đỏ đang đánh, (a2) như (a) nhưng trụ còn 35% máu (nhánh THỦ NHÀ 29), (b) farm đường giữa, (c) 1v1 với tướng chỉ khoá
và đánh thường, (c2) 1v1 với bot khó, (d) 2v2, (e) bãi C1 (người đi rừng), (f) Viking cùng đồng đội.
"Tick bỏ phí" = tick đang đánh thường trong khi có chiêu hồi xong, đủ MP, mục tiêu trong tầm (chiêu vùng: ≥ 3 lính/quái hoặc 1 tướng); đòn
đánh thường kết liễu lính/quái và chiêu tốn MP khi MP < 25% không tính. Bảng đầy đủ: `AI30_AUDIT=1 npx vitest run src/game/__tests__/tamLoAi30.audit.test.ts`.

**Nguyên nhân**:
- **Chuỗi đánh thường tự động của sim** (rừng, mục tiêu lớn, cướp last-hit, đánh trụ): các nhánh này khoá mục tiêu với `autoAttack: true`
  và chỉ ra lệnh chiêu khi `self.cast === null`. Sim kết thúc một đòn rồi bắt đầu ngay đòn đánh thường kế tiếp **trong cùng tick**
  (`advanceCast` → lệnh → `updateFighterAction`), nên AI hầu như không bao giờ thấy lúc rảnh. Bỏ phí 67–93% ở (e)/(f).
- **Farm đường**: chọn chiêu theo khoảng cách hiện tại. Lính chỉ cách tầm chiêu 0,5 m thì rơi về đánh thường, rồi nhánh 26a
  "bước không được thì đánh" ra lệnh `normal`, sim tự đuổi và đánh thường. Lệnh bước và lệnh đánh còn xen kẽ từng tick ở mép tầm.
- **Farm đường dưới trụ nhà**: chỉ nhận lính trong 6,5 m. Đoàn lính đang đánh trụ ở 7–10 m thì bot đứng sau trụ chờ khoảng 5 s.
- **`executeHardDefense` (29)**:
  - chỉ dùng chiêu sát thương khi vùng có ≥ 3 lính, ít hơn thì đánh thường;
  - đã đuổi bằng đánh thường (`state === 'chase'`) thì không bao giờ đổi sang chiêu. Đây là đúng trường hợp Cung thủ: 14% tick bỏ phí ở (a2).
- **Tướng tầm xa (ra đòn khoá mục tiêu)**: chế độ giãn cách `approach` giữ chiêu tới khi khoảng cách ≤ 94% tầm. Tướng địch lùi cùng tốc độ thì
  Cung thủ bám ở 8,2 m (tầm 8,25) suốt 10 s mà không bắn phát nào (c2). `emitManagedSkill` cũng chỉ ra chiêu khi khoảng cách ≤ tầm − 0,05.

**Sửa (chỉ hard/superHard, sim không đổi)**:
- `upgradeNonHeroAttacks` chạy cuối mỗi tick của bot khó. Mục tiêu là lính, quái hoặc công trình (tướng vẫn do lớp giao tranh xử lý: combo, kẹp).
  - Lệnh `normal`, hoặc sim đang bật tự đánh, được đổi thành chiêu tốt nhất (`pickTamLoNonHeroAttackSkill`).
  - Khi tự đánh đang bật, chiêu được **xếp hàng** trong 2 tick cuối của đòn hiện tại, để sim không kịp nối đòn thường.
  - Chiêu đơn do nhánh khác chọn được đổi thành chiêu vùng khi đủ mục tiêu.
  - Không động vào tick có lệnh đi / B / cắm mắt / chiêu khác.
  - Không động vào tick nhánh cố ý giữ chiêu (`skillHoldTick`): giữ buff/boss khi có địch, `strike_hold` lúc cướp last-hit.
  - Khi đánh trụ, bước đuổi cuối vẫn dùng đòn thường nhanh (22b), các đòn sau dùng chiêu.
- `pickTamLoNonHeroAttackSkill` chọn theo thứ tự:
  1. đòn thường kết liễu được thì giữ đòn thường;
  2. chiêu vùng (độc, Suy Nhược) khi ≥ 3 mục tiêu, ≥ 2 khi thủ trụ hoặc có lính xe. Có tướng địch ≤ 12 m (`TAM_LO_SKILL_KEEP_CC_HERO_M`) thì giữ chiêu vùng cho tướng;
  3. chiêu sát thương đơn tốt nhất (không bao giờ là lướt, nhảy hay buff), chọn cho mục tiêu chứ không cho khoảng cách hiện tại (dư 2,5 m, sim tự đuổi);
  4. chiêu tốn MP không dùng khi MP < 25%, trừ khi đang giữ nhà lính hoặc Tổng đàn.
- **Farm đường (khó)**:
  - lính đang đánh công trình của ta được nhận từ cả bán kính tìm (11,5 m);
  - chiêu chọn có dư tầm;
  - trong tầm + 1,5 m thì ra lệnh chiêu một lần và để sim đuổi (không còn xen bước/đánh).
- **Thủ nhà (29)**:
  - chiêu sát thương cho mọi lính trong vùng;
  - chiêu vùng khi ≥ 2 lính và không có tướng địch ≤ 12 m;
  - chỉ bỏ qua lệnh khi sim đang đuổi bằng **đúng** chiêu đã chọn.
- **Tầm xa**:
  - `approach` chỉ giữ chiêu khi mục tiêu ngoài tầm + 0,6 m;
  - `emitManagedSkill` ra chiêu tầm xa (≥ 5 m) khi khoảng cách ≤ tầm + 0,6 m, sim tự đuổi phần còn lại.

**Trước → sau** (% tick bỏ phí; seed 3001):

| Nhân vật | a | a2 | b | c | c2 | d | e | f |
|---|---|---|---|---|---|---|---|---|
| ninja | 30 → 0 | 10 → 0 | 40 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 73 → 0 | 93 → 0 |
| quyenSu | 42 → 0 | 16 → 0 | 38 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 68 → 0 | 87 → 0 |
| daoKhach | 36 → 0 | 16 → 0 | 38 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 68 → 0 | 83 → 0 |
| daiPhu | 21 → 0 | 14 → 0 | 34 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | không đánh bãi | 82 → 0 |
| kiemKhach | 30 → 0 | 16 → 0 | 39 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 67 → 0 | 81 → 0 |
| thietThuong | 0 → 0 | 16 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 38 → 0 | 0 → 0 |
| cungThu | 0 → 0 | 14 → 0 | 1 → 0 | 0 → 0 | 0 → 0 (trước: 0 phát bắn) | 0 → 0 | 18 → 0 | 78 → 0 |
| bachPhong | 0 (đánh thường = F1) | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

- **Chiêu đầu tiên**: ở (a) chậm nhất 6,1 s → 1,2 s (5 nhân vật cận chiến/Đại phu trước đây phải chờ 4,5–6,1 s); ở (a2) chậm nhất 3,3 s → 2,0 s.
- **Tick rảnh khi có chiêu sẵn sàng với tướng trong tầm** (cột i của bảng audit) vẫn còn ở hai trường hợp, đều là cố ý:
  - Cung thủ / Đại phu thả diều né cận chiến ((c) 46% / 32%);
  - Đao khách đuổi tướng địch đang chạy về phía trụ địch mà không dùng Thiên Mã (c2 30%). Đây là luật lặn trụ của chiêu áp sát, không phải lỗi đánh thường.

**Kiểm thử**: `tamLoAi30.test.ts` chạy cả 8 nhân vật.
- (a)/(a2): ≤ 15% tick bỏ phí, có chiêu trong 3 s. Riêng Cung thủ: 0 tick bỏ phí.
- (c)/(c2)/(d): ≤ 15% tick bỏ phí và có tung chiêu.
- (e)/(f): ≤ 15% tick bỏ phí.
- Kiểm thử đơn vị cho bộ chọn chiêu: kết liễu, sàn MP, giữ chiêu vùng khi có tướng gần.

## 31. Đánh boss dứt khoát + ưu tiên việc gần trước việc xa

**Lỗi người chơi gặp**:
- bot khó (người đi rừng) đứng đờ trước Viking / Bắc Hải;
- người chơi vào phụ thì bot bỏ đi;
- người + 2 bot cùng đánh boss, bot đánh 1–2 chiêu rồi quay đi.

**Tái hiện** (`src/game/__tests__/tamLoAi31.harness.ts`, dựng tay ≤ 14 s, tướng cấp 8):
- đội xanh có 1 "người chơi" (tier `human`, script: đi tới boss, khoá boss và đánh thường) và 4 bot khó;
- đội đỏ còn sống, đứng trong căn cứ;
- ghi intent / regime / chế độ rừng / lý do / kế hoạch đội của từng bot mỗi khi đổi. Bản ghi đầy đủ: `AI31_TRACE=1 npx vitest run src/game/__tests__/tamLoAi31.diag.test.ts --silent=false`.

**Nguyên nhân** (đo trên HEAD trước khi sửa):
1. **Giữ bãi 28 tính boss như đánh một mình** (`runCampHold` → `campFightEstimate`): chỉ lấy DPS của chính bot, và coi mọi đòn của boss đều trúng nó. Với boss, luật này hầu như không bao giờ qua, nên trận boss chỉ được giữ bởi lớp rừng (`runJungleLayer`). Lớp này chạy **cuối cùng** trong MỤC TIÊU, sau các nhánh:
   - về thành mềm (45%);
   - SỐNG CÒN (30%);
   - về mua đồ;
   - thủ nhà;
   - đẩy trụ / phục kích của kế hoạch đội.

   Nhánh nào bật cũng kéo bot khỏi boss.
2. **Kế hoạch đội gọi đi xa không cân nhắc khoảng cách.** Khi bot được giao `DEFEND_LANE` / `PUSH_TOWER` / `AMBUSH` (`inCriticalTeamPlan`), lớp rừng bị bỏ qua hoàn toàn. Tái hiện: 2 tướng đỏ đánh trụ ngoài Dưới cách 75 m. Bot đứng ở Viking (helper) bỏ boss ngay nhịp đầu, chạy đi thủ và không đánh boss phát nào.
3. **`runJungler` bỏ boss giữa trận**:
   - chỉ giữ mục tiêu lớn khi máu bot ≥ 40% (xét lại mỗi chu kỳ);
   - bỏ boss 15 s khi máu trung bình nhóm < 40%. Trung bình này **tính cả người chơi đang đỡ đòn**, nên người chơi vào phụ, mất máu, là bot bỏ đi.

   Trước khi sửa, Bắc Hải: người đi rừng còn 32% → RECALL khi boss còn sống.
4. **Danh sách helper tính lại mỗi chu kỳ** (`pickTamLoObjectiveHelpers`: ≥ 50% máu, 2 bot gần nhất ≤ 45 m). Helper bị loại khi:
   - máu xuống dưới 50%; hoặc
   - một bot khác đi ngang qua gần hơn.

   Bị loại thì nó về đường.
5. **Đứng đờ**:
   - Viking cần 2 người, Bắc Hải cần 3. Người chơi chỉ được đếm khi đã vào trong 16 m.
   - Không có giới hạn thời gian chờ: trước khi sửa, khi không ai tới, bot đứng ở điểm chờ suốt 12 s.
6. **Lớp phủ cướp last-hit (27) và đập mắt (26a)** chạy sau bộ quyết định nên vẫn có thể chen vào. Đã chặn trong lúc cam kết boss (phòng ngừa).

**Điểm ưu tiên theo khoảng cách** (`src/game/aiTamLoPriority.ts`, hàm thuần):
- `điểm = giá trị × hệ số khoảng cách × (1,4 nếu là việc đang làm dở)`.
- Hệ số khoảng cách: 1,0 trong 12 m, giảm tuyến tính còn 0,5 ở 60 m, sau đó giữ 0,5.
- Việc cấp bách: `giá trị × 3`, không giảm theo khoảng cách.
- Chỉ đổi việc khi việc mới có điểm cao hơn việc đang làm (đã cộng 40%), qua latch 29 (≥ 1 s; việc cấp bách không phải chờ).

| Việc (`TamLoTaskKind`) | Giá trị | Cấp bách khi |
|---|---|---|
| `defendBase` (Tổng đàn / nhà lính / trụ trong) | 100 | `evaluateTamLoStructureThreat(...).triggered` |
| `rescueAlly` | 90 | đồng đội < 25% máu, có tướng địch ≤ 8 m quanh nó, mình cách ≤ 25 m |
| `bossContested` (boss / bãi buff phe mình bị tướng địch đánh, không ai của ta ở đó, ≤ 45 m) | 85 | luôn |
| `bossBacHai` | 80 | — |
| `bossViking` | 70 | — |
| `defendTower` (trụ ngoài) | 45 | — |
| `pushTower` | 45 | — |
| `gank` / `ambush` | 40 | — |
| `buffCamp` | 35 | — |
| `camp` | 25 | — |
| `laneFarm` | 20 | — |
| `shopRecall` | 15 | — |

Ví dụ:
- Đang đánh Viking ngay tại chỗ: 70 × 1,4 = 98.
- Trụ ngoài bị đánh ở 75 m: 45 × 0,5 = 22,5, nên bot ở lại.
- Tổng đàn bị đoàn lính lớn đánh: 300, nên bot đi ngay.
- Đang dọn bãi thường (25 × 1,4 = 35) mà trụ ngoài cách 5 m bị gọi thủ (45): bot đi thủ. Trụ đó cách 40 m (45 × 0,71 = 32): bot dọn bãi xong rồi mới đi.

Áp dụng ở các chỗ:
- cam kết boss (dưới);
- giữ bãi 28 khi được giao thủ: trước đây bỏ bãi ngay, giờ chỉ bỏ khi lệnh thủ có điểm cao hơn bãi (`campHoldYieldsToDefense`);
- nhận / từ chối lệnh kế hoạch đội khi đang ở boss (`declinesPlanCall`);
- người đi rừng chọn giữa bãi đang đánh dở và mục tiêu lớn ở xa (`near_camp_first`).

**Sửa** (chỉ hard/superHard, sim không đổi):
- **Đếm người tham gia boss** (`bossParticipants`): mọi đồng minh còn sống, gồm cả người chơi thật, thoả một trong các điều kiện:
  - ở trong 10 m quanh boss;
  - đang khoá boss;
  - đang bị boss đánh;
  - gây sát thương lên boss trong 3 s gần nhất.

  **Ước tính theo nhóm** (`estimateTamLoBossGroupFight`):
  - boss chết theo tổng DPS của cả nhóm;
  - bot chỉ nhận đòn khi đang là mục tiêu của boss (boss giữ mục tiêu), cộng cú dậm vùng của Bắc Hải khi đứng trong vùng.
- **Cam kết boss** (`runBossCommit`): chạy trước mọi nhánh rút lui / về thành / mua đồ / kế hoạch đội / cướp last-hit.
  - **Vào cam kết** khi bot đã vào trận boss và:
    - nhóm ≥ 2 người phe mình; hoặc
    - ước tính nhóm cho thấy bot chịu được (< 70% máu + bình).
  - **Ra cam kết** khi:
    - máu < 20%;
    - tướng địch đông hơn phe mình trong 15 m;
    - boss reset / chết;
    - có việc ở xa thắng điểm (`findFarJob`).

    Lối ra "mềm" giữ ít nhất 1 s (latch 29), lối ra cấp bách thì ra ngay.
- **Lệnh kế hoạch đội khi đang ở boss**: bot đứng trong 20 m quanh một boss đang sống. Boss đó phải thoả một trong các điều kiện:
  - đang bị đánh;
  - là việc objective / helper của bot;
  - có ≥ 2 người phe mình ở hố.

  Khi đó lệnh `DEFEND_LANE` / `PUSH_TOWER` / `AMBUSH` chỉ được nhận nếu có điểm cao hơn boss. Từ chối thì có latch 1 s, và lệnh cấp bách vẫn được nhận ngay.
- **Không đứng đờ** (người đi rừng và helper):
  - Đã ở điểm chờ > 4 s mà không ai (kể cả người chơi) dự kiến tới trong 10 s: bỏ boss 20 s và làm việc khác. Người đi rừng bỏ thì helper cũng bỏ (`intel.objGiveUpCamp`).
  - "Đang tới" nghĩa là đồng minh đang tiến về hố với tốc độ ≥ 85% tốc chạy, hoặc là helper được chọn. ETA = (khoảng cách − 16 m) / tốc chạy.
  - Người đi rừng, trong lúc chờ người còn > 5 s nữa mới tới: dọn bãi phe mình trong 25 m quanh hố.
  - **Có đồng đội tới thì vào đánh ngay**: bắt đầu khi đủ số người cấu hình, hoặc khi có ≥ 2 người ở hố mà ước tính nhóm cho thấy bot đỡ đòn chịu được. Helper cũng tự bắt đầu theo cùng luật, không cần chờ người đi rừng.
- **Helper giữ việc** một khi đã được chọn (≥ 30% máu, không có tướng địch trong 12 m). Danh sách 2 bot gần nhất đổi cũng không kéo helper đi nữa.

**Kiểm thử** (`tamLoAi31.test.ts`, seed 3101 / 3117):
- đơn vị: hệ số khoảng cách, cộng 40%, cấp bách, luật cam kết, luật bỏ chờ;
- (a) Viking: người đi rừng đánh trong ≤ 1,5 s sau khi người chơi tới (thực tế đánh trước cú đánh đầu của người chơi) và không rời;
- (a) Bắc Hải: đánh ≤ 1,5 s sau cú đánh đầu của người chơi, không rời;
- (a) không ai tới: bỏ chờ ở 5,9 s (trước khi sửa: đứng suốt);
- (b) Viking / (c) Bắc Hải đủ máu: cả 2 bot ở lại tới khi boss chết hoặc ≥ 12 s đánh liên tục;
- (b) có trụ ngoài xa bị đánh: không bot nào rời boss (trước khi sửa: helper bỏ đi ngay ở 0 s);
- (b) bot 60% máu: ở lại tới khi boss chết (sàn 20%);
- (d) đồng đội ở đường xa bị đánh nhẹ: ở lại;
- (e) Tổng đàn bị đoàn 8 lính: bot rời đi thủ ngay khi được giao (0 s sau lệnh, ≤ 1,5 s).

## 33. Giao tranh nhóm dứt khoát, rỉa máu tầm xa, căn cứ địch, hết đứng đờ cạnh người chơi, giờ tới boss

Chỉ `tamLo`, `hard`/`superHard` (không sửa `src/sim`, không đổi `easy`/`normal`; AI dùng `aiRng`).
Tái hiện & kiểm chứng: `src/game/__tests__/tamLoAi33.test.ts` (dùng lại `src/game/__tests__/tamLoAi33.harness.ts`, kịch bản dựng tay ≤ 12 s sim, seed cố định, không AI-vs-AI dài).

### Nguyên nhân & sửa (theo từng mục)

1. **3v3 không vào hỗ trợ** (`aiTamLo.ts`: `decideTamLoHardState`, `ai.ts`: `cungThu`/`daiPhu`/`daoKhach` gated theo `managed`):
   - **Nguyên nhân**: (a) ngưỡng vào `GIAO TRANH` (+0,10) và kích hoạt `SỐNG CÒN` không xét riêng trường hợp đồng minh (gồm người chơi thật) đang đánh tướng địch ngay trong 12 m mà lực lượng nhóm chưa thua rõ; (b) `shouldAvoidLongCommit` (`aiTamLo.ts`) trả `true` gần như mọi lúc với mục tiêu > 520 HP hoặc đang áp sát, và `ai.ts` (`cungThu` / `daiPhu`) luôn đặt `intendedKepNextCast = true` khi có `kepBank` → kẹp hủy liên tục (0 đòn trúng trong 6 s với Cung thủ ở 7,8 m!); (c) `daoKhach` không dùng `thienMaQuangHuyet` để lao vào giao tranh khi `nhietDan === 0`, lại kẹp `daoPhap` đầu tiên → trễ > 2 s.
   - **Sửa**: thêm `allyEngagedCommit` (đồng minh trong 12 m đang đánh/bị đánh bởi tướng địch thấy được, `ratio ≥ 0,72` hoặc `outnumberHold`, `selfHpFrac ≥ 0,35`, không bị trụ bắn): chặn `survive_disadvantage` khi chưa thua rõ (`groupAdv > −0,5`), hạ ngưỡng vào `GIAO TRANH` xuống −0,25 và cam kết bằng latch 29 (`TAM_LO_ENGAGE_MIN_COMMIT_TICKS = 48`). Thêm `preferImmediateRelease` vào `ManagedCombatPolicy` để bot vào giao tranh nhóm xả chiêu / `thienMaQuangHuyet` ngay (không kẹp nhá rỗng), và `shouldAvoidLongCommit` trả `false` khi có đồng minh đứng trước / `allyEngagedCommit` / bị áp sát hết đường thả diều / giữ trụ nhà.
   - **Trước → sau**: `1a` (người 78% lao vào 3 địch đầy máu): bot 1 trễ `2,06 s → 0,73 s` (`8` đòn, `0` tick `survive`); bot 2 (Cung thủ) `0 đòn → 0,21 s` (`7` đòn, `0` tick `survive`). `1b` (lợi thế): `1,65 s / 4,48 s → 0,73 s / 0,23 s`.

2. **Rỉa máu tầm xa** (`aiTamLo.ts`: `execute` `survive`, `awarenessDecision === 'space'`, `pickRangedPokeSkill`, `preferImmediateRelease`):
   - **Nguyên nhân**: (a) nhánh `space` lấy `safeSpaceDist = max(oppAtkR + 2,2, oppThreat + 1,2, ...)` trong đó `oppThreat` tính cả chiêu lướt 8–9 m → lớn hơn tầm Cung thủ (8,25 m) và Đại phu (6 m), nên bot chỉ chạy lùi mà không bắn; (b) trong `survive_disadvantage`, bot đánh xa 1v2 ở tầm tối đa chạy thẳng không bắn; (c) trong `2b`, `daiPhu` tung `suyNhuoc` (90 tick, 0 sự kiện sát thương) rồi kẹp hủy `thanChuong` suốt phần còn lại.
   - **Sửa**: nhánh `space` dùng tầm đánh thường `enemyNavThreatRange` (không tính chiêu lướt tầm xa); thêm `pickRangedPokeSkill` (chỉ dùng đòn nhanh: `≤ 100` tick ở `space`, `≤ 64` tick ở `survive` để không tự khóa 3,75 s với `thanChuong`) và khóa `pokeCastActive` để không tự hủy phát rỉa ở tick kế tiếp, bắn xong thì lùi giữ khoảng cách (kèm `kinhCong` khi địch áp sát). Trong `engage`, `daiPhu` xả `thanChuong` ngay sau khi `suyNhuoc` đã dính mục tiêu; `cungThu` chỉ xả `lienTien` ngay trong 1v1 khi `closing ≤ 0,015` và đủ xa (giữ nguyên độ an toàn `18b-T2`: `77,4%` trong band, còn `100%` HP).
   - **Trước → sau**: `2a` (Cung 1v2): `0 → 2` đòn (`2,4%` mất máu); `2b` (Đại phu + lính): `0 → 2` (1 `thanChuong`/`hit` + `suyNhuoc`, `5,4%` mất máu); `2b2` (Đại phu 1v2): `0 → 1` đòn (`2,7%` mất máu); `2c` (Cung + lính): `0 → 3` đòn (`2,4%` mất máu).

3. **Lảng vảng bậc tam cấp đường giữa gần căn cứ địch (Đỏ) & đẩy nhà chính** (`aiTamLo.ts`: `getEnemyTowerSafeRadius`, `computePushRallyPoint`, `findPushableEnemyStructure`, `decideTamLoHardState`, `isSelfInEnemyBase`, `executeObjectiveMode`):
   - **Nguyên nhân**: (a) `getEnemyTowerSafeRadius` tính cả Tổng đàn (`attackRange = 11,5 → 15,25 m` giả, trong khi sim không cho Tổng đàn/nhà lính bắn) và nhà lính (`2,625 m` giả) là vùng cấm; `computePushRallyPoint` cũng đứng lùi `17,75 m` trước Tổng đàn; (b) `isInEnemyCore` (30 m) chặn giúp người chơi solo Kiếm khách cạnh nhà lính giữa dù trụ trong 210 đã vỡ; `isSelfInEnemyBase` (36 m / 42 m) đẩy bot về `(33, 33)` rồi `jMode = 'group'` kéo ngược vào `(40, 40)` lặp 5 lần/6 s; (c) `findPushableEnemyStructure` bỏ qua nhà lính/Tổng đàn khác đường hoặc khi có 1 địch trong 14 m; (d) nhánh `push` dùng `autoAttack: false` nên bot mắc kẹt ở đống đổ nát trụ 210 (`bot 1` đứng `3,63 s`, `0` đòn ở `3a`).
   - **Sửa**: `getEnemyTowerSafeRadius` trả `0` với công trình không bắn (`structureKind !== 'tower' || attackRange <= 0`); `computePushRallyPoint` chỉ lùi `radius + 4,5 m` với nhà lính/Tổng đàn; `findPushableEnemyStructure` xét nhà lính dễ vỡ ≤ 24 m và Tổng đàn có lính ta áp sát ≤ 42 m (bất kể `activeLane`) và cho phép đẩy khi lực lượng quanh công trình có lợi thế; `isInEnemyCore` cho phép hỗ trợ đồng minh đang đánh bên trong căn cứ địch ngoài vùng suối và ngoài vòng trụ còn sống (`allyN >= 2 && outnumberHold`, hoặc `allyEngagedCommit`, cách ≤ 13,5 m — không phá luật 18d-c đuổi solo về suối); `isSelfInEnemyBase` chỉ ép rời khi không có công trình/đồng minh đang đẩy hợp lệ; nhánh `push` bật `autoAttack: true` khi bước đi bị kẹp quanh đống đổ nát hoặc ở trong `effRange + 4,5 m` của công trình không bắn.
   - **Trước → sau**: `3a` (nhà lính 218 còn 3500 HP, 3 bot + người): bot 1 từ `0 đòn / idle 3,63 s` → `9 đòn / idle 1,50 s`; tổng `24` đòn bot, phá 218 ở `9,25 s` (`maxIdle ≤ 1,79 s`). `3b` (đoàn lính ở Tổng đàn 213): bot 1 từ `0 đòn / idle 4,65 s` → `6 đòn / idle 1,21 s`, bot 2 `3 đòn / idle 1,48 s`. `3c` (bất lợi): lùi `26,1 m / 21,8 m` trong 3 s (`idle ≤ 0,17 s`). `3d` (giúp người solo Kiếm khách cạnh 218): từ `0 đòn`, ping-pong `(36,36)↔(40,40)` → cả 2 bot vào `engage` ngay tick `0`, `0` tick `survive`, `2` đòn/bot, Kiếm khách còn `881/1954` HP.

4. **Bot đứng đờ cạnh người chơi & hỗ trợ đánh bãi gần** (`aiTamLo.ts`: `largestAllyGroup`, `runJungler`, `runLaneBotJungle`):
   - **Nguyên nhân**: cuối trận (`jLate = true` sau 12:00 hoặc khi Bắc Hải đã bị hạ), `runJungler` nhánh `jMode = 'group'` đi tới trọng tâm `largestAllyGroup` (kể cả khi chỉ có 1 người chơi đứng yên), và khi vào trong 6 m thì `return []` mãi mãi (`11,98 s` đứng đờ ở `4a`, `4,65 s` ở `3b`) hoặc kéo bot ngược vào căn cứ địch (`3d`).
   - **Sửa**: `largestAllyGroup` bỏ qua đồng minh nằm trong căn cứ địch mà không có công trình đẩy được; nhánh cuối trận tìm bãi nhà xa hơn (28 m) và chỉ bật `group` khi có ≥ 2 đồng minh (trễ vào > 18 m / ra ≤ 10 m) thay vì bám 1 người chơi; khi ở gần thì trả `null` để rơi về đẩy đường / farm. `runLaneBotJungle`: nếu đồng minh (gồm người chơi) trong 12 m đang đánh quái không phải boss trong 14 m (`HP ≥ 40%`, không có tướng địch ≤ 12 m) thì vào phụ dọn bãi.
   - **Trước → sau**: `4a`: `maxIdle 11,98 s → 1,85 s`, `returnCycles = 0` (không còn ping-pong quanh vòng 8 m). `4b`: `13` đòn phụ người chơi dọn `C1`.

5. **Tụ ở boss trước 20 s** (`aiConfig.ts`: `JUNGLE_HARD`, `aiTamLo.ts`: `pitEnemyGatheringCount`, `objectiveLeadForPit`, `runLaneBotJungle`):
   - **Nguyên nhân**: `objectiveLeadTicks = 45 * 48` áp dụng giống nhau cho cả người đi rừng lẫn 2 đồng minh bất kể quãng đường hay có địch ở hố hay không.
   - **Sửa**: thêm `objectiveHelperArriveLeadTicks = 5 * 48`, `objectiveContestedLeadTicks = 45 * 48`; `JUNGLE_HARD.objectiveLeadTicks = 15 * 48` (`normal` giữ nguyên `45 * 48`). Người đi rừng chỉ tới trước ≤ 15 s (trừ khi thấy ≥ 2 tướng địch tụ trong 18 m quanh hố thì tới sớm tới 45 s); helper tính thời gian đi `etaTicks` tới điểm chờ và chỉ xuất phát để **đến nơi ≤ 5 s trước khi boss sinh** (trừ khi thấy ≥ 2 địch).
   - **Điều chỉnh test cũ** (theo tiền lệ 22b): `tamLoAi25.test.ts` đổi `sec(44) → sec(14)` và tiêu đề `45s → 15s` để khớp luật 15 s mới.
   - **Trước → sau**: `5a` (20 s trước sinh, không địch): `2 → 0` bot tụ ở hố; `5b` (12 s trước sinh, không địch): chỉ người đi rừng vào sớm (`4,40 s`), helper tới hố (≤ 8,5 m) ở `6,56 s` (còn `5,44 s` trước sinh); `5c` (6 s trước sinh): cả 3 tới kịp; `5d` (20 s trước sinh, thấy 3 địch): cả 3 tới sớm.

### Kiểm chứng khác
- Các test cũ `18b`–`31` đều qua sau khi cập nhật `tamLoAi25.test.ts` (`sec(14)`), gồm `18b-T2` (`77,4%` trong band, `100%` HP), `18d-a/b/c/d` (`0` lần vào vòng trụ sống, `minHome = 33,1 m`), `29`, `30`, `31`.
- Số đo chi tiết `typecheck` / `vitest` / `build` / `build:server` / `net-sim` / `AI-TIME` xem ở báo cáo Task 33b.
