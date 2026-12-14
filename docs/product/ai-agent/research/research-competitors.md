# 攀岩助理 Agent 競品研究（2026-12-09）

> 範圍：七個模組。M1 攀爬／session 紀錄、M2 卡關 beta 討論、M3 訓練計畫、M4 傷害與復健（含何時就醫）、M5 貼紮、M6 營養、M7 攀岩旅行規劃。
> 設計原則對照：不做純 chat box，agent 嵌在流程裡，使用者挑選並確認 AI 草稿。
> 方法：Groundlane web_search（Exa/Brave）＋ web_fetch。Reddit 直連被 bot challenge 擋下，r/climbharder 的觀點改從引用它的二手文章取得（已標注）。沒找到一手來源的內容標「推測」。

---

## 1. 比較表（列＝產品，欄＝我的 7 個模組）

圖例：●＝核心功能　◐＝部分或附帶　○＝沒有　AI＝有 AI 功能

| 產品 | M1 紀錄 | M2 Beta | M3 訓練 | M4 傷害復健 | M5 貼紮 | M6 營養 | M7 旅行 | 收費 |
|---|---|---|---|---|---|---|---|---|
| **Crimpd** | ◐ 訓練 log | ○ | ● 200+ workout、Skill Templates、計畫建構器 | ○ | ○ | ○ | ○ | Free／Crimpd+ 約 $4.99/月（年繳） |
| **Lattice app (LatticePlan)** | ◐ | ○ | ● AI 自適應計畫＋可選真人教練 | ○ | ○ | ○ | ○ | £124.99/年；真人客製 €180/12 週 |
| **Power Company Climbing** | ○ | ○ | ● eBook／Proven Plan／客製（Trainerize app 交付） | ○ | ○ | ○ | ◐ Trip Prep plan | 單次購買 $100–150 |
| **Sequence** | ◐ 自訂指標 | ○ | ● 週期化 mesocycle，可記 Tindeq 數據 | ○ | ○ | ○ | ○ | 約 $7/月 |
| **Climbl**（2026） | ● 三下記一條線 | ○ | ● AI「Crux」讀 logbook，找出弱點後配 13 個 program 之一 | ○ | ○ | ○ | ○ | €6.99/月、€49.99/年 |
| **Crux (cruxlog)**（2026） | ● Watch 零點擊、滑動完攀 | ○ | ● AI「Beta」週計畫 | ◐ recovery、load | ○ | ● 掃條碼／拍餐點、目標隨訓練量浮動 | ○ | Free（Beta 每 30 天 3 次 review）／Pro £8.99/月 |
| **Mantle**（2026，waitlist） | ● 一鍵 log、Logbook mode | ○ | ● 對話式建檔→雙方「同意」計畫→依 log 重排 | ◐ 問「哪裡會痛」 | ○ | ○ | ○ | 上線時免費 |
| **Bouldering AI (Coach Seb)** | ● 語音 log | ◐ 影片評分 | ● 計畫＋drill | ◐ pain、readiness | ○ | ● 拍照估熱量與 macro、體重 | ◐ 比賽 | 未查到價格 |
| **Climbah / ClimbSmarter / Progression / Send Coach / CoachedClimbing** | ◐ | ◐ Climbah 有影片分析 | ● AI 計畫 | ◐ Climbah 會考慮傷害 | ○ | ○ | ○ | Progression $7.99/月起；其他為 Free＋IAP |
| **ClimbAI (ALNEVIS) / Cima / BetaBreaks / SportsReflector** | ○ | ● 影片 pose estimation、重心軌跡、動作評分 | ◐ 「下一步練什麼」 | ◐ SportsReflector 宣稱有 injury risk flag | ○ | ○ | ○ | Freemium（推測） |
| **Redpoint / CragMate** | ● Apple Watch 氣壓計自動偵測 | ○ | ◐ 依數據給建議 | ○ | ○ | ○ | ○ | Free＋訂閱 |
| **KAYA** | ● ascent pyramid | ● 最大的 beta 影片庫（可依身形篩選） | ○ | ○ | ○ | ○ | ● GPS guide、離線 topo | KAYA PRO $59.99/年 |
| **Mountain Project / theCrag / The Topo(27 Crags) / Vertical-Life / OpenBeta** | ● 戶外 tick | ◐ 文字留言 | ◐ Vertical-Life 有訓練計畫 | ○ | ○ | ○ | ● topo、approach、地圖 | MP 免費；The Topo／VL 訂閱 |
| **TopLogger / Stōkt / Griptonite** | ● 岩館地圖一點記錄 | ◐ Stōkt 有 crowd grade | ◐ Grippy 有 hangboard workout | ○ | ○ | ○ | ○ | 向岩館收費；Stōkt 每面牆 $40–300 |
| **Kilter / Tension / MoonBoard apps** | ● board logbook | ◐ beta 連到 IG | ◐ benchmark | ○ | ○ | ○ | ○ | 免費（綁硬體） |
| **Tindeq Progressor / Climbro / HangTime (Grip Connect)** | ◐ 力量測試 | ○ | ◐ 測試→訓練→重測 | ○ | ○ | ○ | ○ | 硬體 $160，app 免費 |
| **Hooper's Beta Recovery Blueprint** | ○ | ○ | ○ | ● 免費手指傷害評估問卷＋依傷害分級的復健 app | ◐ 文章與影片 | ○ | ○ | 「約 Netflix 月費」 |
| **Carrie Cooper DPT / climbing.rehab / Klatreskader** | ○ | ○ | ○ | ● A2/A4 pulley 復健（依嚴重度分期） | ◐ H-tape 文章 | ○ | ○ | $25/月、$80/年；$49 一次 |
| **天氣類：CragReport / ClimbingWeather / Bouldi / Climbable / CodClimb / SendTemps** | ○ | ○ | ○ | ○ | ○ | ○ | ● 摩擦力／乾燥度分數、天氣窗通知 | 大多免費 |
| **營養類：BiteKit / StrideFuel / Nutrition for Climbers** | ○ | ○ | ○ | ◐ 膠原蛋白＋維他命 C 補充 | ○ | ● | ○ | 一般飲食 app |
| **[TW] VARO**（台灣，iOS） | ● 點兩下、Project、忘記存檔會提醒 | ● 館方示範＋岩友 beta（點了才播，不暴雷） | ○ | ○ | ○ | ○ | ◐ 51 間岩館名錄、「我要去」約爬 | 免費（推測） |
| **[JP] High Climb**（日本，2026 年 11 月在台上架） | ● 一鍵記錄、依岩館算 rating | ● 影片掛在路線上 | ○ | ○ | ○ | ○ | ○ | Free／Light／Pro |
| **[JP] Satellite / ClimbingNote+ / ボルとも！** | ● | ◐ 完攀影片 | ○ | ○ | ○ | ○ | ◐ 岩館地圖 | Freemium |
| **[CN] betabeta / 攀岩么 / 攀岩图记 / 好爬 Hop** | ● 攀岩图记有語音整理紀錄 | ● beta 影片 | ○ | ○ | ○ | ○ | ◐ 附近岩館、約爬 | 免費 |
| **[TW] TOBG**（台灣戶外抱石） | ◐ | ○ | ○ | ○ | ○ | ○ | ● 岩場、GPS、離線 topo | 免費 |

**看表格的重點：**
- 一個產品通常最多涵蓋 3 個模組。
- **M5 貼紮**沒有任何產品做成功能，只有 PT 寫的文章。
- **M4 復健**的產品和「計畫／紀錄」完全分開。
- **M7 旅行**只停在天氣分數和 topo，沒有和訓練或體能結合。

---

## 2. 逐家重點

### 2.1 訓練計畫類（對應 M3）

**Crimpd**（https://www.crimpd.com/pricing/）
- 做什麼：Tom Randall／Ollie Torr 設計的 workout 庫，搭配為 hangboard 設計的 timer。Crimpd+ 開放 plan builder 和 20+ 個 Skill Templates，可以「mix and match」補弱點。
- 抱怨：
  - UKC 論壇說內容是「101 training，網路上都找得到」（https://www.ukclimbing.com/forums/walls+training/is_crimpd_+_worth_it-740622）。
  - 沒有週期化，load progression 要手動，沒有 Tindeq 整合。
  - r/climbharder 有人說：「Once you know what you're doing… just a glorified training log」（二手引用：https://fitnessaitrends.com/blog/crimpd-vs-lattice-vs-sequence-climbing-training-app/）。
- 跟你的關係：「template＋使用者自己組」的模式和你現有做法一樣。Crimpd 缺的是 AI 微調。

**Lattice app / LatticePlan**（https://latticetraining.com/latticeplan，App Store 3.4★）
- 做什麼：宣稱用 52,000+ 名運動員的資料做「adaptive plan」，訓練太難或太簡單時會自動調整。
- 抱怨：2025 年 12 月上線時被 r/climbharder 批評，二手來源整理如下（https://fitnessaitrends.com/...）：
  - 不做 fingerboard 評估。
  - 沒問可用時間就排出 2.5 小時的課表。
  - 不同輸入產出的課表幾乎一樣。
  - 原話：「feels like a beta version at best… if I have to add things myself and go off guesses I can do that myself」。
  - 有人反映 Tindeq 數值無法登錄。
- **教訓**：宣稱「100% 個人化」，但問卷沒有被用上，信任就崩了。AI 計畫一定要讓使用者看到「你的哪個輸入改變了哪一段」。

**Mantle**（https://mantle.training/，2026 waitlist）
- **最接近你的設計原則**：
  - 用一次對話建檔，每個回答都「fills in a card as you go」，問答同步變成可見的資料卡。
  - 「you agree the plan together before it starts」，開始前雙方要先確認計畫。
  - 「every session says what it's for」，每堂課都寫出用途。
  - 錯過的課不會硬塞回去；跟朋友去爬也算數。
  - 可以用一句話改計畫，例如「only 45 minutes on Tuesdays」。
  - 「The coach uses AI, and only if you agree to it」，AI 要使用者同意才啟用。
  - 有 Logbook mode：不要計畫時也能只記錄，之後切回計畫不會掉資料。
  - 兩個高強度手指日排在一起時會警告，但不會阻擋。

**CoachedClimbing**（https://coachedclimbing.com/）
- 調整課表時會顯示「Proposed change：75 min → 60 min」，並標註「Awaiting your review」才套用。**這是 diff 加確認的範例。**

**Send Coach**（https://sendcoach.org/）
- 先給一個月的課表，每一項都可以「Keep, tweak or reject」。
- 可以用說話記錄（「Log by talking」）。
- 偵測到新 MVC 時會直接說「That's a new MVC」。

**Bouldering AI（Coach Seb）**（https://boulderingai.com/）
- 在 chat 裡可以起草 session、meal、weigh-in，但「You approve every change before it saves, and you can undo it」，每筆變更都要使用者核准才存，而且能 undo。
- 涵蓋影片評分、readiness/pain/體重、拍照估營養，以及週、月、年報表的交叉比對。
- **注意**：它還是以 chat 為主入口。

**Climbl**（https://climbl.app/en/guides/best-climbing-training-apps）
- AI 讀 logbook 後產出「finding」，例如三週沒爬某種風格、某個難度停滯、疲勞累積。每個 finding 對應 13 個固定 program 之一。
- **這就是「AI 判斷，template 執行」**，和你「template＋AI tuning」的路線一致。
- 它的論點：問卷問不出「你是不是一直在逃避 slab」，從 log 才看得出來。

**Crux (cruxlog)**（https://cruxlog.app/）
- 一個 app 包辦 log、重訓、飲食、恢復。
- AI「Beta」每次 session 後的 review 有固定格式：Summary、Fuel（例如「30g protein in next hour」）、Recovery（例如「Saturday can be a hard day」）、Worth another go、下次課表。
- 每則 review 都有 thumbs up/down。
- 「Where it has too little to go on, it says nothing」：資料不夠就不說話。
- 卡路里標示「measured or assumed」，區分量測值和估計值。
- 「Nothing guessed. Sent or not is always your call」：有沒有完攀永遠由使用者決定。
- 免費版每 30 天 3 次 review，Pro £8.99/月。

**Sequence**
- 給懂週期化的人用，可以記自訂指標和 Tindeq 數據，約 $7/月（二手來源）。

**Power Company Climbing**（https://www.powercompanyclimbing.com/learn-more）
- 在 eBook → Proven Plan（app 交付）→ 客製之間分級收費。
- 有 **Trip Prep plan**，針對特定目的地做準備，是少數把 M3 和 M7 接起來的產品。

**其他 AI coach**（Climbah、ClimbSmarter、Progression、Climbing Coach）
- 同質性高：問卷 → 1–12 週計畫 → AI chat。
- Progression $7.99/月起，有 chat 式 assistant，可以「Update your profile… through conversation」（https://progression-ai.com/）。

**Climbing Science**
- 本次沒查到一手的 app 頁面，狀態未驗證（推測：以 hangboard 和 program 銷售為主）。
- Climbalytics 也沒查到可驗證來源，已略過。

### 2.2 紀錄類（對應 M1）

**Redpoint**（https://redpoint-app.com/，4.5★/566）
- 用 Apple Watch 氣壓計自動偵測每條線，寫入 HealthKit，可同步到 theCrag。

**CragMate**
- Watch 兩下記錄；室內抱石時「just climb and let the watch suggest the climbs it noticed」，由 watch 偵測後提議，使用者確認。
- 每次 session 只給「one tip for next time」。

**Garmin 上的 Problemset / Cruxbook**
- 用兩顆實體按鍵記錄，「chalky fingers included」，有 Undo。

**TopLogger**（https://toplogger.nu/）
- 在岩館地圖上一點就記錄，有換線通知和排行榜。主打 B2B 給岩館。

**Vertical-Life**（iOS 2.7★、Android 2.1★）
- 抱怨集中在 paywall、bloat，以及更新後 logbook 不能用（https://apps.apple.com/ca/app/vertical-life-climbing/id710386774?see-all=reviews、https://apprecs.com/ios/710386774/vertical-life-climbing）。

**KAYA**（4.3★/1.4K）
- 抱怨：
  - 慢。
  - 排序功能被移到 paywall。
  - 首頁強推、自動播放的社交內容關不掉（https://www.mountainproject.com/forum/topic/120779301/does-anyone-like-kaya-app）。
  - 影片 beta 不能逐格拖動（AppBrain 評論）。

**Board apps**（https://ownclimb.com/blog/board-climbing-apps-compared）
- MoonBoard 1.5★：Bluetooth 不穩，用 Apple/Google 登入會悄悄開出第二個帳號、logbook 不見。
- **Kilter 1.5★**：2026 年 3 月 Aurora 與 Kilter 的糾紛導致 app 下架，**使用者 12 年的 logbook 一夕消失**，官方新 app 沒有匯入功能。
- Tension 3.6★：被評為「the one that just works」。
- **教訓：資料可攜性和匯出是信任的基礎。**

**Stōkt**（4.8★/957）
- 用拍照做 hold detection，按每面牆收費 $40–300。

### 2.3 Beta 類（對應 M2）

**影片 AI 分析**
- ClimbAI (ALNEVIS)：「tells you what to fix first, and shows the evidence」，輸出 pose、關節角度、重心軌跡、兩次 attempt 比較（https://climbai.app/）。
- 其他：Cima、BetaBreaks、SportsReflector、開源的 BetaVision／ClimbIQ（後者做「chess.com 式逐 move verdict」）。
- SABR／climbing.ai（2024 Show HN）：用身形參數產生 avatar 示範 beta（https://news.ycombinator.com/item?id=40272339）。

**社群 beta**
- KAYA 依身形 biometrics 篩選 beta。
- VARO「beta 點了才播放，想自己解的人不會被暴雷」，有人看了你的 beta 後完攀會通知你（https://getvaro.app/）。

**缺口**：沒有任何產品做「卡在某個 crux → 結構化描述（哪手、哪點、身高、失敗方式）→ AI 給 2–3 個候選 beta，使用者挑一個試 → 回報結果」的閉環。影片 AI 只評分整條線，社群 beta 只能被動地看。

### 2.4 傷害、復健、貼紮（對應 M4／M5）

**Hooper's Beta**（https://www.hoopersbeta.com/）
- 提供免費的 Finger Injury Assessment Tool：用多選題判斷傷害類型與等級。
- Recovery Blueprint：依傷害開的 app 課表，宣稱「約 Netflix 月費」。
- 也提供真人 PT 線上諮詢。
- Everfit 上的 Blueprint 開始前要先填 PAR-Q+，並附醫療免責聲明（https://coach.everfit.io/package/JN500453）。

**Carrie Cooper DPT**（https://www.carriecooperdpt.com/pulley-program-item-page）
- A2 復健依 Mild/Moderate/Severe 分 2–4、4–6、7–12 週，$25/月或 $80/年。

**Klatreskader（丹麥）**
- PT 在 app 裡依你記的訓練和攀爬調整負荷（https://klatreskader.dk/en/app）。

**貼紮**
- 只有文章：Hooper's、Carrie Cooper、The Climb Clinic、chalkandcrag。
- 共識：H-tape 對已受傷的 pulley 有中等證據，但無法預防受傷。
- **沒有任何互動式工具**能依部位、目的（復健或保護皮膚）引導貼法。

**風險訊號**
- chalkandcrag 的貼紮文章標明「AI-drafted, not yet physio-reviewed」，並寫出紅旗症狀：聽到 pop、腫脹、麻木。
- **這類「AI 起草＋審稿狀態透明」的標示值得參考。**

### 2.5 營養（對應 M6）

- Crux 和 Bouldering AI 都把營養做進來：拍照或掃條碼，目標熱量隨訓練量浮動，session 後給 Fuel 建議。
- 專業內容有 Nutrition for Climbers（RD、body-positive 取向）。
- 社群有 RED-S 的擔憂（https://macromentor.co/guides/macros-for-climbing）。
- **風險**：在攀岩圈做體重和熱量功能，容易被視為助長飲食失調。

### 2.6 旅行規劃（對應 M7）

**摩擦力／天氣分數類**
- CragReport：依岩溫、露點、日照算出分數，可點開看「top reasons」。
- CodClimb：分數權重公開。
- 其他：ClimbingWeather、Bouldi（go/maybe/avoid 三級）、Climbable（澳洲）、SendTemps（「coke-bottle」警告）、Climbing Forecasts（英國，有天氣窗通知）。

**Topo 類**
- KAYA、MP、The Topo、Vertical-Life。
- MP 在 2026 年 3 月的論壇被抱怨缺乏維護、手機版與桌面版功能落差大（https://www.mountainproject.com/forum/topic/202565139/the-state-of-digital-guides）。

**訓練連動**
- 只有 Power Company 的 Trip Prep plan，是一次性銷售。

### 2.7 台灣、日本、中國

**VARO（台灣）**（https://getvaro.app/）——**直接競品**
- 涵蓋全台 51 間岩館加港新馬。
- 從岩館路線直接選取、點兩下記錄、Project 追蹤、按住 +／− 調整次數、忘記存檔會提醒。
- 「我要去／我也去」約爬功能。
- 完攀後自動產生 IG 限動貼紙。
- 刻意不做排行榜；影片預設只存在手機。
- 有 /agents 頁，提供給 AI 助理讀的岩館資料索引。
- **沒有訓練、復健、營養功能。**

**High Climb（日本）**（https://highclimb.app/）
- 2026 年 11 月在台、港上架，繁中介面。
- 依岩館計算 rating，拍岩牆照片自動偵測 hold，比賽用 QR 報到並即時排名。
- 台灣多為使用者自建的「社群岩館」（https://www.outsiders.com.tw/post/51756）。

**OUTSiDERS 指出的台灣痛點**
- 換線後紀錄就消失。
- 紀錄散落在相簿和 IG。
- 國外 app 收錄的台灣岩館很少。

**TOBG**：台灣戶外抱石的 topo，2026 年剛上架。

**其他**
- 日本：Satellite（3.7★，評論抱怨 rate 計算讓人失去動力）、ClimbingNote+（離線、免註冊、中日英介面）。
- 中國：betabeta、攀岩么、攀岩图记（有語音整理紀錄）、好爬 Hop。

---

## 3. 值得抄的 UX 模式（前 5）

1. **Diff 預覽＋逐項 Keep/Tweak/Reject＋Undo**
   - CoachedClimbing 顯示「75→60 min, Awaiting your review」。
   - Send Coach 對每項給 keep/tweak/reject。
   - Bouldering AI 每筆變更都要核准並可 undo。
   - → 套到 M3 的 AI tuning 和 M6 的餐點草稿。
2. **對話建檔時即時填成卡片、開始前雙方簽核**（Mantle）
   - 對話只是輸入方式，產出是使用者看得到、改得到的結構化資料卡。
   - 每堂課標註「為什麼」。
3. **Log 結構化、偵測後由使用者確認、絕不替使用者判定完攀**
   - VARO 從路線直接選加點兩下。
   - Crux 用滑動確認完攀。
   - CragMate 的 watch 提議、使用者確認。
   - 忘記存檔提醒、按住 +／− 調整次數。
4. **固定格式的 session 後 review，資料不足時不說話**（Crux）
   - 固定欄位：Summary／Fuel／Recovery／Worth another go／Next session，每則附 thumbs up/down。
   - 標註量測值或估計值。
   - 只給一個 tip（CragMate）。
5. **AI 出 finding，template 執行**（Climbl）
   - AI 只負責找出弱點，再對應到人寫的 program。
   - 和你「template＋AI tuning」完全吻合，也避開 Lattice「宣稱個人化但輸入沒被用上」的翻車。
   - 附帶做法：分數可點開看「top reasons」（CragReport、CodClimb），在 M4 的就醫判斷可以用同樣的透明度。

次要但值得參考：
- VARO「beta 點了才播放、不暴雷」。
- 「你的 beta 幫別人完攀」通知。
- 完攀自動做 IG 貼紙。
- Kilter 事件的教訓：一開始就提供 export。

---

## 4. 沒人填的缺口（機會，前 3）

1. **卡關 crux 的結構化 beta 閉環（M2）**
   - 現況：影片 AI 只評整條線；社群 beta 只能被動觀看。
   - 機會：描述卡點（手點、腳點、身高、臂展、失敗方式）→ AI 產出 2–3 個候選 beta，並附上同岩館、相近身形的社群影片 → 使用者挑一個試 → 結果寫回 Project log → 下一輪再調整。
   - 台灣岩館換線快，正好適合「這一期的線」這種短週期。
2. **傷害分流和訓練計畫、貼紮連動（M4＋M5＋M3）**
   - 現況：Hooper's 的評估問卷、PT 復健 app、訓練 app 三者互不相通；貼紮只有文章。
   - 機會：session 中記下「手指痛」→ 結構化分流問卷 → 紅旗（pop、腫脹、麻木、夜間痛）直接建議就醫，並附台灣運動醫學／PT 資源 → 非紅旗時，AI 起草「降載版計畫 diff」（移除 crimp 和 hangboard），加上對應的 H-tape 圖解卡 → 使用者確認後套用。
   - 沒有任何產品把「受傷」當成會改寫訓練計畫的事件。
3. **繁中在地、跨模組的旅行準備（M7＋M3＋M6）**
   - 現況：天氣分數類 app 沒有台灣岩場（龍洞、大砲岩、北投、遠征等，推測）；Power Company 的 Trip Prep 是一次性英文 eBook。
   - 機會：選定岩場和日期 → 摩擦力或天氣窗（台灣潮濕和東北季風是關鍵）→ AI 起草「行前 N 週調整」的計畫 diff、行李與貼布清單、行程中的補給建議 → 逐項確認。
   - 台灣競品（VARO、High Climb）都只做室內紀錄，訓練、傷害、營養、旅行四塊在繁中市場是空白。

---

## 5. 待驗證（推測）

- Climbing Science、Climbalytics 是否有現行 app：本次沒查到一手來源。
- Bouldering AI、ClimbAI、Climbah 的價格：沒查到。
- VARO 是否收費：頁面寫免費下載，沒看到訂閱資訊。
- 台灣戶外岩場在 CragReport 等天氣 app 的覆蓋：沒實測。
- r/climbharder 原討論串（1pnzknz、1sqy8zh、1qtoghg）：Reddit 擋 bot，只用二手引用。
