#!/usr/bin/env python3
"""Round 2 slice D（YouTube 說明欄、podcast show notes、引述 Google 評論的文章）→ processed/parts-r2/r2-D-media.csv
既有列：name 與 round 1 完全一致，mention_count／source_urls 只放新增部分。"""
import csv, os, sys
F = ["category","sub_category","name","city","district","recommended_for","mention_count","sentiment","sample_quote","source_urls","latest_mention_date","notes"]
YT = "https://www.youtube.com/watch?v="
WH = "https://www.womenshealthmag.com/tw/fitness/fitness-club/a70134671/best-indoor-rock-climbing-gym/"
POD = "https://podcast.kkbox.com/tw/episode/GkKhtwLxGiNereCkJI"
SV = "https://www.sportsv.net/articles/73638"
WHN = "R2：Women's Health 2026-01 評比文，文章引述 Google 評論（網友評價）；評比型媒體，分數不轉述"
R = [
 # injury_medical
 ["injury_medical","physical_therapy","樂橙物理治療所","台北市","士林區","攀岩肩胛／手指保養與動作優化；攀岩運動傷害",1,"recommend","攀岩 YouTuber 片尾列為合作夥伴",YT+"A48CsEb1VLs","2025-09-09","R2：YouTube 說明欄列為合作夥伴（合作/業配），不是就醫心得"],
 ["injury_medical","physical_therapy","聊癒物理治療所","高雄市","","攀岩運動傷害物理治療",0,"recommend","官網刊登攀岩者推薦語，稱治療師也攀岩","https://chatphysiowork.com.tw","","僅自家宣稱：官網刊登的推薦語不計；區別未載；R2 新增，南部首筆"],
 # gear
 ["gear","shoes_bouldering","Five Ten Hiangle (Pro)","","","抱石／競賽岩鞋",1,"recommend","舊款停產後買新款，表現一樣滿意",YT+"Ej0LYnglTSo","2020-08-21","R2：TW YouTuber 開箱說明欄"],
 ["gear","online_shop","EpicTV Shop","海外","","海外網購岩鞋",1,"recommend","YouTuber 說明欄列為購買管道",YT+"Ej0LYnglTSo","2020-08-21","R2：說明欄附購買連結"],
 ["gear","online_shop","Trekkinn（Tradeinn）","海外","","海外網購岩鞋",1,"recommend","YouTuber 說明欄列為購買管道",YT+"Ej0LYnglTSo","2020-08-21","R2：說明欄附購買連結"],
 ["gear","shoes_bouldering","La Sportiva Skwama","","","抱石岩鞋",1,"recommend","介紹這雙並建議先去試穿",YT+"JwVNcLhtgg4","2019-12-14","R2：TW YouTuber；older post"],
 ["gear","physical_store","登山友 Ting San Iou","台北市","","買岩鞋、可試穿",1,"recommend","YouTuber 列為可試穿店家",YT+"JwVNcLhtgg4","2019-12-14","R2：說明欄列試穿地點；older post"],
 ["gear","shoes_bouldering","Scarpa Furia S","","","抱石軟鞋",1,"recommend","軟到能放口袋，抱石軟鞋相見恨晚",YT+"ZU2Nyf2Vepg","2022-10-17","R2 新增：攀吶岩館自營頻道（攀岩小編），是否販售未確認；說明欄也提到小缺點"],
 ["gear","shoes","Mad Rock（Duo 等）","","","平價進階岩鞋",1,"recommend","一體成型省成本，平價買到進階鞋",YT+"HclWWyxxt1M","2023-01-16","R2：攀吶岩館自營頻道；型號說明欄未載"],
 ["gear","online_shop","Up Sport","線上","","岩具線上購買",0,"recommend","YouTuber 提供折扣碼",YT+"K0a_vItVoAk|"+YT+"A48CsEb1VLs","2025-09-09","僅業配：YouTuber 折扣碼（合作/業配），不計；R2 新增"],
 ["gear","chalk","Tokyo Powder（Zero TT）","","","岩粉",1,"recommend","選手分享自己用的岩粉",YT+"MpehTztIVdE","2020-10-19","R2：TW YouTuber 裝備分享"],
 ["gear","chalk","Friction Labs（Unicorn Dust 等）","","","岩粉",1,"recommend","選手分享自己用的岩粉",YT+"MpehTztIVdE","2020-10-19","R2：TW YouTuber 裝備分享（型號未載）"],
 ["gear","chalk_bag","8BPlus 粉袋","","","粉袋",1,"recommend","精挑細選、問過教練的粉袋",YT+"n7nK-UQz86k","2021-09-10","R2：TW YouTuber 裝備分享"],
 ["gear","belay_device","Climbing Technology Click Up+","","","上攀／先鋒確保",1,"recommend","可當 ATC 用又有輔助制動",YT+"EyYnnqoa7bE","2022-05-05","R2 新增：TW YouTuber 心得；說明欄未提缺點"],
 ["gear","resoling","岩流工作室 Boulderbug／cragflow","","","岩鞋換底",0,"recommend","YouTuber 自家換底流程影片",YT+"hD7H1B_o10A|"+YT+"LvHcKWGPffE","2025-04","R2 查證：cragflow.com 是一個個人教練 YouTube 頻道說明欄所列網站，影片也標「岩流工作室」，所以是 YouTuber 自營，仍屬自家宣稱；boulderbug 是否同一家仍未證實"],
 ["gear","finger_training","檳榔俱樂部 Betelnut Wrist Roller／Pinch Block","台灣","","前臂、捏握居家訓練",1,"recommend","居家指力訓練小物，台灣品牌",YT+"H74MSXjJw_k","2021-06-28","R2 新增：合作/業配（影片 ft. 品牌）；台灣 YouTuber；手指訓練工具 TW 首筆"],
 # learning
 ["learning","gym","原岩攀岩館 萬華店","台北市","萬華區","抱石、攀岩",1,"recommend","網友說教學詳細、各難度都有",WH,"2026-01-27",WHN],
 ["learning","gym","Double8 岩究所 大稻埕館","台北市","大同區","上攀體驗",1,"recommend","網友說教練講解風趣、注重安全",WH,"2026-01-27",WHN],
 ["learning","gym","Mega STONE Climbing Gym","新北市","新莊區","抱石、親子",1,"recommend","網友說教練對小孩很有耐心",WH,"2026-01-27",WHN],
 ["learning","gym","市民抱石攀岩館","台北市","南港區","抱石",1,"recommend","網友說空間大路線多、休息區舒適",WH,"2026-01-27",WHN],
 ["learning","gym","Dapro 室內攀岩場","台中市","南屯區","上攀（自動確保器）、親子",1,"recommend","網友說大人小孩可一起玩",WH,"2026-01-27",WHN],
 ["learning","gym","紅石攀岩 Redrock 新竹","新竹市","東區","抱石體驗課",1,"recommend","網友推薦第一次抱石上體驗課",WH,"2026-01-27",WHN+"；R2 新增（round 1 只有士林館）"],
 ["learning","gym","Boulder Space 圓石空間攀岩場","高雄市","","抱石",2,"recommend","每週去練；網友說乾淨、教練有耐心",WH+"|"+YT+"OS6fERsI0Og","2026-01-27",WHN+"；另 1 則為外籍岩友 YouTube（2021）。地址：2021 影片寫三民區昌裕街，2026 文寫左營區，疑似搬遷，待確認"],
 ["learning","gym","嗨翻 High Fun 綜合體能館／攀岩館","台南市","北區","上攀、抱石課",1,"recommend","網友說教練專業、難度會調整",WH,"2026-01-27",WHN],
 ["learning","gym","Climbing&Life Inn 攀岩小館","高雄市","","抱石",1,"recommend","過年到高雄旅遊時造訪的岩館",YT+"OzowlT3csZk","2020-02-28","R2：TW YouTuber；現況仍未確認"],
 ["learning","gym","攀吶攀岩館 VB climbing gym","台中市","","抱石",2,"recommend","YouTuber 初訪，稱台中岩友熱情",YT+"VT0A_iyiRzU|"+YT+"fVQHezCSBnc","2021-07-05","R2：兩位 TW YouTuber 造訪影片"],
 ["learning","gym","B-plus 攀岩館","台中市","","平價抱石",1,"mixed","YouTuber 實測台中平價岩館",YT+"A48CsEb1VLs","2025-09-09","R2：YouTuber 評分系列（分數不轉述）；同片有業配"],
 ["learning","gym","CORNER 角攀岩館（華山／中山）","台北市","","抱石",1,"recommend","YouTuber 開箱台北新岩館（中山）",YT+"S5jxc4hqbI8","2023-06-29","R2：TW YouTuber 開箱"],
 ["learning","gym","原岩攀岩館 明德店","台北市","北投區","大型抱石館",1,"recommend","YouTuber 開箱大型室內抱石館",YT+"GHv31a5oc2w","2024-02-03","R2：TW YouTuber 開箱"],
 ["learning","gym","小岩館 天母（Flying Kids）","台北市","士林區","親子、抱石",1,"recommend","住宅區巷弄內、台味裝備的岩館",YT+"Q22yzkkS5e0","2020-02-07","R2 新增：older post；現況未確認（小岩館內湖店已改名，見 GAPS）"],
 ["learning","gym","信義運動中心 抱石場","台北市","信義區","新手抱石入門",1,"recommend","免預約、免自帶裝備的入門",
  "https://open.firstory.fm/story/ckujrejn11lpl0924augc6yyv","2021-10-09","R2 新增：podcast show notes"],
 ["learning","gym","卓溪鄉攀岩牆（玉里）","花蓮縣","玉里鎮","抱石、上攀（7 米）",1,"recommend","結合在地文化設計的攀岩牆",YT+"QyWOqWCJfiw","2026-11-14","R2 新增：公共設施（卓溪鄉公所），開放時間與收費未確認；花東首筆"],
 ["learning","online_resource","日光山石（YouTube）","","","中文攀岩教學",1,"recommend","podcast 推薦的攀岩頻道",POD,"2022-09-25","R2：podcast show notes 推薦"],
 ["learning","online_resource","知岩片語 Climbing Whispers（YouTube）","","","中文攀岩教學、傷後復健",1,"recommend","podcast 推薦的攀岩頻道",POD,"2022-09-25","R2 新增：中國頻道（簡中），intl"],
 ["learning","online_resource","Geek Climber（YouTube）","","","攀岩教學、訓練",2,"recommend","旅美台灣人的教學頻道",POD+"|"+SV,"2022-09-25","R2 新增：英文，旅美台灣人；運動視界 2020 文＋podcast 2022"],
 ["learning","online_resource","Magnus Midtbø（YouTube）","","","攀岩挑戰、訓練",1,"recommend","podcast 推薦的攀岩頻道",POD,"2022-09-25","R2 新增：intl"],
 ["learning","online_resource","Mani the Monkey（YouTube）","","","攀岩教學、戶外",1,"recommend","偏戶外攀岩的教學頻道",SV,"2020-04-26","R2 新增：intl；運動視界 2020 文"],
]
out = sys.argv[1]
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(F)
    for r in R:
        assert len(r) == 12, r
        assert len(r[8]) <= 40, (r[2], len(r[8]))
        assert len(r[9].split("|")) <= 5
        w.writerow(r)
print("rows", len(R))
