#!/usr/bin/env python3
"""Section 1: 依關鍵字把既有影片分類到學習路徑 stage × topic。

輸入（唯讀）：
  apps/web/public/data/videos.json          9,648 部（只取 教學影片 / 訓練 / 裝備評測）
  apps/web/public/data/video-metadata.json  台灣岩場路線影片（crag-data 用），一律視為 outdoor_sport 候選
  scripts/manual_overrides.csv               人工覆寫（confidence=manual）
輸出：
  processed/videos-by-stage.csv
  processed/videos-coverage.json            stage × topic 計數（README 表格來源）

執行：python3 -I scripts/classify_videos.py <repo_root>
"""
import csv, json, re, sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[6]
DATA = ROOT / "apps/web/public/data"
OUT = Path(__file__).resolve().parents[1] / "processed"
TARGET_CATS = {"教學影片", "訓練", "裝備評測"}

STAGES = ["bouldering", "toprope", "lead", "outdoor_sport", "trad_multipitch"]
TOPICS = ["technique", "training", "injury_prevention", "safety", "gear", "mental",
          "nutrition", "outdoor_ethics", "competition"]

# (pattern, label)；英文用 \b 邊界，中日文直接比對
def W(*words):
    return [re.compile(r"(?<![a-z])" + w + r"(?![a-z])", re.I) if re.match(r"[a-z]", w, re.I)
            else re.compile(re.escape(w)) for w in words]

STAGE_KW = {
    # 優先序：越進階越具體 → 同時命中時取排在前面的
    "trad_multipitch": W("trad", "trad climbing", "multi-?pitch", "multipitch", "big ?wall", "cams?", "nuts",
                         "stoppers?", "crack climbing", "crack", "offwidth", "anchor building", "build(?:ing)? an anchor",
                         "gear placements?", "placing gear", "rope solo(?:ing)?", "aid climbing", "self.rescue", "prusiks?",
                         "escape the belay", "haul(?:ing)?", "haul bag", "alpine climbing", "alpinism", "傳攀", "傳統攀登", "多繩距", "多段", "裂隙", "岩楔", "機械塞"),
    "outdoor_sport": W("outdoor", "outdoors", "crag", "rappel(?:ling)?", "abseil(?:ing)?", "lower(?:ing)? off",
                       "clean(?:ing)? (?:the |an )?anchor", "cleaning (?:a |the )?route", "bolts?", "bolting", "rebolt(?:ing)?", "rock climbing trip",
                       "sport climbing outdoors", "first time outdoors", "redpoint(?:ing)?", "projecting", "on.?sight",
                       "戶外", "岩場", "垂降", "收繩", "耳片", "外岩"),
    "lead": W("lead", "lead climbing", "lead belay(?:ing)?", "clip(?:ping)?", "quickdraws?", "back.?clip(?:ping)?",
              "z.?clip(?:ping)?", "whippers?", "lead falls?", "falling", "fall practice", "soft catch", "dynamic belay",
              "先鋒", "掛快扣", "掛扣", "快扣", "墜落"),
    "toprope": W("top.?rope", "toprope", "belay(?:ing|er|s)?", "auto.?belay", "grigri", "atc", "figure.?(?:8|eight)",
                 "tie.?in", "tying in", "knots?", "harness", "rope climbing", "頂繩", "確保", "確保器", "八字結", "吊帶"),
    "bouldering": W("boulder(?:ing|s)?", "spray ?wall", "kilter", "moon ?board", "tension board", "crash ?pads?",
                    "spotting", "抱石", "攀石", "ボルダ"),
}
TOPIC_KW = {
    "injury_prevention": W("injur(?:y|ies|ed)", "pulley", "tendon", "rehab", "physio(?:therapy)?", "pain", "elbow",
                           "shoulder", "knee", "wrist", "finger health", "prehab", "warm(?:ing)?.?up", "antagonist",
                           "recovery", "skin care", "split tips?", "受傷", "滑輪", "復健", "熱身", "傷"),
    "safety": W("safety", "safe", "accidents?", "danger(?:ous)?", "mistakes?", "dont die", "don't die", "deadly",
                "rescue", "partner check", "ground.?fall", "rockfall", "helmets?", "near.?miss", "how not to",
                "break test", "安全", "意外", "事故", "救援"),
    "nutrition": W("nutrition", "diet", "eat(?:ing)?", "food", "protein", "supplements?", "weight", "hydration",
                   "caffeine", "營養", "飲食", "體重"),
    "mental": W("fear", "mental", "head ?game", "anxiety", "confidence", "mindset", "motivation", "psych",
                "afraid", "scared", "pressure", "心理", "恐懼"),
    "outdoor_ethics": W("leave no trace", "ethics", "etiquette", "access", "chipping", "chipped", "rebolt(?:ing)?",
                        "bolting", "clean.?up", "conservation", "environment", "倫理", "無痕", "淨山"),
    "competition": W("competitions?", "comps?", "world cup", "olympics?", "olympic games", "ifsc", "qualification",
                     "semi.?finals?", "finals?", "championships?", "nationals", "比賽", "世界盃", "競技", "大会", "ワールドカップ"),
    "training": W("training", "train", "hangboard(?:ing)?", "fingerboard(?:ing)?", "finger strength", "campus(?:ing)?",
                  "workouts?", "exercises?", "strength", "power endurance", "endurance", "pull.?ups?", "core",
                  "follow along", "mobility", "flexibility", "stretch(?:ing)?", "periodi[sz]ation", "lattice",
                  "max hangs?", "repeaters", "conditioning", "訓練", "指力", "肌力", "トレーニング"),
    "gear": W("gear", "review(?:ed|s)?", "tested", "test(?:ing)?", "shoes?", "harness(?:es)?", "ropes?", "carabiners?",
              "quickdraws?", "cams?", "chalk", "belay device", "grigri", "helmet", "packs?", "jackets?", "linescale",
              "slings?", "dyneema", "brake test", "unboxing", "resole", "裝備", "攀岩鞋", "岩鞋", "繩"),
    "technique": W("technique", "how to", "footwork", "flag(?:ging)?", "heel.?hook(?:ing)?", "toe.?hook(?:ing)?",
                   "drop.?knee", "beta", "movement", "drills?", "tips", "tutorial", "beginners?", "learn",
                   "fundamentals", "crimp(?:ing|s)?", "slopers?", "pinch(?:es)?", "dyno", "deadpoint", "smear(?:ing)?",
                   "jamming", "jams?", "body position", "read(?:ing)? (?:a |the )?route", "教學", "技巧", "新手", "入門", "動作"),
}
TOPIC_ORDER = ["injury_prevention", "safety", "nutrition", "mental", "outdoor_ethics", "competition",
               "training", "gear", "technique"]
# 分類標籤沒命中 topic 時的預設 topic
CAT_DEFAULT_TOPIC = {"教學影片": "technique", "訓練": "training", "裝備評測": "gear"}
# 描述只用這些強訊號補 stage（描述常有贊助與頻道雜訊）
STRONG_DESC = {
    "trad_multipitch": W("trad climbing", "multi-?pitch", "multipitch", "crack climbing", "傳攀", "多繩距"),
    "outdoor_sport": W("first time outdoors", "outdoor sport climbing", "rappel(?:ling)?", "戶外攀岩"),
    "lead": W("lead climbing", "lead belay(?:ing)?", "clipping", "先鋒"),
    "toprope": W("top.?rope", "toprope", "belay(?:ing)?", "頂繩", "確保"),
    "bouldering": W("bouldering", "抱石"),
}
# 不在學習路徑上的主題（高空繩 highline、冰攀、滑雪、健行、跑步、單車）
OFF_PATH = re.compile(r"highlin|slackline|slack ?snap|ice climb|ice ax|ski(?:ing|s)?\b|hiking|trail ?run|running|mountain bike|mtb|snowboard|paraglid|canyon|base jump|\bhike\b", re.I)
# 雜訊：EpicTV Climbing Daily 新聞集數被歸進 裝備評測/訓練，標題沒有實質教學字眼就剔除
NOISE = re.compile(r"Climbing Daily", re.I)
NOISE_KEEP = re.compile(r"how to|tips|tutorial|explained|guide|beginner|technique|training|injur|safety|test", re.I)

def lang(text):
    if re.search(r"[぀-ヿ]", text): return "ja"
    if re.search(r"[一-鿿]", text): return "zh"
    return "en"

def hits(patterns, text):
    out = []
    for p in patterns:
        m = p.search(text)
        if m: out.append(m.group(0).lower())
    return out

def classify(title, desc, category=None):
    text_t, text_all = title, f"{title} {desc or ''}"
    stage_hits = {s: hits(STAGE_KW[s], text_t) for s in STAGES}
    # 描述只拿來補 stage（標題沒命中時），避免描述裡的雜訊把整支影片拉走
    if not any(stage_hits.values()):
        stage_hits = {s: [f"desc:{h}" for h in hits(STRONG_DESC[s], desc or "")] for s in STAGES}
    topic_hits = {t: hits(TOPIC_KW[t], text_t) for t in TOPICS}
    if not any(topic_hits.values()):
        topic_hits = {t: hits(TOPIC_KW[t], text_all) for t in TOPICS}
    stage = next((s for s in ["trad_multipitch", "outdoor_sport", "lead", "toprope", "bouldering"] if stage_hits[s]), "")
    topic = next((t for t in TOPIC_ORDER if topic_hits[t]), "")
    if not topic and category:
        topic = CAT_DEFAULT_TOPIC.get(category, "")
    kw = [f"stage:{s}={'/'.join(sorted(set(v)))}" for s, v in stage_hits.items() if v]
    kw += [f"topic:{t}={'/'.join(sorted(set(v)))}" for t, v in topic_hits.items() if v]
    return stage or "general", topic, ";".join(kw)

def load_overrides():
    p = Path(__file__).with_name("manual_overrides.csv")
    if not p.exists(): return {}
    with p.open(encoding="utf-8") as f:
        return {r["video_id"]: r for r in csv.DictReader(f)}

def main():
    videos = json.loads((DATA / "videos.json").read_text(encoding="utf-8"))
    featured = {v["youtubeId"] for v in json.loads((DATA / "featured-videos.json").read_text(encoding="utf-8"))}
    meta = json.loads((DATA / "video-metadata.json").read_text(encoding="utf-8"))
    overrides = load_overrides()
    rows, dropped = [], Counter()
    for v in videos:
        if v.get("category") not in TARGET_CATS: continue
        title, desc = v.get("title", ""), v.get("description", "")
        if NOISE.search(title) and not NOISE_KEEP.search(title):
            dropped["climbing_daily_news"] += 1; continue
        if OFF_PATH.search(title):
            dropped["off_path_highline_ice_ski_etc"] += 1; continue
        stage, topic, kw = classify(title, desc, v["category"])
        rows.append(dict(video_id=v["youtubeId"], title=title, channel=v.get("channel", ""),
                         language=lang(title + " " + (desc or "")), duration=v.get("duration", ""),
                         stage=stage, topic=topic, confidence="keyword", match_keywords=kw,
                         source="videos.json", source_category=v["category"],
                         featured="y" if v["youtubeId"] in featured else ""))
    for vid, m in meta.items():
        if m.get("error") or not m.get("title"):
            dropped["metadata_error"] += 1; continue
        title = m["title"]
        stage, topic, kw = classify(title, "")
        # crag-data 用的台灣岩場路線影片：預設 outdoor_sport / technique（路線 beta）
        if stage in ("general", "toprope", "lead"):
            stage = "outdoor_sport"; kw = (kw + ";" if kw else "") + "rule:crag-route-video"
        if not topic or topic in ("gear",):
            topic = "technique"
        d = m.get("duration")
        dur = f"{d//60}:{d%60:02d}" if isinstance(d, int) else (d or "")
        rows.append(dict(video_id=vid, title=title, channel=m.get("channel", ""), language=lang(title) if lang(title) != "en" else "zh",
                         duration=dur, stage=stage, topic=topic, confidence="keyword", match_keywords=kw,
                         source="video-metadata.json", source_category="台灣岩場路線", featured=""))
    for r in rows:
        o = overrides.get(r["video_id"])
        if o:
            if o.get("drop") == "y":
                r["_drop"] = True; continue
            r["stage"] = o.get("stage") or r["stage"]
            r["topic"] = o.get("topic") or r["topic"]
            r["confidence"] = "manual"
            if o.get("note"): r["match_keywords"] += f";manual:{o['note']}"
    dropped["manual_drop"] = sum(1 for r in rows if r.get("_drop"))
    rows = [r for r in rows if not r.get("_drop")]
    cols = ["video_id", "title", "channel", "language", "duration", "stage", "topic", "confidence",
            "match_keywords", "source", "source_category", "featured"]
    OUT.mkdir(exist_ok=True)
    with (OUT / "videos-by-stage.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols); w.writeheader(); w.writerows(rows)
    cov = defaultdict(Counter); cov_zh = defaultdict(Counter); cov_inst = defaultdict(Counter)
    for r in rows:
        cov[r["stage"]][r["topic"]] += 1
        if r["source"] == "videos.json": cov_inst[r["stage"]][r["topic"]] += 1
        if r["language"] == "zh": cov_zh[r["stage"]][r["topic"]] += 1
    summary = dict(total=len(rows), dropped=dict(dropped),
                   by_stage=Counter(r["stage"] for r in rows), by_topic=Counter(r["topic"] for r in rows),
                   by_language=Counter(r["language"] for r in rows),
                   by_confidence=Counter(r["confidence"] for r in rows),
                   coverage={k: dict(v) for k, v in cov.items()},
                   coverage_zh={k: dict(v) for k, v in cov_zh.items()},
                   coverage_instructional={k: dict(v) for k, v in cov_inst.items()})
    (OUT / "videos-coverage.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: summary[k] for k in ("total", "dropped", "by_stage", "by_topic", "by_language", "by_confidence")}, ensure_ascii=False))

if __name__ == "__main__":
    main()
