"""P3 護具／貼布、按摩恢復工具「類別表」。手寫維護，只記類別與用途，不記價格。
品牌欄只放已有公開來源提到的品牌（來源：community/processed/parts/03b-gear_brands.csv 的岩友提及，
或 research/ 文件）；沒有來源的留空，不憑印象補。
用法：python3 -I scripts/build_gear_categories.py
"""
import csv
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "processed")
R = "2026-12-10"
C03B = "community/processed/parts/03b-gear_brands.csv"
F = ["category_zh", "category_en", "use_case", "brands_mentioned", "brand_source", "evidence_or_regulatory_note",
     "prd_module", "notes", "retrieved_date"]

PROTECTIVE = [
    ("白貼（非彈性運動貼布）", "rigid athletic / finger tape", "手指皮膚保護、裂隙攀登手背保護；也是 H-tape、環狀貼的材料",
     "Leukotape|Tension Climbing|Metolius|Flashed / Eurotape", C03B + "（tape，岩友提及 2–3 次）",
     "環狀貼不能預防受傷（Schweizer 2000、Warme & Brooks 2000，二手轉述，見 PRD M5）", "M5、M8", ""),
    ("H-tape 貼法", "H-taping (method, not a product)", "滑車受傷後回到攀爬的低負荷保護（須依醫療專業指示）",
     "", "", "Schöffl 2007（PMID 17585178）：n=8 肌腱與骨距離下降 16%；n=12 半指握力 +13%（PRD M5）", "M5、M4、M11",
     "這是貼法不是商品；圖解卡內容需 PT 審閱"),
    ("肌內效貼布（肌貼）", "kinesiology tape", "坊間常用於肌肉、關節支撐",
     "", "", "Parreira 2014 系統性回顧：證據不支持臨床使用；不作為滑車傷害主要處置（PRD M5）。食藥署「不具療效之舒緩貼布」不以醫材列管，但不得宣稱療效（research-regulation）",
     "M5", "UI 不寫療效字眼"),
    ("裂隙手套", "crack gloves", "傳統攀登塞手、塞拳時保護手背", "", "",
     "", "M8", "BD 台灣官網商品分類有「確保手套、裂隙手套」（raw/gear-shops/bd_city）"),
    ("確保手套", "belay gloves", "長時間確保、垂降時保護手掌", "", "", "", "M8", "同上"),
    ("膝蓋護墊（膝勾用）", "kneebar pads", "膝勾休息時增加摩擦、保護膝蓋（抱石／運動攀）", "", "", "", "M8",
     "品牌未查，推測主要為進口品"),
    ("護腕、護膝等一般運動護具", "wrist / knee supports", "一般運動支撐", "", "",
     "依食藥署分類，部分護具可能屬醫療器材（如醫用護具），販售與宣稱需留意；平台只列類別", "M8",
     "是否屬醫材須逐品確認（推測）"),
    ("滑車保護指環", "pulley protection splint", "滑車受傷保守治療的一部分（由醫師／PT 處置）", "", "",
     "Schneeberger & Schweizer 2016（47 例，二手引用，research-best-practices）", "M4、M11",
     "屬醫療處置範疇，不放在裝備購物推薦"),
    ("頭盔", "helmet", "戶外攀登、確保時防落石", "Black Diamond|Petzl|Mammut", C03B + "（helmet）", "",
     "M8", "汰換依原廠規則，見 gear_retirement_rules.csv"),
    ("抱石墊", "crash pad", "戶外抱石落地保護", "Metolius|Organic Climbing|Mad Rock|Moon / Kinetik / Asana",
     C03B + "（crash_pad）", "", "M8", ""),
    ("岩粉、粉袋", "chalk / chalk bag", "止滑", "Friction Labs|Metolius|Tokyo Powder|Trango|8BPlus|Arc'teryx",
     C03B + "（chalk）", "", "M8", ""),
]

RECOVERY = [
    ("按摩球", "massage ball", "自我放鬆前臂、肩背", "", C03B + "（recovery_tools：Foam roller／按摩球，3 次）",
     "", "M3、M4 恢復", ""),
    ("滾筒（泡棉滾筒）", "foam roller", "自我放鬆大肌群", "", C03B + "（同上）",
     "食藥署「經本署認定不以醫療器材列管產品列表」#47 滾輪按摩器（research-regulation）；不得宣稱醫療效能", "M3", ""),
    ("夾式前臂滾輪", "forearm roller (clamp type)", "前臂緊繃放鬆", "Armaid", C03B + "（recovery_tools，4 次）",
     "", "M3", "岩友提到用於內上髁炎恢復輔助；平台不可寫成療效"),
    ("按摩槍", "massage gun / percussion device", "前臂痠痛放鬆", "Theragun|Booster", C03B + "（recovery_tools，6 次）",
     "是否屬醫療器材依產品宣稱而定（推測，未查證）", "M3", ""),
    ("指力計／測力計", "force gauge (e.g. for no-hang)", "精準控制手指負荷、記錄數據；PRD 提到可用於滑車復健後的漸進負荷", "Tindeq",
     C03B + "（finger_training：Tindeq Progressor，13 次）", "PRD M3 指力測試、藍牙力量計列為後續選項", "M3、M11", ""),
    ("指力板（降載用）", "hangboard", "訓練工具；復健階段只在專業指示下使用", "Beastmaker|Tension Climbing|Metolius",
     C03B + "（finger_training）", "青少年骺板未閉合不建議 campus board（research notes）", "M3", "主要是訓練工具，非恢復工具"),
    ("伸指肌訓練帶", "finger extensor bands", "拮抗肌訓練", "", "", "", "M3", "品牌未查"),
    ("握力球、復健黏土", "grip putty / ball", "低負荷手指活動", "", "", "", "M3、M11", "品牌未查"),
    ("米桶訓練", "rice bucket (DIY)", "前臂與手指低負荷耐力、拮抗肌", "", "", "", "M3", "自製，不需購買"),
]

for name, rows in (("protective_gear_categories.csv", PROTECTIVE), ("recovery_tool_categories.csv", RECOVERY)):
    with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(F)
        for r in rows:
            w.writerow(list(r) + [R])
    print(name, len(rows))
