#!/usr/bin/env python3
"""Build processed/parts/05-learning.csv from hand-curated rows (see raw/05-learning.md)."""
import csv, os
H = "category,sub_category,name,city,district,recommended_for,mention_count,sentiment,sample_quote,source_urls,latest_mention_date,notes".split(",")
P = "https://www.ptt.cc/bbs/X-game/M.%s.html"
TW = "https://www.twosevenths.com/indoors/"
rows = [
# ---------- gym ----------
("gym","原岩攀岩館 萬華店","台北市","萬華區","新手抱石體驗、親子",4,"recommend","牆較矮新手友善，但晚上人超多",
 "https://climbingninjette.com/2024/06/10/taipei-climbing-gyms/|https://hippolife.tw/taipei-entertainment-tupclimbinggym|https://www.dcard.tw/f/sport/p/242611767|https://whflaneurs.com/2022/12/12/tupclimbingwanhua","2024-08","warning: 晚間擁擠（Dcard）；連鎖另有明德、南港、中和、新店、A19；楊梅店 2023-04-30 結束營業"),
("gym","原岩攀岩館 中和店","新北市","中和區","上攀（頂繩/先鋒/自動確保）",2,"recommend","北部上攀為主的岩館之一",
 P%"1608533334.A.8A8"+"|https://vocus.cc/article/61fe308bfd897800014d4b35","2022-02",""),
("gym","原岩攀岩館 明德店","台北市","北投區","路線多、整天練",1,"recommend","路線豐富，一整天不夠用（評比文）",TW+"rockclimbing-taipei-fun/","2023-01","評比型媒體（神秘客）"),
("gym","原岩攀岩館 A19店","桃園市","中壢區","抱石＋上攀",1,"recommend","環球購物中心內，抱石與上攀都有","https://www.dcard.tw/f/sport/p/242611767","2023-06",""),
("gym","市民抱石攀岩館","台北市","南港區","路線多樣、空間大、新手到老手",4,"recommend","空間寬、有咖啡茶飲，各程度都適合",
 "https://climbingninjette.com/2024/06/10/taipei-climbing-gyms/|"+TW+"rockclimbing-taipei-fun/|https://vocus.cc/article/69b9525afd8978000117a0fa|https://www.dcard.tw/f/sport/p/242611767","2026-03","2025-08 新聞提及南港某抱石館墜落骨折、墊厚爭議，未具名，不歸屬"),
("gym","CORNER 角攀岩館（華山／中山）","台北市","中山區","新手、怕高者、常換線",2,"recommend","墊子嵌地、下攀箭頭清楚，對新手友善",
 "https://climbingninjette.com/2024/06/10/taipei-climbing-gyms/|"+TW+"rockclimbing-taipei-corner/|https://www.dcard.tw/f/travel/p/256624204","2024-09","兩店每兩週交錯換線（評比文）"),
("gym","Mega STONE Climbing Gym","新北市","新莊區","抱石＋上攀、進階挑戰",5,"recommend","力量跟技術都要有，路線偏硬",
 P%"1617220172.A.CBD"+"|https://climbingninjette.com/2024/06/10/taipei-climbing-gyms/|https://www.dcard.tw/f/travel/p/256624204","2024-09","推文另推該館一位資深人員（姓名見 practitioner-05）"),
("gym","永和運動中心攀岩場（趣攀岩營運）","新北市","永和區","預算有限、抱石上攀速度全類型",4,"recommend","平日票價低，路線偏難但教練熱心",
 "https://climbingninjette.com/2024/06/10/taipei-climbing-gyms/|"+TW+"rockclimbing-taipei-fun/|"+P%"1486833053.A.F01"+"|"+P%"1608533334.A.8A8","2024-06","可用 CBT 或他館安檢卡換證（research-lifestyle 5.1）"),
("gym","Camp4 達文西攀岩館（北投運動中心）","台北市","北投區","上攀、確保課與考證",4,"mixed","上攀為主；評比文給分偏低",
 TW+"rockclimbing-taipei-fun/|"+P%"1608533334.A.8A8"+"|"+P%"1647426819.A.29F"+"|"+P%"1617220172.A.CBD","2023-01","營運方說法不一（蓋亞冒險學校 vs 艾格探險 Camp4），待確認；舊稱 IDEA 探索教育攀岩館"),
("gym","台北市青少年育樂中心 Y17 攀岩場（岩究所 Y17 館）","台北市","中正區","上攀、考確保證",3,"recommend","路線很多也常換；Y17 確保證他館多可換",
 P%"1608533334.A.8A8"+"|"+P%"1474970404.A.2A5"+"|"+P%"1700807321.A.270","2023-11","older 推文含 2016；2016 推文稱 Y17 安檢卡不接受他館換證"),
("gym","內湖運動中心攀岩館（光合作用）","台北市","內湖區","上攀、抱石課",4,"mixed","以前常被推薦抱石課；2020 曾有致死事故",
 P%"1412919593.A.463"+"|"+P%"1486833053.A.F01"+"|"+P%"1474970404.A.2A5"+"|https://www.cna.com.tw/news/asoc/202310260042.aspx|https://www.ettoday.net/news/20241015/2835780.htm","2024-10","warning: 2020-08 自動確保器未扣墜落身亡，法院認定警告標示不足，二審判賠 142.5 萬；2016 曾因火災停業；口碑多為 older post"),
("gym","Double8 岩究所 大稻埕館","台北市","大同區","新手、老宅特色館",1,"recommend","大稻埕老宅裡的岩館，新手適合（評比文）",TW+"rockclimbing-taipei-fun/","2023-01","岩究所另營運 Y17、汐止抱石館"),
("gym","紅石攀岩 Redrock","台北市","士林區","訓練導向抱石課",2,"recommend","課程偏重肌耐力與力量訓練",P%"1557286368.A.028"+"|"+P%"1486833053.A.F01","2019-05","older post；新竹另有紅石（光復路）"),
("gym","STONE 抱石館（輔大附近）","新北市","新莊區","抱石課",2,"recommend","早期網路常被推薦的抱石課",P%"1412919593.A.463"+"|"+P%"1486833053.A.F01","2017-02","older post；推文暗示 STONE 與 Mega STONE 相承（推測，未證實）"),
("gym","POGO Bouldering Gym","新北市","新莊區","動態路線",1,"recommend","大量動態路線，路線設計有趣","https://www.dcard.tw/f/sport/p/242611767","2023-06","已結束營業（2023 預告）"),
("gym","奇岩攀岩館 Kirin Climbing Gym","台北市","南港區","兒童抱石體驗",1,"recommend","有兒童體驗課，親子適合","https://cynstyle.tw/kirinclimbinggym","",""),
("gym","爬森攀岩館 Passion Climbing","桃園市","桃園區","進階抱石、上攀、親子",2,"recommend","外表網美但路線難度不客氣",
 "https://www.dcard.tw/f/sport/p/242611767|https://rebeccafamily.com/passionclimbing","2023-06",""),
("gym","iClimb 風城攀岩（成功館／勝利館）","新竹縣","竹北市","新手體驗、上攀、親子",5,"recommend","內傾牆入門路線多，適合練耐力",
 P%"1598856822.A.F95"+"|"+P%"1608533334.A.8A8"+"|https://hippolife.tw/hsinchu-sports-iclimb|https://www.popdaily.com.tw/forum/sport/1123044|"+P%"1593443076.A.A53","2025-03","warning 線索（彙整評論，未計數）：成功館兒童多假日擁擠、部分器材老舊；接受 Camp4/內湖/CBT 換證"),
("gym","Dapro 室內攀岩場","台中市","南屯區","新手上攀、速度道、親子",3,"recommend","規模大，新手有教練帶也放心",
 TW+"rockclimbing-taichung-fun/|https://hippolife.tw/taichung-sports-dapro|https://celiamrg.com/dapro-indoor-climbing/","2026-08",""),
("gym","攀吶攀岩館 VB climbing gym","台中市","東區","新手抱石、兒童區、細分級",4,"recommend","最 chill，路線分級細新手易升級",
 TW+"rockclimbing-taichung-fun/|https://blog.decathlon.tw/pan-yan-tai-zhong-pan-yan-na-li-qu|https://www.gomaji.com/blog/%E5%8F%B0%E4%B8%AD%E6%94%80%E5%B2%A9/|https://fish5070.pixnet.net/blog/posts/3049952120","2022-12","其中一篇為受邀體驗"),
("gym","B-plus 攀岩館","台中市","西屯區","便宜、同好社群",4,"recommend","親切的同好會，價格親民",
 P%"1499786359.A.B73"+"|"+P%"1596541135.A.C02"+"|"+TW+"rockclimbing-taichung-fun/|https://wp.popdaily.com.tw/article/569272","2024-02","另有太原店（北屯）"),
("gym","破舊二廠 bouldering gym","台中市","烏日區","新手、平價、推廣型",6,"recommend","鐵皮屋簡陋但便宜，入場有基本教學",
 P%"1499786359.A.B73"+"|https://wp.popdaily.com.tw/article/569272|https://blog.decathlon.tw/pan-yan-tai-zhong-pan-yan-na-li-qu|https://www.gomaji.com/blog/%E5%8F%B0%E4%B8%AD%E6%94%80%E5%B2%A9/","2024-02","部分 older post（2017）"),
("gym","森波攀岩場（原 The Depot City 址）","台中市","北屯區","抱石＋上攀",2,"recommend","中島多角度路線，上肢大爆發",
 TW+"rockclimbing-taichung-fun/|"+P%"1596541135.A.C02","2020-08","The Depot City 原址改由森波營運（getvaro 2026）"),
("gym","抱石基地 Base Camp","高雄市","左營區","新手抱石、也能進階訓練",3,"recommend","新手友善，教練講解詳細有耐心",
 TW+"rockclimbing-kaohsiung-fun/|https://vocus.cc/article/65afdf5bfd89780001725c20|https://city.gvm.com.tw/article/129387","2026-04","2025-03 新聞高雄某館軟墊交界處受傷案，未具名，不歸屬"),
("gym","B-topia 攀岩館","高雄市","前鎮區","團練日、揪人",1,"recommend","有定期團練日（評比文）",TW+"rockclimbing-kaohsiung-fun/","2022-09",""),
("gym","Boulder Space 圓石空間攀岩場","高雄市","左營區","抱石＋上攀",1,"recommend","高鐵站內可上攀和抱石（評比文）",TW+"rockclimbing-kaohsiung-fun/","2022-09",""),
("gym","慶倡攀岩生活館","高雄市","左營區","隨意攀爬",2,"mixed","無固定路線設定，任何程度隨意爬",P%"1445333706.A.06F"+"|"+TW+"rockclimbing-kaohsiung-fun/","2022-09","部分 older post"),
("gym","Climbing&Life Inn 攀岩小館","高雄市","鼓山區","抱石、天然岩場體驗",1,"recommend","高雄抱石選項之一（推文）",P%"1445333706.A.06F","2017-01","older post；現況未確認"),
("gym","嗨翻 High Fun 綜合體能館／攀岩館","台南市","北區","上攀體驗、親子、抱石",3,"recommend","教練帶上攀，適合帶小朋友放電",
 "https://ohyeah6201.pixnet.net/blog/posts/14215319879|https://hamuguesthouse.com/zh/staff-diary-zh/5395/|https://www.popdaily.com.tw/forum/travel/1268968","2025-09","另有仁德店（純抱石、頂樓兒童區）"),
("gym","崩岩館 Bonus Bouldering Gym（民治教學館）","花蓮縣","吉安鄉","花蓮抱石、上攀、夜宿",1,"recommend","花蓮第一間岩館，本館可夜宿包場",
 "https://vocus.cc/article/61fe308bfd897800014d4b35|https://maps24.net/taiwan/hualien-county/gym/9573905","2022-02","站前店（本館）wanderlog 顯示永久關閉，待確認"),
("gym","禾匠攀岩","台東縣","台東市","攀岩體驗",1,"recommend","300 元含教練裝備爬 3 次（民宿文）","https://loveandpeacebnb.com/%E3%80%90%E5%8F%B0%E6%9D%B1-%E5%AE%A4%E5%85%A7%E6%99%AF%E9%BB%9E%E3%80%91%E5%9C%A8%E5%AE%A4%E5%85%A7%E7%88%AC%E5%B1%B1%EF%BC%9F%EF%BC%9F%E4%B8%8D%E5%8F%AA%E6%98%AF%E9%81%8B%E5%8B%95%E7%9A%84%E6%94%80.html","","預約制"),
("gym","舞岩 Rockdance 抱石攀岩館","宜蘭縣","冬山鄉","宜蘭抱石",0,"recommend","僅清單收錄，未見口碑","https://getvaro.app/gyms/yilan|https://www.dcard.tw/f/sport/p/242611767","2026-10","已由冬山路二段搬至香南路；僅清單"),
("gym","久淘攀岩館","宜蘭縣","宜蘭市","宜蘭抱石、兒童營隊",0,"recommend","僅清單收錄，未見口碑","https://getvaro.app/gyms/yilan|https://www.dcard.tw/f/sport/p/242611767","2026-10","僅清單；另一據點（輔大殿）報導歇業"),
# ---------- course ----------
("course","岩究所 初級攀岩確保班（Y17／大稻埕）","台北市","中正區／大同區","上攀確保證（TR）",3,"recommend","團報價北市最低，聽說比較刁細節",
 P%"1700807321.A.270"+"|"+P%"1594128847.A.FA8"+"|https://www.pttapp.cc/bbs/X-game/M.1643276683.A.413.html","2023-11","2023 團報 2,800/人；屬野地能量確保認證系統，自稱多館承認"),
("course","永和攀岩場 抱石入門課（趣攀岩）","新北市","永和區","抱石入門",4,"recommend","教練有耐心又強，課上得好",P%"1486833053.A.F01","2017-02","older post；推文集中推某教練（姓名見 practitioner-05）"),
("course","原岩攀岩館 抱石課","台北市","萬華區","抱石動作與技巧",3,"recommend","動作技巧改善大，上課期間進館免費",P%"1557286368.A.028","2019-05","older post；推文推某教練"),
("course","內湖運動中心 抱石課","台北市","內湖區","抱石入門",3,"recommend","常被推薦的抱石課",P%"1412919593.A.463"+"|"+P%"1486833053.A.F01","2017-02","older post；2017 推文稱只營業到九月底；課程品牌含個人名（見 practitioner-05）"),
("course","紅石攀岩 抱石課","台北市","士林區","訓練導向（力量、肌耐力）",2,"recommend","比較注重訓練方式",P%"1557286368.A.028"+"|"+P%"1486833053.A.F01","2019-05","older post"),
("course","台灣山盟公益協會 技術攀登種子訓練計畫","台北市","","從入門到多繩距傳攀、冰雪岩",1,"recommend","從不會攀岩到能自組多繩距傳攀",
 "https://hiking.biji.co/index.php?act=info&q=review&review_id=30825","2024-06","公開甄選制；室內課在北投 Camp4；含海外冰雪課"),
("course","中華民國搜救總隊（中搜）溯攀部 初階攀岩課程","","","登山者學攀岩、龍洞活動",1,"recommend","每年 5、9 月辦龍洞攀岩活動",
 "https://vocus.cc/article/68282bbafd89780001bd6a2e|https://vocus.cc/article/66462610fd89780001ea10f7","2025-05","同一作者多篇，計 1；中部（二水國中、東海岩場）練習"),
("course","原岩攀岩館 初階確保課／進階確保課（先鋒）","台北市／新北市／桃園市","","TR 確保證、先鋒確保卡",0,"recommend","",
 "https://tupclimbing.tw/course/a19/412|https://tupclimbing.tw/course/a19/422|https://tupclimbing.tw/course/zhonghe/360","2026-12","僅自家宣稱；初階 5 堂 5,500、先鋒 6 堂 7,500；他館是否承認依各館"),
("course","岩究所 先鋒攀登確保課","台北市","中正區","先鋒確保",0,"recommend","","https://double8-y17.rezio.shop/zh-TW/product/WOEWJE","2026","僅自家宣稱；4 堂 7,980–9,500，含一次先鋒考試"),
("course","Wusa攀岩 初級確保／先鋒／系統轉換課","新北市","新莊區／土城區","確保證、先鋒、戶外撤退",0,"recommend","","https://wusa.com.tw/adult-course/","2026","僅自家宣稱；確保 4,000、先鋒 7,000"),
("course","艾格探險 Adventure Taiwan 先鋒／單繩距傳攀／多繩距／攀岩救援","台北市","北投區","先鋒、傳攀、救援進階路徑",0,"recommend","",
 "https://www.adventuretaiwan.com/product/lead-climbing/|https://www.adventuretaiwan.com/product/single-pitch-trad-climbing/","2026-12","僅自家宣稱；可轉 Camp4 安檢卡"),
("course","Taiwan Pathfinder 戶外先鋒攀登課程","新北市","新店區","戶外先鋒入門",0,"recommend","","https://www.taiwanpathfinder.com/adven-LeadingCourse-ZN/","","僅自家宣稱；瑠公/獅子岩場"),
("course","ZA Adventure 戶外運動攀岩／傳統攀岩課程（龍洞）","新北市","貢寮區","室內轉戶外、單繩距傳攀",0,"recommend","",
 "https://www.zaadventure.com/2014/11/traditional-climbing-course.html|https://zaadventure.com/2020/12/outdoor-rock-climbing-level-2.html","2026","僅自家宣稱；傳攀 4 日 19,800"),
("course","山野悠遊 多繩距傳統攀登課","新北市","貢寮區","多繩距傳攀",0,"recommend","","http://www.goforwild.com.tw/actD1X.php?act_no=113","","僅自家宣稱；另營運水美岩館（桃園）"),
("course","摩莎 go4mosa 多繩距攀登（龍洞）","新北市","貢寮區","多繩距（運攀）",0,"recommend","","https://www.go4mosa.net/products/muti-rockclimbing","","僅自家宣稱；1:2"),
("course","火石山岳 R-TC／R-MTC 傳攀課（龍洞）","台南市","","傳攀、長路線多繩距",0,"recommend","","https://firestone3310.com/2022-r-tc-notes/|https://firestone3310.com/product/r-mtc","2022","僅自家宣稱（教練自寫）；台南出發"),
("course","中華民國攀登協會 龍洞單繩距／多繩距攀登訓練","台北市","","龍洞單繩距、多繩距",0,"recommend","","https://aruba.org.tw/trcc/05contactus.html|https://pa.org.tw/CTCA/03schedule/index03-system.html","2025-09","僅自家宣稱；限會員；多繩距 4 天 12,000"),
("course","中華民國山岳協會 登山安全訓練中心 多繩距傳統攀登課程","","","多繩距傳攀",0,"recommend","","https://www.pttapp.cc/bbs/NCHU-Mount/M.1319332783.A.67C.html","2011-10","僅轉貼課程公告；older post"),
("course","TOCC 臺灣戶外攀岩協會 GYMtoCrag 岩館到岩場／龍洞救援訓練","新北市","貢寮區","室內轉戶外、系統轉換、岩場救援",0,"recommend","",
 "https://tocc-climbing.org/post/gym-to-crag-%E5%B2%A9%E9%A4%A8%E5%88%B0%E5%B2%A9%E5%A0%B4|https://tocc-climbing.org/ld-ems-training","2026","僅自家宣稱"),
# ---------- coach_team ----------
("coach_team","小鬍子冒險學校","","","龍洞戶外攀岩體驗、親子戶外",1,"recommend","零經驗想上龍洞課可以問問",P%"1554996858.A.533","2019-04","older post；媒體多篇專訪（非口碑）"),
("coach_team","至堯戶外工作室","新北市","貢寮區","龍洞攀岩體驗、獨木舟",1,"recommend","之前參加覺得不錯",P%"1554996858.A.533"+"|https://outsiders.com.tw/post/2393","2019-04","older post；駐紮龍洞社區"),
("coach_team","港兄台妹攀岩工作室","台中市","東區","新手體驗、兒童班",1,"recommend","駐點攀吶，有兒童班與戶外抱石",
 "https://sunnyching0421.pixnet.net/blog/posts/17337427561","2022-06","可能為合作體驗文"),
("coach_team","台南市野外育樂協會","台南市","東區","運動攀岩、兒童攀岩",1,"recommend","引述評論：教練 nice、小朋友練意志力",
 "https://www.popdaily.com.tw/forum/travel/1268968","2022-05","Google 評論經文章引述，非直接口碑"),
("coach_team","歐都探索（龍洞攀岩體驗）","新北市","貢寮區","龍洞新手戶外體驗",1,"recommend","部落客列為新手體驗報名管道",
 "https://jotdownvoyage.com/onfoottaiwan/an-introduction-to-rock-climbing-in-taiwan-longdong/","2020-03","文中為聯盟行銷連結；同文另列 KLOOK/KKday 合作教練（2019 PTT：klook 團需 6 人才開）"),
# ---------- club ----------
("club","TOCC 臺灣戶外攀岩協會","新北市","貢寮區","龍洞岩場維護、救援計畫、戶外入門",0,"recommend","","https://tocc-climbing.org/ld-rock-climbing|https://tocc-climbing.org/ems-project","2026","僅自家宣稱；龍洞救援計畫始於 2009"),
("club","中華民國山岳協會（CTAA）","","","運動攀登教練證、安全手冊",0,"recommend","","https://www.cna.com.tw/news/asoc/202310260042.aspx|https://www.ettoday.net/news/20260706/3195788.htm","2026-07","法院判決引用其運動攀登安全手冊作標準；證照路徑見 research-lifestyle 5.1"),
("club","中華民國攀登協會（CTCA）","台北市","","C/B/A 級攀岩教練、龍洞多繩距",0,"recommend","","https://pa.org.tw/CTCA/03schedule/index03-system.html","2025-09","僅自家宣稱"),
("club","東海大學登山社","台中市","西屯區","學生攀岩社課（微梅岩場）",0,"recommend","","https://dcard.tw/f/thu/p/256970311","","僅自家宣稱；大學社團為常見入門管道（Kati 經登山社入門）"),
# ---------- online_resource ----------
("online_resource","台灣攀岩資料庫","","","岩場資料、徵繩伴",1,"recommend","那邊資料很多，也可以徵繩伴",P%"1412919593.A.463","2014-10","older post；現況未確認"),
("online_resource","《台灣龍洞攀岩 Rock Climbing Taiwan》攀岩指南","","","龍洞 579 條路線、中英對照",0,"recommend","","http://climbstone.com/chinese/giudebook.html|https://hanchor.com/products/others/Rock_Climbing_Taiwan_Guidebook?locale=zh-TW","","僅出版/銷售頁；未見岩友推薦文"),
("online_resource","《上吧！玩攀全攻略》","","","基礎到進階傳攀中文專書",0,"recommend","","https://sanmin.com.tw/product/index/009923443","","僅書店頁"),
("online_resource","《攀岩聖經》（The Climbing Bible 中譯）","","","技巧、體能、心智訓練",0,"recommend","","https://sanmin.com.tw/product/index/010510978","","僅書店頁"),
("online_resource","日光山石（YouTube）","","","中文攀岩技巧知識",0,"recommend","","https://youtube.com/watch?v=-a9OI11FA_Q","","僅頻道本身；由台灣選手與台港品牌合營"),
("online_resource","岩流工作室（YouTube）","","","抱石技巧",0,"recommend","","https://youtube.com/watch?v=Bvla3o-EkMM","","僅頻道本身；主講者為個人教練"),
("online_resource","double8 岩究所（YouTube）","","","上攀裝備入門",0,"recommend","","https://youtube.com/watch?v=t_ilfEUUlN4","2021-06","僅自家頻道"),
]
out = os.path.join(os.path.dirname(__file__), "..", "processed", "parts", "05-learning.csv")
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(H)
    for sub, name, city, dist, rf, mc, s, q, urls, d, notes in rows:
        assert len(q) <= 40, q
        assert len(urls.split("|")) <= 5, name
        if mc == 0 and not notes.startswith("僅"):
            notes = "僅自家宣稱；" + notes
        if d and d[:4] < "2020" and "older post" not in notes:
            notes = ("older post；" + notes).rstrip("；")
        w.writerow(["learning", sub, name, city, dist, rf, mc, s, q, urls, d, notes])
print(len(rows), "rows ->", os.path.abspath(out))
