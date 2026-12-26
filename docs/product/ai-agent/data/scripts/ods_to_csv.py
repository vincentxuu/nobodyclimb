"""把 ODS（OpenDocument 試算表）轉成 CSV，只用標準函式庫。

用法：python3 -I ods_to_csv.py <input.ods> <output_dir>
每個工作表輸出一個 <sheet>.csv（UTF-8）。
"""
import csv
import os
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
    "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
}
T = "{%s}" % NS["table"]
X = "{%s}" % NS["text"]


def cell_text(cell):
    parts = []
    for p in cell.iter(X + "p"):
        parts.append("".join(p.itertext()))
    return "\n".join(parts)


def main(src, outdir):
    os.makedirs(outdir, exist_ok=True)
    with zipfile.ZipFile(src) as z, z.open("content.xml") as fh:
        writer = None
        out = None
        for event, el in ET.iterparse(fh, events=("start", "end")):
            if event == "start" and el.tag == T + "table":
                name = el.get(T + "name") or "sheet"
                safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in name)
                out = open(os.path.join(outdir, safe + ".csv"), "w", encoding="utf-8", newline="")
                writer = csv.writer(out)
            elif event == "end" and el.tag == T + "table-row":
                row = []
                for cell in el:
                    if cell.tag not in (T + "table-cell", T + "covered-table-cell"):
                        continue
                    rep = int(cell.get(T + "number-columns-repeated", "1"))
                    txt = cell_text(cell)
                    if rep > 50 and txt == "":
                        rep = 1  # 尾端大量空白欄
                    row.extend([txt] * rep)
                while row and row[-1] == "":
                    row.pop()
                if row:
                    writer.writerow(row)
                el.clear()
            elif event == "end" and el.tag == T + "table":
                out.close()
                el.clear()


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
