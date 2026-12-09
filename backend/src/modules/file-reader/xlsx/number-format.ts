// Dựng "chữ hiển thị" của ô số Excel từ giá trị gốc và mã định dạng (mục C.4.1 của tài liệu thiết kế).
// Tệp .xlsx KHÔNG lưu chữ hiển thị; mọi bộ đọc đều phải dựng lại. Quy ước cố định ở đây:
//   - dấu phẩy nhóm nghìn, dấu chấm thập phân;
//   - ngày viết YYYY-MM-DD, giờ viết HH:MM hoặc HH:MM:SS (24 giờ), không theo mã định dạng của tệp;
//   - mã định dạng ngoài tập hỗ trợ: chữ hiển thị để trống kèm cờ, KHÔNG đoán. Giá trị gốc luôn có.

export interface FormattedNumber {
  text: string;
  supported: boolean;
  kind: 'number' | 'date' | 'text';
  iso?: string;
  unitHint?: string;
  currency?: boolean;
}

const BUILTIN: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  12: '# ?/?', 13: '# ??/??', 14: 'm/d/yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)',
  38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss',
  46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
};

export function builtinFormat(numFmtId: number): string | undefined {
  return BUILTIN[numFmtId];
}

const UNSUPPORTED: FormattedNumber = { text: '', supported: false, kind: 'number' };
const CURRENCY = /^(₫|đ|Đ|vnd|vnđ|\$|usd|us\$|€|eur|£|¥)$/i;
const COLOR = /^(black|blue|cyan|green|magenta|red|white|yellow|color\s?\d+)$/i;
const BARE_LITERAL = /[ $\-+():!^&'~{}<>=]/;

type Tok =
  | { t: 'lit'; v: string; quoted?: boolean; cur?: boolean }
  | { t: 'dig'; v: '0' | '#' | '?' }
  | { t: 'comma' | 'dot' | 'pct' | 'at' | 'slash' | 'general' }
  | { t: 'exp'; plus: boolean };

// Tách mã định dạng thành các phần theo dấu chấm phẩy, bỏ qua dấu nằm trong ngoặc kép / ngoặc vuông.
function splitSections(format: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < format.length; i++) {
    const c = format[i];
    if (c === '"') {
      const j = format.indexOf('"', i + 1);
      const end = j < 0 ? format.length - 1 : j;
      cur += format.slice(i, end + 1);
      i = end;
    } else if (c === '[') {
      const j = format.indexOf(']', i + 1);
      const end = j < 0 ? format.length - 1 : j;
      cur += format.slice(i, end + 1);
      i = end;
    } else if (c === '\\' || c === '_' || c === '*') {
      cur += format.slice(i, i + 2);
      i++;
    } else if (c === ';') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

// null nghĩa là phần này có cú pháp ngoài tập hỗ trợ.
function tokenize(section: string): Tok[] | null {
  const toks: Tok[] = [];
  for (let i = 0; i < section.length; i++) {
    const c = section[i];
    if (section.startsWith('General', i)) {
      toks.push({ t: 'general' });
      i += 6;
    } else if (c === '"') {
      const j = section.indexOf('"', i + 1);
      if (j < 0) return null;
      toks.push({ t: 'lit', v: section.slice(i + 1, j), quoted: true });
      i = j;
    } else if (c === '[') {
      const j = section.indexOf(']', i + 1);
      if (j < 0) return null;
      const inner = section.slice(i + 1, j);
      if (inner.startsWith('$')) {
        const sym = inner.slice(1).split('-')[0];
        if (sym) toks.push({ t: 'lit', v: sym, cur: true });
      } else if (!COLOR.test(inner)) return null; // điều kiện [>100], thời lượng [h], vùng miền lạ
      i = j;
    } else if (c === '\\') {
      if (i + 1 >= section.length) return null;
      toks.push({ t: 'lit', v: section[i + 1], quoted: true });
      i++;
    } else if (c === '_') {
      if (i + 1 >= section.length) return null;
      toks.push({ t: 'lit', v: ' ' });
      i++;
    } else if (c === '*') {
      if (i + 1 >= section.length) return null;
      i++;
    } else if (c === '0' || c === '#' || c === '?') toks.push({ t: 'dig', v: c });
    else if (c === ',') toks.push({ t: 'comma' });
    else if (c === '.') toks.push({ t: 'dot' });
    else if (c === '%') toks.push({ t: 'pct' });
    else if (c === '@') toks.push({ t: 'at' });
    else if (c === '/') toks.push({ t: 'slash' });
    else if (c === 'E' && (section[i + 1] === '+' || section[i + 1] === '-')) {
      toks.push({ t: 'exp', plus: section[i + 1] === '+' });
      i++;
    } else if (BARE_LITERAL.test(c) || c.charCodeAt(0) > 127) toks.push({ t: 'lit', v: c });
    else return null; // chữ cái trần, chữ số trần
  }
  return toks;
}

interface DateParts {
  date: boolean;
  time: boolean;
  seconds: boolean;
}

// Độ dài tối đa của một cụm ký tự liền nhau trong mã ngày giờ thuộc tập hỗ trợ. \u0001 thay cho AM/PM, A/P.
const DATE_RUN_MAX: Record<string, number> = { y: 4, m: 5, d: 4, h: 2, s: 2, '\u0001': 1, ' ': 99, '/': 99, '-': 99, ':': 99, ',': 99, '.': 99 };

// Mã định dạng là ngày / giờ khi có ký tự y m d h s nằm ngoài ngoặc kép, ngoặc vuông và ký tự thoát.
// Trả null: không phải mã ngày giờ. Trả 'unsupported': có ký tự ngày giờ nhưng cú pháp ngoài tập hỗ trợ
// (lẫn chữ số giữ chỗ, chữ cái khác, cụm quá dài, giây lẻ, thời lượng, điều kiện...) => không dựng ngày, không đoán (PR282-R1-BIZ-01).
function dateParts(section: string): DateParts | 'unsupported' | null {
  let bare = '';
  let odd = false;
  for (let i = 0; i < section.length; i++) {
    const c = section[i];
    if (c === '"') {
      const j = section.indexOf('"', i + 1);
      i = j < 0 ? section.length : j;
    } else if (c === '[') {
      const j = section.indexOf(']', i + 1);
      const inner = section.slice(i + 1, j < 0 ? section.length : j);
      // Chỉ nhận mã vùng miền [$-409] và mã màu; thời lượng [h], điều kiện [>100] và ngoặc chưa đóng là ngoài tập hỗ trợ.
      if (j < 0 || !(inner.startsWith('$') || COLOR.test(inner))) odd = true;
      i = j < 0 ? section.length : j;
    } else if (c === '\\' || c === '_' || c === '*') i++;
    else bare += c;
  }
  if (/general/i.test(bare)) return null;
  const s = bare.replace(/AM\/PM|A\/P/gi, '\u0001').toLowerCase();
  if (!/[ymdhs\u0001]/.test(s)) return null;
  if (odd) return 'unsupported';
  for (const run of s.match(/(.)\1*/gsu) ?? []) {
    const max = DATE_RUN_MAX[run[0]];
    if (max === undefined || run.length > max) return 'unsupported';
  }
  const time = /[hs\u0001]/.test(s);
  const date = /[yd]/.test(s) || (!time && /m/.test(s));
  return { date, time, seconds: /s/.test(s) };
}

const pad2 = (n: number): string => (n < 10 ? '0' : '') + n;

function formatDate(serial: number, parts: DateParts, date1904: boolean): FormattedNumber {
  if (!parts.date && !parts.time) return { ...UNSUPPORTED, kind: 'date' };
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465.99999) return { ...UNSUPPORTED, kind: 'date' };
  let days = Math.floor(serial);
  let secs = Math.round((serial - days) * 86400);
  if (secs >= 86400) {
    secs = 0;
    days++;
  }
  // Hệ 1900 của Excel có ngày 29/02/1900 không tồn tại (số sê-ri 60).
  if (!date1904 && parts.date && days === 60) return { ...UNSUPPORTED, kind: 'date' };
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
  const d = new Date(base + days * 86400000);
  const ymd = `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const hms = `${pad2(Math.floor(secs / 3600))}:${pad2(Math.floor((secs % 3600) / 60))}` + (parts.seconds ? `:${pad2(secs % 60)}` : '');
  const text = parts.date && parts.time ? `${ymd} ${hms}` : parts.date ? ymd : hms;
  return { text, supported: true, kind: 'date', iso: text };
}

function formatGeneral(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  const s = String(value);
  if (s.length <= 11 && !/e/i.test(s)) return s;
  const short = String(Number(value.toPrecision(10)));
  return short.length <= 11 && !/e/i.test(short) ? short : null;
}

// Số không âm viết ra dạng thập phân thường (không có mũ) với 15 chữ số có nghĩa, đúng độ chính xác mà Excel dùng để hiển thị.
function plainDecimal(v: number): string | null {
  const s = String(Number(v.toPrecision(15)));
  if (!/e/i.test(s)) return /^\d+(\.\d+)?$/.test(s) ? s : null;
  const m = /^(\d)(?:\.(\d+))?e([+-])(\d+)$/i.exec(s);
  if (!m) return null;
  const digits = m[1] + (m[2] ?? '');
  const exp = Number(m[4]) * (m[3] === '-' ? -1 : 1);
  if (exp > 40 || exp < -40) return null;
  if (exp < 0) return `0.${'0'.repeat(-exp - 1)}${digits}`;
  const intLen = exp + 1;
  return digits.length <= intLen ? digits + '0'.repeat(intLen - digits.length) : `${digits.slice(0, intLen)}.${digits.slice(intLen)}`;
}

// Làm tròn nửa lên TRÊN CHUỖI THẬP PHÂN, không nhân số dấu phẩy động (PR282-R1-BIZ-02):
// Math.round(1.005 * 100) cho 100 vì 1.005 * 100 = 100.49999999999999; Excel hiện 1.01.
// Trả null khi không viết được số ra dạng thập phân một cách chắc chắn: nơi gọi coi là mã ngoài tập hỗ trợ.
function roundTo(v: number, decimals: number): string | null {
  if (!Number.isFinite(v) || v < 0) return null;
  const plain = plainDecimal(v);
  if (plain === null) return null;
  const [ip, fp = ''] = plain.split('.');
  if (fp.length <= decimals) return decimals > 0 ? `${ip}.${fp.padEnd(decimals, '0')}` : ip;
  let n = BigInt(ip + fp.slice(0, decimals));
  if (fp.charCodeAt(decimals) >= 53) n += 1n;
  const s = n.toString().padStart(decimals + 1, '0');
  return decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Canh chữ số vào dãy ký hiệu giữ chỗ: '0' thiếu thì thêm số 0, '?' thiếu thì thêm khoảng trắng.
function fitInteger(digits: string, holders: string[], grouped: boolean): string {
  let lead = '';
  for (let i = 0; i < holders.length - digits.length; i++) lead += holders[i] === '0' ? '0' : holders[i] === '?' ? ' ' : '';
  const zeros = lead.replace(/ /g, '');
  const body = grouped ? group(zeros + digits) : zeros + digits;
  return lead.replace(/0/g, '') + body;
}

function fitDecimals(digits: string, holders: string[]): string {
  const out = digits.split('');
  for (let i = out.length - 1; i >= 0 && out[i] === '0' && holders[i] !== '0'; i--) out[i] = holders[i] === '?' ? ' ' : '';
  return out.join('');
}

function bestFraction(x: number, maxDen: number): [number, number] {
  let best: [number, number] = [0, 1];
  let err = x;
  for (let den = 1; den <= maxDen; den++) {
    const num = Math.round(x * den);
    const e = Math.abs(x - num / den);
    if (e < err - 1e-12) {
      best = [num, den];
      err = e;
    }
  }
  return best;
}

function litText(toks: Tok[]): string {
  return toks.map((t) => (t.t === 'lit' ? t.v : t.t === 'pct' ? '%' : '')).join('');
}

function renderNumber(value: number, toks: Tok[]): string | null {
  const first = toks.findIndex((t) => t.t === 'dig');
  if (first < 0) return toks.some((t) => t.t === 'exp' || t.t === 'slash' || t.t === 'dot' || t.t === 'comma') ? null : litText(toks);
  const slash = toks.findIndex((t) => t.t === 'slash');
  if (slash >= 0) return renderFraction(value, toks, slash);
  let end = first;
  while (end < toks.length && ['dig', 'comma', 'dot'].includes(toks[end].t)) end++;
  const run = toks.slice(first, end);
  const tail = toks.slice(end);
  const exp = tail[0]?.t === 'exp' ? tail[0] : undefined;
  const rest = exp ? tail.slice(1) : tail;
  const expHolders = exp ? rest.filter((t) => t.t === 'dig') : [];
  const after = exp ? rest.slice(expHolders.length) : rest;
  if (exp && (expHolders.length === 0 || rest.slice(0, expHolders.length).some((t) => t.t !== 'dig'))) return null;
  if ([...toks.slice(0, first), ...after].some((t) => !['lit', 'pct'].includes(t.t))) return null;
  if (run.filter((t) => t.t === 'dot').length > 1) return null;

  const dot = run.findIndex((t) => t.t === 'dot');
  const intToks = dot < 0 ? run : run.slice(0, dot);
  const decToks = dot < 0 ? [] : run.slice(dot + 1);
  const lastIntDig = intToks.map((t) => t.t).lastIndexOf('dig');
  const grouped = intToks.slice(0, lastIntDig).some((t) => t.t === 'comma');
  let scale = intToks.slice(lastIntDig + 1).length;
  const lastDecDig = decToks.map((t) => t.t).lastIndexOf('dig');
  if (decToks.slice(0, lastDecDig).some((t) => t.t === 'comma')) return null;
  scale += decToks.slice(lastDecDig + 1).length;
  const intHolders = intToks.flatMap((t) => (t.t === 'dig' ? [t.v as string] : []));
  const decHolders = decToks.flatMap((t) => (t.t === 'dig' ? [t.v as string] : []));
  const before = litText(toks.slice(0, first));
  // Dấu '?' chỉ được hỗ trợ ở dạng thuần giữ chỗ của định dạng kế toán (ví dụ "-"??); các dạng khác không đoán.
  if (decHolders.includes('?')) return null;
  if (intHolders.includes('?') && (intHolders.some((h) => h !== '?') || dot >= 0)) return null;

  if (exp) {
    if (intHolders.length !== 1 || intHolders[0] !== '0' || scale > 0 || grouped) return null;
    if (value === 0) return `${before}${(0).toFixed(decHolders.length)}E+${'0'.repeat(expHolders.length)}${litText(after)}`;
    const [mant, e] = value.toExponential(decHolders.length).split('e');
    const n = Number(e);
    const sign = n < 0 ? '-' : exp.plus ? '+' : '';
    return `${before}${mant}E${sign}${String(Math.abs(n)).padStart(expHolders.length, '0')}${litText(after)}`;
  }

  const pct = toks.filter((t) => t.t === 'pct').length;
  const scaled = (value * 100 ** pct) / 1000 ** scale;
  const rounded = roundTo(scaled, decHolders.length);
  if (rounded === null) return null;
  const [ip, dp = ''] = rounded.split('.');
  const intText = fitInteger(ip === '0' ? '' : ip, intHolders, grouped);
  const decText = dot < 0 ? '' : '.' + fitDecimals(dp, decHolders);
  return before + intText + decText + litText(after);
}

function renderFraction(value: number, toks: Tok[], slash: number): string | null {
  let ds = slash + 1;
  while (ds < toks.length && toks[ds].t === 'dig') ds++;
  const denLen = ds - slash - 1;
  let ns = slash;
  while (ns > 0 && toks[ns - 1].t === 'dig') ns--;
  const numLen = slash - ns;
  if (denLen === 0 || numLen === 0 || denLen > 3) return null;
  const head = toks.slice(0, ns);
  const after = toks.slice(ds);
  if (after.some((t) => t.t !== 'lit') || head.some((t) => !['lit', 'dig'].includes(t.t))) return null;
  const hasWhole = head.some((t) => t.t === 'dig');
  const whole = hasWhole ? Math.floor(value) : 0;
  const [num, den] = bestFraction(value - whole, 10 ** denLen - 1);
  const carry = num === den && num !== 0;
  const w = whole + (carry ? 1 : 0);
  const frac = num === 0 || carry ? ' '.repeat(numLen + 1 + denLen) : `${String(num).padStart(numLen)}/${String(den).padEnd(denLen)}`;
  const wholeText = hasWhole ? (w === 0 && num !== 0 && !carry ? '' : String(w)) : '';
  let placedWhole = false;
  const prefix = head
    .map((t) => {
      if (t.t === 'lit') return t.v;
      if (placedWhole) return '';
      placedWhole = true;
      return wholeText;
    })
    .join('');
  return prefix + frac + litText(after);
}

function hints(toks: Tok[]): { unitHint?: string; currency?: boolean } {
  const out: { unitHint?: string; currency?: boolean } = {};
  for (const t of toks) {
    if (t.t !== 'lit') continue;
    const v = t.v.trim();
    if (!v) continue;
    if (t.cur || CURRENCY.test(v)) out.currency = true;
    else if (t.quoted && /\p{L}/u.test(v)) out.unitHint = out.unitHint ? `${out.unitHint} ${v}` : v;
  }
  return out;
}

export function formatNumber(value: number, format: string | undefined, date1904 = false): FormattedNumber {
  const fmt = format === undefined || format === '' ? 'General' : format;
  if (fmt === 'General') {
    const g = formatGeneral(value);
    return g === null ? UNSUPPORTED : { text: g, supported: true, kind: 'number' };
  }
  if (fmt === '@') return { text: String(value), supported: true, kind: 'text' };
  const sections = splitSections(fmt);
  if (sections.length > 4) return UNSUPPORTED;
  const dp = dateParts(sections[0]);
  if (dp === 'unsupported') return UNSUPPORTED;
  if (dp) return formatDate(value, dp, date1904);

  let index = 0;
  let negateBySign = false;
  if (value < 0) {
    if (sections.length >= 2) index = 1;
    else negateBySign = true;
  } else if (value === 0 && sections.length >= 3) index = 2;
  const toks = tokenize(sections[index]);
  if (!toks) return UNSUPPORTED;
  const meta = hints(toks);
  if (toks.some((t) => t.t === 'at')) return UNSUPPORTED;
  if (toks.some((t) => t.t === 'general')) {
    if (toks.length !== 1) return UNSUPPORTED;
    const g = formatGeneral(index === 1 ? Math.abs(value) : value);
    return g === null ? UNSUPPORTED : { text: g, supported: true, kind: 'number', ...meta };
  }
  const body = renderNumber(Math.abs(value), toks);
  if (body === null) return UNSUPPORTED;
  return { text: (negateBySign ? '-' : '') + body, supported: true, kind: 'number', ...meta };
}
