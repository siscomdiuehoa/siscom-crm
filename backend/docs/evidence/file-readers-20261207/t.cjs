// Kịch bản thử tạm: node t.cjs <phép thử> <tệp>
const fs = require('fs');
const [, , test, file] = process.argv;
const t0 = process.hrtime.bigint();
let peak = 0;
const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 5);
// Chặn và ghi lại mọi lời gọi mạng
const net = [];
for (const m of ['http', 'https']) {
  const mod = require(m);
  for (const fn of ['request', 'get']) mod[fn] = (...a) => { net.push(m + '.' + fn); throw new Error('NET_BLOCKED'); };
}
globalThis.fetch = async (u) => { net.push('fetch ' + String(u).slice(0, 80)); throw new Error('NET_BLOCKED'); };
const done = (o) => {
  clearInterval(iv); peak = Math.max(peak, process.memoryUsage().rss);
  console.log(JSON.stringify({ test, ms: Number((process.hrtime.bigint() - t0) / 1000000n), peakMB: Math.round(peak / 1048576), net, ...o }));
  process.exit(0);
};
const fail = (e) => done({ error: String(e && e.message || e).slice(0, 200) });
process.on('uncaughtException', fail); process.on('unhandledRejection', fail);
const buf = fs.readFileSync(file);

const tests = {
  async rxf() {
    const readAll = require('read-excel-file/node');
    const fn = readAll.default || readAll;
    const sheets = await fn(buf);
    done({ sheets: sheets.map((s) => ({ name: s.sheet, rows: s.data.length, cols: s.data[0] ? s.data[0].length : 0 })), sample: sheets[0].data.slice(0, 14), keys: Object.keys(sheets[0]) });
  },
  async sheetjs() {
    const X = require('xlsx');
    const wb = X.read(buf, { type: 'buffer', dense: true, sheetRows: 5001, cellFormula: true, cellStyles: true, bookVBA: false });
    const out = wb.SheetNames.map((n, i) => {
      const ws = wb.Sheets[n];
      const data = ws['!data'] || [];
      return { name: n, ref: ws['!ref'], fullref: ws['!fullref'], hidden: wb.Workbook && wb.Workbook.Sheets[i] ? wb.Workbook.Sheets[i].Hidden : null,
        merges: (ws['!merges'] || []).map((m) => X.utils.encode_range(m)), hiddenRows: (ws['!rows'] || []).map((r, k) => (r && r.hidden ? k + 1 : 0)).filter(Boolean), rows: data.length };
    });
    const ws = wb.Sheets[wb.SheetNames[0]]; const d = ws['!data'] || [];
    const cells = [];
    for (let r = 0; r < Math.min(d.length, 14); r++) for (let c = 0; c < (d[r] || []).length; c++) { const x = d[r][c]; if (x && x.v !== undefined) cells.push([X.utils.encode_cell({ r, c }), x.t, x.v, x.w, x.f, x.c ? 'cmt' : undefined].filter((v) => v !== undefined)); }
    done({ sheets: out, props: wb.Props && wb.Props.Title, cells: cells.slice(0, 45) });
  },
  async docx() { // yauzl + sax, có giới hạn
    const yauzl = require('yauzl'); const sax = require('sax');
    const LIM = { entries: 200, total: 30 << 20, one: 20 << 20, ratio: 200 };
    const zip = await new Promise((res, rej) => yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (e, z) => (e ? rej(e) : res(z))));
    if (zip.entryCount > LIM.entries) throw new Error('TOO_MANY_ENTRIES');
    const xml = await new Promise((res, rej) => {
      let total = 0; zip.readEntry();
      zip.on('entry', (en) => {
        total += en.uncompressedSize;
        if (en.uncompressedSize > LIM.one || total > LIM.total) return rej(new Error('TOO_LARGE_DECLARED'));
        if (en.compressedSize > 0 && en.uncompressedSize / en.compressedSize > LIM.ratio && en.uncompressedSize > 1 << 20) return rej(new Error('RATIO'));
        if (en.fileName !== 'word/document.xml') return zip.readEntry();
        zip.openReadStream(en, (e, rs) => { if (e) return rej(e); const ch = []; let n = 0; rs.on('data', (c) => { n += c.length; if (n > LIM.one) { rs.destroy(); rej(new Error('TOO_LARGE_ACTUAL')); } ch.push(c); }); rs.on('end', () => res(Buffer.concat(ch).toString('utf8'))); rs.on('error', rej); });
      });
      zip.on('end', () => rej(new Error('NO_DOCUMENT_XML'))); zip.on('error', rej);
    });
    const p = sax.parser(true, { xmlns: false });
    const blocks = []; let cur = null; let table = null; let row = null; let cell = null; let inT = false; let depth = 0;
    p.ondoctype = () => { throw new Error('DOCTYPE_REJECTED'); };
    p.onerror = (e) => { throw e; };
    p.onopentag = (n) => {
      if (++depth > 64) throw new Error('TOO_DEEP');
      if (n.name === 'w:tbl' && !table) { table = { type: 'table', rows: [] }; }
      else if (n.name === 'w:tr' && table) row = [];
      else if (n.name === 'w:tc' && row) cell = { text: '', span: 1 };
      else if (n.name === 'w:gridSpan' && cell) cell.span = Number(n.attributes['w:val']) || 1;
      else if (n.name === 'w:p') cur = '';
      else if (n.name === 'w:t') inT = true;
    };
    p.ontext = (t) => { if (inT && cur !== null) cur += t; };
    p.onclosetag = (n) => {
      depth--;
      if (n === 'w:t') inT = false;
      else if (n === 'w:p') { if (cell) cell.text += (cell.text ? '\n' : '') + cur; else if (cur) blocks.push({ type: 'p', text: cur }); cur = null; }
      else if (n === 'w:tc' && row) { row.push(cell); cell = null; }
      else if (n === 'w:tr' && table) { table.rows.push(row); row = null; }
      else if (n === 'w:tbl' && table) { blocks.push(table); table = null; }
    };
    p.write(xml).close();
    done({ blocks: blocks.map((b, i) => (b.type === 'p' ? [i, 'p', b.text.slice(0, 70)] : [i, 'table', b.rows.length + ' hàng', b.rows.slice(0, 3).map((r) => r.map((c) => c.text + (c.span > 1 ? ' [gộp ' + c.span + ']' : ''))), b.rows[b.rows.length - 1].map((c) => c.text + (c.span > 1 ? ' [gộp ' + c.span + ']' : ''))])) });
  },
  async zipscan() { // chỉ đọc mục lục nén bằng yauzl
    const yauzl = require('yauzl');
    const zip = await new Promise((res, rej) => yauzl.fromBuffer(buf, { lazyEntries: true }, (e, z) => (e ? rej(e) : res(z))));
    const ents = [];
    await new Promise((res, rej) => { zip.readEntry(); zip.on('entry', (en) => { ents.push([en.fileName, en.compressedSize, en.uncompressedSize]); zip.readEntry(); }); zip.on('end', res); zip.on('error', rej); });
    done({ entries: ents.length, biggest: ents.sort((a, b) => b[2] - a[2])[0] });
  },
  async mammoth() {
    const mammoth = require('mammoth');
    const r = await mammoth.convertToHtml({ buffer: buf });
    done({ htmlLen: r.value.length, html: r.value.slice(0, 600), messages: r.messages.slice(0, 3) });
  },
  async pdfjs() {
    const how = process.env.LOAD || 'import';
    const pdfjs = how === 'require' ? require('pdfjs-dist/legacy/build/pdf.mjs') : await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: true, verbosity: 0 }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i); const tc = await pg.getTextContent();
      const items = tc.items.filter((x) => x.str && x.str.trim());
      const chars = items.reduce((n, x) => n + x.str.length, 0);
      const lines = {}; for (const it of items) { const y = Math.round(it.transform[5]); (lines[y] = lines[y] || []).push([Math.round(it.transform[4]), it.str]); }
      pages.push({ page: i, items: items.length, chars, scan: chars < 20, lines: i === 1 ? Object.keys(lines).sort((a, b) => b - a).slice(0, 6).map((y) => lines[y].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(' | ')) : undefined });
    }
    const meta = await doc.getMetadata().catch(() => null);
    done({ how, numPages: doc.numPages, title: meta && meta.info && meta.info.Title, pages: pages.length > 4 ? pages.slice(0, 2).concat([{ more: pages.length - 2, allText: pages.every((p) => !p.scan) }]) : pages });
  },
  async unpdf() {
    const how = process.env.LOAD || 'import';
    const u = how === 'require' ? require('unpdf') : await import('unpdf');
    const pdf = await u.getDocumentProxy(new Uint8Array(buf));
    const r = await u.extractText(pdf, { mergePages: false });
    done({ how, totalPages: r.totalPages, pages: r.text.slice(0, 3).map((t) => ({ chars: t.length, head: t.slice(0, 160) })) });
  },
};
if (!tests[test]) fail('no test'); else tests[test]().catch(fail);
