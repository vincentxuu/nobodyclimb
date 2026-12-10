"""產生 processed/courses.csv（台灣攀岩課程與認證索引）。
只索引與連結，不描述繩索／救援技術步驟；不記錄價格與個人教練姓名。
資料來源：2026-12-10 以 Groundlane 搜尋／抓取之公開頁面。
"""
import csv
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "processed" / "courses.csv"
COLS = ["provider", "course_name", "stage", "city", "url", "certification", "notes"]

R = [
    # ---- bouldering ----
    ("原岩攀岩館 南港店", "成人抱石課（初階 V0-V2 起）", "bouldering", "台北", "https://tupclimbing.tw/course/nangang/429", "", "18歲以上；每期4堂、每堂1.5小時；另有中階、進階班"),
    ("原岩攀岩館 明德店", "成人抱石課（初學班 V0-V1）", "bouldering", "台北", "https://tupclimbing.tw/course/mingde/469", "", "18歲以上；無經驗可報；每期4堂、每堂1.5小時"),
    ("角・攀岩館 CORNER", "體驗課／抱石入門、抱石技巧課", "bouldering", "台北", "https://www.cornerbouldering.com/classes", "", "體驗課50分鐘、10歲以上、無需經驗；含岩鞋與粉；臉書私訊預約"),
    ("紅石攀岩 士林館", "抱石技巧班", "bouldering", "台北", "https://www.beclass.com/rid=284d6ef659fa02a2137c", "", "週五班適合 VB~V3 新手；每期8堂；含墜落姿勢與基本手腳法；報名頁為過往梯次"),
    ("中華民國攀登協會（台北攀岩運動中心）", "抱石訓練課程", "bouldering", "台北", "https://aruba.org.tw/trcc/06licence.html", "", "入門課；14歲以上；地點公館水岸抱石場；需加入抱石會員"),
    ("iClimb 風城攀岩館", "L0 抱石入門課", "bouldering", "新竹", "http://www.iclimb.com.tw/iClimb-2-class.html", "", "16歲以上、不限經驗；4堂共8小時；贈一個月入場與裝備"),
    ("趣攀岩（永和運動中心）", "抱石課程", "bouldering", "新北", "https://www.titohiking.com.tw/titorock-climbing/", "", "4堂共8小時；需於6週內上完"),
    ("Wusa 攀岩", "0基礎攀岩班", "bouldering", "新北", "https://wusa.com.tw/adult-course/", "", "新莊館、土城館；完全無經驗成人；每堂1.5小時共8堂"),
    ("火石山岳", "基礎抱石 Bouldering-Basic (B-B)", "bouldering", "台南", "https://firestone3310.com/product/b-b/", "", "地點 CLK 攀岩場；2小時；16歲以上；提供岩鞋與粉袋"),
    # ---- toprope ----
    ("原岩攀岩館 新店店", "初階確保課（Top-Rope 確保）", "toprope", "新北", "https://tupclimbing.tw/course/xindian/460", "", "18歲以上，建議有攀爬經驗；5堂；提供岩鞋、吊帶、確保器；中和店亦有開班"),
    ("岩究所 double8 大稻埕館", "初級攀岩確保班 level1", "toprope", "台北", "https://double8.rezio.shop/zh-TW/product/657ARS", "野地能量確保技術證", "13歲以上、新手可報；3小時；提供裝備；含一次免費考試"),
    ("岩究所 double8 Y17館", "初級攀岩確保班 level1", "toprope", "台北", "https://double8-y17.rezio.shop/zh-TW/product/O8EQGH", "野地能量確保技術證", "13歲以上；3小時；提供裝備；含一次免費考試"),
    ("野地能量 Ecopower（Up 聯盟）", "玩家確保技術認證（GRIGRI／ATC）", "toprope", "台北", "https://www.ecopower.com.tw/", "玩家確保技術認證 GRIGRI／ATC", "認證制度頁；初級證照班12小時訓練並通過檢定；ATC 需先持 GRIGRI 證；聯盟場館含台北、桃園、宜蘭"),
    ("iClimb 風城攀岩館", "A0A1 初階攀岩技術課程", "toprope", "新竹", "http://www.iclimb.com.tw/iClimb-1-class.html", "館內確保安檢卡", "16歲以上、不限經驗；4堂共10小時；含免費安檢測驗一次"),
    ("Camp 4 攀岩館／艾格探險", "頂繩攀登 (Top Roping)", "toprope", "台北", "https://www.adventuretaiwan.com/product/top-roping/", "上方確保安檢卡", "北投運動中心館；16歲以上、無經驗可；完成課程一週後可參加安檢卡考核"),
    ("Wusa 攀岩", "初級確保課", "toprope", "新北", "https://wusa.com.tw/adult-course/", "確保卡", "新莊館、土城館；每堂3小時共3堂；1個月免費入場"),
    ("中華民國攀登協會／台北攀岩學校", "R1 初岩確保 Toprope 課程", "toprope", "新北", "https://pa.org.tw/course/01rock/", "", "新店瑠公攀岩基地；每週日定期舉行"),
    ("趣攀岩（永和運動中心）", "上攀課程（攀登確保班）", "toprope", "新北", "https://www.titohiking.com.tw/titorock-climbing/", "永和運動中心攀岩場安檢卡", "4堂共8小時；他館安檢卡（CBT、野地能量等）可換證"),
    ("爬森攀岩館 Passion", "上攀確保課程", "toprope", "桃園", "https://www.passionclimbinggym.com.tw/h/servicedetail?cont=33685&key=imts0&set=20", "安檢卡（含一次考試）", "16歲以上、零經驗可；3堂；提供吊帶、繩索、岩鞋"),
    ("嗨翻綜合體能館 High Fun", "上攀確保課程（成大 TREVI 揪課）", "toprope", "台南", "https://trevi.ctld.ncku.edu.tw/site/course_view/tQPWp-zaVXal4D0f3fodEQ..", "", "3堂各3小時；需先學基礎繩結；此頁為成大揪課平台梯次"),
    ("火石山岳", "岩-基礎 Rock-Basic (R-B)", "toprope", "台南", "https://firestone3310.com/product/r-b/", "", "人工岩場在台南 CLK 攀岩場4小時；亦有高雄壽山天然岩場場次；16歲以上、無經驗可"),
    # ---- lead ----
    ("原岩攀岩館 中和店", "進階確保課（先鋒確保＆先鋒攀登）", "lead", "新北", "https://tupclimbing.tw/course/zhonghe/360", "原岩先鋒確保卡", "18歲以上；需熟悉頂繩確保，課前考核；6堂；提供裝備"),
    ("原岩攀岩館 新店店", "進階確保課（先鋒確保＆先鋒攀登）", "lead", "新北", "https://tupclimbing.tw/course/xindian/495", "原岩先鋒確保卡", "18歲以上；需熟悉頂繩確保，課前考核；6堂"),
    ("原岩攀岩館 A19店", "成人進階確保課（先鋒確保）", "lead", "桃園", "https://tupclimbing.tw/course/a19/422", "原岩先鋒確保卡", "18歲以上；需具頂繩確保能力，課前考核；6堂；他館是否承認依各館規定"),
    ("岩究所 double8 Y17館", "先鋒攀登確保課", "lead", "台北", "https://double8-y17.rezio.shop/zh-TW/product/WOEWJE", "", "需已具初級確保能力；4堂；含一次免費先鋒考試；另一頁註明需5.10以上、自備先鋒裝備"),
    ("Camp 4 攀岩館／艾格探險", "先鋒攀登 (Lead Climbing)", "lead", "台北", "https://www.adventuretaiwan.com/product/lead-climbing/", "先鋒攀登安檢卡", "北投運動中心館；需完成頂繩課程；兩次共6小時；5.8以上為佳"),
    ("iClimb 風城攀岩館", "B1B2 進階攀岩技術課程（先鋒）", "lead", "新竹", "http://www.iclimb.com.tw/service/traning_b1b2.htm", "館內安檢卡", "需通過本館頂繩安檢；6堂；含系統轉換與撤退；需自備個人裝備"),
    ("Wusa 攀岩", "先鋒攀登課", "lead", "新北", "https://wusa.com.tw/adult-course/", "先鋒確保考核", "需具安檢卡；每堂3小時共5堂；課程含系統轉換"),
    ("中華民國攀登協會", "先鋒課程 Leading Climbing", "lead", "新北", "https://pa.org.tw/CTCA/07court/02lead.html", "C.S.T. 先鋒卡（需另約檢測）", "新店岩場；18歲以上、需先上過本會上攀課程；2小時；裝備由協會提供"),
    ("水美攀岩館", "先鋒攀登課程", "lead", "桃園", "https://www.shuimei.tw/program.php", "", "課程頁列先鋒確保、先鋒掛繩與墜落練習；頁面本次未能完整開啟，細節待確認"),
    ("中華民國山岳協會", "CBT 攀登確保能力檢測（Climbing & Belay Test）", "lead", "", "https://mountaineering.org.tw/Article/Index/434", "中華山協 CBT", "檢測非課程；考頂繩確保、先鋒確保、先鋒攀登與收繩；三人一組；不定期於各岩館舉辦；為 C 級教練講習先修"),
    # ---- outdoor_sport ----
    ("原岩攀岩館 中和店", "系統轉換課", "outdoor_sport", "新北", "https://tupclimbing.tw/course/zhonghe/385", "", "需具先鋒攀登與先鋒確保能力；1堂3小時室內課；需自備吊帶、岩鞋、ATC、有鎖鉤環"),
    ("Wusa 攀岩", "系統轉換課", "outdoor_sport", "新北", "https://wusa.com.tw/adult-course/", "", "學習戶外回收快扣與繩索；每堂3小時共2堂；開放他館先鋒學員"),
    ("艾格探險 Adventure Taiwan", "戶外先鋒攀登（系統轉換）", "outdoor_sport", "台北", "https://www.adventuretaiwan.com/product/clean-anchor", "", "需完成頂繩與先鋒課程、具先鋒能力；16歲以上"),
    ("ZA Adventure", "戶外運動攀岩課程", "outdoor_sport", "新北", "https://www.zaadventure.com/2020/12/outdoor-rock-climbing-level-2.html", "", "龍洞；兩天；需頂繩可完成室內5.9；上限6人；含公用裝備；2026公開班規劃中"),
    ("MOSA 戶外（go4mosa）", "進階戶外攀岩課程1－先鋒攀登與撤退", "outdoor_sport", "新北", "https://www.go4mosa.net/products/rockclimbing-lead", "", "龍洞／熱海／德芙蘭；兩天；需熟悉頂繩攀登與確保、室內5.9；需自備岩鞋、吊帶、岩盔等"),
    ("山野悠遊戶外探索", "東北角龍洞－先鋒攀登課程", "outdoor_sport", "新北", "http://www.goforwild.com.tw/actD1X.php?act_no=111", "", "龍洞；6~8小時；需學過初級攀岩；含先鋒撤退系統轉換；提供攀岩裝備"),
    ("森呼溪", "戶外先鋒攀登課程", "outdoor_sport", "新北", "http://senhusi.com.tw/products/info.php?id=116037&title_id=3880", "", "龍洞或北投熱海岩場；8小時；2人以上開課"),
    ("iClimb 風城攀岩館", "東北角龍洞 學員團", "outdoor_sport", "新北", "http://www.iclimb.com.tw/Outdoorclimb.html", "", "限本館課程學員或持本館頂繩以上安檢卡；含戶外風險評估、龍洞救援計畫簡介；另有關子嶺場次"),
    ("TOCC 臺灣戶外攀岩協會", "GYMtoCrag 岩館到岩場（天然岩場安全講座＋實作）", "outdoor_sport", "新北", "https://www.tocc-climbing.org/post/gym-to-crag-%E5%B2%A9%E9%A4%A8%E5%88%B0%E5%B2%A9%E5%A0%B4", "", "龍洞；18歲以上、需具上方架繩確保能力；需自備個人裝備；頁面為2024場次，是否續辦需確認"),
    ("火石山岳", "岩-運攀 Rock-Sport Climbing (R-SC)", "outdoor_sport", "台南", "https://firestone3310.com/product/r-sc/", "", "關子嶺岩場；2天14小時；16歲以上；建議先修 R-B；十月下旬至四月可預約"),
    ("冒險精靈", "頂繩攀登課程與攀岩體驗－壽山", "outdoor_sport", "高雄", "https://www.into-adventure.tw/index.php?a_id=186&llink=act_detail&sa_id=780", "", "壽山岩場；初次戶外攀岩入門與基本確保；含吊帶與頭盔，不含岩鞋；頁面為2025梯次"),
    # ---- trad_multipitch ----
    ("艾格探險 Adventure Taiwan", "單繩距傳統攀登", "trad_multipitch", "新北", "https://www.adventuretaiwan.com/product/single-pitch-trad-climbing/", "", "龍洞；需具先鋒能力；提供全套傳統攀登裝備"),
    ("艾格探險 Adventure Taiwan", "多繩距傳統攀登", "trad_multipitch", "新北", "https://www.adventuretaiwan.com/product/multi-pitch-trad-climbing/", "", "龍洞；兩天14小時；3至6人；建議先完成單繩距傳攀"),
    ("ZA Adventure", "傳統攀岩課程", "trad_multipitch", "新北", "https://www.zaadventure.com/2014/11/traditional-climbing-course.html", "", "龍洞；4日；需頂繩可完成5.9；上限6人；2027年課程規劃中"),
    ("火石山岳", "岩-傳攀 Rock-Trad Climbing (R-TC)", "trad_multipitch", "新北", "https://firestone3310.com/product/r-tc/", "", "龍洞；依人數2~4天；需熟練先鋒確保與垂降，否則建議先修 R-SC；16歲以上"),
    ("火石山岳", "岩-傳攀 專精班 (R-MTC)", "trad_multipitch", "新北", "https://firestone3310.com/product/r-mtc/", "", "龍洞；兩天16小時；著重多繩距；建議有單繩距傳攀經驗或先修 R-TC、傳攀先鋒5.10d以上"),
    ("中華民國攀登協會（台北攀岩運動中心）", "龍洞多繩距攀登訓練課程", "trad_multipitch", "新北", "https://aruba.org.tw/trcc/05contactus.html", "", "龍洞；四天共24小時；限本會攀岩會員且完成龍洞進階初岩課程"),
    ("MOSA 戶外（go4mosa）", "高階戶外攀岩課程－多繩距攀登", "trad_multipitch", "新北", "https://www.go4mosa.net/products/muti-rockclimbing", "", "龍洞；兩天；以運動攀登多繩距為主、無須傳攀經驗；需已有先鋒經驗"),
    ("山野悠遊戶外探索", "中級攀岩－單繩距傳統攀登課", "trad_multipitch", "", "http://www.goforwild.com.tw/act.php?page=1", "", "課程列表頁所見；地點與先修條件需看單一課程頁"),
    # ---- rescue ----
    ("艾格探險 Adventure Taiwan", "攀岩自我救援", "rescue", "新北", "https://www.adventuretaiwan.com/product/rock-climbing-self-rescue/", "", "龍洞；兩天14小時；需完成艾格傳攀課程或具傳統攀登能力；頁面顯示目前售完"),
    ("ZA Adventure", "攀岩自我救援課程（含先鋒救援選修）", "rescue", "新北", "https://www.zaadventure.com/2017/12/rockrescue.html", "", "龍洞；需具運動先鋒與傳攀固定點架設能力；英文授課中文翻譯；頁面時程停在2021，是否開班需確認"),
    ("TOCC 臺灣戶外攀岩協會", "龍洞救援訓練 基礎課（EMS Training）", "rescue", "新北", "https://www.tocc-climbing.org/ld-ems-training", "上課證明（演練活動）", "針對龍洞岩場救援計畫的傷患評估、頸椎保護與搬運；屬救護應變，非繩索技術"),
    # ---- coach ----
    ("中華民國山岳協會", "運動攀登教練講習（C／B／A級）", "coach", "", "https://itsrcowebs.com/Files/archives/article/100015/c30784764e984a3288a4ca0fe4d60cad_043-114-%E6%95%99%E7%B7%B4-%E8%B3%87%E6%A0%BC%E6%AA%A2%E5%AE%9A%E5%8F%8A%E7%AE%A1%E7%90%86%E5%AF%A6%E6%96%BD%E8%A8%88%E7%95%AB-0313.pdf", "中華山協 C／B／A級運動攀登教練", "114年度實施計畫，經教育部體育署備查；C級至少24小時、B級32小時、A級40小時；需通過學術科測驗"),
    ("中華民國攀登協會", "休閒攀登教練講習", "coach", "新北", "https://pa.org.tw/CTCA/04class/index.html", "攀登協會休閒攀登教練", "新店瑠公攀岩基地；20歲以上、高中以上學歷、需熟悉先鋒攀登與先鋒撤退；2025梯次日期未定"),
]

assert len({(r[0], r[1]) for r in R}) == len(R), "duplicate rows"
STAGES = {"bouldering", "toprope", "lead", "outdoor_sport", "trad_multipitch", "rescue", "coach"}
assert all(r[2] in STAGES for r in R)

OUT.parent.mkdir(parents=True, exist_ok=True)
with OUT.open("w", newline="", encoding="utf-8") as f:
    w = csv.writer(f, quoting=csv.QUOTE_MINIMAL)
    w.writerow(COLS)
    w.writerows(R)
print(len(R), "rows ->", OUT)
