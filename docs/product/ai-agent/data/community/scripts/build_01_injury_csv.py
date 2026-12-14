#!/usr/bin/env python3
"""產生 processed/parts/01-injury_medical.csv（資料來源見 raw/01-injury-medical.md）。"""
import csv, os, sys

H = ["category","sub_category","name","city","district","recommended_for","mention_count","sentiment","sample_quote","source_urls","latest_mention_date","notes"]
C = "injury_medical"
rows = [
 [C,"physical_therapy","攀躍物理治療所 Climb-Ride","台北市","中山區","攀岩手指滑車、手腕、肩傷評估與復健；攀岩防傷訓練",3,"recommend",
  "攀岩 YouTuber 邀其系列講解滑車與手腕傷",
  "https://soundcloud.com/user-376795917/wolffrang|https://www.youtube.com/watch?v=8mkm9lyvADg|https://www.youtube.com/watch?v=QCKzXvCQTiQ|https://www.flag.com.tw/books/product/F4977",
  "2024-11-28","3 次皆為第三方媒體／合作：攀岩者主持的 podcast 訪談(2019)、樹の攀岩資料庫 YouTube 系列(2020-21)、《攀岩抱石防傷與復健》出版社邀請推薦(2024)；無病患就醫心得；有自營 Threads 衛教帳號"],
 [C,"physical_therapy","樂橙物理治療所","台北市","士林區","攀岩肩胛／手指保養與動作優化；攀岩運動傷害",2,"recommend",
  "原岩明德店與其合辦攀岩發力與手指保養講座",
  "https://tupclimbing.tw/news/activity/528|https://www.flag.com.tw/books/product/F4977|https://lechengptc.tw/rockclimbing",
  "2025-05-21","2 次為岩館合作講座(商業合作)與出版社邀請推薦；另有自家攀岩頁(不計)；全預約制，須帶醫囑單"],
 [C,"rehab_clinic","恆新復健科診所","未確認","",
  "抱石後手腕 TFCC 受傷的物理治療",1,"mixed",
  "TFCC 受傷後在此持續做物理治療，之後另找一家複診",
  "https://yeslee.me/zh-TW/tfcc-injury-recovery","2025-04",
  "岩友個人紀錄，未評價好壞；同名診所有永和、內湖、台中北區等，分院未確認"],
 [C,"orthopedics","一品堂中醫診所","新竹市","北區",
  "抱石扭傷",1,"recommend",
  "新竹車站附近，之前抱石扭到也去那邊看",
  "https://www.dcard.tw/f/hsinchu/p/259490940","2025-08",
  "中醫傷科（非西醫骨科）；Dcard 新竹板留言，原 PO 問運動傷害非攀岩專題"],
 [C,"physical_therapy","安健維康物理治療所","台北市","松山區","攀岩手指、手肘、肩膀傷害",0,"recommend",
  "PT 自撰攀岩手指／肘／肩防傷文",
  "https://www.ajwkptc.com/news/details.php?group_id=4642&id=57515&page=1","2025-08-17",
  "僅自家宣稱"],
 [C,"rehab_clinic","佳德診所","台北市","松山區","運動傷害（PT 專長列攀岩）",0,"recommend",
  "醫療搜尋器列其 PT 專長含攀岩",
  "https://www.easepain.tw/rehab-ortho-neuro/taipei/injury/|https://painandtraining.blogspot.com/2017/11/flexor-pulley.html","",
  "僅自家宣稱：來源為行銷目錄（好痛痛 easepain），非岩友口碑；目錄文日期 2017 older post"],
 [C,"physical_therapy","動知物理治療所","台北市","松山區","抱石手指拉傷復健",0,"recommend",
  "PT 分享自己抱石手指拉傷的復原過程",
  "https://www.youtube.com/watch?v=Huyn7X8bJXk","2023-01-06",
  "僅自家宣稱：PT 自身受傷影片，說明欄附治療所資訊"],
 [C,"physical_therapy","照揚物理治療所","台中市","",
  "抱石／攀岩運動傷害",0,"recommend",
  "治療師專長列抱石／攀岩運動傷害",
  "https://www.sunnyphysioclinic.com/","2026-01",
  "僅自家宣稱；城市依官網治療師經歷推定，待確認"],
 [C,"physical_therapy","知昕物理治療所","新竹","",
  "運動物理治療（治療師曾於攀岩館客座講課）",0,"recommend",
  "官網列新竹風城攀岩為客座講課單位",
  "https://physicaltherapyclass.com/doctors/","2026-08",
  "僅自家宣稱；新竹市／縣未確認；攀岩關聯弱"],
 [C,"physical_therapy","BABO PAPAK 攀岩登山訓練館（駐館 PT 評估）","新竹市","東區",
  "攀岩者發炎／受傷／代償的肢體評估",0,"recommend",
  "岩館開設由攀岩 16 年 PT 執行的肢體評估",
  "https://babo.climbrock.vip/courses/80","",
  "僅自家宣稱：岩館課程頁；須確認是否在醫療機構內執行（物理治療師法執業場所）"],
 [C,"rehab_clinic","身新醫學診所","台北市","中正區","攀岩者手痛、肩習慣性脫臼",0,"recommend",
  "診所案例：攀岩女生手痛、肩脫臼治療",
  "https://www.neotherapeutics4u.com/portfolio-item/%e7%86%b1%e6%84%9b%e6%94%80%e5%b2%a9%e7%9a%84%e5%a5%b3%e7%94%9f/","",
  "僅自家宣稱：診所病例頁（注射治療），醫療廣告風險高"],
 [C,"rehab_clinic","博昌復健科診所","台北市","萬華區","攀岩肩旋轉肌腱扭傷（增生注射）",0,"recommend",
  "診所案例：攀岩扭傷右肩接受增生注射",
  "https://pt59402285.pixnet.net/blog/posts/10296886847","2015-07-20",
  "僅自家宣稱；older post；療效宣稱類病例，醫療廣告風險高"],
 [C,"physical_therapy","MyoRehab（攀石專項物理治療）","香港","",
  "攀石手指、肩、腕傷復康",1,"recommend",
  "攀山及攀登總會邀其 PT 為教練辦傷患工作坊",
  "https://hkcmcu.org.hk/hk/sports-events/rock-climbing/rock-climbing/663-2025-11-26-04-40-40|https://www.myorehabhk.com/team/keith-lee|https://www.keithclimbingphysio.com/","2025-11",
  "香港；1 次為總會邀請講者（點名個人，未寫機構），其餘為自家頁"],
 [C,"physical_therapy","Sportential 運動潛能","香港","",
  "攀石手指傷（pulley、腱鞘炎）",0,"recommend",
  "自家專欄談攀石手指傷分類與康復時間",
  "https://fitz.hk/sports/climbing/sportential-%E9%81%8B%E5%8B%95%E6%BD%9B%E8%83%BD-%E6%94%80%E7%9F%B3%E5%82%B7%E4%B9%9C%E5%8B%81/","2017-08-07",
  "僅自家宣稱；香港；older post"],
]
for r in rows:
    assert len(r) == len(H), r
    assert len(r[8]) <= 40, (r[2], len(r[8]))
out = sys.argv[1]
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(H); w.writerows(rows)
print(len(rows), "rows ->", out)
