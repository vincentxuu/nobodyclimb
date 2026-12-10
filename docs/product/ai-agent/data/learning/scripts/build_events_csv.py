"""產生 processed/events.csv：台灣攀岩相關的重複性賽事、志工、活動與轉播索引。
每列 source_url 皆為 2026-12-10 實際開啟或在搜尋結果中看到的頁面。"""
import csv
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "processed" / "events.csv"
COLS = ["name", "organizer", "type", "recurrence", "usual_month", "city", "source_url", "how_to_track"]
CTMA_SYS = "追蹤 CTMA 運動攀登比賽系統 ctaa.j91.me 賽事列表（報名與賽程公告都在這）"
CTMA_PDF = "https://itsrcowebs.com/Files/archives/article/100015/d10c5c7fdca5456ca6671c2aa3aa2a3c_2025%E6%94%80%E7%99%BB%E9%83%A8%E5%B9%B4%E5%BA%A6%E6%9C%9F%E6%9C%AB%E6%B4%BB%E5%8B%95%E5%A0%B1%E5%91%8A.pdf"

rows = [
    # --- CTMA 全國賽 ---
    ["全國青少年運動攀登錦標賽（先鋒）", "中華民國山岳協會", "competition", "annual", "9-11月", "新北市／臺中市（依承辦岩館）",
     "https://ctaa.j91.me/race/367", CTMA_SYS + "；教育部核定之運動成績優良學生甄試資格賽"],
    ["中華民國大專校院攀登錦標賽（先鋒、速度）", "中華民國大專院校體育總會（承辦：中華民國山岳協會）", "competition", "annual", "10-11月", "新北市",
     "https://news.idea-show.com/post/114%e5%ad%b8%e5%b9%b4%e5%ba%a6%e4%b8%ad%e8%8f%af%e6%b0%91%e5%9c%8b%e5%a4%a7%e5%b0%88%e6%a0%a1%e9%99%a2%e6%94%80%e7%99%bb%e9%8c%a6%e6%a8%99%e8%b3%bd/",
     "看各大學體育室校外競賽公告或大專體總官網；報名約賽前一個月截止"],
    ["全國先鋒／速度運動攀登錦標賽", "中華民國山岳協會", "competition", "annual", "", "新北市／臺中市（依承辦岩館）",
     "https://ctaa.j91.me/race/504", CTMA_SYS + "；甲組成績計入國手積分"],
    ["全國抱石運動攀登錦標賽", "中華民國山岳協會", "competition", "irregular", "", "臺中市",
     "https://ctaa.j91.me/race/502", CTMA_SYS + "；甲組成績計入國手積分"],
    ["全國運動攀登巡迴賽（先鋒／抱石分站，含桃園市長盃分站）", "中華民國山岳協會", "competition", "irregular", "", "多地",
     "https://ctaa.j91.me/race/501", CTMA_SYS + "；分站含 U10、U13、5.10、5.11 等大眾組"],
    ["全國運動攀登速度錦標賽", "中華民國山岳協會（承辦：臺中市體育總會攀岩委員會）", "competition", "irregular", "", "臺中市",
     CTMA_PDF, "CTMA 攀登部年度報告與比賽系統；2026 年與先鋒賽合併舉辦"],
    ["全國青少年抱石巡迴賽", "中華民國山岳協會（承辦：風城攀岩館）", "competition", "irregular", "", "新竹縣",
     "http://competitions.iclimb.com.tw/", "iClimb 風城攀岩比賽系統賽事總攬"],
    ["MAXASIA Taiwan 全國青少年抱石亞洲交流賽", "中華民國山岳協會／ROCKY'N（日本）／風城攀岩館", "competition", "irregular", "8月", "新竹縣／臺中市",
     "https://ctaa.j91.me/race/208", CTMA_SYS + "；日本 MAXASIA Japan 入賞者會受邀來台"],
    # --- 縣市盃 ---
    ["新竹縣縣長盃攀岩錦標賽", "新竹縣政府／新竹縣攀岩委員會（風城攀岩館承辦）", "competition", "annual", "", "新竹縣",
     "http://competitions.iclimb.com.tw/", "iClimb 風城攀岩比賽系統賽事總攬"],
    ["新竹縣主委盃攀岩推廣賽", "新竹縣攀岩委員會（風城攀岩館承辦）", "competition", "irregular", "10月", "新竹縣",
     "http://competitions.iclimb.com.tw/", "iClimb 風城攀岩比賽系統賽事總攬"],
    ["臺中市市長盃攀岩錦標賽", "臺中市政府運動局／臺中市體育總會攀岩委員會", "competition", "irregular", "", "臺中市",
     "https://2025city.dapro.j91.me/", "追蹤 Dapro 攀岩館與臺中市運動局公告；2025 屆為三人團體賽制"],
    ["衝鋒盃青少年推廣賽", "臺中市政府運動局／中華民國山岳協會（Dapro 承辦）", "competition", "irregular", "", "臺中市",
     "https://www.chinatimes.com/realtimenews/20210417002907-260421", "追蹤 Dapro 攀岩館公告；6-15 歲頂繩／先鋒入門賽"],
    ["彰化縣縣長盃運動攀登錦標賽", "彰化縣政府（承辦：二水國中）", "competition", "irregular", "", "彰化縣",
     "https://cses.chc.edu.tw/posts/2022", "看彰化縣各校體育組公告；限縣內學生以學校組隊"],
    # --- 岩館賽事 ---
    ["原岩火箭盃快閃先鋒賽", "原岩攀岩館", "competition", "irregular", "", "新北市（中和）",
     "https://tupclimbing.tw/news/activity/494", "原岩官網「比賽」頁與 IG @tupclimbing；平日晚上 5.10／5.11 組"],
    ["原岩黑夜盃 矇眼上攀趣味賽", "原岩攀岩館", "competition", "irregular", "", "新北市（新店）",
     "https://tupclimbing.tw/news/competition/575", "原岩官網「比賽」頁；兩人一組報名"],
    # --- 國際 ---
    ["World Climbing Series（原 IFSC 世界盃）", "World Climbing（原 IFSC）", "competition", "annual", "5-10月", "多地",
     "https://www.tomsguide.com/entertainment/sports/watch-world-climbing-series-2026", "World Climbing 官網賽程頁 worldclimbing.com"],
    ["World Climbing 世界錦標賽", "World Climbing（原 IFSC）", "competition", "irregular", "2027年8月", "捷克布爾諾（2027）",
     "https://www.worldclimbing.com/events/world-climbing-championship-brno-2027", "World Climbing 官網賽程頁；2027 布爾諾為 LA28 首場資格賽"],
    ["奧運運動攀登（LA28）", "國際奧會／LA28 籌委會", "competition", "irregular", "2028年7月", "美國洛杉磯長灘",
     "https://www.worldclimbing.com/news/climbing-competition-schedule-announced-for-the-olympic-games-la28", "World Climbing 新聞與 LA28 官網；抱石、先鋒、速度首度各自頒牌"],
    ["World Climbing 亞洲錦標賽", "World Climbing Asia", "competition", "irregular", "", "多地",
     "https://www.worldclimbing.com/events/world-climbing-asia-championship-meishan-2026", "World Climbing 官網賽程頁（Asia 分類）"],
    ["World Climbing Asia Series（原亞洲盃）", "World Climbing Asia", "competition", "irregular", "", "多地",
     "https://en.wikipedia.org/wiki/World_Climbing_Asia_Series", "World Climbing 官網賽程頁；CTMA 會派國手參賽"],
    ["World Climbing 亞洲青少年錦標賽", "World Climbing Asia", "competition", "annual", "8月", "多地",
     "https://images.ifsc-climbing.org/ifsc/image/private/t_q_good/prd/xmdcjfpnmuydtbdc9bp3.pdf", "World Climbing 官網賽程頁；台灣代表隊名單看 CTMA 公告"],
    # --- 志工 ---
    ["龍洞大掃除 LD Cleanup", "臺灣戶外攀岩協會 TOCC", "volunteer", "annual", "春季或秋季（歷屆5月、10-11月）", "新北市（貢寮龍洞）",
     "https://www.tocc-climbing.org/post/2025-ld-cleanup-completed", "TOCC 官網協會行事曆與近期活動；2026 屆與 POW Taiwan 氣候講座合辦（ACCUPASS 報名）"],
    ["龍洞固定點更新計畫（Rebolt／耳片拉力測試）", "臺灣戶外攀岩協會 TOCC", "volunteer", "irregular", "", "新北市（貢寮龍洞）",
     "https://www.tocc-climbing.org/rebolting-project", "TOCC 官網「工作進度報告」；想當志工寫信 outdoorclimbingtw@gmail.com"],
    # --- 工作坊／課程 ---
    ["龍洞岩場救援演練", "臺灣戶外攀岩協會 TOCC", "workshop", "irregular", "", "新北市（貢寮龍洞）",
     "https://www.tocc-climbing.org/blog/categories/%E9%BE%8D%E6%B4%9E%E5%B2%A9%E5%A0%B4%E6%95%91%E6%8F%B4%E8%A8%88%E7%95%AB-ld-ems-project", "TOCC 官網「龍洞岩場救援計畫」文章分類"],
    ["GYMtoCrag 岩館到岩場", "臺灣戶外攀岩協會 TOCC", "workshop", "irregular", "", "新北市（貢寮龍洞）",
     "https://www.tocc-climbing.org/blog/categories/%E9%BE%8D%E6%B4%9E%E5%B2%A9%E5%A0%B4%E6%95%91%E6%8F%B4%E8%A8%88%E7%95%AB-ld-ems-project", "TOCC 官網文章與協會行事曆"],
    ["運動攀登定線員講習（初級／C 級）", "中華民國山岳協會 定線委員會／各縣市攀委會", "workshop", "irregular", "", "多地",
     CTMA_PDF, "CTMA 官網公告（官網有瀏覽器驗證，需用一般瀏覽器開）"],
    ["運動攀登裁判講習暨增能研習（A／B／C 級）", "中華民國山岳協會 攀登部", "workshop", "irregular", "", "多地",
     CTMA_PDF, "CTMA 官網公告；人數不足會取消"],
    ["運動攀登教練講習／教練增能研習", "中華民國山岳協會 攀登部／各縣市攀委會", "workshop", "irregular", "", "多地",
     CTMA_PDF, "CTMA 官網公告"],
    ["CBT 測驗", "中華民國山岳協會 各縣市攀委會", "workshop", "irregular", "", "多地",
     CTMA_PDF, "CTMA 官網公告；戶外場次可能因天候取消"],
    ["運動攀登選手訓練營", "中華民國山岳協會 運動攀登部", "workshop", "irregular", "", "多地",
     CTMA_PDF, "CTMA 官網公告"],
    ["原岩攀岩冬令營／夏令營", "原岩攀岩館", "workshop", "annual", "", "臺北市／新北市（全分店）",
     "https://tupclimbing.tw/news/activity", "原岩官網「活動」頁"],
    # --- 節慶 ---
    ["原岩南港岩遊會 Climbing Fair（含岩物二手市集）", "原岩攀岩館", "festival", "irregular", "", "臺北市（南港）",
     "https://tupclimbing.tw/course/nangang/602", "原岩官網「活動」頁與 IG @tupclimbing"],
    ["THE NORTH FACE 北面山地節（含攀岩牆體驗）", "The North Face", "festival", "irregular", "", "新北市（福隆）",
     "https://www.popdaily.com.tw/press/1498318", "The North Face 台灣官方活動頁與粉專"],
    # --- 轉播 ---
    ["World Climbing Series 台灣轉播（愛爾達 ELTA）", "愛爾達電視（World Climbing 台灣轉播權）", "broadcast", "annual", "5-10月", "線上",
     "https://www.worldclimbing.com/news/where-to-watch-the-world-climbing-series-innsbruck-2026", "愛爾達 ELTA OTT 節目表；每站賽前看 World Climbing「Where to watch」公告"],
    ["World Climbing 官方 YouTube 頻道", "World Climbing", "broadcast", "annual", "", "線上",
     "https://www.worldclimbing.com/news/where-to-watch-the-world-climbing-series-innsbruck-2026", "訂閱 youtube.com/@worldclimbing；台灣（Chinese Taipei）直播被地區封鎖，直播改看愛爾達"],
]

with OUT.open("w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, quoting=csv.QUOTE_MINIMAL)
    w.writerow(COLS)
    for r in rows:
        assert len(r) == len(COLS), r
        assert r[2] in {"competition", "festival", "volunteer", "workshop", "broadcast"}, r
        assert r[3] in {"annual", "irregular"}, r
        w.writerow(r)
print(len(rows), "rows ->", OUT)
