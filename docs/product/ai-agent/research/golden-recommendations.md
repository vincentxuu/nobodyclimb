# 攀岩推薦的題目與參考答案

2026-12-24 · [題庫](../../../../backend/tests/golden-test-set.json) · [維護指南](../../../../backend/tests/test-case-template.md)

## 如何選題

依 [OpenAI 評測指南](https://platform.openai.com/docs/guides/evaluation-best-practices) 混合實際問法、人工設計的邊界案例和已知錯答。GT-098、099 保留使用者原句。GT-043 保留原有的寬鬆問法，新增 GT-106 驗證精確條件，讓原有題號可跨版本對照。以下採用公開說明與原始碼作為設計依據，未登入競品或測試其推薦品質。

| 參考依據 | 題目設計 | 參考答案與反例 |
|---|---|---|
| [KAYA 篩選](https://support.kayaclimb.com/en/articles/16111380-how-do-i-filter-climbs-by-grade-tag-or-beta-availability) 提供難度、風格與影片篩選 | GT-043、106 對照「幾條有影片」與「兩條龍洞 5.10 運攀，每條附影片」 | 例如凹洞懸岩 5.10a 與高檔快扣 5.10d，分別附對應影片。只提「有影片」、把兩段影片互換或多列第三條都不合格。運攀是本站的路線類型。 |
| [Mountain Project Route Finder](https://www.mountainproject.com/route-finder) 並列名稱、位置與難度 | GT-097、100、101 檢查子級、數量不足及同名異地 | 龍洞後門與關子嶺集合場的「天天天藍」用兩個路線 ID 區分，只有後者附影片。集合場符合 GT-100 的僅兩條，說明不足，不拿別區湊數。 |
| [theCrag 紀錄說明](https://www.thecrag.com/en/article/ticking) 區分嘗試和完成，[OpenBeta TickTypes](https://github.com/OpenBeta/openbeta-graphql/blob/main/src/db/TickTypes.ts) 分開 Attempt、Send、Redpoint | GT-099 排除已爬兩條，GT-104 明確要求保留只試過的奇爬，GT-105 無歷史 | GT-104 可答奇爬、跳島戰術、望著大海。呼去啦 5.12b 和暗黑能量 5.12c 都符合難度，但已完攀。不能把所有出現過的名字一律刪除。 |
| [Ragas IDBasedContextRecall](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/context_recall/) 與[實作](https://github.com/explodinggradients/ragas/blob/main/src/ragas/metrics/_context_recall.py) 比對參考與檢索 ID | GT-100～102 分開驗證檢索與正文 | 本站取前五筆算 Recall@5，指定來源須全數出現。只取回兩筆資料，正文卻只回答其中一條仍失敗。 |
| [promptfoo 自訂斷言](https://www.promptfoo.dev/docs/configuration/expected-outputs/javascript/) 與[實作](https://github.com/promptfoo/promptfoo/blob/main/src/assertions/javascript.ts) 提供判定、分數與原因 | GT-098、102、103 分開檢查數量、挑戰性、未知與封閉資訊 | GT-098 含首選共三條，接受不同合理組合。GT-102 需說明難關未記載。GT-103 可在警告提到牛仔外角，不得把它當推薦。報告保留逐題失敗原因。 |

## 本站的判定界線

- 參考答案是可接受的範例。開放題允許替代路線，指定路線、數量和排除條件由題目決定。GT-098 採 5.10d～5.11b，至少一條升級或明確換風格。這是本站此次的測試假設，需依實際回饋校準。
- 離線測試由 [站內岩場快照](../../../../apps/web/src/data/crags) 建立來源，核對已發布路線、名稱、難度與影片。統計題沿用題庫標記的查詢日期。資料更新時應重查符合條件的集合及影片，尤其是 GT-100、101。競品不提供本站事實答案。
- GT-099、104、105 只使用題內資訊。另需用可控帳號測跨回合記憶、帳號完攀紀錄與實際排序。文字規則可抓常見錯誤，不能保證理由正確或排除所有編造。未引入外部評測服務，也未將使用者紀錄送交競品。
