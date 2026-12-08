// Thu chu hien thi cua o Excel chi bang yauzl + sax: doc xl/styles.xml, anh xa o -> ma dinh dang -> chu hien thi.
// node t3.cjs <tep.xlsx>    (so sanh voi cot "w" cua SheetJS bang: node t.cjs sheetjs <tep>)
const fs = require('fs'); const yauzl = require('yauzl'); const sax = require('sax');
const BUILTIN = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'm/d/yyyy', 22: 'm/d/yyyy h:mm', 49: '@' };
const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function display(v, code) { // tra { text, how } ; text = null khi dinh dang ngoai tap ho tro
  if (typeof v !== 'number') return { text: String(v), how: 'chu' };
  if (!code || code === 'General') return { text: String(v), how: 'General' };
  const pos = code.split(';')[0];
  let m = /^(#,##)?0(\.(0+))?(%)?$/.exec(pos);
  if (m && (code === pos || v >= 0)) { const pct = !!m[4]; const n = pct ? v * 100 : v; let s = n.toFixed(m[3] ? m[3].length : 0); if (m[1]) { const [i, d] = s.split('.'); s = group(i) + (d ? '.' + d : ''); } return { text: s + (pct ? '%' : ''), how: 'so' }; }
  if (/^[dmyhs\/\-: ]+$/i.test(pos) && /[dy]/i.test(pos)) { const d = new Date(Math.round((v - 25569) * 86400000)); return { text: d.toISOString().slice(0, 10), how: 'ngay (viet theo ISO, khong theo vung mien)' }; }
  return { text: null, how: 'DINH_DANG_NGOAI_TAP_HO_TRO' };
}
const read = (zip, entries, name, h) => new Promise((res, rej) => { const en = entries[name]; if (!en) return res();
  zip.openReadStream(en, (e, rs) => { if (e) return rej(e); const s = sax.createStream(true);
    s.on('doctype', () => { rs.destroy(); rej(new Error('DOCTYPE_REJECTED')); }); s.on('opentag', (t) => h.open && h.open(t)); s.on('text', (t) => h.text && h.text(t)); s.on('closetag', (t) => h.close && h.close(t)); s.on('error', rej); s.on('end', res); rs.pipe(s); }); });
(async () => {
  const buf = fs.readFileSync(process.argv[2]);
  const zip = await new Promise((res, rej) => yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true }, (e, z) => (e ? rej(e) : res(z))));
  const entries = {}; await new Promise((res, rej) => { zip.readEntry(); zip.on('entry', (en) => { entries[en.fileName] = en; zip.readEntry(); }); zip.on('end', res); zip.on('error', rej); });
  const custom = {}; const xfs = []; let inXfs = false;
  await read(zip, entries, 'xl/styles.xml', { open: (t) => { if (t.name === 'numFmt') custom[t.attributes.numFmtId] = t.attributes.formatCode; else if (t.name === 'cellXfs') inXfs = true; else if (t.name === 'xf' && inXfs) xfs.push(Number(t.attributes.numFmtId || 0)); }, close: (n) => { if (n === 'cellXfs') inXfs = false; } });
  const sst = []; let cur = null; let inT = false;
  await read(zip, entries, 'xl/sharedStrings.xml', { open: (t) => { if (t.name === 'si') cur = ''; else if (t.name === 't') inT = true; }, text: (x) => { if (inT && cur !== null) cur += x; }, close: (n) => { if (n === 't') inT = false; else if (n === 'si') { sst.push(cur); cur = null; } } });
  const out = []; let c = null; let inV = false;
  await read(zip, entries, 'xl/worksheets/sheet1.xml', { open: (t) => { if (t.name === 'c') c = { ref: t.attributes.r, t: t.attributes.t || 'n', s: Number(t.attributes.s || 0), v: '' }; else if (t.name === 'v' || t.name === 't') inV = !!c; }, text: (x) => { if (inV && c) c.v += x; },
    close: (n) => { if (n === 'v' || n === 't') inV = false; else if (n === 'c' && c) { if (c.v !== '' && /^B/.test(c.ref)) { const val = c.t === 's' ? sst[Number(c.v)] : c.t === 'n' ? Number(c.v) : c.v; const id = xfs[c.s] || 0; const code = custom[id] || BUILTIN[id] || ('id ' + id); out.push([c.ref, val, code, display(val, custom[id] || BUILTIN[id])]); } c = null; } } });
  console.log(JSON.stringify({ test: 'xlsx-display-text', cells: out }));
})().catch((e) => { console.log(JSON.stringify({ error: String(e.message) })); });
