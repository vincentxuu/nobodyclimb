#!/usr/bin/env python3
"""產生 processed/articles.csv：學習文章索引（依攀岩學習階段）。

資料為人工查證後整理（每個 URL 皆於搜尋結果或實際開啟時核對過標題）。
summary 為自行改寫的內容描述，不含操作步驟。
"""
import csv
import os
from collections import Counter

OUT = os.path.join(os.path.dirname(__file__), "..", "processed", "articles.csv")
COLS = ["title", "url", "publisher", "author_type", "language", "published_date",
        "stage", "topic", "summary", "quality_note"]

STAGES = {"bouldering", "toprope", "lead", "outdoor_sport", "trad_multipitch", "general"}
TOPICS = {"technique", "training", "injury_prevention", "safety", "gear", "mental",
          "nutrition", "outdoor_ethics", "competition"}

R = [
    # ---------- bouldering ----------
    ("抱石技巧全指南：提升攀岩技能的8個要點", "https://climbingninjette.com/2024/10/13/climbing-techniques/",
     "Climbing Ninjette 攀岩小妞", "individual", "zh-Hant", "", "bouldering", "technique",
     "整理抱石新手常見瓶頸，從重心、腳法、讀線到省力觀念。", ""),
    ("攀岩新手入門：抱石與上攀差異、第一次去岩館要準備什麼", "https://sportmeow.com.tw/articles/rock-climbing-beginner-guide/",
     "運動喵", "media", "zh-Hant", "2026-10-29", "bouldering", "safety",
     "說明抱石與上攀差別、初次到岩館流程、難度標示與落地安全觀念。", ""),
    ("第一次抱石怎麼玩？抱石新手準備、費用、規則與上牆指南", "https://getvaro.app/articles/first-time-bouldering-guide",
     "VARO", "media", "zh-Hant", "2026-10-17", "bouldering", "safety",
     "第一次抱石的準備、費用、落地區禮儀與何時該休息的判斷。", ""),
    ("第一次抱石該注意什麼？新手必知的 4 項安全指南", "https://sport.heho.com.tw/archives/382997",
     "Heho Sports", "media", "zh-Hant", "2026-09-08", "bouldering", "injury_prevention",
     "訪問運動攀登教練，談抱石穿著、熱身、場地規則與恢復。", ""),
    ("安全守則與使用規則", "https://www.passionclimbinggym.com.tw/h/datadetail?cont=34898&key=imts0",
     "爬森攀岩館 Passion Climbing", "gym", "zh-Hant", "", "bouldering", "safety",
     "岩館公告的場館與攀登守則，含軟墊區、墜落範圍與自動確保器規範。", "館規性質，非教學文"),
    ("攀岩注意！室內場館「禁在軟墊閒晃、留意攀登者」", "https://news.tvbs.com.tw/life/2118752",
     "TVBS 新聞", "media", "zh-Hant", "2023-05-09", "bouldering", "safety",
     "報導抱石館軟墊區常見意外、教練提醒與免責聲明的法律效力。", ""),
    ("抱石新手召集！實試10間場地設施安全、免責聲明要留神", "https://www.consumer.org.hk/tc/article/556-bouldering-gyms/556-bouldering-gyms-tips",
     "香港消費者委員會", "association", "zh-Hant", "", "bouldering", "safety",
     "香港消委會實地調查抱石場，整理基本禮儀與消費者安全建議。", "香港來源，法規背景與台灣不同"),
    ("HANCHOR 攀岩教室 - 認識抱石與上攀", "https://tw.hanchor.com/pages/climb01",
     "HANCHOR", "media", "zh-Hant", "", "bouldering", "technique",
     "品牌攀岩教室單元，比較抱石與上攀的高度、裝備與路線辨識。", "品牌內容"),
    ("『抱石攀岩訓練』為什麼你不應該這麼早開始訓練力量", "https://boulderbug.com/blogs/%E6%94%80%E5%B2%A9%E6%96%87%E7%AB%A0/%E6%8A%B1%E7%9F%B3%E6%94%80%E5%B2%A9%E8%A8%93%E7%B7%B4-%E7%82%BA%E4%BB%80%E9%BA%BC%E4%BD%A0%E4%B8%8D%E6%87%89%E8%A9%B2%E9%80%99%E9%BA%BC%E6%97%A9%E9%96%8B%E5%A7%8B%E8%A8%93%E7%B7%B4%E5%8A%9B%E9%87%8F-%E6%8A%B1%E7%9F%B3%E6%8A%80%E5%B7%A7-%E6%94%80%E5%B2%A9%E6%8A%80%E5%B7%A7",
     "岩流工作室", "individual", "zh-Hant", "2025-10-21", "bouldering", "training",
     "教練個人觀點：初中階先練動作技巧，指力與力量訓練可晚點開始。", "個人觀點，含課程廣告"),
    ("初階鞋選擇困難？三步驟就上手！", "https://medium.com/tupclimbing/%E6%89%8B%E6%8A%8A%E6%89%8B%E6%95%99%E5%AD%B8-%E5%85%A5%E9%96%80%E5%B2%A9%E9%9E%8B%E4%B8%89%E5%A4%A7%E9%87%8D%E9%BB%9E%E4%B8%80%E6%AC%A1%E7%9C%8B-b6f92d423be3",
     "原岩攀岩館（原岩部落格）", "gym", "zh-Hant", "2022-11-08", "bouldering", "gear",
     "從腳型分類、訓鞋期到材質，說明如何挑選第一雙練習用岩鞋。", ""),
    ("初次进攻抱石馆：真正有用的技术入门", "https://climbskill.rocks/zh/learn/scenarios/first-time-indoor-bouldering-technique/",
     "climbskill.rocks", "media", "zh-Hans", "", "bouldering", "technique",
     "給首次抱石者的四個基本動作習慣，並列出初期可暫時忽略的事。", ""),
    ("為什麼攀岩越安靜越好？", "https://medium.com/tupclimbing/%E7%82%BA%E4%BB%80%E9%BA%BC%E6%94%80%E5%B2%A9%E8%B6%8A%E5%AE%89%E9%9D%9C%E8%B6%8A%E5%A5%BD-aa17ec76ee79",
     "原岩攀岩館（原岩部落格）", "gym", "zh-Hant", "2021-12-11", "general", "technique",
     "岩館教練介紹攀岩課程內容與安靜腳法、動態熱身等觀念。", ""),
    # ---------- toprope ----------
    ("岩館上攀確保怎麼學：八字結、夥伴互檢、收繩、口令與下放", "https://quidproquo.cc/posts/climbing/2026-10-17-gym-top-rope-belay/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "toprope", "safety",
     "說明上攀確保要學的項目、各環節的用意，以及台灣岩館確保證制度。", "明言不能取代上課"),
    ("攀岩新手必學-基礎攀岩確保", "https://www.adventuretaiwan.com/top-roping-p-bus-atc/",
     "艾格探險 Adventure Taiwan", "gym", "zh-Hant", "", "toprope", "safety",
     "介紹管式與輔助制動確保器類型，以及頂繩確保的基本原理。", "含操作步驟描述，文中提醒須實體上課"),
    ("攀岩運動可以更安全，上攀要牢記「確保口令」!", "https://www.peopo.org/news/480681",
     "PeoPo 公民新聞（中華民國山岳協會運動攀登部活動）", "media", "zh-Hant", "2020-09-02", "toprope", "safety",
     "山岳協會運動攀登部宣導上攀確保口令、互檢與抱石落地安全。", ""),
    ("課程｜初級攀岩確保班", "https://www.double8.com.tw/News/Detail?newsid=20",
     "岩究所 double8", "gym", "zh-Hant", "", "toprope", "safety",
     "說明上攀類型、為何需確保證，以及初級確保班的學習範圍。", "部分為課程宣傳"),
    ("台中攀岩｜Dapro室內攀岩場。攀岩確保課（上方攀岩課程一二堂）", "https://sophiee.tw/dapro-climbing/",
     "蘇菲漫旅", "individual", "zh-Hant", "2020-01-13", "toprope", "gear",
     "學員上確保課的紀錄，涵蓋裝備認證標誌、吊帶檢查與繩結學習。", "個人心得，非正式教材"),
    ("安全事項 - 安全確保政策", "http://www.iclimb.com.tw/safe/policy.htm",
     "iClimb 風城攀岩館", "gym", "zh-Hant", "", "toprope", "safety",
     "岩館的上方確保與先鋒攀登安全規定及安檢卡制度。", "館規性質；頁面年代未標示"),
    ("Belaying in a climbing gym (Access Book n°1)", "https://media.petzl.com/sfc/servlet.shepherd/version/download/0681r00000718S5AAI",
     "Petzl", "media", "en", "", "toprope", "safety",
     "Petzl 岩館確保手冊，涵蓋互檢、頂繩與先鋒確保、下放與掛快扣錯誤。", "原廠技術手冊（PDF）"),
    ("Know the Ropes: Lowering", "https://americanalpineclub.org/articles/lowering/",
     "American Alpine Club", "association", "en", "2013", "toprope", "safety",
     "分析下放相關事故的常見成因與預防原則，適用岩館與戶外。", "原刊於 2013 年 Accidents 年報"),
    # ---------- lead ----------
    ("岩館先鋒怎麼學：掛快扣、給繩、軟確保與先鋒墜落", "https://quidproquo.cc/posts/climbing/2026-10-17-gym-lead-climbing/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "lead", "technique",
     "比較先鋒與上攀差異，說明攀爬者與確保者各多了哪些責任與學習管道。", "明言不能取代上課"),
    ("怕摔怎麼練：墜落練習的劑量、身體訊號、練習階梯與什麼時候該停", "https://quidproquo.cc/posts/climbing/2026-10-19-climbing-fear-of-falling/",
     "quidproquo", "individual", "zh-Hant", "2026-10-19", "lead", "mental",
     "整理墜落恐懼的研究證據與教練共識，討論練習何時有效、何時反效果。", ""),
    ("克服墜落恐懼：第六章－技術與演練", "http://liuchunyen.blogspot.com/2020/04/blog-post_96.html",
     "想一些寫一些（譯文）", "individual", "zh-Hant", "2020-04-05", "lead", "mental",
     "翻譯 Arno Ilgner 系列文，介紹由頂繩到先鋒的分級墜落練習概念。", "非專業譯文，原文版權請自行確認"),
    ("攀岩 - 先鋒課2", "https://excelsior2014.pixnet.net/blog/posts/10353512640",
     "謝俊正的部落格", "individual", "zh-Hant", "2021-03-21", "lead", "technique",
     "學員先鋒課筆記，記錄Z字掛、前幾支快扣的站位與保護觀念。", "個人上課筆記，可能不完整"),
    ("Fear of Falling – with climbing psychologist, Allegra Maguire", "https://latticetraining.com/blog/fear-of-falling",
     "Lattice Training", "media", "en", "2022-04-07", "lead", "mental",
     "與攀岩心理師合作，解釋墜落恐懼的成因與經證實的管理策略。", ""),
    ("How to Manage the Fear of Falling", "https://www.ukclimbing.com/articles/skills/how_to_manage_the_fear_of_falling-8845",
     "UKClimbing", "media", "en", "2016-11-07", "lead", "mental",
     "運動心理學者談運攀墜落恐懼的來源與心理調適方法。", ""),
    ("Positioning the quickdraw and clipping the rope", "https://www.petzl.com/int/en/sport/tech-tips/basic-techniques/positioning-the-quickdraw-and-clipping-the-rope/Escalade-falaise-Positionnement-de-la-degaine-et-C_SPO_a77w0000000Kyn8AAC.html",
     "Petzl", "media", "en", "", "lead", "technique",
     "原廠技術提示：快扣擺放方向與掛繩時要注意的細節。", "原廠技術提示"),
    ("Clipping Techniques and Hazards", "https://scl.cornell.edu/coe/lindseth-climbing-center/rock-climbing-resources/sport-lead-overview/clipping",
     "Cornell University Lindseth Climbing Center", "gym", "en", "", "lead", "technique",
     "大學岩場教材，說明掛快扣的幾種手法與反掛、Z字掛等危險。", ""),
    # ---------- outdoor_sport ----------
    ("第一條戶外運攀先鋒：自己掛快扣、stick clip、繩長與岩館沒有的五個風險", "https://quidproquo.cc/posts/climbing/2026-10-17-first-outdoor-sport-lead/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "outdoor_sport", "safety",
     "從岩館到戶外先鋒多出的風險類型與對應觀念，引用 AAC 事故分析。", "明言第一次須有教練或經驗者帶"),
    ("下放還是垂降：爬到運攀路線頂端之後，怎麼安全下來", "https://quidproquo.cc/posts/climbing/2026-10-17-lower-or-rappel/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "outdoor_sport", "safety",
     "比較下放與垂降的差異、AAC 與龍洞 TOCC 立場不同之處及常見致命錯誤。", "明言非操作手冊"),
    ("龍洞的上方固定點", "https://www.tocc-climbing.org/post/%E9%BE%8D%E6%B4%9E%E7%9A%84%E4%B8%8A%E6%96%B9%E5%9B%BA%E5%AE%9A%E9%BB%9E",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2020-12-20", "outdoor_sport", "safety",
     "介紹龍洞頂端固定點的各種配件、材質辨識與異常通報。", "在地權威來源；2024 更新"),
    ("龍洞的錨栓", "https://www.tocc-climbing.org/post/%E9%BE%8D%E6%B4%9E%E7%9A%84%E9%8C%A8%E6%A0%93",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2020-12-19", "outdoor_sport", "safety",
     "說明龍洞耳片材質演進、濱海鏽蝕問題與更新團隊的歷史。", "在地權威來源"),
    ("龍洞岩場 固定設備 使用須知", "https://www.tocc-climbing.org/_files/ugd/a65be6_089d6387bacf4e97bc2af33221ea1158.pdf",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2020-12-10", "outdoor_sport", "safety",
     "TOCC 整理龍洞錨栓種類、頂端配件、撤退系統考量與金屬鏽蝕的文件。", "PDF；V1.0 版"),
    ("上方架繩 | Toprope", "https://www.tocc-climbing.org/post/%E4%B8%8A%E6%96%B9%E6%9E%B6%E7%B9%A9-toprope",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2024-04-11", "outdoor_sport", "safety",
     "討論天然岩場頂繩系統常見架設方式的優劣與基本安全觀念。", "進階內容，須受訓後閱讀"),
    ("岩場救援計畫 | EMS Project", "https://www.tocc-climbing.org/ems-project",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "", "outdoor_sport", "safety",
     "介紹龍洞岩場救援計畫的緣起、救援點規劃與現場急救器材配置。", ""),
    ("【體驗】戶外攀岩新手必知5件事~ 開始在龍洞夢幻天然岩場攀岩", "https://jotdownvoyage.com/onfoottaiwan/an-introduction-to-rock-climbing-in-taiwan-longdong/",
     "Kati老業寫遊記", "individual", "zh-Hant", "2020-03-08", "outdoor_sport", "safety",
     "新手視角介紹龍洞特色、心理準備、裝備安全認知與如何選體驗課。", "個人心得"),
    ("戶外攀岩好好玩│新北‧龍洞攀岩場", "https://playing.ltn.com.tw/article/9714",
     "自由時報 玩咖Playing", "media", "zh-Hant", "2018-05-21", "outdoor_sport", "safety",
     "記者跟隨國手教練到黃金谷體驗，提及通訊不佳與遊隼繁殖季。", ""),
    ("How to start sport climbing outdoors", "https://www.thebmc.co.uk/en/how-to-start-sport-climbing-outdoors",
     "British Mountaineering Council", "association", "en", "", "outdoor_sport", "safety",
     "BMC 戶外運攀入門：歷史、所需裝備與從岩館轉到岩壁的建議。", ""),
    ("How to move from indoor to outdoor climbing", "https://www.thebmc.co.uk/en/climb-skills-how-to-move-outdoors",
     "British Mountaineering Council", "association", "en", "", "outdoor_sport", "safety",
     "給岩館攀岩者第一次去戶外的建議：選岩場、降級與額外裝備。", ""),
    ("Lowering Error — Rope Too Short, No Stopper Knot", "https://publications.americanalpineclub.org/articles/13201216240",
     "American Alpine Club", "association", "en", "2022", "outdoor_sport", "safety",
     "AAC 事故報告：長路線下放時繩長不足導致墜地的案例分析。", "事故案例"),
    ("A Guide to Sport Climbing Etiquette (How Not To Be That Person at the Crag)", "https://www.rei.com/blog/climb/how-not-to-be-that-person-at-the-crag",
     "REI Co-op", "media", "en", "2019-02-06", "outdoor_sport", "outdoor_ethics",
     "第一次去戶外岩場的禮儀與安全須知，包括事前研究與分享路線。", ""),
    # ---------- trad_multipitch ----------
    ("如何打造第一套傳攀裝備", "https://www.tocc-climbing.org/post/%E5%A6%82%E4%BD%95%E6%89%93%E9%80%A0%E7%AC%AC%E4%B8%80%E5%A5%97%E5%82%B3%E6%94%80%E8%A3%9D%E5%82%99",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2024-07-12", "trad_multipitch", "gear",
     "從主繩、活動岩楔、岩楔到保養，建議如何湊齊第一套傳攀裝備。", ""),
    ("傳統攀登 你不可不知", "https://www.adventuretaiwan.com/about-trad-climbing/",
     "艾格探險 Adventure Taiwan", "gym", "zh-Hant", "", "trad_multipitch", "safety",
     "說明傳攀與運攀差異、單繩距與多繩距的學習重點與門檻。", ""),
    ("傳攀保護怎麼放：岩楔、活動岩楔與好放置的三個條件", "https://quidproquo.cc/posts/climbing/2026-10-17-trad-protection-nuts-cams/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "trad_multipitch", "gear",
     "解釋岩楔與活動岩楔原理、強度標準，以及如何讀路線的器材需求。", "明言不能取代上課"),
    ("多繩距入門：換領攀、確保站管理、guide mode 與換段流程", "https://quidproquo.cc/posts/climbing/2026-10-17-multi-pitch-basics/",
     "quidproquo", "individual", "zh-Hant", "2026-10-17", "trad_multipitch", "safety",
     "介紹多繩距分工、確保站管理重點與台灣的學習管道。", "明言非自學手冊"),
    ("攀登確保站架設：以證據為基礎的實務操作，迷思，以及評估工具", "http://liuchunyen.blogspot.com/2019/03/blog-post.html",
     "想一些寫一些（譯文）", "individual", "zh-Hant", "2019-03-09", "trad_multipitch", "technique",
     "翻譯 SIET 文章，以研究資料討論確保站均力迷思與評估方式。", "非專業譯文"),
    ("How to start trad climbing", "https://www.thebmc.co.uk/en/how-to-start-trad-climbing",
     "British Mountaineering Council", "association", "en", "", "trad_multipitch", "safety",
     "BMC 傳攀入門：先鋒與跟攀者角色、學習路徑與所需訓練。", ""),
    ("Seven tips for leading your first trad route", "https://services.thebmc.co.uk/lead-your-first-route-outside-7-top-tips",
     "British Mountaineering Council", "association", "en", "2014-06-02", "trad_multipitch", "safety",
     "第一次傳攀先鋒前的準備建議，強調先跟攀、從簡單路線開始。", ""),
    ("Lead Climbing: How to Place Trad Gear", "https://www.rei.com/learn/expert-advice/place-trad-gear.html",
     "REI Co-op", "media", "en", "", "trad_multipitch", "gear",
     "說明傳攀保護點放置的原則與常見器材類型的適用情境。", ""),
    # ---------- general / injury ----------
    ("攀岩傷害解析：專業分析手指傷害與治療策略", "https://sportsmedicine.tw/content/articles/2024-04-19-%E9%81%8B%E9%86%AB-%E6%94%80%E5%B2%A9%E5%82%B7%E5%AE%B3%E8%A7%A3%E6%9E%90-%E5%B0%88%E6%A5%AD%E5%88%86%E6%9E%90%E6%89%8B%E6%8C%87%E5%82%B7%E5%AE%B3%E8%88%87%E6%B2%BB%E7%99%82%E7%AD%96%E7%95%A5/",
     "吳易澄醫師", "individual", "zh-Hant", "2024-04-19", "general", "injury_prevention",
     "醫師整理攀岩傷害流行病學、手指滑車受傷機制與分級治療。", "醫師撰寫"),
    ("攀岩者的手指、手肘與肩膀傷害預防", "https://www.ajwkptc.com/news/details.php?id=57515",
     "安健維康物理治療所", "individual", "zh-Hant", "2026-10-26", "general", "injury_prevention",
     "物理治療師解說手指、手肘、肩膀常見傷害成因與自我保健方向。", "診所文章"),
    ("霍諾德徒手攀登101引攀岩熱》物理治療師提醒：運動傷害常從忽略「暖身」開始", "https://www.cmmedia.com.tw/home/articles/59500",
     "信傳媒", "media", "zh-Hant", "2026-02-17", "general", "injury_prevention",
     "物理治療師談攀岩常見上肢傷害，以及痠痛與受傷的分辨。", ""),
    ("中國香港運動醫學及科學學會｜攀石好手保養雙手", "https://www.sportsroad.hk/archives/604258/%E4%B8%AD%E5%9C%8B%E9%A6%99%E6%B8%AF%E9%81%8B%E5%8B%95%E9%86%AB%E5%AD%B8%E5%8F%8A%E7%A7%91%E5%AD%B8%E5%AD%B8%E6%9C%83%EF%BD%9C%E6%94%80%E7%9F%B3%E5%A5%BD%E6%89%8B%E4%BF%9D%E9%A4%8A%E9%9B%99%E6%89%8B/",
     "體路 Sportsroad（香港運動醫學及科學學會專欄）", "media", "zh-Hant", "2026-01-15", "general", "injury_prevention",
     "以研究數據說明抓點時手指滑車與肌腱的負荷，討論如何預防急性傷。", "香港用語（攀石）"),
    ("攀岩暖身：研究說不能防傷，為什麼還要做？一套 15 分鐘的流程", "https://quidproquo.cc/posts/climbing/2026-10-18-climbing-warm-up/",
     "quidproquo", "individual", "zh-Hant", "2026-10-18", "general", "injury_prevention",
     "整理暖身防傷的研究結果，說明暖身對表現的價值並提供流程。", ""),
    ("如何適當地做攀岩前的暖身", "http://liuchunyen.blogspot.com/2020/05/blog-post.html",
     "想一些寫一些（譯文）", "individual", "zh-Hant", "2020-05-31", "general", "injury_prevention",
     "翻譯文章，介紹攀岩熱身的階段與所需時間。", "非專業譯文"),
    ("Climbers' hands: injuries, treatment and prevention. Part 2", "https://www.boa.ac.uk/resource/climbers-hands-injuries-treatment-prevention-prevention-is-better-than-cure-part-2.html",
     "British Orthopaedic Association", "association", "en", "2023-06-28", "general", "injury_prevention",
     "手外科醫師談攀岩手指受傷預防，包括握法選擇與貼紮是否有效。", "醫學專業"),
    ("Climbing Grip Choice and Injury", "https://unionpt.com/climbing-grip-choice-and-injury/",
     "Union Physical Therapy", "individual", "en", "2018-07-20", "general", "injury_prevention",
     "物理治療師說明閉握與開握對滑車負荷的差異及風險取捨。", ""),
    ("When should climbers start hangboarding? A readiness checklist", "https://mantle.training/blog/when-to-start-hangboarding/",
     "Mantle", "media", "en", "2026-10-12", "general", "training",
     "說明開始指力板訓練前應具備的攀岩年資與判斷依據。", ""),
    ("指力板：什麼時候可以開始，MaxHangs 和 repeaters 怎麼選", "https://quidproquo.cc/posts/climbing/2026-10-18-hangboard-training/",
     "quidproquo", "individual", "zh-Hant", "2026-10-18", "general", "training",
     "並列各家對開始時機的看法，比較指力板協定與研究證據強度。", ""),
    ("吃夠、睡夠、別急著減重：攀岩者的營養、RED-S 與恢復", "https://quidproquo.cc/posts/climbing/2026-10-18-climbing-nutrition-recovery/",
     "quidproquo", "individual", "zh-Hant", "2026-10-18", "general", "nutrition",
     "討論體重與表現的關係、能量不足 RED-S 警訊及恢復，建議專業評估。", "非診斷工具"),
    ("Nutritional Considerations for Female Rock Climbers", "https://link.springer.com/article/10.1007/s42978-023-00267-4",
     "Journal of Science in Sport and Exercise", "media", "en", "2024-01-29", "general", "nutrition",
     "學術回顧，討論女性攀岩者的能量、碳水與蛋白質需求。", "學術論文，偏專業"),
    ("【書摘】《上吧！玩攀全攻略》— 如何挑選適合你的攀岩鞋?", "https://hiking.biji.co/index.php?act=info&id=21495&q=news",
     "健行筆記（書摘，作者易思婷）", "media", "zh-Hant", "2021-11-23", "general", "gear",
     "書摘：選岩鞋時尺寸、用途與著鞋方式的考量，反對新手買過小。", ""),
    ("岩鞋裝備知識--Rockshoes", "https://pa.org.tw/trs/rocktalk-shoes.html",
     "中華民國攀登協會", "association", "zh-Hant", "", "general", "gear",
     "協會網站的岩鞋知識頁，介紹多功能與專業岩鞋的差異。", "年代不明，建議買小一兩號的觀念已有不同看法"),
    ("Golden rules for novice climbers", "https://www.theuiaa.org/golden-rules-for-novice-climbers/",
     "UIAA", "association", "en", "2018-03-27", "general", "safety",
     "UIAA 醫療委員會給新手的山岳活動健康守則摘要。", "偏登山健行，攀岩僅部分適用"),
    ("Rock Climbing Resources", "https://www.theuiaa.org/rock-climbing-resources/",
     "UIAA", "association", "en", "", "general", "gear",
     "UIAA 攀岩資源彙整：裝備安全標準、錨栓指引、醫療與訓練文件。", "資源索引頁"),
    ("中華民國山岳協會運動攀登安全手冊", "https://itsrcowebs.com/Files/archives/article/100015/b2f09cc29f304a139a3d89cff711798d_113-%E4%B8%AD%E8%8F%AF%E6%B0%91%E5%9C%8B%E5%B1%B1%E5%B2%B3%E5%8D%94%E6%9C%83%E9%81%8B%E5%8B%95%E6%94%80%E7%99%BB%E5%AE%89%E5%85%A8%E6%89%8B%E5%86%8A.pdf",
     "中華民國山岳協會", "association", "zh-Hant", "2024-07-04", "general", "safety",
     "山岳協會訂定的運動攀登場地規範與安全原則，含抱石墊與上攀場地。", "PDF；最新修正日期"),
    # ---------- competition ----------
    ("運動攀登", "https://www.tpenoc.net/sport/sports-climbing/",
     "中華奧林匹克委員會", "association", "zh-Hant", "", "general", "competition",
     "運動攀登的發展沿革與先鋒、速度、抱石賽基本規則簡介。", "規則描述可能未更新至 2025 新制"),
    ("2025 競賽規則（中譯初版）", "https://itsrcowebs.com/Files/archives/article/100015/2d776d8e487c48b0bb898d8abd1265df_2025%20IFSC%E8%A6%8F%E5%89%87%E5%88%9D%E7%89%88p12-42.pdf",
     "中華民國山岳協會", "association", "zh-Hant", "2025", "general", "competition",
     "國際攀登競賽規則的中英對照譯本，涵蓋嘗試判定、計時與申訴。", "PDF；初版譯文"),
    ("攀岩賽事與職業攀岩（系列）", "https://quidproquo.cc/series/climbing-competitions/",
     "quidproquo", "individual", "zh-Hant", "", "general", "competition",
     "系列文：國際賽事版圖、抱石與先鋒計分新制、速度賽與參賽管道。", "系列索引頁"),
    # ---------- outdoor_ethics ----------
    ("生態保育計畫 | ECO Project", "https://www.tocc-climbing.org/eco-project",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "", "outdoor_sport", "outdoor_ethics",
     "介紹龍洞岩場動植物生態，提醒岩友保護遊隼等物種並注意危險生物。", ""),
    ("2020成果報告 | 生態保育計畫", "https://www.tocc-climbing.org/post/2020%E6%88%90%E6%9E%9C%E5%A0%B1%E5%91%8A-%E7%94%9F%E6%85%8B%E4%BF%9D%E8%82%B2%E8%A8%88%E7%95%AB",
     "臺灣戶外攀岩協會 TOCC", "association", "zh-Hant", "2021-07-23", "outdoor_sport", "outdoor_ethics",
     "記錄蜂螫事件與遊隼繁殖季封閉區域等龍洞生態保育措施。", "封閉範圍以當年公告為準"),
    ("遊隼繁殖期，動保處龍洞攀岩場設立勿騷擾告示牌", "https://www.apatw.org/project-article/6857",
     "中華民國保護動物協會", "association", "zh-Hant", "2017-03-25", "outdoor_sport", "outdoor_ethics",
     "報導龍洞遊隼繁殖季封閉路線、禁止空拍騷擾及相關罰則。", "封閉期與範圍以最新公告為準"),
    ("專訪／一群良善的人默默守護，願龍洞陪伴人類世世代代", "https://www.outsiders.com.tw/post/18659",
     "OUTSiDERS 戶外風格誌", "media", "zh-Hant", "2022-10-13", "outdoor_sport", "outdoor_ethics",
     "專訪 TOCC 談龍洞耳片鏽蝕、更新工作與岩場永續計畫。", ""),
    ("The Climber's Pact", "https://www.accessfund.org/get-involved/the-climbers-pact",
     "Access Fund", "association", "en", "", "outdoor_sport", "outdoor_ethics",
     "Access Fund 提出的攀岩者公約，列出保護岩場環境的日常做法。", ""),
    ("How to Leave No Trace on the Crag", "https://lnt.org/how-to-leave-no-trace-on-the-crag/",
     "Leave No Trace", "association", "en", "", "outdoor_sport", "outdoor_ethics",
     "無痕山林組織整理攀岩前與攀岩中降低岩場衝擊的注意事項。", ""),
    # ---------- warnings ----------
    ("[轉錄]龍洞死亡耳片(bolt)警告！", "https://www.ptt.cc/man/sttmountain/DC1E/DC1E/DC23/M.1211690014.A.D0D.html",
     "PTT sttmountain 精華區", "individual", "zh-Hant", "2003-02-22", "outdoor_sport", "safety",
     "2003年警告龍洞多數耳片超過使用年限，並記錄當時兩起斷裂事故。",
     "warning: 2003年舊文，龍洞耳片其後已大規模更新為316不鏽鋼/鈦合金，現況請看TOCC；僅具歷史參考"),
    ("[閒聊] 如何使用龍洞攀岩場上方固定點", "https://www.ptt.cc/bbs/NCHU-Mount/M.1498406814.A.A38.html",
     "PTT NCHU-Mount（轉錄 Taiwanrocks.net）", "individual", "zh-Hant", "2017-06-26", "outdoor_sport", "safety",
     "2017年轉錄文，討論龍洞頂端固定點的使用與先鋒撤退方式選擇。",
     "warning: 撤退方式建議與 TOCC 現行龍洞指引（盡量以垂降減少固定點磨耗）不一致，且固定點配件已更新；以 TOCC 為準"),
]


DROP = {
    "https://tw.hanchor.com/pages/climb01",
    "https://sophiee.tw/dapro-climbing/",
    "https://www.theuiaa.org/golden-rules-for-novice-climbers/",
    "https://link.springer.com/article/10.1007/s42978-023-00267-4",
    "https://www.thebmc.co.uk/en/climb-skills-how-to-move-outdoors",
    "http://liuchunyen.blogspot.com/2020/05/blog-post.html",
    "https://www.consumer.org.hk/tc/article/556-bouldering-gyms/556-bouldering-gyms-tips",
    "https://unionpt.com/climbing-grip-choice-and-injury/",
}


def main():
    seen = set()
    rows = []
    for r in R:
        d = dict(zip(COLS, r))
        if d["url"] in DROP:
            continue
        assert d["stage"] in STAGES, d
        assert d["topic"] in TOPICS, d
        assert d["author_type"] in {"gym", "association", "individual", "media"}, d
        assert d["language"] in {"zh-Hant", "zh-Hans", "en"}, d
        assert len(d["summary"]) <= 50, (len(d["summary"]), d["summary"])
        assert d["url"] not in seen, d["url"]
        seen.add(d["url"])
        rows.append(d)
    with open(OUT, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS, quoting=csv.QUOTE_MINIMAL)
        w.writeheader()
        w.writerows(rows)
    print("rows", len(rows))
    print("stage", dict(Counter(r["stage"] for r in rows)))
    print("topic", dict(Counter(r["topic"] for r in rows)))
    print("lang", dict(Counter(r["language"] for r in rows)))
    print("warnings", sum(r["quality_note"].startswith("warning") for r in rows))


if __name__ == "__main__":
    main()
