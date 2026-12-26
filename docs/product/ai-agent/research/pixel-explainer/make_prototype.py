#!/usr/bin/env python3
"""Pixel-style mechanism explainer prototype for nobodyclimb.
Low-res canvas 270x480, nearest-neighbor upscale x4 -> 1080x1920.
Abstract mechanism diagrams only; no animated human figure.
"""
import math, os, wave, struct
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.dirname(os.path.abspath(__file__))
FRAMES = os.path.join(OUT, "frames")
os.makedirs(FRAMES, exist_ok=True)
W, H, SCALE, FPS = 270, 480, 4, 12

# palette: warm sand / slate / coral / teal (distinct from reference)
BG=(24,28,38); PANEL=(38,44,58); SAND=(232,213,183); CORAL=(255,107,94)
TEAL=(64,196,178); YEL=(255,201,92); WHITE=(245,242,235); GREY=(150,158,175)
RED=(230,57,70); GREEN=(110,205,120)

FONT="/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
def font(sz): return ImageFont.truetype(FONT, sz)

def base():
    im=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(im)
    # pixel grid dots
    for x in range(0,W,18):
        for y in range(0,H,18):
            d.point((x,y),fill=(32,38,50))
    return im,d

def wrap(d,text,f,maxw):
    lines=[]; cur=""
    for ch in text:
        if d.textlength(cur+ch,font=f)>maxw and cur:
            lines.append(cur); cur=ch
        else: cur+=ch
    if cur: lines.append(cur)
    return lines

def subtitle(im,text):
    d=ImageDraw.Draw(im)
    # upscale first, subtitle crisp at full res
    big=im.resize((W*SCALE,H*SCALE),Image.NEAREST)
    bd=ImageDraw.Draw(big)
    f=font(52)
    lines=wrap(bd,text,f,940)
    bh=len(lines)*68+44
    bd.rectangle([0,1920-bh-70,1080,1920-70],fill=(10,12,18))
    y=1920-bh-70+22
    for ln in lines:
        w=bd.textlength(ln,font=f)
        bd.text(((1080-w)/2,y),ln,font=f,fill=WHITE)
        y+=68
    return big

def title(d,text,y=26,color=SAND,size=19):
    f=font(size)
    for i,ln in enumerate(wrap(d,text,f,240)):
        w=d.textlength(ln,font=f)
        d.text(((W-w)/2,y+i*(size+6)),ln,font=f,fill=color)

def arrow(d,x1,y1,x2,y2,color,width=5):
    d.line([x1,y1,x2,y2],fill=color,width=width)
    ang=math.atan2(y2-y1,x2-x1)
    for da in (2.6,-2.6):
        d.line([x2,y2,x2+14*math.cos(ang+da),y2+14*math.sin(ang+da)],fill=color,width=width)

def gauge(d,x,y,w,label,frac,color):
    d.text((x,y-16),label,font=font(12),fill=WHITE)
    d.rectangle([x,y,x+w,y+14],outline=GREY,width=2)
    d.rectangle([x+2,y+2,x+2+(w-4)*min(frac,1),y+12],fill=color)

scenes=[
 # (duration_s, subtitle, draw_fn_name)
 (5,"攀岩當下沒事，隔天肩膀後側、手肘內側卻開始痛？","hook"),
 (5,"攀岩幾乎全是「拉」：拉的肌群越來越強，推和外旋被留在後面。","pull"),
 (6,"手肘內側，是屈腕和旋前肌群共同的附著點。每次抓握，都在拉同一個錨點。","elbow"),
 (5,"肩膀後側靠外旋肌群穩定。攀岩者外旋相對內旋偏弱，研究量到 0.79 比 1.03。","shoulder"),
 (6,"肌腱修復比肌肉慢。疼痛常隔天達高峰，一週爬兩次，負荷就一層層疊上去。","load"),
 (6,"這是機制示意，不是診斷。麻、無力、夜痛或受傷後腫脹，請就醫評估。","end"),
]

def draw_hook(d,t):
    title(d,"為什麼隔天才痛？",30,YEL,24)
    # climbing wall abstract: panels + holds
    d.rectangle([35,110,235,330],fill=PANEL,outline=GREY,width=3)
    holds=[(70,150,CORAL),(130,135,TEAL),(195,160,YEL),(95,210,TEAL),(170,225,CORAL),(70,285,YEL),(150,300,TEAL),(210,285,CORAL)]
    for i,(x,y,c) in enumerate(holds):
        r=11+((i*3)%5)
        d.ellipse([x-r,y-r,x+r,y+r],fill=c)
        d.ellipse([x-3,y-3,x+3,y+3],fill=BG)
    # route line
    pts=[(70,285),(95,210),(130,135),(195,160)]
    for a,b in zip(pts,pts[1:]): d.line([a,b],fill=WHITE,width=2)
    # pain markers pulsing (abstract stars, not a body)
    p=0.5+0.5*math.sin(t*6)
    for (x,y) in [(52,360),(218,360)]:
        r=8+6*p
        for ang in range(0,360,45):
            d.line([x,y,x+r*math.cos(math.radians(ang)),y+r*math.sin(math.radians(ang))],fill=RED,width=3)
    d.text((38,378),"肩後",font=font(13),fill=WHITE)
    d.text((205,378),"肘內側",font=font(13),fill=WHITE)

def draw_pull(d,t):
    title(d,"拉，遠多於推",30,YEL,22)
    # big pull arrow vs small push arrow (seesaw)
    d.polygon([(135,300),(105,345),(165,345)],fill=GREY)
    tilt=math.sin(min(t,1)*1.57)*10
    d.line([45,300-tilt,225,300+tilt],fill=SAND,width=6)
    arrow(d,75,250,75,180,CORAL,7)
    d.text((52,150),"拉",font=font(20),fill=CORAL)
    arrow(d,195,250,195,225,TEAL,4)
    d.text((172,150),"推／外旋",font=font(13),fill=TEAL)
    gauge(d,45,375,180,"拉的肌群",0.55+0.4*min(t,1),CORAL)
    gauge(d,45,415,180,"拮抗肌群",0.35,TEAL)

def draw_elbow(d,t):
    title(d,"同一個錨點，被反覆拉",30,YEL,20)
    # abstract joint: two bone bars + tendon bands converging to anchor
    d.rectangle([60,120,95,300],fill=SAND)          # upper arm bone (abstract)
    d.rectangle([95,285,220,318],fill=SAND)         # forearm bone
    d.ellipse([72,272,112,312],fill=YEL,outline=BG,width=2)  # joint
    anchor=(92,292)
    for i,dy in enumerate(range(-70,71,20)):
        end=(215,300+dy//3)
        d.line([anchor,end],fill=CORAL if i%2 else TEAL,width=4)
    r=7+4*(0.5+0.5*math.sin(t*7))
    d.ellipse([anchor[0]-r,anchor[1]-r,anchor[0]+r,anchor[1]+r],fill=RED)
    d.text((40,330),"屈腕＋旋前肌群",font=font(13),fill=WHITE)
    d.text((40,352),"→ 肘內側附著點",font=font(13),fill=CORAL)
    gauge(d,45,395,180,"每次抓握的拉力",0.3+0.65*min(t,1),RED)

def draw_shoulder(d,t):
    title(d,"外旋，跟不上內旋",30,YEL,20)
    # abstract ball-and-socket + rotation arrows
    cx,cy=135,235
    d.ellipse([cx-55,cy-55,cx+55,cy+55],outline=SAND,width=5)
    d.ellipse([cx-18,cy-18,cx+18,cy+18],fill=YEL)
    # strong inward arrow (big arc) vs weak outward
    d.arc([cx-85,cy-85,cx+85,cy+85],start=200,end=340,fill=CORAL,width=7)
    arrow(d,cx+80,cy-30,cx+88,cy+8,CORAL,7)
    d.text((30,120),"內旋（拉）",font=font(14),fill=CORAL)
    d.arc([cx-85,cy-85,cx+85,cy+85],start=20,end=90,fill=TEAL,width=4)
    d.text((175,330),"外旋",font=font(14),fill=TEAL)
    gauge(d,45,385,180,"外旋 : 內旋 = 0.79",0.79,TEAL)
    gauge(d,45,425,180,"非攀岩者 = 1.03",1.0,GREEN)

def draw_load(d,t):
    title(d,"修復，追不上疊加",30,YEL,20)
    # week calendar blocks, load stacking
    days=["一","二","三","四","五","六","日"]
    for i,day in enumerate(days):
        x=22+i*33
        climb = i in (1,4)
        d.rectangle([x,130,x+28,168],fill=CORAL if climb else PANEL,outline=GREY,width=2)
        d.text((x+7,140),day,font=font(13),fill=WHITE)
        if climb: d.text((x+2,172),"攀岩",font=font(10),fill=CORAL)
    # stacked load bars rising
    n=int(min(t,1)*6)+1
    for i in range(n):
        y=360-i*26
        d.rectangle([70,y-20,200,y],fill=RED if i>=4 else YEL if i>=2 else TEAL)
    d.text((62,372),"未修復完的負荷",font=font(13),fill=WHITE)
    # pain curve peaking next day
    pts=[]
    for i in range(41):
        x=35+i*5; y=455-38*math.exp(-((i-16)/8)**2)
        pts.append((x,y))
    d.line(pts,fill=RED,width=3)
    d.text((88,408),"疼痛隔天達高峰",font=font(12),fill=RED)

def draw_end(d,t):
    title(d,"先降負荷，再談訓練",30,YEL,20)
    items=["疼痛 ≤3/10：保守共識，非 RCT 門檻",
           "等長止痛：未被複製，別當可靠止痛",
           "肘內側離心訓練：證據仍薄弱",
           "紅旗：麻／無力／夜痛／腫脹 → 就醫"]
    y=120
    for it in items:
        d.rectangle([25,y,245,y+52],fill=PANEL,outline=GREY,width=2)
        f=font(13)
        for j,ln in enumerate(wrap(d,it,f,205)):
            d.text((35,y+8+j*20),ln,font=f,fill=WHITE)
        y+=66
    d.text((25,400),"一般教育內容，不是診斷或個人處方。",font=font(12),fill=YEL)
    d.text((25,422),"圖形為模式化示意，非實測影像。",font=font(12),fill=GREY)
    d.text((25,444),"nobodyclimb 機制解說試作",font=font(12),fill=TEAL)

DRAW={"hook":draw_hook,"pull":draw_pull,"elbow":draw_elbow,
      "shoulder":draw_shoulder,"load":draw_load,"end":draw_end}

frame_no=0
keyframes={}
for si,(dur,sub,name) in enumerate(scenes):
    n=int(dur*FPS)
    for i in range(n):
        t=i/max(n-1,1)
        im,d=base()
        DRAW[name](d,t)
        big=subtitle(im,sub)
        path=os.path.join(FRAMES,f"f{frame_no:04d}.png")
        big.save(path)
        if i==n//2: keyframes[name]=path
        frame_no+=1
print("frames",frame_no,"duration",frame_no/FPS)
for k in ("hook","elbow","load"):
    Image.open(keyframes[k]).save(os.path.join(OUT,f"keyframe-{k}.png"))
print("keyframes saved")

# chiptune: gentle square-wave arpeggio, low volume
sr=44100; dur=frame_no/FPS
notes=[262,330,392,523,392,330,294,370,440,587,440,370]
with wave.open(os.path.join(OUT,"music.wav"),"wb") as wf:
    wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr)
    buf=bytearray()
    step=0.42
    for i in range(int(sr*dur)):
        tt=i/sr
        f=notes[int(tt/step)%len(notes)]
        ph=(tt*f)%1.0
        v=0.06 if ph<0.5 else -0.06
        env=min(1,tt/1.5)*min(1,max(0,(dur-tt)/1.5))
        buf+=struct.pack("<h",int(32767*v*env))
    wf.writeframes(bytes(buf))
print("music written")
