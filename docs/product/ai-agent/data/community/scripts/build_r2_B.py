#!/usr/bin/env python3
"""Round 2 slice B（PTT 看板）→ processed/parts-r2/r2-B-ptt.csv

既有列：name 與 round 1 完全相同，mention_count／source_urls 只放 round 2 新增部分。
用法：python3 -I scripts/build_r2_B.py <community 目錄>
"""
import csv
import os
import sys

FIELDS = ["category", "sub_category", "name", "city", "district", "recommended_for",
          "mention_count", "sentiment", "sample_quote", "source_urls",
          "latest_mention_date", "notes"]
P = "https://www.ptt.cc/bbs/"
U = {
    "19": P + "Hiking/M.1555903949.A.E54.html",
    "33": P + "Hiking/M.1507757721.A.DAD.html",
    "268": P + "X-game/M.1561113129.A.90D.html",
    "269": P + "X-game/M.1278646413.A.B43.html",
    "124": P + "MuscleBeach/M.1217701241.A.A75.html",
    "125": P + "MuscleBeach/M.1217692864.A.358.html",
    "255": P + "X-game/M.1191086428.A.CA1.html",
    "302": P + "X-game/M.1462720625.A.F52.html",
    "312": P + "X-game/M.1490933341.A.316.html",
    "240": P + "Taoyuan/M.1431268012.A.3B5.html",
    "306": P + "X-game/M.1495508331.A.E2F.html",
    "32": P + "Hiking/M.1552925822.A.780.html",
    "34": P + "Hiking/M.1540533438.A.A95.html",
    "187": P + "TaichungBun/M.1659766160.A.D04.html",
    "258": P + "X-game/M.1170223404.A.6E9.html",
    "46": P + "Hiking/M.1501147147.A.08E.html",
    "214": P + "Tainan/M.1669321124.A.01F.html",
    "210": P + "Tainan/M.1792135697.A.382.html",
    "48": P + "Hiking/M.1474389100.A.B74.html",
    "106": P + "Kaohsiung/M.1593183011.A.156.html",
    "98": P + "Hualien/M.1536596716.A.A34.html",
    "95": P + "Hualien/M.1339410837.A.0AC.html",
    "96": P + "Hualien/M.1402038480.A.6D5.html",
    "97": P + "Hualien/M.1496467178.A.880.html",
    "234": P + "Taitung/M.1555212513.A.C5E.html",
    "233": P + "Taitung/M.1352121493.A.9AC.html",
    "235": P + "Taitung/M.1349685774.A.A31.html",
    "25": P + "Hiking/M.1468344262.A.11F.html",
    "39": P + "Hiking/M.1468255919.A.F26.html",
    "364": P + "outdoorgear/M.1165238841.A.40E.html",
    "341": P + "outdoorgear/M.1165244860.A.8D7.html",
    "344": P + "outdoorgear/M.1165366386.A.B28.html",
    "40": P + "Hiking/M.1275704127.A.5D2.html",
    "197": P + "TaichungBun/M.1677716830.A.753.html",
    "368": P + "outdoorgear/M.1201451470.A.520.html",
    "119": P + "MuscleBeach/M.1654712617.A.A74.html",
    "18": P + "Hiking/M.1330925959.A.5FA.html",
    "31": P + "Hiking/M.1369127011.A.B8D.html",
    "116": P + "MuscleBeach/M.1552825563.A.53C.html",
    "118": P + "MuscleBeach/M.1552814240.A.510.html",
    "126": P + "MuscleBeach/M.1266838752.A.F83.html",
    "360": P + "outdoorgear/M.1302869501.A.FD9.html",
    "299": P + "X-game/M.1564156083.A.394.html",
    "367": P + "outdoorgear/M.1654295032.A.09B.html",
    "358": P + "outdoorgear/M.1443870237.A.E70.html",
    "54": P + "Hiking/M.1385384303.A.BAF.html",
}


def urls(*ks):
    return "|".join(U[k] for k in ks[:5])


R = [
    # ---- learning：既有列增量 ----
    ("learning", "gym", "市民抱石攀岩館", "台北市", "", "抱石新手、兒童攀岩班", 7, "recommend",
     "多位岩友列為新手可去；有人嫌舊區墊子太軟", urls("19", "33", "268", "312"), "2020-04",
     "R2 PTT：Hiking 2017/2019、X-game 2019 推文計 7；1 則提醒舊區墊子偏軟易受傷；312 為兒童課程整理（作者不另計）；older post 部分"),
    ("learning", "gym", "紅石攀岩 Redrock", "台北市", "", "新手體驗與教學課", 4, "recommend",
     "新手課送租鞋券；體驗與教學課程較完整", urls("19", "33"), "2019-04-24", "R2 PTT Hiking 推文 4"),
    ("learning", "gym", "永和運動中心攀岩場（趣攀岩營運）", "新北市", "", "抱石新手", 3, "recommend",
     "新手抱石場名單常被列入", urls("19", "33"), "2019-04-22", "R2 PTT Hiking 推文 3；可依小時計費（268 推文）"),
    ("learning", "gym", "Camp4 達文西攀岩館（北投運動中心）", "台北市", "", "上攀、離捷運近", 3, "recommend",
     "喜歡上攀的推北投運動中心", urls("19", "124", "269"), "2019-04-22",
     "R2 PTT；2008、2010 的提及早於現營運方，指北投運動中心岩場；older post 2/3"),
    ("learning", "gym", "內湖運動中心攀岩館（光合作用）", "台北市", "", "有教練指導的上攀體驗", 2, "recommend",
     "一人 300 元有教練帶，比 Y17 便宜", urls("302", "19"), "2019-04-22",
     "R2 PTT；302 為 2016 體驗心得（同文 pixnet 網誌）；另 1 則推內湖教練群"),
    ("learning", "gym", "POGO Bouldering Gym", "新北市", "", "抱石新手", 1, "recommend",
     "新莊、環境新、路線親切", urls("19"), "2019-04-24", "R2 PTT；round 1 已列為已關閉待確認"),
    ("learning", "gym", "原岩攀岩館 萬華店", "台北市", "萬華區", "抱石", 2, "recommend",
     "台北抱石館名單中提萬華原岩", urls("33"), "2017-10-13", "R2 PTT Hiking 推文 2；older post 前"),
    ("learning", "gym", "STONE 抱石館（輔大附近）", "新北市", "新莊區", "抱石新手體驗", 3, "recommend",
     "新莊 STONE 很大，有新手體驗", urls("33", "240", "306"), "2017-10-13",
     "R2 PTT Hiking 2、Taoyuan 1；306 為該館辦講座（不計）"),
    ("learning", "gym", "台北市青少年育樂中心 Y17 攀岩場（岩究所 Y17 館）", "台北市", "", "上攀體驗、兒童體驗", 4, "recommend",
     "孩子第一次上攀在這裡，教練親切", urls("312", "124", "125", "255"), "2017-03-31",
     "R2 PTT；2007–2008 提及屬 older post（當時營運方不同）"),
    ("learning", "gym", "Dapro 室內攀岩場", "台中市", "南屯區", "上攀與確保課、自動確保器", 8, "recommend",
     "上過確保課，教練會教、場地設備完善", urls("32", "34", "187"), "2022-08-06",
     "R2 PTT Hiking 2018–2019、TaichungBun 2022 推文計 8；首次有一次性保險費"),
    ("learning", "gym", "攀吶攀岩館 VB climbing gym", "台中市", "", "抱石", 3, "mixed",
     "只學抱石可去；但沒冷氣夏天很熱", urls("32", "187"), "2022-08-07", "R2 PTT：1 推薦、2 提沒冷氣"),
    ("learning", "gym", "B-plus 攀岩館", "台中市", "", "抱石新手、親子", 3, "recommend",
     "價格合理也常換路線", urls("187"), "2022-08-06", "R2 PTT TaichungBun 推文 3"),
    ("learning", "gym", "破舊二廠 bouldering gym", "台中市", "", "上攀確保課", 2, "mixed",
     "確保課四堂 3600；有人擔心沒冷氣手滑", urls("32", "187"), "2022-08-06",
     "R2 PTT；187 稱「破舊二館（烏日）」，是否同館待確認"),
    ("learning", "gym", "iClimb 風城攀岩（成功館／勝利館）", "新竹縣", "", "自動確保器、上攀", 2, "recommend",
     "問哪裡有自動確保器時被點名", urls("34", "258"), "2018-10-27", "R2 PTT；258 為 2007 開幕情報（older post）"),
    ("learning", "gym", "嗨翻 High Fun 綜合體能館／攀岩館", "台南市", "", "台南抱石與上攀", 2, "recommend",
     "台南市區攀岩場被推薦", urls("46", "214"), "2022-11-25", "R2 PTT Hiking 2017、Tainan 2022"),
    ("learning", "gym", "Climbing&Life Inn 攀岩小館", "高雄市", "左營區", "抱石與上攀", 1, "mixed",
     "透天厝三層，有 7 米上攀牆", urls("48", "106"), "2020-06-26",
     "R2 PTT；2016 開幕介紹；2020 Kaohsiung 板稱 2020-06-30 停業、由 Boulder Space 接手"),
    ("learning", "gym", "Boulder Space 圓石空間攀岩場", "高雄市", "左營區", "抱石", 2, "recommend",
     "接手攀岩小館原址，已定線待開放", urls("106"), "2020-07-13", "R2 PTT Kaohsiung 推文 2（2020-07 試營運）"),
    ("learning", "gym", "慶倡攀岩生活館", "高雄市", "左營區", "高雄室內攀岩、教練教學", 4, "recommend",
     "體驗過很推薦，教練受好評", urls("106"), "2020-06-27", "R2 PTT Kaohsiung 推文 4；教練名在 practitioner 檔"),
    ("learning", "gym", "崩岩館 Bonus Bouldering Gym（民治教學館）", "花蓮縣", "", "花蓮攀岩入門", 1, "recommend",
     "問花蓮誰能帶攀岩時被點名", urls("98"), "2018-09-11", "R2 PTT Hualien"),
    ("learning", "coach_team", "禾匠攀岩", "台東縣", "", "台東攀岩入門", 1, "recommend",
     "台東想體驗攀岩可問禾匠", urls("234"), "2019-04-14", "R2 PTT Taitung"),
    ("learning", "coach_team", "台南市野外育樂協會", "台南市", "東區", "台南攀岩場地", 1, "recommend",
     "東門路的野外育樂協會可攀岩", urls("214"), "2022-11-25", "R2 PTT Tainan"),
    ("learning", "coach_team", "艾格探險 Adventure Taiwan 先鋒／單繩距傳攀／多繩距／攀岩救援", "台北市", "", "龍洞與大砲岩攀岩活動", 1, "recommend",
     "回國想爬龍洞可參考艾格探險", urls("25"), "2016-07-13", "R2 PTT Hiking 回文；older post 前"),
    ("learning", "coach_team", "小鬍子冒險學校", "", "", "新店附近學攀岩", 1, "recommend",
     "小鬍子就在新店，可看網站", urls("255"), "2007-10-06", "R2 PTT；older post"),
    ("learning", "online_resource", "《台灣龍洞攀岩 Rock Climbing Taiwan》攀岩指南", "", "", "龍洞路線", 1, "recommend",
     "龍洞路線可買攀岩指南，登山友有售", urls("25"), "2016-07-13", "R2 PTT 回文；當時不確定是否售完"),
    ("learning", "online_resource", "台灣攀岩資料庫", "", "", "技術裝備討論", 1, "recommend",
     "問裝備可去台灣攀岩資料庫", urls("364"), "2006-12-04", "R2 PTT；older post"),
    # ---- learning：新列 ----
    ("learning", "gym", "原岩攀岩館（未指明分店，台北）", "台北市", "", "抱石新手、定期換線", 4, "recommend",
     "定期換線；店員會先做安全解說", urls("19"), "2019-04-24", "R2 PTT Hiking 推文 4，未指明分店，故不併入萬華店"),
    ("learning", "gym", "B1 Bouldering 抱石場", "台中市", "西屯區", "台中抱石", 5, "recommend",
     "問台中攀岩，多人只回 B1、人很好", urls("31", "18"), "2013-05-23",
     "R2 PTT Hiking；18 有管理員自薦（不計）；older post；現況未確認，可能已關閉"),
    ("learning", "course", "小島探險 上方確保課（攀吶上課）", "台中市", "", "上方確保課", 3, "recommend",
     "每步扎實練到熟；送一個月岩館使用", urls("32"), "2019-03-21", "R2 PTT Hiking 推文 3；教練名在 practitioner 檔"),
    ("learning", "gym", "國立東華大學攀岩場（體育中心）", "花蓮縣", "壽豐鄉", "花蓮攀岩練習", 5, "mixed",
     "東華有岩場有開課；社會人士需安檢卡", urls("95", "96", "97"), "2017-06-04",
     "R2 PTT Hualien 2012–2017；1 則說課程不如以前；older post 多"),
    ("learning", "gym", "成功大學攀岩場（須申請）", "台南市", "東區", "台南攀岩", 2, "recommend",
     "成大有攀岩場，須申請", urls("214", "210"), "2026-10-16", "R2 PTT Tainan；210 為 2026 徵伴文"),
    ("learning", "gym", "健身工廠 博愛廠攀岩牆", "高雄市", "", "高雄室內攀岩", 1, "mixed",
     "有攀岩牆但可能較貴、有日期限制", urls("106"), "2020-06-26", "R2 PTT Kaohsiung，發文者打聽所得"),
    ("learning", "gym", "林園攀岩餐廳（店名未指明）", "高雄市", "林園區", "高雄攀岩", 1, "mixed",
     "林園有攀岩餐廳，有低消", urls("106"), "2020-06-27", "R2 PTT；店名未確認"),
    ("learning", "gym", "澎湖 GoStar（自動確保器）", "澎湖縣", "", "自動確保器", 1, "recommend",
     "問自動確保器時被點名", urls("34"), "2018-10-26", "R2 PTT；名稱與現況未確認"),
    ("learning", "online_resource", "龍洞攀岩資料庫（longdong.climbio.org）", "", "", "龍洞路線查詢", 2, "recommend",
     "可查龍洞路線相關訊息", urls("39", "25"), "2016-07-13", "R2 PTT Hiking；與「台灣攀岩資料庫」是否相關未確認"),
    ("learning", "gym", "台東體育場戶外攀岩場", "台東縣", "台東市", "台東攀岩課程", 0, "mixed",
     "", urls("233", "235", "234"), "2019-04-14",
     "僅自家宣稱（2012 業者在 PTT 招生）；2019 岩友稱少人使用、常辦單位已暫停"),
    ("learning", "training_tip", "（通用）初學者先多爬、學正確抓法腳法，再談指力訓練", "", "", "抱石進步方法", 8, "recommend",
     "V3–V4 前多爬比練什麼都有用，小心手指", urls("116", "118"), "2019-03-18",
     "R2 PTT MuscleBeach 推文計 8；通則列，非機構"),
    # ---- gear ----
    ("gear", "shop", "鄉野情（台中）", "台中市", "", "台中買岩鞋", 1, "recommend",
     "台中買岩鞋去五權店問問", urls("40"), "2010-06-05", "R2 PTT；older post；現況未確認"),
    ("gear", "shop", "登山友 Ting San Iou", "台北市", "", "岩鞋、龍洞攀岩指南", 1, "recommend",
     "買岩鞋的地方之一", urls("40"), "2010-06-05", "R2 PTT；older post"),
    ("gear", "shop", "台北山水（台北店；台中另有河南、向上南店）", "台北市", "", "岩鞋、攀岩背包、LINE Pay", 4, "recommend",
     "台中河南路的台北山水可看岩鞋", urls("40", "197", "368"), "2023-03-02",
     "R2 PTT：Hiking 2010 推文 2、TaichungBun 2023 1、outdoorgear 2008 1"),
    ("gear", "shop", "迪卡儂 Decathlon（Simond）", "全台", "", "可用 LINE Pay 的攀岩裝備店", 1, "recommend",
     "可用 LINE Pay", urls("197"), "2023-03-02", "R2 PTT TaichungBun"),
    ("gear", "shop", "城市綠洲（中山北路一帶）", "台北市", "", "可用 LINE Pay", 1, "recommend",
     "城市綠洲可用 LINE Pay", urls("197"), "2023-03-02", "R2 PTT TaichungBun"),
    ("gear", "finger_training", "Beastmaker 1000", "", "", "居家指力訓練", 6, "recommend",
     "岩友推，但要先確認家裡能不能釘牆", urls("119"), "2022-06-09",
     "R2 PTT MuscleBeach 推文 6（TW）；有人提醒很枯燥、不能釘牆可選懸吊式"),
    ("gear", "finger_training", "Powerball 腕力球（攀岩訓練用）", "", "", "前臂／握力訓練", 1, "warning",
     "對攀岩沒什麼用，指力板或多爬較有用", urls("126"), "2010-02-22", "R2 PTT；older post"),
    ("gear", "skin_care", "ClimbOn 護手膏", "", "", "攀岩後手皮保養", 3, "recommend",
     "手皮沒了擦一擦長很快，但較貴", urls("299"), "2019-09-21", "R2 PTT X-game 推文 3；岩館多有售"),
    ("gear", "clothing", "prAna Stretch Zion（攀岩褲）", "", "", "攀岩長褲", 1, "recommend",
     "稍厚但透氣，版型多", urls("367"), "2022-06-06", "R2 PTT outdoorgear"),
    ("gear", "clothing", "Kailas 凱樂石（攀岩褲）", "", "", "攀岩長褲", 1, "recommend",
     "問攀岩長褲時被推", urls("367"), "2022-06-06", "R2 PTT outdoorgear"),
    ("gear", "clothing", "MONTURA（攀岩褲）", "", "", "攀岩長褲", 1, "recommend",
     "膝蓋拼接耐磨、布料透氣有彈性", urls("367"), "2022-06-09", "R2 PTT outdoorgear"),
    ("gear", "clothing", "Dragon Climber（攀岩褲）", "", "", "攀岩褲兼登山", 1, "mixed",
     "耐磨但褲型被嫌醜", urls("358"), "2015-10-05", "R2 PTT outdoorgear"),
    ("gear", "general", "（一般提醒）岩盔等安全器材用自己的，不建議租借", "", "", "岩盔租借", 2, "warning",
     "租的難保沒撞過，安全器材用自己的", urls("360"), "2011-04-16", "R2 PTT outdoorgear；通則列；older post"),
    ("gear", "general", "（通用）主繩買 60m 較適用龍洞等天然岩場", "", "", "主繩長度選擇", 4, "recommend",
     "龍洞很多路線超過 20m，直接買 60m", urls("341", "344", "364"), "2006-12-06",
     "R2 PTT outdoorgear 2006 討論串（作者與推文計 4）；older post"),
    # ---- massage_recovery ----
    ("massage_recovery", "lecture", "尼西健康小學堂（攀岩運動防護講座）", "新北市", "新莊區", "攀岩舊傷新傷防護講座", 0, "recommend",
     "", urls("306"), "2017-06-03", "僅自家宣稱／品牌合作講座（MAMMUT × STONE）；已結束的一次性活動；講師名在 practitioner 檔"),
    # ---- crag_life ----
    ("crag_life", "crag_access", "旗津岩場（珊瑚礁岩）", "高雄市", "旗津區", "旗津攀岩、看夕陽", 1, "mixed",
     "風景好，但當地警察不歡迎攀岩", urls("54"), "2013-11-25", "R2 PTT Hiking（極限運動團隊發文）；older post；開放現況未確認"),
    ("crag_life", "safety", "（一般提醒）龍洞注意危險 bolt（Re-bolt 計劃）", "新北市", "貢寮區", "龍洞安全", 1, "warning",
     "近期有許多危險 bolt 要注意", urls("39"), "2016-07-12", "R2 PTT Hiking 推文；older post 前；現況請查 Re-bolt 社團"),
]


def main(root):
    out = os.path.join(root, "processed", "parts-r2", "r2-B-ptt.csv")
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(FIELDS)
        for r in R:
            assert len(r) == 12, r
            w.writerow(r)
    print(out, len(R))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
