# 收集慣例（給每個分類的蒐集者）

CSV 欄位（UTF-8、逗號分隔、有引號跳脫，第一列為 header）：
category,sub_category,name,city,district,recommended_for,mention_count,sentiment,sample_quote,source_urls,latest_mention_date,notes

- category 固定值：injury_medical / massage_recovery / gear / crag_life / learning
- mention_count：獨立岩友（或文章作者）提及次數；同一篇文章的多則推文各算 1；同一人重複不重算
- 若唯一來源是店家／診所自家網頁（自我宣傳），mention_count=0，notes 開頭寫「僅自家宣稱」
- sentiment：recommend / mixed / warning
- sample_quote ≤ 40 字，盡量改寫
- source_urls 以 | 分隔，最多 5 個
- latest_mention_date：YYYY-MM-DD 或 YYYY-MM；2020 前的在 notes 寫「older post」
- 個人（醫師、PT、按摩師、教練）姓名不得出現在 CSV；寫進 raw/notes/practitioner-<nn>.md
- 民俗調理：notes 寫「非醫療」；乾針：notes 寫「須由醫師執行」
- 不寫「最好」「第一」等排名用語
- quidproquo.cc 是使用者自己的網站，不當作社群口碑來源
