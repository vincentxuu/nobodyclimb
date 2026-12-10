#!/usr/bin/env python3
"""產生 processed/parts/04-crag_life.csv（資料手動整理自 raw/04-crag-life.md）。"""
import csv, os, sys
H = "category,sub_category,name,city,district,recommended_for,mention_count,sentiment,sample_quote,source_urls,latest_mention_date,notes".split(",")
R = [
# --- 龍洞 ---
("lodging","The Bivy（攀岩者旅宿／嚮導據點）","新北市","瑞芳區","龍洞 攀岩住宿",4,"recommend","岩友之家，上下舖、附近有 7-11，不開車也能住","https://allnevery.blogspot.com/2019/05/the-bivy.html|http://kiokumori.blogspot.com/2019/01/long-dong3.html|https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626|https://thewanderingclimber.com/rock-climbing-taiwan-long-dong|https://thebivylongdong.com/about-us/","2021-05","鼻頭路 153 號，離岩場約 2 km（走路約半小時或搭 791）；主人不一定在，需先預約；多數提及為 2018–2019 older post；現以嚮導服務為主，住宿是否仍開放需確認"),
("lodging","岩居 Crack House（攀岩旅宿，附抱石牆）","新北市","貢寮區","龍洞 攀岩住宿（離岩場最近）",4,"recommend","離岩場幾分鐘、近公車站，有抱石牆和廚房","https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626|https://thewanderingclimber.com/rock-climbing-taiwan-long-dong|https://www.taipeitimes.com/News/feat/archives/2022/06/10/2003779647|https://tag.gotoformosa.com/%E5%B2%A9%E5%B1%85%E9%BE%8D%E6%B4%9E-1","2022-06","龍洞街 29 號（和美國小巷內）；2021 約 700 元/人/晚含簡單早餐、借腳踏車；合法旅宿登記未查證"),
("lodging","阿嬤家（無招牌民宅，可住可吃）","新北市","貢寮區","龍洞 平價住宿與家常晚餐",1,"recommend","老奶奶開放住宿，約 400 元，也會煮家常菜","https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626","2021-05","在 Crack House 附近；無招牌、無 Google 登錄、只說台語；是否為合法登記旅宿未知，不宜直接推薦"),
("lodging","歐夫寇斯 Ofucos 龍洞據點（潛水旅宿）","新北市","貢寮區","龍洞 住宿（背包床位）",0,"recommend","合法民宿，背包床位含早餐，店主也愛攀岩","https://www.ofucos.com/ofucos-%E8%83%8C%E5%8C%85%E5%AE%A2%E6%A3%A7/|https://www.taiwanstay.net.tw/TSA/web_page/TSA020200.jsp?hohi_id=26805|https://www.mirrormedia.mg/story/20200502tour003","2020-05","僅自家宣稱＋媒體報導；龍洞街 1 號，新北市民宿 326 號；以潛水為主，未找到岩友住宿心得"),
("food","7-ELEVEN（鼻頭，The Bivy 附近）","新北市","瑞芳區","龍洞 攀岩期間三餐補給",2,"mixed","龍洞選擇少，實際上多靠 7-11 解決三餐","https://allnevery.blogspot.com/2019/05/the-bivy.html|https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626","2021-05","從 Crack House 約 2 km（可騎車）；素食或重健康者不理想"),
("food","7-ELEVEN 瑞濱門市（往龍洞途中）","新北市","瑞芳區","龍洞 出發前補給、岩友碰面點",1,"recommend","一到瑞濱 7-11 就遇到資深岩友團","http://kateberrysblog.blogspot.com/2019/11/10.html","2019-11","older post；門市名稱依原文，確切地址未查"),
("food","新味小吃（早餐）","新北市","","龍洞 攀岩前早餐",1,"recommend","份量大、蔬菜多，連續幾天都來吃早餐","http://kiokumori.blogspot.com/2019/01/long-dong3.html","2019-01","older post；日本岩友住 The Bivy 期間所記，推測在鼻頭一帶，地址與營業現況未查證"),
("food","鼻頭附近早餐店（未指名，岩友聚集）","新北市","瑞芳區","龍洞 攀岩前早餐",1,"recommend","附近早餐店，早上岩友幾乎全員到齊","https://allnevery.blogspot.com/2019/05/the-bivy.html|https://allnevery.blogspot.com/2018/10/10.html","2019-05","older post；可能與新味小吃同一家，未確認"),
("food","和美／龍洞村雜貨店與小吃（基本補給）","新北市","貢寮區","龍洞 岩場邊基本補給",2,"mixed","只有幾家小雜貨店和餐館，建議自備幾天份","https://thewanderingclimber.com/rock-climbing-taiwan-long-dong|https://www.tocc-climbing.org/post/%E7%88%AC%E5%B2%A9%E6%96%B0%E8%81%96%E5%9C%B0-%E9%BE%8D%E6%B4%9E","2019-09","TOCC 文提到雜貨店老闆；更多選擇要往基隆或福隆"),
("food","龍洞現流小吃店（海鮮）","新北市","貢寮區","龍洞 攀岩／浮潛後吃海鮮",1,"mixed","現撈海鮮實惠，但沒冷氣、要先打電話問有沒有開","https://fish-web.toyspa.net/blog/?p=26693","2023-08","龍洞街 40-1 號，11–18 點、週三休；食記作者非岩友（文中稱岩友浮潛客內行才知道）"),
("food","龍洞南口海洋公園（四季灣）餐飲淋浴","新北市","貢寮區","龍洞 南側 夏季用餐、淋浴",1,"recommend","夏季可到北側停車場或南口海洋公園用餐淋浴","http://climbstone.com/chinese/information.html","","climbstone 日期不明；園區 09–18、水域 5–9 月；東北季風期間多暫停"),
("food","基隆市區（休息日用餐）","基隆市","","龍洞 休息日吃好料",1,"recommend","龍洞吃的選擇有限，休息日搭 791 去基隆吃","https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626","2021-05",""),
("transport","基隆客運 791（基隆—福隆）","新北市","貢寮區","龍洞 大眾運輸",3,"recommend","基隆火車站搭 791 往福隆，約 45 分到龍洞港","https://thebivylongdong.com/category/transport|https://www.sweatandsweet.com/blog/yen-5-outdoor-activities-in-northeast-coast|https://shaohao.medium.com/enter-the-dragon-taiwan-trip-report-a5700e754626|https://www.necoast-nsa.gov.tw/Attraction-Content.aspx?a=186&l=1","2021-05","龍洞港站近校門口；佛祖廟站近西靈巖寺南側停車場；要搭往福隆方向，不是往國家新城；30–90 分一班"),
("transport","國光客運 1811／1812（台北直達龍洞）","台北市","","龍洞 台北直達公車",3,"warning","1811/1812 已於 2020 年停駛（The Bivy 更新）","https://thebivylongdong.com/category/transport|https://www.sweatandsweet.com/blog/yen-5-outdoor-activities-in-northeast-coast|https://thewanderingclimber.com/rock-climbing-taiwan-long-dong","2020-08","2019–2020 岩友文章仍推薦；The Bivy 頁註明 2020 起停駛；另有 2026 簡中網站仍寫每天 8:50 一班（可信度低）→ 現況需查證"),
("transport","台灣好行 856 黃金福隆線（瑞芳—福隆）","新北市","瑞芳區","龍洞 大眾運輸（台鐵瑞芳轉乘）",1,"mixed","瑞芳站轉 856，但班次少、末班車早","https://thebivylongdong.com/category/transport|https://www.ictwlive.com/tourism/guide/%E6%96%B0%E5%8C%97%E5%B8%82/longdong","2026-09","龍洞灣海洋公園站／龍洞南口站下；回程時刻要先查"),
("transport","886（瑞芳火車站—和美國小）","新北市","瑞芳區","龍洞 北側入口公車",1,"recommend","886 可直接到和美國小站，班次要先查","https://www.sweatandsweet.com/blog/yen-5-outdoor-activities-in-northeast-coast","2020-08",""),
("transport","計程車（基隆／瑞芳站或機場到龍洞）","新北市","","龍洞 沒趕上公車時",2,"mixed","基隆或瑞芳站叫車約 500 元；桃園機場到鼻頭約 2,200","https://thewanderingclimber.com/rock-climbing-taiwan-long-dong|http://kiokumori.blogspot.com/2018/05/long-dong-1.html","2019-09","older post；價格為當時數字"),
("carpool","攔便車（龍洞—瑞芳／基隆）","新北市","","龍洞 無車岩友交通",2,"mixed","這一帶攔便車不難，不趕時間可以省錢","https://thewanderingclimber.com/rock-climbing-taiwan-long-dong|http://climbstone.com/chinese/information.html","2019-09","外國岩友寫法；安全自負，平台不宜主動建議"),
("transport","和美國小旁停車（北側入口）","新北市","貢寮區","龍洞 校門口／長巷／音樂廳 停車",3,"mixed","導航和美國小，假日 8–9 點前就停滿","http://climbstone.com/chinese/information.html|https://www.sweatandsweet.com/blog/yen-5-outdoor-activities-in-northeast-coast|https://twfuns.com/entry/21329548","2020-08","有公廁；龍洞街 1-9 號附近免費格"),
("transport","西靈巖寺停車場（南側入口）","新北市","貢寮區","龍洞 後門／黃金谷／第一二洞 停車",3,"recommend","過鼻頭隧道左轉，西靈巖寺還有些車位","http://climbstone.com/chinese/information.html|https://medium.com/out-of-home/%E9%BE%8D%E6%B4%9E%E5%A4%96%E6%94%80-%E5%9C%B0%E4%B8%8B%E4%BA%8C%E6%A8%93-5a7dd91b1279|https://thebivylongdong.com/category/transport","2022-03","和美街 49 號；有公廁；平日從新竹出發要更早避開車潮"),
("transport","龍洞灣違停取締（台 2 線紅線）","新北市","貢寮區","龍洞 停車注意",0,"warning","夏季車位全滿，警方一天開 30 張紅單","https://n.yam.com/Article/20160806829457|https://news.housefun.com.tw/news/article/157225282082.html|https://glike.com.tw/blog/dragon-boat-2026-attractions-parking-guide","2026-06","新聞／停車攻略，非岩友；連假台 2 線 78K–80K 紅線加強取締，罰 600–1,200；2016 為 older post"),
("camping","龍洞海岸／和美國小岩石區露宿","新北市","貢寮區","龍洞 過夜（不建議）",2,"warning","有人在和美國小岩石上露宿、大山洞下搭帳","https://www.zaadventure.com/2011/10/blog-post_23.html|https://vzfun.com/2476/","2022-08","東北角管理處管有場域禁止露營、炊煮、生火（罰 5,000 起），網誌做法與禁令衝突，不可當建議；2011 為 older post"),
("access","龍洞後門｜地下二樓 落石區","新北市","貢寮區","龍洞 岩場安全",1,"warning","後門地下二樓岩質不穩，2024 落石致岩友受傷","https://tocc-climbing.org/post/%E9%BE%8D%E6%B4%9E%E5%B2%A9%E5%A0%B4%E8%90%BD%E7%9F%B3%E9%80%9A%E5%A0%B1","2024-10","TOCC 公告；也要小心上方步道遊客丟石；東北季風 10–3 月長浪"),
("carpool","PTT X-game 徵車、分攤油錢","","","龍洞 找有車岩友同行",1,"recommend","揪有四輪的一起去，會分攤油錢","https://www.ptt.cc/bbs/X-game/M.1420211881.A.B72.html","2015-01","older post；分攤僅限油資與過路費才符合交通部共乘函釋"),
# --- 關子嶺 ---
("food","名城土雞店","台南市","白河區","關子嶺 攀岩後晚餐",1,"mixed","攀岩圈有名的土雞店，但上菜很慢","http://kateberrysblog.blogspot.com/2013/01/blog-post.html","2013-01","older post；營業現況未查"),
("food","關子嶺甕仔雞（店家未指名）","台南市","白河區","關子嶺 攀岩後吃甕仔雞",2,"recommend","爬完吃甕仔雞、泡泥漿溫泉","http://magi-c.blogspot.com/2009/11/blog-post_09.html|https://babo.climbrock.vip/courses/91","2026-12","2009 為 older post；BABO 為岩館活動頁"),
("hot_spring","關子嶺泥漿溫泉（溫泉區）","台南市","白河區","關子嶺 攀岩後泡湯",4,"recommend","岩友常排兩天一夜，攀岩兼泡泥漿溫泉","http://magi-c.blogspot.com/2009/11/blog-post_09.html|http://kateberrysblog.blogspot.com/2013/01/blog-post.html|http://www.iclimb.com.tw/share/prose2_36.htm|https://babo.climbrock.vip/courses/91","2026-12","多為 older post；未指名特定溫泉館"),
("camping","關子嶺岩場內露宿（終極岩懸岩下／集合場）","台南市","白河區","關子嶺 省錢過夜",3,"mixed","終極岩懸岩下可睡 4–6 人，下雨也淋不到","http://yunghui-hyla.blogspot.com/2013/03/blog-post.html|http://kateberrysblog.blogspot.com/2013/01/blog-post.html|https://www.ptt.cc/bbs/sttmountain/M.1228056695.A.5B2.html","2015-09","older post；岩場無水源；位於私人土地（開發者徵得地主同意攀登），過夜是否獲准未查證，不宜當建議"),
("lodging","關子嶺 300 元通舖（未指名）","台南市","白河區","關子嶺 平價住宿",1,"mixed","一人 300 元通舖，可泡泥漿溫泉但隔音差","http://magi-c.blogspot.com/2009/11/blog-post_09.html","2009-11","older post；店名未提"),
("food","關子嶺溫泉公園一帶商店／白河交流道 7-11（補給）","台南市","白河區","關子嶺 攀岩補給（岩場無水源）",1,"recommend","岩場沒水，開車到溫泉公園附近補給","http://yunghui-hyla.blogspot.com/2013/03/blog-post.html|http://www.goforwild.com.tw/actD1X.php?act_no=104","2015-09","older post；步行最近補水：水火同源賣場 1.5 km、碧雲寺 2.2 km；業者課程集合點為仙草埔 7-11（白河區仙草里仙草 6 之 30 號）"),
("transport","國道三號白河交流道＋岩場入口空地停車","台南市","白河區","關子嶺 自駕停車",1,"recommend","入口第一塊空地可停 4–6 台車","http://yunghui-hyla.blogspot.com/2013/03/blog-post.html","2015-09","older post；台北到白河交流道約 4–4.5 小時，下交流道再 30 分"),
("transport","嘉義客運 7214（嘉義—關子嶺）＋步行","嘉義市","","關子嶺 無車岩友交通",1,"mixed","搭到嶺頂公園後還要走 4 km、爬 300 m","http://yunghui-hyla.blogspot.com/2013/03/blog-post.html","2013-03","older post；2013 班次與票價，現況未查"),
("carpool","岩友便車南下關子嶺","","","關子嶺 共乘",2,"recommend","搭岩友便車南下，一天來回或住兩晚","http://kateberrysblog.blogspot.com/2013/01/blog-post.html|https://www.ptt.cc/bbs/sttmountain/M.1228475154.A.664.html","2013-01","older post；多為社團或熟識岩友互載"),
# --- 壽山 ---
("transport","捷運西子灣站步行到千光寺岩場","高雄市","鼓山區","壽山 無車岩友交通",2,"recommend","西子灣站走 10–20 分就到，不用開車","https://www.ptt.cc/bbs/sttmountain/M.1303467399.A.08E.html|https://www.thecrag.com/zh_hans/climbing/taiwan/area/5448841269","2011-04","PTT 推文：台鐵區間車可在新左營轉捷運較方便；千光寺岩場在千光路 80 號"),
("transport","千光路限制汽車上山（汽車須走萬壽路）","高雄市","鼓山區","壽山 自駕停車",0,"warning","千光路禁二輪以上車輛上山，汽車要從萬壽路繞","http://www.goforwild.com.tw/actD1X.php?act_no=105","","業者課程頁，日期不明；千光寺旁有停車場、黃線可停，機車多停寺旁；規定現況需查證"),
("access","千光寺岩場 2018 工程崩塌","高雄市","鼓山區","壽山 岩場現況",1,"warning","2018 開挖工程致岩壁崩塌，部分路線消失","http://kateberrysblog.blogspot.com/2020/10/1.html","2020-10",""),
# --- 墾丁 ---
("transport","墾丁快線（高鐵左營—墾丁）","高雄市","左營區","墾丁 岩場大眾運輸",2,"recommend","高鐵左營出站搭往墾丁巴士，約 1.5–2.5 小時","https://www.mountainproject.com/area/111517461/kenting-national-park|https://tsuyoshi74climb.com/2025/05/01/%e5%8f%b0%e6%b9%be-%e5%a2%be%e4%b8%81-%e3%82%af%e3%83%a9%e3%82%a4%e3%83%9f%e3%83%b3%e3%82%b0%e5%82%99%e5%bf%98%e9%8c%b2/","2025-05","依住處在南灣或小灣下車；4 人同行可考慮計程車"),
("transport","墾丁租機車","屏東縣","恆春鎮","墾丁 岩場間移動",1,"recommend","大眾運輸不方便，建議租機車","https://www.mountainproject.com/area/111517461/kenting-national-park","",""),
("carpool","在地岩友接送與住宿安排（不具名）","屏東縣","恆春鎮","墾丁 外地岩友接送",2,"recommend","在地岩友包吃住車與繩伴，兩手空空去","http://kateberrysblog.blogspot.com/2026/06/kenting2.html|https://climbing2.livedoor.blog/archives/35495288.html","2026-12","個人姓名只寫在 raw/notes/practitioner-04.md；屬私人情誼，非商業服務；南下一趟約 5000 多元"),
("food","墾丁大街夜市","屏東縣","恆春鎮","墾丁 攀岩後晚餐",1,"recommend","傍晚和岩友到墾丁夜市吃飯","https://tsuyoshi74climb.com/2025/05/01/%e5%8f%b0%e6%b9%be-%e5%a2%be%e4%b8%81-%e3%82%af%e3%83%a9%e3%82%a4%e3%83%9f%e3%83%b3%e3%82%b0%e5%82%99%e5%bf%98%e9%8c%b2/","2025-05",""),
("lodging","船帆石一帶住宿（未指名）","屏東縣","恆春鎮","墾丁 住岩場附近",1,"recommend","住船帆石附近，主岩區就在旁邊","https://tsuyoshi74climb.com/2025/05/01/%e5%8f%b0%e6%b9%be-%e5%a2%be%e4%b8%81-%e3%82%af%e3%83%a9%e3%82%a4%e3%83%9f%e3%83%b3%e3%82%b0%e5%82%99%e5%bf%98%e9%8c%b2/|https://www.mountainproject.com/area/111517461/kenting-national-park","2025-05","MP 寫主岩區近船帆石；民宿名未提"),
("lodging","恆春古城一帶住宿（未指名）","屏東縣","恆春鎮","墾丁 攀岩順遊古城",1,"recommend","特別住在恆春，為了再看看城門","http://kateberrysblog.blogspot.com/2026/06/kenting2.html","2026-06",""),
("access","墾丁國家公園內攀岩爭議（香蕉灣／船帆石）","屏東縣","恆春鎮","墾丁 岩場合法性",0,"warning","有人在保護區礁岩釘掛勾攀岩，墾管處調查","https://news.pts.org.tw/article/674878|https://news.ltn.com.tw/news/Pingtung/breakingnews/4542411","2024-01","新聞，非岩友；墾管處稱非公告禁攀區但涉毀損；去哪個岩區前先確認合法性"),
# --- 德芙蘭 ---
("food","松鶴部落現撈鱒魚料理（店家未指名）","台中市","和平區","德芙蘭 攀岩後午晚餐",1,"recommend","爬完泡湯，再吃松鶴部落現撈鱒魚","https://babo.climbrock.vip/courses/89|https://babo.climbrock.vip/courses/90","2026-11","岩館活動頁（BABO）；德芙蘭在台中和平區谷關，不在台東花蓮"),
("hot_spring","谷關溫泉","台中市","和平區","德芙蘭 攀岩後泡湯",1,"recommend","德芙蘭外攀加碼谷關溫泉","https://babo.climbrock.vip/courses/89","2026-11","岩館活動頁"),
("carpool","岩館外攀接駁（豐原火車站來回 300 元）","台中市","豐原區","德芙蘭 無車參加",1,"recommend","豐原火車站 8:00 接駁，來回 300 元","https://babo.climbrock.vip/courses/89","2026-11","岩館活動限定，非常態服務"),
("transport","自駕台 8 線＋德芙蘭步道停車場","台中市","和平區","德芙蘭 自駕停車",1,"mixed","一大早驅車前往谷關德芙蘭","https://www.tpshanshui.com.tw/blogs/%E6%88%B6%E5%A4%96%E9%81%8A%E8%A8%98/191228|https://www.into-adventure.tw/index.php?a_id=187&llink=act_detail|https://setn.com/news/1811573","2026-03","業者集合點為德芙蘭步道停車場；2026-03 台 8 線 30.5K（德芙蘭步道往谷關）落樹砸車新聞，颱風豪雨後先查中橫路況"),
# --- 大砲岩 ---
("transport","230 公車大磺嘴站（新北投捷運站轉乘）","台北市","北投區","大砲岩 大眾運輸",2,"recommend","新北投站轉 230 到大磺嘴，走 2 分鐘","https://www.chalkclimbing.com/location/big-cannon-cliff|https://www.double8.com.tw/News/Detail?newsid=12","","另可石牌站轉 508/536 至惇敘工商站步行 9 分；岩場 2019-11-01 重新開放"),
("transport","泉源路大磺嘴涼亭停車","台北市","北投區","大砲岩 自駕停車",1,"recommend","行義路轉泉源路約 500 m，涼亭旁停車","https://www.chalkclimbing.com/location/big-cannon-cliff","","岩場無公廁，業者建議先到龍鳳谷遊客服務站如廁"),
("hot_spring","北投溫泉區（攀岩後泡湯、北投紅茶）","台北市","北投區","大砲岩／熱海岩場 攀岩後",1,"recommend","活動結束泡湯、喝古早味北投紅茶","https://www.double8.com.tw/News/Detail?newsid=12","","岩館文章"),
]
out = sys.argv[1]
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(H)
    for r in R:
        sub,name,city,dist,rf,mc,sent,q,urls,d,notes = r
        assert len(q) <= 40, (name, len(q))
        assert len(urls.split("|")) <= 5, name
        assert sent in ("recommend","mixed","warning")
        w.writerow(["crag_life",sub,name,city,dist,rf,mc,sent,q,urls,d,notes])
print(len(R), "rows")
