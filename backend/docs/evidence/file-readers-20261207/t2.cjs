// Thử tạm: đọc .xlsx chỉ bằng yauzl + sax, có giới hạn. node t2.cjs <tệp>
const fs = require('fs'); const yauzl = require('yauzl'); const sax = require('sax');
const t0 = Date.now(); let peak = 0; const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 5);
const LIM = { entries: 500, one: 30 << 20, total: 60 << 20, rows: 5000, cols: 200, sheets: 20, depth: 32 };
const out = (o) => { clearInterval(iv); peak = Math.max(peak, process.memoryUsage().rss); console.log(JSON.stringify({ test: 'xlsx-yauzl-sax', ms: Date.now() - t0, peakMB: Math.round(peak / 1048576), ...o })); process.exit(0); };
const colNum = (ref) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n; };
(async () => {
  const buf = fs.readFileSync(process.argv[2]);
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('NOT_ZIP');
  const zip = await new Promise((res, rej) => yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (e, z) => (e ? rej(e) : res(z))));
  if (zip.entryCount > LIM.entries) throw new Error('TOO_MANY_ENTRIES');
  const entries = {}; let total = 0;
  await new Promise((res, rej) => { zip.readEntry(); zip.on('entry', (en) => { total += en.uncompressedSize; if (en.uncompressedSize > LIM.one || total > LIM.total) return rej(new Error('TOO_LARGE_DECLARED')); entries[en.fileName] = en; zip.readEntry(); }); zip.on('end', res); zip.on('error', rej); });
  const parse = (name, h) => new Promise((res, rej) => {
    const en = entries[name]; if (!en) return rej(new Error('MISSING ' + name));
    zip.openReadStream(en, (e, rs) => {
      if (e) return rej(e);
      const s = sax.createStream(true); let depth = 0; let n = 0;
      s.on('doctype', () => { rs.destroy(); rej(new Error('DOCTYPE_REJECTED')); });
      s.on('opentag', (t) => { if (++depth > LIM.depth) { rs.destroy(); return rej(new Error('TOO_DEEP')); } try { h.open && h.open(t); } catch (x) { rs.destroy(); rej(x); } });
      s.on('text', (t) => h.text && h.text(t)); s.on('closetag', (t) => { depth--; h.close && h.close(t); });
      s.on('error', rej); s.on('end', res);
      rs.on('data', (c) => { n += c.length; if (n > LIM.one) { rs.destroy(); rej(new Error('TOO_LARGE_ACTUAL')); } });
      rs.on('error', rej); rs.pipe(s);
    });
  });
  const sheets = []; await parse('xl/workbook.xml', { open: (t) => { if (t.name === 'sheet') sheets.push({ name: t.attributes.name, rid: t.attributes['r:id'], hidden: !!t.attributes.state && t.attributes.state !== 'visible' }); } });
  if (sheets.length > LIM.sheets) throw new Error('TOO_MANY_SHEETS');
  const rels = {}; await parse('xl/_rels/workbook.xml.rels', { open: (t) => { if (t.name === 'Relationship') rels[t.attributes.Id] = t.attributes.Target; } });
  const sst = []; let cur = null; let inT = false;
  if (entries['xl/sharedStrings.xml']) await parse('xl/sharedStrings.xml', { open: (t) => { if (t.name === 'si') cur = ''; else if (t.name === 't') inT = true; }, text: (x) => { if (inT && cur !== null) cur += x; }, close: (n) => { if (n === 't') inT = false; else if (n === 'si') { sst.push(cur); cur = null; } } });
  const result = [];
  for (const sh of sheets) {
    const target = rels[sh.rid]; const path = 'xl/' + String(target).replace(/^\/xl\//, '').replace(/^\//, '');
    const cells = []; const merges = []; const hiddenRows = []; let c = null; let inV = false; let rowCount = 0; let skipped = 0;
    await parse(path, {
      open: (t) => {
        if (t.name === 'row') { rowCount++; if (t.attributes.hidden === '1') hiddenRows.push(Number(t.attributes.r)); }
        else if (t.name === 'c') { const ref = t.attributes.r || ''; const rn = Number(ref.replace(/^[A-Z]+/, '')); if (rn > LIM.rows || colNum(ref) > LIM.cols) { skipped++; c = null; } else c = { ref, t: t.attributes.t || 'n', v: '', f: false }; }
        else if (t.name === 'v' || t.name === 't') inV = !!c;
        else if (t.name === 'f' && c) c.f = true;
        else if (t.name === 'mergeCell') merges.push(t.attributes.ref);
      },
      text: (x) => { if (inV && c) c.v += x; },
      close: (n) => { if (n === 'v' || n === 't') inV = false; else if (n === 'c' && c) { if (c.v !== '') { const val = c.t === 's' ? sst[Number(c.v)] : c.t === 'n' ? Number(c.v) : c.v; cells.push(c.f ? [c.ref, val, 'f'] : [c.ref, val]); } else if (c.f) cells.push([c.ref, null, 'công thức chưa có giá trị']); c = null; } },
    });
    result.push({ name: sh.name, hidden: sh.hidden, rows: rowCount, cells: cells.length, skipped, merges, hiddenRows, sample: cells.slice(0, result.length ? 3 : 12) });
  }
  out({ sheets: result });
})().catch((e) => out({ error: String(e.message).slice(0, 160) }));
