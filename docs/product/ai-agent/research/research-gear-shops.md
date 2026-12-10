# 台灣（+港澳、海外）攀岩裝備購買通路與特賣 — 種子資料研究

查核日期：2026-12（今天是 2026-12-09）。機器可讀資料：`gear-shops.json`（`shops` 有 60 筆，`sales` 有 21 筆）。
標註說明：寫「推測」或「unknown」的欄位都還沒查證。地址只採用官方經銷頁、店家官網或媒體報導上的資料，沒有自行補寫。

## 1. 數量摘要
- 依地區：台灣 41、香港 6（澳門 0，沒找到資料）、海外跨境 13
- 依類型：實體 25、兩者 17、電商 16（含海外）、unknown 2
- 台灣依城市：台北 12、台中 7、新北 5、桃園 4、高雄 2、台南 1、花蓮 1、城市不明 8（多為純電商）
- 岩館附設 pro shop：11 筆（原岩 6 館、Double8 岩究所、奇岩、Mega STONE、DaPRO 大埔、拔山／市民抱石館）
- 確認有岩鞋換底服務：岩流工作室 Boulderbug（寄修，半底 NT$1,500／全底 NT$2,000）、香港團寄換底服務、淘寶黃山 YM resoles。美壽多、火雲鞋神是岩友推薦，屬「推測」

## 2. 主要品牌台灣代理商（攸關保固與召回通知）
| 品牌 | 台灣代理 | 信心 | 來源 |
|---|---|---|---|
| Black Diamond | 富聖國際 Trans Chance（台中神岡） | 已確認（原廠全球代理頁） | blackdiamondequipment.com/pages/global-distribution-partners |
| Petzl（運動線） | Futai（petzltw.com，台北內湖） | 高（官方台灣站＋FB「PETZL Taiwan Distributor」） | petzltw.com |
| Petzl（PPE／工業線）、CAMP、Kong、CT、DMM、Skylotec、ISC、Rock Exotica | 拔山企業 | 中（拔山自家品牌代理頁） | alpineppe.com/brand.php |
| Mammut | 岳達國際 | 高 | mammut.cyberbiz.co、tsiaplus.com.tw |
| Mad Rock | 有衝突：岳達網站有「全台據點」頁，拔山也列為代理 | 待確認 | tsiaplus /pages/165、alpineppe |
| La Sportiva | 有衝突：2026 新聞稱鈺齊為總代理（2013 年經拉雅貿易）；岳達網站也有 La Sportiva 專區（網站維護中，讀不到內容） | 待確認 | newtalk 2026-01-26、tsiaplus |
| Scarpa | 登山友（媒體稱「代理」） | 中 | outsiders.com.tw/post/21004 |
| Edelrid | XRA（桃園） | 中（自稱台灣代理，見第三方目錄） | gyms1.com |
| Ocun | 蝦皮「OCUN Climbing 官方直營」，公司名不明 | 低 | shopee.tw/ocuntaiwan |
| Vibram（換底大底） | 美壽多 | 中 | outsiders 11636／19892 |
| Five Ten 岩鞋 | 沒有台灣代理（PTT 岩友說法） | 推測 | PTT outdoorgear |
| Unparallel、Evolv、Tenaya | 沒找到代理資訊；零售通路見 JSON | unknown | — |

## 3. 現有的競品與種子資料來源
- **品牌經銷頁**（地址最可靠，建議優先爬）：Petzl 台灣經銷店鋪頁、BD 門市通路頁、岳達的 Mad Rock／Mammut 全台據點頁
- 攀岩小妞〈攀岩鞋哪裡買〉（2026-09）：通路類型整理，點名幾家店
- OUTSiDERS 戶外風格誌：店家專訪、全台戶外裝備維修店清單
- Climb Map（climbmap.life/places/tw）：岩館與岩場目錄，**沒有裝備店**，是最接近的競品
- 就是教不落（steachs.com）：海外攀岩網購站推薦、岩鞋送修經驗
- PTT outdoorgear／X-game、Mobile01、Threads：零散的岩友口碑
- 香港：BaseClimb 部落格（2016、2018 年資料，已過時）、Mammut HK 經銷頁、Esquire HK

## 4. 特賣行事曆（細節見 JSON 的 `sales` 陣列）
| 月份 | 活動 | 典型折扣 | 狀態 |
|---|---|---|---|
| 2–3 月 | 原岩「新年換新鞋」 | 兩雙 9 折；出清款 3–7 折 | 2022 年已確認，是否每年舉辦為推測 |
| 4–5 月 | 比賽現場品牌攤位（BD 光合盃、Edelrid 新竹縣長盃） | 折扣 unknown；BD 攤位有二手岩鞋交流 | 已確認 |
| 5 月 | BD 試鞋會（2025 年已辦到第 III 場，iClimb 風城） | 免費試穿＋抽獎 | 已確認 |
| 5/15–25 | REI Anniversary Sale | 最高 25%（岩鞋約 75 折） | 2026 年已確認；Black Diamond 等品牌限寄美國 |
| 6 月 | 618（蝦皮／momo） | 推測 9 折＋平台券 | 推測 |
| 7 月 | Prime Day | unknown | 推測 |
| 10/24–11/11 | 台北山水雙 11 | 購物金、滿額贈、每日限時特價 | 2026 年已確認 |
| 11 月底 | Black Friday：BananaFingers（11/27–29，早鳥碼 PREFRIDAY20 ≥20%）、日本 Amazon（11/27 起）、EpicTV | 20% 以上 | 已確認 |
| 12 月 | 雙 12、英國 Boxing Day | 推測 20–50% | 推測 |
| 不定期 | 新款上市後舊款出清 | 5–6 折（Evolv Geshido 5 折、Tenaya RA 原價 4,320 → 2,160） | 2026-12 商品頁已確認 |
| 常年（香港） | 沙木尼滿額 8 折／7 折、名峰行 VIP 7 折 | — | 2016 年舊資料 |

代理商倉庫拍賣、岩館週年慶的岩鞋特價：**沒找到公開證據**。

**怎麼追蹤：**
- 台灣店家大多只在 FB、IG 發活動，岩館多半還有 LINE 官方帳號，幾乎沒有 RSS
- 可以半自動抓的：BD 官網「最新消息」、原岩官網公告、台北山水官網，以及海外站的 /black-friday、/deals 頁
- 其他靠 UGC 投稿，加上店家認領後自行發布特賣；每筆特賣都要填起訖日，過期自動下架

## 5. 海外跨境購買須知
- **台灣關稅**：同一批完稅價格 NT$2,000 以下免關稅與營業稅；半年內適用免稅放行超過 6 次，就不再適用（關務署）。岩鞋、快扣組通常會超過 2,000，要有被課稅的心理準備
- 直寄台灣：Trekkinn、BananaFingers、EpicTV（運費結帳時才顯示，退貨運費高）
- REI：約 90 個品牌（含 Black Diamond）只寄美國地址，要用集運
- Backcountry：有品牌禁運清單；國家清單頁本次回 403，沒確認能否寄台灣
- 日本 Amazon：可以直寄，但第三方賣家多半不寄海外
- Bergfreunde、AlpinStore、Rock+Run、ICI石井、好日山荘：能否寄台灣 unknown，推測要靠集運，或赴日時到實體店買

## 6. 仿冒與安全認證
- Petzl 正式公告過中國仿冒的鉤環、確保器、上升器：外觀、批號、說明書都幾乎一模一樣，實測主軸 13 kN 就斷（標準是 20 kN）
- 台灣攀岩教練圈（ZA Adventure）也提過有人使用仿製上升器
- 平台應做的事：
  - 鉤環、吊帶、確保器、繩索這類 PPE 商品，要提示「從代理商或官方授權通路購買」
  - 教使用者看 CE 四碼（例：CE 0123）、EN 標準、UIAA 標章（Petzl 台灣 2026-03 有認證指南可引用）
  - 淘寶和蝦皮個人賣家的低價 PPE 要標註風險
  - 岩鞋屬非 PPE，風險主要是買到水貨後沒有保固

## 7. 資料維護建議
- 戶外店與岩館流動高：原岩楊梅店疑似已改成中壢店；Petzl 經銷頁列了台北山水東海店，但台北山水自述只有 4 店；香港 2016 年的店家資料已過時
- 建議做法：
  - 以品牌經銷頁為骨幹，每季重爬一次，比對差異
  - 開放 UGC 回報「已歇業」「可試穿」「有換底」
  - 店家認領後可編輯品牌、試穿、換底、特賣
  - 每個欄位記錄 `last_verified`，超過 12 個月就標「待確認」

## 8. 資料缺口
- La Sportiva、Mad Rock 代理有衝突；Ocun、Evolv、Tenaya、Unparallel 的代理商不明
- 高雄、台南、東部的岩館 pro shop 幾乎沒資料（抱石基地、圓石空間等不確定有沒有賣岩鞋）
- 新竹、台中其他岩館（iClimb、B-plus、森波、BABO）有沒有賣裝備：unknown
- 綠野山房、山林歲月的地址；奇岩攀岩館地址有衝突（官網頁尾寫桃園，攀岩小妞寫南港）
- 換底：台灣只有 1 家確認（寄修），中南部沒有實體換底點的資料；澳門完全沒資料
- 「可試穿」大多是推測，需要店家認領或 UGC 確認
