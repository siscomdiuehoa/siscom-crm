// Rut gon mot dong JSON ket qua de ghi log: cat mang va chuoi dai theo ky tu (khong cat giua ky tu nhieu byte).
let s = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { s += d; }); process.stdin.on('end', () => {
  const line = s.split('\n').filter((l) => l.startsWith('{')).pop(); if (!line) return;
  const cut = (v, d) => Array.isArray(v) ? v.slice(0, d ? 3 : 6).map((x) => cut(x, d + 1)).concat(v.length > (d ? 3 : 6) ? ['… (' + v.length + ' phan tu)'] : [])
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, d + 1)])) : typeof v === 'string' && v.length > 70 ? v.slice(0, 70) + '…' : v;
  try { console.log(JSON.stringify(cut(JSON.parse(line), 0))); } catch (e) { console.log(JSON.stringify({ raw: line.slice(0, 200) })); } });
