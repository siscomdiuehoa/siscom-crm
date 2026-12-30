// Run: node --test tests/contractsModel.test.mjs
// Hợp đồng đợt 1 — quy tắc thuần của giao diện (đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 5, 6).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRACT_STATUS, INSTALLMENT_STATE, contractsNav, parseContractsRoute, createFormFromPrefill, installmentsSum, validateCreate, toCreateBody, validatePayment, toPaymentBody, buildListQuery, dmy } from '../src/features/contracts/contractsModel.js';

const Q = 'aaaaaaaa-0000-4000-8000-000000000001';
const PREFILL = { quote: { id: Q, code: 'BG-0001', versionNo: 2 }, customer: { id: 'c1', name: 'Công ty A' }, opportunity: { id: 'o1', code: 'CH-0001', title: 'Ống gió', status: 'OPEN' },
  subtotalVnd: '100000000', vatVnd: '10000000', totalVnd: '110000000', needsHandover: true, existingContract: null,
  installments: [{ name: 'Tạm ứng', amountVnd: '33000000', dueDate: null }, { name: 'Trước giao hàng', amountVnd: '77000000', dueDate: null }] };

describe('contractsModel', () => {
  it('nhãn trạng thái hợp đồng và trạng thái đợt đủ mọi giá trị máy chủ trả', () => {
    assert.deepEqual(Object.keys(CONTRACT_STATUS), ['ACTIVE', 'PAID', 'CANCELLED']);
    assert.deepEqual(Object.keys(INSTALLMENT_STATE), ['UNPAID', 'PARTIAL', 'PAID', 'OVERDUE']);
    assert.equal(CONTRACT_STATUS.PAID.label, 'Đã thu đủ');
  });
  it('địa chỉ: #/contracts, #/contracts/:id, #/contracts/new/:quoteId/:no; số phiên bản sai => không phải trang tạo', () => {
    assert.deepEqual(parseContractsRoute(['contracts']), { page: 'contracts' });
    assert.deepEqual(parseContractsRoute(['contracts', Q]), { page: 'contracts', id: Q });
    assert.deepEqual(parseContractsRoute(['contracts', 'new', Q, '2']), { page: 'contracts', create: { quoteId: Q, versionNo: 2 } });
    assert.deepEqual(parseContractsRoute(['contracts', 'new', Q, 'x']), { page: 'contracts', invalid: true });
    assert.deepEqual(parseContractsRoute(['contracts', 'new', 'khong-phai-uuid', '1']), { page: 'contracts', invalid: true });
  });
  it('thanh bên: chế độ API mà không có quyền xem => bỏ mục Hợp đồng; chế độ demo giữ nguyên', () => {
    const nav = [{ id: 'quotes' }, { id: 'contracts' }];
    assert.deepEqual(contractsNav(nav, true, false).map((n) => n.id), ['quotes']);
    assert.equal(contractsNav(nav, true, true), nav);
    assert.equal(contractsNav(nav, false, false), nav);
  });
  it('biểu mẫu tạo từ báo giá: điền sẵn các đợt (tiền có dấu chấm), ngày ký = hôm nay', () => {
    const f = createFormFromPrefill(PREFILL, '2026-12-23');
    assert.equal(f.signedOn, '2026-12-23');
    assert.deepEqual(f.installments.map((i) => [i.name, i.amountVnd, i.dueDate]), [['Tạm ứng', '33.000.000', ''], ['Trước giao hàng', '77.000.000', '']]);
    assert.equal(installmentsSum(f.installments), '110000000');
  });
  it('kiểm biểu mẫu: thiếu số, tên; tổng các đợt lệch; cơ hội còn mở thì bắt buộc link https và người nhận bàn giao', () => {
    const f = createFormFromPrefill(PREFILL, '2026-12-23');
    const e = validateCreate(f, PREFILL, '2026-12-23');
    assert.deepEqual(Object.keys(e).sort(), ['contractNo', 'handoverToId', 'name', 'signedUrl']);
    const ok = { ...f, contractNo: ' 01/2026/HĐ ', name: 'Cung cấp ống gió', signedUrl: 'https://drive.google.com/x', handoverToId: 'e9' };
    assert.deepEqual(validateCreate(ok, PREFILL, '2026-12-23'), {});
    assert.ok(validateCreate({ ...ok, signedUrl: 'http://x.vn/a' }, PREFILL, '2026-12-23').signedUrl);
    assert.ok(validateCreate({ ...ok, signedOn: '2026-12-24' }, PREFILL, '2026-12-23').signedOn);
    const off = { ...ok, installments: [{ ...ok.installments[0], amountVnd: '30.000.000' }, ok.installments[1]] };
    assert.match(validateCreate(off, PREFILL, '2026-12-23').installments, /110\.000\.000/);
    assert.ok(validateCreate({ ...ok, installments: [{ name: '', amountVnd: '110.000.000', dueDate: '' }] }, PREFILL, '2026-12-23')['installments.0.name']);
    // Cơ hội đã Thắng: không cần link, không cần người nhận.
    assert.deepEqual(validateCreate({ ...ok, signedUrl: '', handoverToId: '' }, { ...PREFILL, needsHandover: false }, '2026-12-23'), {});
  });
  it('thân yêu cầu tạo: tiền là chuỗi chữ số, bỏ khoảng trắng, không gửi trường thừa khi không cần bàn giao', () => {
    const f = { ...createFormFromPrefill(PREFILL, '2026-12-23'), contractNo: ' 01/2026/HĐ ', name: ' Cung cấp ', signedUrl: 'https://d.vn/x', handoverToId: 'e9', handoverDueDate: '', note: '' };
    f.installments[0].dueDate = '2026-12-30';
    assert.deepEqual(toCreateBody(f, PREFILL), { contractNo: '01/2026/HĐ', name: 'Cung cấp', signedOn: '2026-12-23', quoteId: Q, versionNo: 2, signedUrl: 'https://d.vn/x', handoverToId: 'e9',
      installments: [{ name: 'Tạm ứng', amountVnd: '33000000', dueDate: '2026-12-30' }, { name: 'Trước giao hàng', amountVnd: '77000000', dueDate: null }] });
    const b = toCreateBody({ ...f, handoverToId: 'e9' }, { ...PREFILL, needsHandover: false });
    assert.equal('handoverToId' in b, false);
  });
  it('ghi nhận thanh toán: số tiền > 0 và không vượt số còn lại của hợp đồng; ngày không ở tương lai', () => {
    const c = { remainingVnd: '77000000' };
    assert.deepEqual(validatePayment({ installmentId: 'i2', paidOn: '2026-12-23', amountVnd: '77.000.000', note: '' }, c, '2026-12-23'), {});
    assert.ok(validatePayment({ installmentId: 'i2', paidOn: '2026-12-23', amountVnd: '77.000.001', note: '' }, c, '2026-12-23').amountVnd);
    assert.ok(validatePayment({ installmentId: 'i2', paidOn: '2026-12-23', amountVnd: '0', note: '' }, c, '2026-12-23').amountVnd);
    assert.ok(validatePayment({ installmentId: '', paidOn: '2026-12-24', amountVnd: '1.000', note: '' }, c, '2026-12-23').paidOn);
    assert.deepEqual(toPaymentBody({ installmentId: 'i2', paidOn: '2026-12-23', amountVnd: '1.000.000', note: ' CK ' }), { installmentId: 'i2', paidOn: '2026-12-23', amountVnd: '1000000', note: 'CK' });
  });
  it('bộ lọc danh sách và ngày hiển thị', () => {
    assert.deepEqual(buildListQuery({ status: 'ACTIVE', overdue: true, q: '  ống ' }), { status: 'ACTIVE', overdue: 'true', q: 'ống' });
    assert.deepEqual(buildListQuery({ status: '', overdue: false, q: '' }), {});
    assert.equal(dmy('2026-12-23'), '23/12/2026');
    assert.equal(dmy(null), '—');
  });
});
