// Run: node --test tests/quoteExport.test.mjs   (chạy trong CI qua import ở tests/quotesApiUi.test.mjs — không đổi danh sách tệp của CI).
// Q9 / Q10 — nút "Xuất PDF" / "Xuất Excel": đường API, controller, tên tệp lấy từ máy chủ. Dữ liệu GIẢ.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCustomerApi } from '../src/data/api/customerApiClient.js';
import { createQuotesController } from '../src/features/quotes/quotesUi.js';
import { exportFileName, EXPORT_FORMATS } from '../src/features/quotes/quotesModel.js';

const QID = 'aaaaaaaa-0000-4000-8000-000000000002';
const describeErr = (e) => ({ kind: e && e.status === 404 ? 'not_found' : e && e.status === 429 ? 'rate_limited' : 'unknown', code: e && e.code, title: 'Lỗi', message: e && e.message });

describe('Q9 / Q10 — tên tệp tải về', () => {
  it('lấy tên từ Content-Disposition của máy chủ; chỉ giữ ký tự an toàn', () => {
    assert.equal(exportFileName('attachment; filename="20261214_BG-0002_CongTyA_HangMuc.pdf"', 'x.pdf'), '20261214_BG-0002_CongTyA_HangMuc.pdf');
    assert.equal(exportFileName('attachment; filename="../../etc/passwd"', 'BG-0002.xlsx'), 'BG-0002.xlsx');
    assert.equal(exportFileName(null, 'BG-0002.xlsx'), 'BG-0002.xlsx');
    assert.deepEqual(EXPORT_FORMATS.map((f) => f.format), ['pdf', 'xlsx']);
  });
});

describe('Q9 / Q10 — API client', () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, blob: async () => ({ size: 3 }), headers: { get: (n) => (n === 'Content-Disposition' ? 'attachment; filename="a.pdf"' : null) } };
  };
  const api = createCustomerApi({ enabled: true, baseUrl: 'http://127.0.0.1:3000/api/v1' }, fetchImpl);
  it('GET /quotes/:id/versions/:no/export?format=… nhận về tệp (blob) + tên tệp', async () => {
    const r = await api.quoteExport(QID, 2, 'pdf');
    assert.equal(calls[0].url, 'http://127.0.0.1:3000/api/v1/quotes/' + QID + '/versions/2/export?format=pdf');
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(r.blob.size, 3);
    assert.equal(r.disposition, 'attachment; filename="a.pdf"');
  });
  it('định dạng lạ hoặc số phiên bản sai => từ chối trước khi gọi mạng', async () => {
    const n = calls.length;
    await assert.rejects(() => api.quoteExport(QID, 2, 'csv'));
    await assert.rejects(() => api.quoteExport(QID, 'x', 'pdf'));
    await assert.rejects(() => api.quoteExport('../x', 1, 'pdf'));
    assert.equal(calls.length, n);
  });
});

describe('Q9 / Q10 — controller', () => {
  const q = { id: QID, code: 'BG-0002', opportunity: { id: 'o1' } };
  it('thành công => { ok, blob, fileName }; tên dự phòng theo mã + phiên bản', async () => {
    const repo = { quotes: async () => null, quoteExport: async (id, no, fmt) => ({ blob: { id, no, fmt }, disposition: null }) };
    const ctl = createQuotesController(repo, describeErr);
    const r = await ctl.exportFile(q, 2, 'xlsx');
    assert.equal(r.ok, true);
    assert.deepEqual(r.blob, { id: QID, no: 2, fmt: 'xlsx' });
    assert.equal(r.fileName, 'BG-0002_v2.xlsx');
  });
  it('lỗi máy chủ => { ok: false, error } (không ném), 429 giữ nguyên loại lỗi', async () => {
    const e = Object.assign(new Error('Bạn đã tải quá nhiều tệp'), { status: 429, code: 'QUOTE_EXPORT_RATE_LIMITED' });
    const ctl = createQuotesController({ quotes: async () => null, quoteExport: async () => { throw e; } }, describeErr);
    const r = await ctl.exportFile(q, 1, 'pdf');
    assert.equal(r.ok, false);
    assert.equal(r.error.kind, 'rate_limited');
  });
  it('kho dữ liệu chưa hỗ trợ tải tệp => báo lỗi cấu hình, không gọi gì', async () => {
    const r = await createQuotesController({ quotes: async () => null }, describeErr).exportFile(q, 1, 'pdf');
    assert.equal(r.ok, false);
    assert.equal(r.error.kind, 'config');
  });
});
