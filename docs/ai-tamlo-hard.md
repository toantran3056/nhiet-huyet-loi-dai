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

