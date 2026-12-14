import csv,sys
F=["category","sub_category","name","city","district","recommended_for","mention_count","sentiment","sample_quote","source_urls","latest_mention_date","notes"]
R=[
["crag_life","transport","高鐵嘉義站轉公車到仙草埔（關子嶺）","台南市","白河區","關子嶺 無車岩友交通",1,"recommend","高鐵到嘉義再轉公車到仙草埔和岩友會合","http://kateberrysblog.blogspot.com/2025/09/comebackguanziling.html","2025-09","公車路線與班次文中沒寫，出發前查客運；與 2013 的嘉義客運 7214 列可互相參照"],
["crag_life","lodging","碧雲寺（香客住宿）","台南市","白河區","關子嶺 攀岩過夜",1,"recommend","爬完回碧雲寺住宿","http://kateberrysblog.blogspot.com/2025/09/comebackguanziling2.html","2025-09","寺廟住宿，非旅宿業登記；是否對外開放、要不要預約待確認"],
["crag_life","access","和仁海灘戶外抱石","花蓮縣","秀林鄉","花蓮 戶外抱石",1,"recommend","海灘散落巨石，幾乎無人打擾的抱石點","https://vocus.cc/article/61fe308bfd897800014d4b35","2021-10","岩場資訊，不是食宿；要自備抱石墊、沿廢棄步道下切；岩質粗糙尖銳；午餐靠超商；蘇花改自駕"],
["crag_life","access","木瓜溪天然抱石","花蓮縣","秀林鄉","花蓮 戶外抱石",1,"recommend","作者提到幾年前去木瓜溪抱石的經驗","http://kateberrysblog.blogspot.com/2021/09/natural-climbing.html","2021-09","只有一句；木瓜溪 2026-08 有豪雨受困新聞，溪床活動要看水位"],
["crag_life","access","東河馬武窟溪口海邊抱石","台東縣","東河鄉","台東 戶外抱石",1,"recommend","溪口浪邊巨石，海天一色的小抱石場","http://kateberrysblog.blogspot.com/2020/02/blog-post_27.html","2020-02","作者稱「私房」抱石場，公開前要考量在地岩友意願；要自備抱石墊"],
["learning","gym","Boulder Space 圓石空間（三民舊館）","高雄市","三民區","新手抱石體驗",1,"mixed","體驗含約一小時教練教學，之後可自由爬","https://lazy10.tw/boulderspace/","2021-03","合作文；getvaro 2026 註記三民舊館已關閉（待官方確認），現址為左營店，見既有列；sentiment=mixed 因已關閉"],
["learning","gym","小窩共享活動空間","花蓮縣","吉安鄉","抱石、上攀入門體驗",0,"recommend","","https://getvaro.app/gyms/hualien|https://dont-be-late.com/merchant/cbcf445e-e185-4257-a384-0f06c1db50f1","2026-10","僅第三方目錄與官方社群轉錄，沒有岩友心得；第三方目錄稱舊址民治路 242 號（原崩岩館教學館址）不作現址，入口在自強路 300 巷 30 弄 19 號對面"],
["learning","gym","CLK 攀岩場","台南市","","戶外造型抱石石＋室內抱石",0,"recommend","","https://firestone3310.com/clk-climbing-facility/","","僅自家宣稱（經營者網站）；台 20 線約 4.5K，近大橋火車站；自述無冷氣淋浴等商業岩館設施"],
["learning","gym","台東縣全民運動館（攀岩教室）","台東縣","台東市","攀岩、戶外探索課程",0,"recommend","","https://udn.com/news/story/7328/9834867","2026-10-24","僅新聞報導，沒有岩友心得；2026-10 開幕，救國團營運、與台東大學合作開課"],
["learning","gym","嗨翻 High Fun 綜合體能館／攀岩館","台南市","北區","上攀體驗、抱石",2,"recommend","9 公尺上攀，教練全程說明，新手也能爬到頂","https://vocus.cc/article/64c7bc7bfd89780001a3d840|https://sobitolife.com/highfun-rock-climbing-tainan","2023-07","R2 新增 2 篇一般遊客體驗文；上攀 300 元／3 條（sobitolife，日期不明）"],
["learning","gym","崩岩館 Bonus Bouldering Gym（民治教學館）","花蓮縣","吉安鄉","花蓮抱石、上攀、夜宿",1,"recommend","住岩館兼抱石，旁有全聯麥當勞很方便","https://mypaper.m.pchome.com.tw/wheatlife/post/1380377402","2020-08","R2 新增：登山者入山前夜宿本館（站前店）；本館已顯示永久關閉；民治路舊址現列為小窩共享活動空間，崩岩館現況待確認"],
 ["crag_life","food","金山土雞城（甕仔雞）","台南市","白河區","關子嶺 攀岩後吃甕仔雞",0,"recommend","","https://playing.ltn.com.tw/print/15917","2018-05","僅媒體報導（自由時報玩樂版岩場專題附的餐廳），不是岩友口碑；older post；需提前預訂；可能就是既有列「關子嶺甕仔雞（店家未指名）」之一，無法確認"],
]
w=csv.writer(open(sys.argv[1],"w",newline="",encoding="utf-8"));w.writerow(F);w.writerows(R)
