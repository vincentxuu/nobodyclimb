#!/usr/bin/env python3
"""產生 processed/parts/02-massage_recovery.csv（資料手動整理自 raw/02-massage-recovery.md）。"""
import csv, os, sys
H = "category,sub_category,name,city,district,recommended_for,mention_count,sentiment,sample_quote,source_urls,latest_mention_date,notes".split(",")
C = "massage_recovery"
rows = [
 [C,"folk_manipulation","文欽整復按摩","宜蘭縣","宜蘭市","攀岩後手指中節、手腕某角度疼痛",1,"recommend",
  "宜蘭泰山路的文欽整復不錯，可去看看",
  "https://www.ptt.cc/bbs/I-Lan/M.1412606399.A.FE1.html",
  "2014-10","非醫療（民俗調理），不應視為治療。older post。地址泰山路237號（宜蘭縣盲人福利協進會按摩據點名單）。另有 PTT I-Lan 2019 非攀岩串（打球手指挫傷）3 人推，未計入 mention_count：https://www.ptt.cc/bbs/I-Lan/M.1549100443.A.5C9.html"],
 [C,"folk_manipulation","（一般提醒）急性發炎期勿直接推拿，先看骨科／復健科","","","攀岩手指／手腕疼痛就醫順序",2,"warning",
  "若是發炎直接推拿可能加重，先看骨科或復健科",
  "https://www.ptt.cc/bbs/I-Lan/M.1412606399.A.FE1.html",
  "2014-10","非機構；同串 2 位網友提醒先由復健科醫師評估再轉介治療師。older post。非醫療的民俗調理不得取代就醫。"],
 [C,"chinese_medicine","一品堂中醫診所（新竹，推定）","新竹市","北區","抱石扭傷",1,"recommend",
  "新竹車站附近的一品堂不錯，玩抱石扭到也去那看",
  "https://www.dcard.tw/f/hsinchu/p/259490940",
  "2025-08","醫療（中醫傷骨科，須中醫師執行）。留言只寫「新竹車站附近的一品堂」，推定為中華路三段16號一品堂中醫診所（官網 1ept.com.tw），待人工確認。Dcard 頁面擋自動抓取，內容取自搜尋引擎摘要。"],
 [C,"sports_massage","青山工作室（青山運動按摩）","台北市","大同區","攀岩者手指關節、前臂緊繃放鬆",0,"recommend",
  "店家筆記：為攀岩客人處理手指與前臂緊繃",
  "https://gazispace.com/notes/strategies-to-treat-climbers-finger-without-causing-inflammation|https://gazispace.com/massage",
  "2024-08-26","僅自家宣稱。非醫療（運動按摩）。服務頁列攀岩為接觸過的運動族群之一。另見非岩友的七分之二的探索台北運動按摩評比（未計入）。"],
 [C,"sports_massage","異數學院「針對抱石愛好者的運動按摩放鬆課」（一對一）","台北市","","抱石常見緊繃痠痛、筋膜放鬆",0,"recommend",
  "專為抱石者設計的一對一筋膜放鬆課程",
  "https://outliers.tw/courses/sport-massage",
  "2024","僅自家宣稱。非醫療。課程平台頁，講師為運動按摩師（兼傳統整復背景），個人姓名見 raw/notes/practitioner-02.md。地點頁面未載。"],
 [C,"fascia_release","抱石愛好者自我放鬆研習（異數學院 × HiBODY 嗨健康，小島好日）","台北市","松山區","自我筋膜放鬆、肌貼、按摩工具使用",0,"recommend",
  "運動按摩師與物理治療師合講抱石自我放鬆",
  "https://outliers.tw/courses/bouldering|https://hibody.com.tw/bouldering-course/",
  "2024-05-25","僅自家宣稱。一次性活動，已結束。HiBODY 活動頁現為 404。講師個人姓名見 practitioner-02。"],
 [C,"fascia_release","iClimb 風城攀岩 成功館 增能講座「下肢肌肉放鬆與傷害探討防護」","新竹市","","岩友下肢放鬆與傷害防護",0,"recommend",
  "岩館自辦講座：下肢肌肉放鬆與傷害防護",
  "http://www.iclimb.com.tw/",
  "2023-09-16","僅自家宣稱（岩館活動公告）。一次性活動，已截止；講者未列。同館 2023-07-08 另有「爬山膝蓋痛該訓練什麼肌肉」課。"],
 [C,"fascia_release","紅石攀岩館 紅石攀岩隊講座「筋膜刀放鬆課程—下肢」","","","筋膜刀自我放鬆、疤痕處理（下肢）",0,"recommend",
  "攀岩隊講座：筋膜刀介紹與下肢操作",
  "https://app.redrocktaiwan.com/book/category?id=cda94517-58ee-47e8-9181-c2536b708ea2",
  "","僅自家宣稱（岩館報名頁）。頁面無開放梯次、未載日期與館別（紅石有新竹館、士林館）。講者只列名字，不記入 CSV。"],
]
out = sys.argv[1]
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, quoting=csv.QUOTE_MINIMAL)
    w.writerow(H); w.writerows(rows)
for r in rows:
    assert len(r[8]) <= 40, (r[2], len(r[8]))
    assert len(r[9].split("|")) <= 5
print(len(rows), "rows")
