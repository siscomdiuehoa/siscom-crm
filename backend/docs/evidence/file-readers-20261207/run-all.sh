#!/usr/bin/env bash
# Chay lai toan bo phep do. Dung trong thu muc da "npm ci --ignore-scripts"; tep mau o ../samples (sinh bang gen-samples va gen-samples-r2).
# bash run-all.sh > results.txt 2>&1
S=../samples; N="node --max-old-space-size=512"
one() { # one <kich ban> <phep thu...>: in 1 dong JSON da rut gon, hoac ma thoat neu tien trinh sap
  local out rc; out=$("$@" 2>/dev/null); rc=$?
  local line; line=$(printf '%s\n' "$out" | node trim.cjs)
  if [ -n "$line" ]; then echo "$line"; else echo "{\"cmd\":\"${*: -2}\",\"exit\":$rc,\"note\":\"tien trinh ket thuc khong co ket qua\"}"; fi
}
echo "## MOI TRUONG"; echo "node $(node -v) | npm $(npm -v) | $(uname -s) | $(python --version 2>&1)"
python -c "import openpyxl,docx,reportlab,PIL;print('openpyxl',openpyxl.__version__,'| python-docx',docx.__version__ if hasattr(docx,'__version__') else '?','| reportlab',reportlab.Version,'| Pillow',PIL.__version__)"
npm ls 2>/dev/null | tail -n +2 | sed "s/^[^a-z@]*//" | grep . | tr "
" ";"; echo; echo "tong so goi (ca goi keo theo): $(npm ls --all --parseable 2>/dev/null | tail -n +2 | wc -l)"
echo "## TEP MAU (byte)"; for f in $S/*; do echo "$(wc -c < "$f") $(basename "$f")"; done
echo "## EXCEL HOP LE"
for f in 01-excel-gon 02-excel-o-gop 03-excel-lon-5000x20 16-excel-dinh-dang-so; do echo "# $f"; one $N t2.cjs $S/$f.xlsx; one $N t.cjs sheetjs $S/$f.xlsx; one $N t.cjs rxf $S/$f.xlsx; done
echo "## CHU HIEN THI (t3 = yauzl+sax); so voi cot thu tu cua moi o trong dong sheetjs ben duoi"; $N t3.cjs $S/16-excel-dinh-dang-so.xlsx; $N t.cjs sheetjs $S/16-excel-dinh-dang-so.xlsx | grep "^{" | node -e "let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>console.log(JSON.stringify({test:\"sheetjs-w\",cells:JSON.parse(s).cells.filter(c=>c[0][0]===\"B\")})))"
echo "## WORD"; for f in 04-word-co-bang 14-word-doctype-entity 15-word-xxe; do echo "# $f"; one $N t.cjs docx $S/$f.docx; one $N t.cjs mammoth $S/$f.docx; done
echo "## PDF"; for f in 05-pdf-van-ban 06-pdf-quet 07-pdf-lan 08-pdf-60-trang 11-van-ban-doi-duoi; do echo "# $f"; one $N t.cjs unpdf $S/$f.pdf; one $N t.cjs pdfjs $S/$f.pdf; done
echo "## NAP ESM BANG require()"; LOAD=require one $N t.cjs unpdf $S/05-pdf-van-ban.pdf; LOAD=require one $N t.cjs pdfjs $S/05-pdf-van-ban.pdf
echo "## TEP XAU (doc truc tiep, khong cach ly)"
for f in 09-hong 10-gia-dinh-dang 12-bom-nen 13-khai-kich-thuoc-khong-lo; do echo "# $f"; one $N t2.cjs $S/$f.xlsx; one $N t.cjs sheetjs $S/$f.xlsx; one $N t.cjs rxf $S/$f.xlsx; done
echo "# 12-bom-nen: chi doc muc luc"; one $N t.cjs zipscan $S/12-bom-nen.xlsx
echo "## PDF GAY QUA TAI (doc truc tiep, khong cach ly)"
for f in 17-pdf-luong-nen-1gb-khoang-trang 18-pdf-200mb-lenh-ve-chu; do echo "# $f"; one timeout 150 $N t.cjs unpdf $S/$f.pdf; one timeout 150 $N t.cjs pdfjs $S/$f.pdf; done
echo "## LUONG PHU, KHONG TIEN TRINH CON (wk.cjs)"; node wk.cjs --loop; node wk.cjs --heap; node wk.cjs sheetjs $S/12-bom-nen.xlsx
echo "## CACH LY BANG TIEN TRINH CON, TRAN RSS 300 MB, HAN 20 s (iso.cjs)"
node iso.cjs sheetjs $S/12-bom-nen.xlsx; node iso.cjs rxf $S/12-bom-nen.xlsx; node iso.cjs rxf $S/13-khai-kich-thuoc-khong-lo.xlsx
node iso.cjs unpdf $S/17-pdf-luong-nen-1gb-khoang-trang.pdf; node iso.cjs unpdf $S/18-pdf-200mb-lenh-ve-chu.pdf
node iso.cjs sheetjs $S/02-excel-o-gop.xlsx; node iso.cjs unpdf $S/08-pdf-60-trang.pdf; node iso.cjs docx $S/04-word-co-bang.docx
