"""Render the original Shengdan mark and README cover. Requires Pillow and CJK fonts."""
from pathlib import Path
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1] / "docs"
INK = "#153e35"
ACID = "#d6ef83"
PAPER = "#fffdf6"
MUTED = "#53665c"

def mark(size):
    im = Image.new("RGB", (512, 512), INK)
    d = ImageDraw.Draw(im)
    # The four voice bars meet the downstroke of a check.
    for x, top, bottom in [(91, 226, 286), (137, 174, 339), (184, 132, 369), (231, 176, 300)]:
        d.rounded_rectangle((x, top, x + 24, bottom), radius=12, fill=ACID)
    points = [(252, 277), (304, 328), (410, 185)]
    d.line(points, fill=ACID, width=27, joint="curve")
    for x, y in points:
        d.ellipse((x-13,y-13,x+13,y+13), fill=ACID)
    return im.resize((size, size), Image.Resampling.LANCZOS)

def font(size, bold=False, latin=False):
    fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    override = os.environ.get("SHENGDAN_BRAND_FONT")
    candidates = ([fonts / "bahnschrift.ttf"] if latin else []) + [
        override or fonts / ("msyhbd.ttc" if bold else "msyh.ttc"),
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc" if bold else "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"]
    for path in candidates:
        if Path(path).is_file(): return ImageFont.truetype(str(path), size)
    raise RuntimeError("Set SHENGDAN_BRAND_FONT to a CJK font file.")

def cover():
    im = Image.new("RGB", (1440, 488), INK)
    d = ImageDraw.Draw(im)
    def write(x,y,s,n,color=PAPER,**kwargs): d.text((x,y),s,font=font(n,**kwargs),fill=color,anchor="lt")
    im.paste(mark(84), (58,37))
    write(146,68,"SHENGDAN",27,ACID,latin=True)
    write(69,155,"声单",111,bold=True)
    write(74,314,"把通知和口述，变成待办。",35)
    d.line((76,404,609,404),fill="#577568",width=2)
    write(75,425,"MICROSOFT TO DO   /   MCP",20,"#c1d1c4",latin=True)
    # A paper capture slip with a subtly staggered backing sheet.
    d.rounded_rectangle((827,61,1357,427),radius=14,fill="#557467")
    d.rounded_rectangle((801,40,1333,406),radius=13,fill=PAPER)
    for x in range(803,1331,20): d.polygon([(x,402),(x+10,413),(x+20,402)],fill=PAPER)
    write(840,71,"待办清单",38,INK,bold=True)
    write(1215,83,"02",25,MUTED,latin=True)
    for x in range(839,1296,16): d.line((x,139,min(x+8,1296),139),fill="#a6b6a6",width=2)
    for y,label,meta in [(177,"给王老师发报名表","周一 17:00 截止"),(283,"问导师能否借会议室","明早 09:00 提醒")]:
        d.rounded_rectangle((841,y,871,y+30),radius=5,outline=INK,width=3)
        write(893,y-3,label,30,INK,bold=True)
        write(894,y+45,meta,22,MUTED)
    return im

if __name__ == "__main__":
    for size in (192,512): mark(size).save(ROOT / f"icon-{size}.png",optimize=True)
    mark(128).save(ROOT / "favicon.ico",sizes=[(16,16),(32,32),(48,48),(64,64),(128,128)])
    cover().save(ROOT / "banner.png",optimize=True)
