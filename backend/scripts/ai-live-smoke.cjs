// SISCOM AI R1-4 — bai thu GOI THAT toi nha cung cap AI, chi bang DU LIEU GIA viet san trong tep nay.
// Day la lenh CHAY TAY. Khong nam trong CI, khong duoc goi tu ma nao khac. Moi lan chay TON TIEN THAT (rat nho).
//
// Dung:  npm run build
//        node scripts\ai-live-smoke.cjs --confirm-real-call
//
// Khoa doc tu bien moi truong ANTHROPIC_API_KEY, hoac tu tep .env cuc bo cua backend (tep nay khong vao git).
// Lenh nay KHONG in khoa, KHONG doc database, KHONG doc tep nao khac, KHONG gui du lieu khach hang.
// Gioi han cung: toi da 3 loi goi, moi loi toi da 300 token ra, moi loi cho toi da 60 giay.
const fs = require('fs');
const path = require('path');

const MODEL = 'claude-sonnet-5-5';
const MAX_CALLS = 3;
const MAX_OUTPUT_TOKENS = 300;
const TIMEOUT_MS = 60000;
// Don gia niem yet (USD cho 1 trieu token) dung de UOC TINH; so chinh xac xem tren trang quan tri cua nha cung cap.
const USD_PER_MTOK_IN = 2;
const USD_PER_MTOK_OUT = 10;

const root = path.resolve(__dirname, '..');
const stop = (code, msg) => { console.error(msg); process.exit(code); };

if (!process.argv.includes('--confirm-real-call')) stop(2, '[TU CHOI] Lenh nay goi API that va ton tien. Them --confirm-real-call neu da duoc Owner cho phep.');
if ((process.env.NODE_ENV || '').toLowerCase() === 'production') stop(3, '[TU CHOI] Khong chay bai thu nay o production.');

// Chi lay DUNG MOT bien tu tep .env; khong nap ca tep vao moi truong va khong in gia tri nao.
function readKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return '';
  const parsed = require('dotenv').parse(fs.readFileSync(envPath));
  return (parsed.ANTHROPIC_API_KEY || '').trim();
}

const entry = path.join(root, 'dist', 'modules', 'ai', 'provider', 'adapters', 'index.js');
if (!fs.existsSync(entry)) stop(4, '[THIEU] Chua co ban build. Chay "npm run build" truoc.');
const { buildProviderRegistry } = require(entry);
const { generateChecked } = require(path.join(root, 'dist', 'modules', 'ai', 'provider', 'ai-provider.js'));

const key = readKey();
if (!key) stop(5, '[THIEU] Chua co ANTHROPIC_API_KEY (bien moi truong hoac tep .env cuc bo cua backend).');

let provider;
try {
  provider = buildProviderRegistry({ NODE_ENV: 'development', AI_FAKE_PROVIDER_ENABLED: false, AI_ANTHROPIC_ENABLED: true, ANTHROPIC_API_KEY: key }).get('anthropic');
} catch (e) {
  stop(6, '[LOI] Khong dung duoc adapter: ' + (e && e.kind ? e.kind : 'UNKNOWN') + ' (kiem tra dinh dang khoa).');
}

// ── Du lieu gia. Khong co ten, so lieu hay noi dung nao cua khach hang that. ──
const SYSTEM = 'Ban la tro ly thu nghiem ky thuat cua mot he thong noi bo. Tra loi ngan gon bang tieng Viet.';
const FAKE_TOOL = {
  name: 'tra_cong_suat_mau',
  description: 'Cong cu GIA de thu nghiem. Tra cong suat lanh mau (BTU/h) cho mot dien tich phong gia dinh.',
  inputSchema: { type: 'object', properties: { dien_tich_m2: { type: 'number', description: 'Dien tich phong, met vuong' } }, required: ['dien_tich_m2'] },
};
const user = (text) => ({ role: 'user', parts: [{ type: 'text', text }] });
const request = (messages, tools, n) => ({ model: MODEL, system: SYSTEM, messages, tools, maxOutputTokens: MAX_OUTPUT_TOKENS, requestId: 'r1-4-live-smoke-' + n });

let calls = 0;
const total = { in: 0, out: 0 };
const cost = (i, o) => (i * USD_PER_MTOK_IN + o * USD_PER_MTOK_OUT) / 1e6;

async function call(label, req) {
  if (calls >= MAX_CALLS) throw new Error('vuot gioi han so loi goi');
  calls += 1;
  const started = Date.now();
  const res = await generateChecked(provider, req, { timeoutMs: TIMEOUT_MS });
  total.in += res.usage.inputTokens;
  total.out += res.usage.outputTokens;
  console.log('--- Loi goi ' + calls + ': ' + label);
  console.log('    ket thuc      : ' + res.finishReason + '   (' + (Date.now() - started) + ' ms)');
  console.log('    token vao/ra  : ' + res.usage.inputTokens + ' / ' + res.usage.outputTokens + '   uoc tinh ' + cost(res.usage.inputTokens, res.usage.outputTokens).toFixed(5) + ' USD');
  console.log('    ma yeu cau    : ' + (res.providerRequestId || '(khong co)'));
  console.log('    cong cu duoc goi: ' + (res.toolCalls.length ? res.toolCalls.map((c) => c.name + ' ' + JSON.stringify(c.input)).join('; ') : '(khong)'));
  console.log('    chu tra loi   : ' + (res.text ? JSON.stringify(res.text.slice(0, 300)) : '(rong)'));
  return res;
}

(async () => {
  console.log('SISCOM AI R1-4 — bai thu goi that, du lieu gia. Model yeu cau: ' + MODEL + '. Dia chi: ' + provider.endpoint);

  // 1. Cau hoi chung, khong cong cu.
  await call('cau hoi chung', request([user('Dieu hoa inverter khac dieu hoa thuong o diem nao? Tra loi trong hai cau.')], [], 1));

  // 2. Yeu cau khien model goi cong cu gia.
  const q = user('Dung cong cu de tra cong suat lanh mau cho phong 20 met vuong.');
  const second = await call('goi cong cu gia', request([q], [FAKE_TOOL], 2));

  // 3. Tra ket qua gia cua cong cu ve cho model (chi khi buoc 2 co goi cong cu).
  if (second.finishReason === 'tool_calls') {
    const history = [
      q,
      { role: 'assistant', parts: [...(second.text ? [{ type: 'text', text: second.text }] : []), ...second.toolCalls.map((c) => ({ type: 'tool_call', id: c.id, name: c.name, input: c.input }))] },
      { role: 'tool', parts: second.toolCalls.map((c) => ({ type: 'tool_result', toolCallId: c.id, output: JSON.stringify({ btu_h: 12000, ghi_chu: 'so lieu gia de thu nghiem' }) })) },
    ];
    await call('nhan ket qua cong cu gia', request(history, [FAKE_TOOL], 3));
  } else {
    console.log('--- Bo qua loi goi 3: buoc 2 khong goi cong cu (ket thuc: ' + second.finishReason + ').');
  }

  console.log('=== Tong: ' + calls + ' loi goi, token vao/ra ' + total.in + ' / ' + total.out + ', uoc tinh ' + cost(total.in, total.out).toFixed(5) + ' USD.');
})().catch((e) => {
  // Chi in LOAI loi cua tang adapter. Khong in doi tuong loi goc.
  console.error('[LOI] sau ' + calls + ' loi goi: ' + (e && e.kind ? e.kind + ' — ' + e.message : 'loi khong xac dinh'));
  console.error('=== Token da dung truoc khi loi: vao/ra ' + total.in + ' / ' + total.out + ', uoc tinh ' + cost(total.in, total.out).toFixed(5) + ' USD.');
  process.exit(1);
});
