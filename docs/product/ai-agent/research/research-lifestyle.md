# NobodyClimb 攀岩助理：食衣住行育樂 生活面向調研

調研日期：2026-12-09｜範圍：食、衣（gear）、住、行、育、樂六個面向，以及 agent 和 CRUD 的分工、台灣可用資料源
標記規則：有附 URL 的都已查證；**推測**＝沒有找到一手來源，是推論或常識，實作前要再查

專案現況（已查 codebase）：`crags` 表已有 `access_info`、`parking_info`、`approach_time`、`best_seasons`、`restrictions`（`backend/src/db/schema.sql`），migration 0039 另外加了 `transportation`（JSON `{type, description}[]`）和 `amenities`（JSON string[]）。目前沒有住宿、餐飲、露營欄位，也沒有 gear 相關的表。

---

## 0. 總結：哪些面向適合交給 agent

| 面向 | 判斷 | 理由 |
|---|---|---|
| 食 | **CRUD 為主，agent 輔助** | 「岩場附近吃什麼」是 POI listing，資料源（TDX 觀光餐飲、Google Places）是結構化的。agent 只在行程規劃時有價值：依天數、人數、approach 時間草擬補給清單。 |
| 衣 gear | **混合，agent 價值最高的面向之一** | 裝備庫存和退役日期是 CRUD 加排程提醒，不需要 LLM。agent 適合做三件事：拍吊牌用 OCR 草擬建檔、依行程類型草擬 checklist（對照使用者自己的 quiver 列出缺什麼）、記錄完攀時順便問「有沒有大墜落」並更新繩子紀錄。**退役判斷不可以交給 AI 下結論**，只能提醒使用者檢查、附上原廠規則。 |
| 住 | **CRUD／listing** | 資料少、變動慢，合法性是二元判斷（觀光署合法露營場名單）。agent 只在 trip 草稿裡引用。 |
| 行 | **agent 適合做規劃，媒合要用 CRUD 加人工確認** | 大眾運輸路線規劃（TDX MaaS API）加上天氣、approach 時間，很適合 agent 組成「出發計畫」草稿。共乘媒合有法規風險，平台只能做「發布自己本來要走的行程」，不能由 AI 主動配對、算價格。 |
| 育 | **CRUD／marketplace，agent 做「路徑建議」** | 課程、證照是目錄型資料。agent 可以依使用者的 ascent log 與證照狀態草擬「下一步學什麼」（例如：已有 TR 確保證、想去龍洞爬傳統 → 先鋒確保 → 先鋒攀登 → 多繩距 → 自我救援），連到課程 listing。 |
| 樂 | **CRUD 加訂閱，agent 做個人化摘要** | 賽事行事曆是結構化資料（山協比賽系統、IFSC 有 MIT 授權的 scraper）。agent 可以做「這週你可能有興趣的活動」摘要，或在使用者報名後草擬備賽計畫（連到 training）。 |

共通原則（對應「AI 草擬 → 使用者確認」）：
- **安全相關的結論（退役、確保能力、天候可不可以去）AI 只能提醒並附來源，不能替使用者決定。**
- 涉及他人的動作（共乘、找夥伴、報名）一律需要使用者明確按下確認，AI 不可代發訊息。

---

## 1. 食：岩場／岩館周邊餐飲、行程餐食、長天數補給

### 1.1 既有產品
- **theCrag**：沒有獨立的餐飲欄位，寫在區域 description 的自由文字裡，例如 Brooyar 頁面寫「Gympie has food/alcohol/basic camping supplies but no climbing stores」 — https://www.thecrag.com/en/climbing/australia/brooyar
- **KAYA**：destination guide 用文字描述附近城鎮和住宿，例如 Joe's Valley 頁面 — https://kaya-app.kayaclimb.com/location/Joes-Valley-340826
- **攀岩專用的餐飲功能**：沒有找到。國外 climbing app 普遍沒有把「吃」做成結構化功能。
- **戶外餐食規劃**（非攀岩專用）：
  - PeakBound：依天數規劃餐食、每日營養合計、食物重量 — https://www.peakbound.app/
  - WildTable：團體露營餐食規劃，有 AI guide — https://wildtable.ai/
- **台灣**：
  - 健行筆記 App 有「行前準備清單」（裝備清單），但沒有看到糧食規劃 — https://apps.apple.com/tw/app/%E5%81%A5%E8%A1%8C%E7%AD%86%E8%A8%98/id1342475719 、https://jpfuns.com/entry/71329058
  - 龍洞周邊：climbstone.com 寫到夏季可以到北側停車場或龍洞南口海洋公園用餐、淋浴，附近漁村有海鮮 — http://climbstone.com/chinese/information.html

### 1.2 開源專案
| 專案 | 授權 | 用途 |
|---|---|---|
| grepsedawk/planmy.hike | 未標示（**推測**：沒有 LICENSE 就不能直接用） | 依里程、爬升算熱量；用 OpenFoodFacts 掃條碼 — https://github.com/grepsedawk/planmy.hike |
| seysen/HikingMealsForAndroid | MIT | 依人數、天數產生菜單與採購清單 — https://github.com/seysen/HikingMealsForAndroid |
| birdbird/outdoorfoodcalc | 見 repo（用 OpenFoodFacts，ODbL） | https://gitlab.com/bird.bird/outdoorfoodcalc |

### 1.3 資料源
- **TDX 觀光資訊資料庫（餐飲）**：觀光署資料，包含餐飲名稱、地址、經緯度、營業時間、停車資訊；每日更新，計次不計費（需註冊 API key） — https://motc-ptx.gitbook.io/tdx-zi-liao-shi-yong-kui-hua-bao-dian/ling-yu-zi-liao-ru-men-zhi-yin/guan-guang-zi-liao-ru-men-zhi-yin 、Swagger：https://tdx.transportdata.tw/webapi/File/Swagger/V3/0aed433a-9e95-404d-974c-4e70e29ae460
  - 坑：第三方指南提醒，資料可能包含已停業的店，部分縣市沒有完整調查 — https://chiajung-yeh.github.io/TDX_Guide/other-tdx-data.html
- **Google Places API**：資料最即時，但條款禁止 pre-fetch、cache、store（`place_id` 例外）；在地圖上顯示時必須用 Google Map 並標示出處 — https://developers.google.com/maps/documentation/places/web-service/policies
  - 結論：資料庫只存 `place_id`，畫面要顯示時再即時查詢。

### 1.4 最佳實務與坑
- 「長天數零食」屬於營養科學（另一份調研）。這裡只處理物流：份量 × 人數 × 天數、重量、冷藏（台灣夏天）、垃圾帶走。
- 龍洞與東北角有禁炊規定（見 3.3）。餐食計畫**不可以假設能在岩場開火**。
- 岩場周邊餐廳最有價值的資訊是「幾點關門」和「有沒有廁所、淋浴」。這類資訊適合讓社群 UGC 補到 `amenities`。
- 不要自己維護一份餐廳資料庫，會很快過時。存 `place_id`，或接 TDX 加上使用者回報「已歇業」。

---

## 2. 衣：裝備（quiver、退役規則、換底、checklist、二手、服裝）

### 2.1 既有產品（gear tracker）
| 產品 | 平台 | 重點 |
|---|---|---|
| RackTracker | iOS | 追蹤年齡與使用次數、檢查與退役提醒、記錄重量、匯出 CSV；有廣告 — https://racktracker.app/ 、MP 論壇發表帖：https://www.mountainproject.com/forum/topic/200602614/new-climbing-gear-management-app-racktracker |
| RackLog（Verilune） | iPhone / Apple Watch | OCR 吊牌、Watch 記錄 session、匯出 Gear Book PDF、不用帳號；**明寫「是紀錄，不是檢查也不是認證」** — https://verilune.com/products/racklog |
| Climbing Gear Tracker（Testify Oy） | iOS | 記錄每次墜落、檢查歷史、到期提醒、照片 — https://apps.apple.com/us/app/climbing-gear-tracker/id6797554814 |
| RackCheck | Web | 退役指引，附大段免責：數字是共識估計，不是 EN/UIAA 標準 — https://rackcheck.org/retirement-guidelines |
| Linecheck（retiremyrope.com） | Web | 繩子退役計算器，以 Mammut 六列表為準，明寫「Educational only. Never a certificate」 — https://retiremyrope.com/when-to-retire-climbing-rope/ |
| GearZoo（台灣） | Android | 戶外裝備清單、重量統計、雲端分享（2015 年的報導，目前狀態未查） — https://hiking.biji.co/index.php?act=info&id=5702&q=news |
| LighterPack | Web | 裝備清單與重量，**GPL-2.0** 開源 — https://github.com/galenmaly/lighterpack |

觀察：MP 論壇 2019 年有人問有沒有這種 app，回覆是「It's called a spreadsheet」（https://www.mountainproject.com/forum/topic/117058880/climbing-gear-safety-maintenance-record-app-does-it-exist）。需求存在但屬於小眾，**不適合做成獨立 app，適合嵌進 ascent log**。

### 2.2 原廠退役規則（一手來源）
- **Petzl**：紡織品與塑膠從製造日起最長 10 年，金屬不設上限；特殊事件可能用一次就要退役 — https://www.petzl.com/int/en/faq/what-is-the-lifetime-of-my-petzl-equipment-/000001190.html
- **Petzl 繩子**：失去信心、外皮磨損、出現疝氣（hernia）、受大衝擊、接觸化學品、超過 10 年，都要換 — https://www.petzl.com/int/en/operators/tech-tips-by-product/product-information-and-specifications/when-should-my-rope-be-replaced-/CORDES-remplacement_OPE_a77w0000000KyvRAAS.html
- **Mammut 繩子壽命表**（日本官網）：從未使用最多 10 年／一年一兩次最多 7 年／每月一次最多 5 年／每月數次最多 3 年／每週 1 年／幾乎每天不到 1 年 — https://www.mammut.jp/care/rope
- **Edelrid**：偶爾使用 3–6 年；常用、常墜落的繩子一年後**降級為頂繩專用**；Edelrid 明說無法給出精確壽命 — https://edelrid.com/int-en/knowledge/knowledge-base/looking-after-your-climbing-rope
- **Black Diamond 吊帶**：妥善存放 10 年以上就退役；正常使用約 3 年 — https://blackdiamondequipment.com/blogs/stories/qc-lab-worn-belay-loops-and-retiring-a-harness
- **BD cam 的 sling**：偶爾使用 5–8 年換、常用 2–5 年換（StackExchange 引述 BD 說明書，**原始說明書未直接查證**） — https://outdoors.stackexchange.com/questions/5493/replacing-rope-cord-tape-slings-on-protection-gear
- **BD 扁帶與快扣實測**：從野外回收的舊 webbing 強度大幅下降，岩館快扣會被牆面磨損 — https://blackdiamondequipment.com/blogs/stories/qc-lab-slings-and-quickdraws
- **DAV**：岩館快扣即使看不出損傷，最多用 1 年；掉落的鉤環不會產生髮絲裂紋（BD 和 Petzl 採「有疑慮就換」，兩派並存） — https://www.alpenverein.de/artikel/nutzungsdauer-karabiner-seile-helme-klettersteigsets_a1acb469-ec21-4718-a487-9facc2f821d7
- **品牌差異**：Wild Country 有吊帶寫 5 年上限（UKC 論壇 2018 年引述） — https://www.ukclimbing.com/forums/gear/to_bin_or_not_to_bin_-_lifespan_of_climbing_gear-676912
- **UIAA 召回清單**（2009 年起，含 2026 年 Namah Lynx 8.4 繩、Simond 快扣、OCUN 鉤環） — https://www.theuiaa.org/safety/safety-recalls/
- **中文整理**（本專案作者的網站，已彙整上述來源） — https://quidproquo.cc/posts/climbing/2026-10-19-climbing-gear-inspection-retirement/

**設計含義**：退役規則是「品牌 × 品項 × 使用頻率」的查表，加上「事件觸發」（大墜落、碰到酸、看得到繩芯、使用歷史不明）。這部分用**規則引擎**處理，不交給 LLM。LLM 只負責把使用者的口語記錄（例如「今天沖墜很大」）轉成事件草稿，由使用者確認。

### 2.3 攀岩鞋換底
- 前端剩約 1 mm 橡膠、rand 還沒磨穿前就要換底，這樣只需要半底；美國每雙約 $30–107，德國約 €30–80，送修 2–5 週 — https://chalkandcrag.com/gear/climbing-shoe-care-and-resoling/
- 每週爬 1–3 次，約 3–9 個月要換一次底 — https://www.thewanderingclimber.com/resoling-climbing-shoes/
- 能換幾次底取決於 rand 和鞋面狀況，通常可以換 3–4 次 — https://climbgearpro.com/can-climbing-shoes-be-resoled-twice/ 、https://www.perthresoles.com.au/shoecare
- 台灣的換底店家：**未查**（**推測**：數量少，需要社群 UGC 整理）。
- 實作：ascent log 已經有 session 次數，可以換算「距離上次換底的 session 數」來提醒。這是純規則，不需要 LLM。

### 2.4 依行程類型的 checklist
- 外部模板：健行筆記依郊山、中級山、高山分三種清單（https://jpfuns.com/entry/71329058）；LighterPack 用模板加重量。
- 龍洞的基本配備：60 m 單繩加 12 個快扣，可以完成大部分運動攀登路線 — http://climbstone.com/chinese/information.html
- 建議資料模型：`checklist_template(trip_type: sport|trad|boulder|multipitch|gym, items[])`，加上 crag 層級的覆寫（例如 rope_length_required、quickdraws_needed）。agent 把模板和使用者的 quiver 做 diff，草擬「缺什麼、借誰」。
- 各類型必帶物品（**推測**，依通識整理，需教練審閱）：
  - sport：繩、快扣、頭盔、確保器
  - trad：雙繩或單繩、cam／nut 組、長 sling、取塞器
  - multipitch：雙確保器（可導向模式）、prusik、頭燈、下降計畫、通訊
  - boulder：crash pad、spotter

### 2.5 二手市場與安全
- 共識：**繩、吊帶不要買二手**；cam、nut、鉤環、確保器檢查後可以考慮；頭盔屬於灰色地帶 — https://blog.weighmyrack.com/buying-used-climbing-gear/ 、https://rockclimbingrealms.com/how-to-buy-used-climbing-gear-safely/
- 嚴格派：不知道完整使用歷史的裝備就不要用 — https://gymtocrag.org/buying-used-climbing-gear/ ；Petzl 也把「不知道使用歷史」列為退役條件。
- 台灣現況：PTT X-game 板有二手整包交易，包含吊帶與確保鍊 — https://www.pttapp.cc/bbs/X-game/M.1466471884.A.9B9.html
- **平台責任**：如果要做二手市集，**應禁止或強制警告刊登軟體（繩、吊帶、扁帶、頭盔）**，並強制填製造年份、對照 UIAA 召回清單。**推測**：平台介入交易會增加消保與責任風險。建議只做「交換、借用公告」，或乾脆不做。

### 2.6 台灣氣候服裝
- 東北季風期（10–3 月）東北角容易有長浪，管理處勸告不要到海邊 — https://www.necoast-nsa.gov.tw/Attraction-Content.aspx?a=184&l=1 （龍洞灣頁面）
- 大砲岩傍晚蚊子多，要帶防蚊液 — https://tw.hanchor.com/pages/beitou-cannon-rock
- 以下為**推測**（通識，未找到攀岩專用來源）：
  - 夏季重點是排汗、防曬、補水
  - 冬季龍洞要防風
  - 濕度高會影響摩擦、粉袋，鞋子悶臭要通風（鞋子保養見 chalkandcrag）
  - 可以接 CWA 天氣做「今天穿什麼」的提示

---

## 3. 住：岩場住宿與露營

### 3.1 國外 app 的呈現方式
- **theCrag**：沒有結構化的住宿欄位，寫在 description 的「Useful Info」，例如 Brooyar 的露營費、訂位連結、補給城鎮 — https://www.thecrag.com/en/climbing/australia/brooyar ；Namphapayai Camp 的 summary 寫「Cool accommodation right there」，頁首另有 **Access 警示** — https://www.thecrag.com/en/climbing/thailand/namphapayai-camp
- **KAYA**：destination guide 用文字寫露營（公有地、BLM/USFS 營地）或住附近城鎮；作者驗證過的停車、步道、topo 是 KAYA 的賣點 — https://kaya-app.kayaclimb.com/location/Joes-Valley-340826 、https://kayaclimb.com/
- **Mountain Project**：**未直接查證**。**推測**：和 theCrag 一樣寫在區域的 Getting There 與 description 自由文字。
- 結論：三家都**沒有**把住宿做成結構化 listing，都靠文字加外部連結。台灣岩場數量少，`crags` 加一個 `lodging_info` 文字欄位，再加 1–3 個 POI 參考（合法露營場、民宿）就夠了。

### 3.2 台灣資料源
- **全台露營場資料**（data.gov.tw 132066）：觀光署提供，每 3 個月更新，政府資料開放授權第 1 版。欄位有名稱、縣市、經緯度、營業狀態、合法或違規、違反哪條法規、是否在原民區 — https://data.gov.tw/dataset/132066
  - 即時查詢：https://camp.tad.gov.tw/CMZ/legal.jsp
  - **重要坑**：營業中 1,807 家裡只有 203 家（11.2%）符合法規。「違反相關法規」欄位有 62 種寫法，246 家沒有地址，68 家沒有座標 — https://lazetool.com/camp/data
- **TDX 觀光旅宿 API**：旅宿名稱、等級（國際觀光旅館、一般觀光旅館、民宿）、評鑑、經緯度，每日更新 — https://motc-ptx.gitbook.io/tdx-zi-liao-shi-yong-kui-hua-bao-dian/ling-yu-zi-liao-ru-men-zhi-yin/guan-guang-zi-liao-ru-men-zhi-yin
- 林業保育署的遊樂區、步道開放資料（含開休園即時資訊） — https://recreation.forest.gov.tw/Service/OpenData

### 3.3 龍洞、大砲岩的具體狀況
- **東北角管理處管有場域禁止事項**：停車場、步道、涼亭、草皮、景觀平台、沙灘等場域**禁止炊煮、露營、生火**，依發展觀光條例第 64 條第 2 項處 5,000 元以上、100 萬元以下罰鍰 — https://gazette.nat.gov.tw/EG_FileManager/eguploadpub/eg028190/ch06/type1/gov50/num7/images/AA.pdf 、https://admin.taiwan.net.tw/necoast-nsa/ZhengfuZixunNecoast/Articles?a=18744
  - 2016 年媒體報導龍洞灣海洋公園涼亭有人違規露營 — https://www.setn.com/news/204905
  - 2020 年有網誌寫到「停車場草皮搭帳」（龍洞跳水灣） — https://www.popdaily.com.tw/forum/travel/710004 ，**與現行禁令衝突，不可以當作建議**
- 龍洞灣海洋公園另有「場域使用管理要點」（115-07-22 公告） — https://admin.taiwan.net.tw/necoast-nsa/NewsNecoast/News?a=1078&id=36042&p=2
- 龍洞的兩個入口：南側（西靈巖寺停車場）和北側（和美國小停車場），兩邊都有公廁；夏季可以到北側或南口海洋公園用餐、淋浴 — http://climbstone.com/chinese/information.html
- **大砲岩**：在陽明山國家公園內，2014 年封閉、2019-11-01 重新開放，只能頂繩，傍晚蚊子多 — https://into-adventure.tw/index.php?a_id=95&llink=act_detail 、https://tw.hanchor.com/pages/beitou-cannon-rock 、https://zh.wikipedia.org/wiki/%E5%A4%A7%E7%A0%B2%E5%B2%A9
  - **推測**：國家公園內露營要在指定營地，大砲岩離市區只要 5 分鐘車程，通常不需要過夜。
- 「遠東」岩場：**沒有查到明確資料**，需要使用者確認指的是哪個岩場。
- **規則**：住宿建議只能引用「合法露營場」名單，或 TDX 的合法旅宿。agent 不可以從網誌抽取「某處可以搭帳」。

---

## 4. 行：交通、共乘與找夥伴、大眾運輸

### 4.1 找夥伴與共乘產品
| 產品 | 重點 |
|---|---|
| Mountain Project Partner Finder | 38,113 人登錄，欄位都是選填（onX Maps 營運） — https://www.mountainproject.com/partner-finder ；有人提議加入確保者評分，社群認為「has the potential to get really ugly」 — https://www.mountainproject.com/forum/topic/124646181/partner-finder-reviews |
| Oak | 自稱全球最大的找夥伴 app；有地圖、群組、trip 規劃、gear list、guide 預約；有 Hong Kong Climbing 群組（14 人） — https://apps.apple.com/us/app/oak-ski-climb-run/id6469339501 、https://getoak.app/groups/hong-kong-climbing-a4TLCkw0bfvxPXgyqvuv |
| onBelay（SummitFlow） | 「availability first」、**沒有 in-app chat、不用滑卡**，強調不是交友軟體；可比對 lead／follow 難度、裝備 — https://onbelay.fit/features/ 、https://summitflow.fit/ |
| NIVA Climb | 「Like Tinder, simply for Climbing」，兼做 B2B 岩館活動管理 — https://apps.apple.com/hk/app/niva-climb/id6499515017 |
| ClimbMate、Gora | 依地區、程度找人，發布 session 或 trip — https://goclimbmate.com/ 、https://goraclimb.com/ |
| 台灣 | FB 社團、LINE 群組、PTT X-game（**推測**：主要管道，沒有在地專用 app）；共乘台灣（車本本 CarNote）有合規共乘 app — https://carnote.tw/carpool/guide/is-carpool-legal |

### 4.2 安全與法規（台灣共乘）
- 公路法第 2 條第 14 款：汽車運輸業是以汽車經營客貨運輸「而受報酬」的事業。第 77 條第 2 項：未經核准經營汽車運輸業，處 10 萬元以上、2,500 萬元以下罰鍰，駕照可以吊扣 4 個月到 1 年 — https://law.moj.gov.tw/LawClass/LawSingle.aspx?flno=77&pcode=K0040001
- 實際案例：台北市府訴願決定書，有人在桃園機場載客收費被罰 10 萬元、吊扣駕照 4 個月 — https://laws.gov.taipei/law/LawDecision/ContentExport?id=1586-023
- 交通部 107 年 3 月 15 日交路字第 1075002889 號函（律師文章引述，**函釋原文沒有公開在全國法規資料庫**）的共乘條件：
  - 本來就要走的必要旅次
  - 有空位才讓人同行
  - **只分攤這一趟的油電費與通行費**
  - **每天不超過 2 趟**
  - 不為了接人特地繞路
  - 來源：https://carnote.tw/carpool/guide/is-carpool-legal 、https://www.joinlaw.com.tw/article/show_article.php?id=34
- **設計規則**：
  - 只能由司機發布「自己本來就要去岩場」的行程
  - 分攤金額由系統依路線算油費加通行費，不能自訂價格
  - 平台不經手金流
  - 不做 AI 主動配對、派車
- 事故責任與保險：**推測**。自用車強制險、任意險在「分攤油資」情況下的理賠爭議要另外查；平台應在發布頁提示「乘客是否在保險承保範圍內，請自行確認」。
- 找夥伴的安全實務：
  - 第一次先在岩館見面
  - 互相做 partner check
  - 觀察確保動作的紅旗
  - 來源：https://rockclimbingrealms.com/how-to-find-climbing-partners/ 、https://rockclimbingrealms.com/how-to-find-climbing-partners-while-traveling/
- MP 論壇的爭議：遇到新手要不要負責教？ — https://www.mountainproject.com/forum/topic/111765325/are-you-responsible-during-a-meet-up
- **評分系統要避免**：社群明確反對給確保者打星。**推測**：改用「確保證已驗證」這類事實型標章較好，例如連到 CBT 或岩館確保證。

### 4.3 大眾運輸：TDX
- **TDX 公共運輸旅運規劃 API**（MaaS）：涵蓋公車、台鐵、高鐵、捷運、輕軌、纜車、渡輪、公共自行車的任兩點路徑規劃；計次、計量都不計費，但要會員 API key。訪客模式每個 IP 每天限 20 次 — https://tdx.transportdata.tw/webapi/File/Swagger/V3/4513f9d6-caae-4cf7-a50c-e7887bec804e
- Token endpoint 每個 IP 每分鐘最多 20 次；自 113-04-29 起，API 呼叫頻率依訂閱方案而定 — https://github.com/tdxmotc/SampleCode
- 新手指引：https://motc-ptx.gitbook.io/tdx-xin-shou-zhi-yin
- JS SDK：**rocptx**（MIT），包含 bus、tra、thsr、metro、router — https://github.com/melixyen/rocptx
- 龍洞的大眾運輸：台灣好行黃金福隆線 856、基隆客運 791／886、新北新巴士 F837 → 龍洞灣海洋公園站 — https://www.necoast-nsa.gov.tw/Attraction-Content.aspx?a=184&l=1
- 大砲岩：大磺嘴公車站集合 — https://into-adventure.tw/index.php?a_id=95&llink=act_detail
- **設計**：
  - `crags.transportation` 已經是 JSON 陣列，建議加上 `stop_id`／`station_id`（TDX ID），讓 agent 可以即時查詢末班車
  - 「末班車時間」對龍洞這種海邊岩場非常關鍵
  - TDX token 要在 Worker 端快取，避免撞到每分鐘 20 次的上限

---

## 5. 育：課程、教練、嚮導、證照、技能

### 5.1 台灣證照路徑
- **中華民國山岳協會（CTAA）**：
  - 運動攀登教練分 C／B／A 三級，講習時數依序至少 24／32／40 小時
  - C、B 級可委託縣市協會或大專、高中體總辦理
  - 依「特定體育團體建立運動教練資格檢定及管理辦法」
  - 來源：https://itsrcowebs.com/Files/archives/article/100015/c30784764e984a3288a4ca0fe4d60cad_043-114-%E6%95%99%E7%B7%B4-%E8%B3%87%E6%A0%BC%E6%AA%A2%E5%AE%9A%E5%8F%8A%E7%AE%A1%E7%90%86%E5%AF%A6%E6%96%BD%E8%A8%88%E7%95%AB-0313.pdf
  - CTAA 是 UIAA、IFSC、UAAA、AFSC 的會員 — https://mountaineering.org.tw/Article/Index/431
  - 運動攀登安全手冊（2024-07 修訂） — https://itsrcowebs.com/Files/archives/article/100015/b2f09cc29f304a139a3d89cff711798d_113-%E4%B8%AD%E8%8F%AF%E6%B0%91%E5%9C%8B%E5%B1%B1%E5%B2%B3%E5%8D%94%E6%9C%83%E9%81%8B%E5%8B%95%E6%94%80%E7%99%BB%E5%AE%89%E5%85%A8%E6%89%8B%E5%86%8A.pdf
- **C 級教練的條件**：20 歲以上、有效的 CBT、良民證；攀爬測驗標準 5.10a/b；證照 4 年到期。台北市體育局 2026 年的檢查表要求岩館的教練、裁判、定線員持有 C 級以上、4 年內有效的證照 — https://quidproquo.cc/posts/climbing/2026-10-19-climbing-coach-certification/
- **中華民國攀登協會（CTCA）**：
  - C 級休閒攀登教練（人工岩場）、C 級攀岩教練（天然岩場，大砲岩級）
  - B 級（龍洞多繩距，需持 C 級滿 3 年）
  - A 級
  - 講習費 6,000 元，報名需熟悉先鋒攀登與先鋒撤退
  - 來源：https://pa.org.tw/CTCA/03schedule/index03-system.html 、https://pa.org.tw/CTCA/04class/index.html
- **岩館確保證**：
  - 岩究所（double8）：上完課後預約考核，通過後登錄到「TAKE!」全球化攀岩管理系統 App，聲稱各館通用，但有些館會再看一次你的操作 — https://www.double8.com.tw/News/Detail?newsid=61
  - 永和運動中心：可以用 CBT 或其他館的安檢卡換證，換證費 50 元 — https://www.titohiking.com.tw/titorock-climbing/
  - 原岩：分初階確保（TR）、進階確保（先鋒確保與先鋒攀登）課程 — https://tupclimbing.tw/course
- **IFMGA**：台灣沒有 IFMGA 會員協會（quidproquo 整理，同上）。
- **美國 AMGA**：
  - SPI：2008 年成立，UIAA 2009 年背書，27 小時課程加 2 天考試，至今超過 18,000 人參加 — https://www.amga.com/programs/climbing-instructor-programs/single-pitch-instructor-program
  - CWI：2.5 天、至少 20 小時，分 TR 和 Lead 兩級 — https://www.amga.com/programs/climbing-instructor-programs/climbing-wall-instructor-program

### 5.2 預約與課程系統
- 國外岩館 SaaS：
  - Rock Gym Pro：數位 waiver、check-in、線上預約、品牌 App（RGPro Connect）、iCal sync — https://www.rockgympro.com/features 、https://www.rockgympro.com/online-booking-calendars
  - Capitan：會員分群、自動折扣、check-in challenges — https://hellocapitan.com/features/
- 台灣：各館用自己的預約站或第三方。
  - 原岩體驗預約站 — https://www.tup-goclimb.tw/
  - 岩究所用 rezio — https://double8.rezio.shop/product/4RGFIK?lang=zh-TW
  - 趣攀岩用表單，3 天內人工聯繫
  - **沒有統一系統，平台不適合自己做訂位**（**推測**：岩館已經有金流與合約，例如健身教練服務定型化契約）。適合做「課程目錄與深連結」。
- Oak 在找夥伴之外也做 workshop 與 guide 預約，是「社群 → 教育 → 交易」的整合路線 — https://play.google.com/store/apps/details?hl=en_US&id=app.getoak.oak

### 5.3 安全技能學習
- 繩索系統、自我救援這類內容，**AI 不可以生成操作步驟當教學**（錯一步就可能出人命）。只能連到有資格者的教材，或岩館、協會的課程。
- agent 適合做「技能缺口診斷」：從 ascent log 看出使用者想爬多繩距，但沒有記錄過先鋒經驗或證照 → 草擬學習路徑 → 連到課程 listing。

---

## 6. 樂：賽事、社群、遊戲化、內容

### 6.1 賽事行事曆
- **台灣**：
  - 山協「運動攀登比賽系統」列出全國賽與巡迴賽。2026 年有：9 月先鋒巡迴賽（內湖）、10 月全國抱石錦標賽（Dapro）、11 月全國青少年賽與大專賽、11/21–22 全國先鋒速度賽（原岩中和） — https://ctaa.j91.me/ 、https://ctaa.j91.me/race/502
  - 報名費：會員 1,200 元、非會員 1,800 元；只有團體會員的甲組選手計算國手積分（同上 race/502）
  - 運動部總行事曆也有刊登 — https://www.sports.gov.tw/News_Content/6243/24030
  - 岩館賽：原岩等館的最新消息 — https://tupclimbing.tw/news/competition/590
  - 背景整理（全運會沒有攀岩、亞運事件等） — https://quidproquo.cc/posts/climbing/2026-10-19-climbing-competitions-asia-taiwan/
- **國際**：
  - sportclimbing/ifsc-calendar（**MIT**）：產生 .ics 和 json，可訂閱 https://calendar.ifsc.stream — https://github.com/sportclimbing/ifsc-calendar
  - sportclimbing/event-schedule（**MIT**）：從 IFSC Results API 加上 infosheet PDF 抽出賽程，**會用到 OpenAI** — https://github.com/sportclimbing/event-schedule
  - ifsc-calendar-api（Rust，GitLab；IFSC 的 API 是**非官方**） — https://gitlab.com/maxkl2/ifsc-calendar-api
- **坑**：IFSC 已改名 World Climbing，非官方 API 可能隨時改版。山協比賽系統沒有公開 API，要爬網頁（**推測**：要先徵求同意或改由人工維護）。

### 6.2 社群、找夥伴、遊戲化
- KAYA：fist-bump、留言、追蹤岩館、新路線通知、ascent pyramid — https://kayaclimb.com/
- 香港：Climbingym_HK 做「各館換線日曆加推播」，**已於 2026-06-19 從 App Store 下架** — https://chrome-stats.com/d/id6742713339 （顯示單館資訊 app 很難存活）
- 日本：TOPOS 是日本全國 topo 加記錄分享，以山與溪谷社《日本 100 岩場》為基礎，和 JFA 合作；評價 3.0，主要抱怨「topo 買不到」 — https://www.toposapp.jp/ 、https://apps.apple.com/jp/app/topos-%E3%83%88%E3%83%9D%E3%82%B9-%E3%82%AF%E3%83%A9%E3%82%A4%E3%83%9F%E3%83%B3%E3%82%B0%E3%83%88%E3%83%9D%E3%82%A2%E3%83%97%E3%83%AA/id6450687873
- 遊戲化研究：
  - Strava 用戶調查（n=348）：社會影響與認可是 engagement 的主要因素 — https://doi.org/10.1109/ies67184.2025.11160890
  - 攀岩動機研究：把「risk as a measure of progress」列為主題之一，提醒不能只用數字獎勵 — https://doi.org/10.1007/978-3-662-45212-7_12
  - 芬蘭碩論：研究攀岩社群網站的遊戲化效果 — https://utupub.fi/bitstreams/6d3ccf60-ec85-451d-b2dd-9588f777a353/download
  - 健行筆記：線上主題健行加徽章 — https://apps.apple.com/tw/app/%E5%81%A5%E8%A1%8C%E7%AD%86%E8%A8%98/id1342475719
- 專案已經有 Climber Rank（麓／壁／稜／巔），**遊戲化不要鼓勵冒險**，例如不要做「連續 N 天戶外」或「越級」徽章。**推測**：改獎勵記錄、分享、保養裝備、參加課程。

### 6.3 內容
- 專案已有 videos、blog。agent 可以把賽事和既有影片連起來（例如報名全國抱石賽 → 推薦該館定線員或過去賽事的影片）。

---

## 7. 台灣可用資料源一覽

| 資料源 | 內容 | 授權／限制 | 連結 |
|---|---|---|---|
| TDX 公共運輸旅運規劃 | 任兩點的大眾運輸路徑 | 要會員 key；不計費；訪客每 IP 每天 20 次 | https://tdx.transportdata.tw/webapi/File/Swagger/V3/4513f9d6-caae-4cf7-a50c-e7887bec804e |
| TDX 公車、軌道 | 站點、時刻表、即時動態 | 依方案限速；Token 每 IP 每分鐘 20 次 | https://github.com/tdxmotc/SampleCode |
| TDX 觀光（景點、餐飲、旅宿、活動） | POI、營業時間、停車 | 每日更新，計次不計費；資料可能過時 | https://tdx.transportdata.tw/webapi/File/Swagger/V3/0aed433a-9e95-404d-974c-4e70e29ae460 |
| 全台露營場資料 | 合法或違規、座標 | 政府資料開放授權 v1，每季更新 | https://data.gov.tw/dataset/132066 |
| 觀光署合法露營場即時查詢 | 即時狀態 | 網頁 | https://camp.tad.gov.tw/CMZ/legal.jsp |
| 林業保育署步道、遊樂區 | 步道、開休園、路況 | 政府資料開放授權 | https://recreation.forest.gov.tw/Service/OpenData 、https://data.gov.tw/dataset/71520 |
| 東北角管理處停車即時 | 停車格剩餘 | 網頁顯示（**推測**：可能有 API，未查） | https://www.necoast-nsa.gov.tw/Attraction-Content.aspx?a=184&l=1 |
| CWA 氣象 | 專案已串接 | — | — |
| 山協比賽系統 | 全國賽事 | 沒有公開 API | https://ctaa.j91.me/ |
| IFSC 行事曆（非官方） | 國際賽 | MIT 工具；上游 API 是非官方 | https://github.com/sportclimbing/ifsc-calendar |
| OpenBeta | 路線資料（以美國為主） | 資料 CC0；GraphQL server 是 AGPL-3.0 | https://docs.openbeta.io/faq/ 、https://github.com/OpenBeta/openbeta-graphql |
| UIAA 召回清單 | 裝備召回 | 網頁表格 | https://www.theuiaa.org/safety/safety-recalls/ |
| Google Places | 即時 POI | 只能存 place_id，要標示出處 | https://developers.google.com/maps/documentation/places/web-service/policies |

---

## 8. 必守規則與坑（依面向）

1. **食**：不要自建餐廳資料庫（會過時）。Google Places 只能存 `place_id`；龍洞與東北角禁炊。
2. **衣**：退役判斷用規則引擎加原廠來源，**AI 不下「還能用」的結論**。照 RackLog、Linecheck 的做法，明示「紀錄不是檢查」。二手的軟體裝備（繩、吊帶、扁帶、頭盔）禁止刊登或強制警告。
3. **住**：只引用合法露營場與合法旅宿。東北角管理處管有場域禁止露營、炊煮、生火（罰 5,000 元到 100 萬元）。
4. **行**：共乘只能發布「本來就要走」的行程，系統計算的分攤上限只含油費加通行費，每天最多 2 趟，平台不經手金流。違反時司機面臨公路法第 77 條 10 萬元以上的罰鍰。找夥伴不做確保者評分。
5. **育**：AI 不生成繩索系統、救援的操作教學。證照要記錄發證單位與到期日（山協教練證 4 年）。
6. **樂**：遊戲化不獎勵冒險行為。賽事資料標示來源與更新時間，非官方 API 要準備 fallback。

---

## 9. 未查證與待確認

- Mountain Project 區域頁住宿呈現方式（推測和 theCrag 一樣是自由文字）
- 「遠東」岩場是哪一個
- 台灣攀岩鞋換底店家
- 共乘事故的保險理賠實務
- 東北角停車即時 API
- BD cam sling 年限的原始說明書
- TAKE! App 的現況
