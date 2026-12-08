# Sinh them tep mau cho vong R2: dinh dang so cua o Excel va PDF co y gay qua tai. python gen2.py <thu muc>
import sys, os, zlib, datetime
out = sys.argv[1]; J = lambda n: os.path.join(out, n)
from openpyxl import Workbook
wb = Workbook(); ws = wb.active; ws.title = "Dinh dang so"
rows = [("So thap phan co nhom", 1234.5, "#,##0.00"), ("Phan tram", 0.125, "0.00%"), ("Mac dinh", 85.5, "General"),
        ("So nguyen co nhom", 1000, "#,##0"), ("Ngay", datetime.date(2026, 12, 7), "dd/mm/yyyy"),
        ("Co chu trong dinh dang", 12, '0" bộ"'), ("Ba chu so thap phan", 1234567.891, "#,##0.000"),
        ("So nguyen", 24000, "0"), ("Chu", "Ø9,52 × 0,71 mm", "General"), ("Am trong ngoac", -1500, "#,##0;(#,##0)")]
ws.append(["Mo ta", "Gia tri", "Dinh dang"])
for d, v, f in rows:
    ws.append([d, v, f]); ws.cell(row=ws.max_row, column=2).number_format = f
wb.save(J("16-excel-dinh-dang-so.xlsx"))

def pdf(path, chunks):
    # PDF 1 trang, luong noi dung nen FlateDecode; chunks la bo sinh byte chua nen
    co = zlib.compressobj(9); comp = []; raw = 0
    for c in chunks: raw += len(c); comp.append(co.compress(c))
    comp.append(co.flush()); data = b"".join(comp)
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(data) + data + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    with open(path, "wb") as f:
        f.write(b"%PDF-1.4\n"); offs = []
        for i, o in enumerate(objs, 1):
            offs.append(f.tell()); f.write(b"%d 0 obj\n" % i + o + b"\nendobj\n")
        x = f.tell(); f.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1))
        for o in offs: f.write(b"%010d 00000 n \n" % o)
        f.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x))
    return raw

MB = 1 << 20
r1 = pdf(J("17-pdf-luong-nen-1gb-khoang-trang.pdf"), (b" " * MB for _ in range(1024)))
op = b"BT /F1 12 Tf 72 700 Td (A) Tj ET\n"; blk = op * (MB // len(op))
r2 = pdf(J("18-pdf-200mb-lenh-ve-chu.pdf"), (blk for _ in range(200)))
for n in ("16-excel-dinh-dang-so.xlsx", "17-pdf-luong-nen-1gb-khoang-trang.pdf", "18-pdf-200mb-lenh-ve-chu.pdf"): print(n, os.path.getsize(J(n)))
print("raw", r1, r2)
