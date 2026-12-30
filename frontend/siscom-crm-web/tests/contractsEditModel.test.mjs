// Run: node --test tests/contractsEditModel.test.mjs
// Hợp đồng đợt 1 — tạo tay (không có báo giá) và sửa hợp đồng: quy tắc thuần của giao diện (đặc tả mục 5.1, 6.8).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseContractsRoute, manualForm, manualAmounts, defaultSplit, validateManual, toManualBody, editForm, validateEdit, toUpdateBody } from '../src/features/contracts/contractsModel.js';

const T = '2026-12-23';
const K = '11111111-2222-4333-8444-555555555555';
describe('địa chỉ trang tạo tay', () => {
  it('#/contracts/manual/:customerId; sai dạng => invalid', () => {
    assert.deepEqual(parseContractsRoute(['contracts', 'manual', K]), { page: 'contracts', manual: { customerId: K } });
    assert.deepEqual(parseContractsRoute(['contracts', 'manual', 'x']), { page: 'contracts', invalid: true });
    assert.deepEqual(parseContractsRoute(['contracts', 'manual', K, 'y']), { page: 'contracts', invalid: true });
  });
});
describe('tạo tay', () => {
  it('tính VAT làm tròn nửa lên như máy chủ; chưa nhập đủ thì chưa có tổng', () => {
    assert.deepEqual(manualAmounts({ subtotalVnd: '50.000.000', vatPercent: '8' }), { subtotalVnd: '50000000', vatVnd: '4000000', totalVnd: '54000000' });
    assert.deepEqual(manualAmounts({ subtotalVnd: '1.005', vatPercent: '10' }), { subtotalVnd: '1005', vatVnd: '101', totalVnd: '1106' });
    assert.equal(manualAmounts({ subtotalVnd: '', vatPercent: '10' }), null);
    assert.equal(manualAmounts({ subtotalVnd: '1.5', vatPercent: '10' }), null);
  });
  it('chia sẵn 30 % / 70 %, đợt cuối nhận phần lẻ', () => {
    assert.deepEqual(defaultSplit('1001'), [{ name: 'Tạm ứng', amountVnd: '300', dueDate: '' }, { name: 'Trước giao hàng', amountVnd: '701', dueDate: '' }]);
    assert.deepEqual(defaultSplit('54000000').map((i) => i.amountVnd), ['16.200.000', '37.800.000']);
  });
  it('kiểm biểu mẫu: giá trị > 0, thuế suất 0–100, tổng các đợt = sau VAT; link không bắt buộc', () => {
    const f = { ...manualForm(T), contractNo: 'HD-1', name: 'Bảo trì', subtotalVnd: '50.000.000', vatPercent: '8', installments: defaultSplit('54000000') };
    assert.deepEqual(validateManual(f, T), {});
    assert.ok(validateManual({ ...f, subtotalVnd: '0' }, T).subtotalVnd);
    assert.ok(validateManual({ ...f, vatPercent: '101' }, T).vatPercent);
    assert.ok(validateManual({ ...f, vatPercent: '' }, T).vatPercent);
    assert.ok(validateManual({ ...f, installments: defaultSplit('50000000') }, T).installments);
    assert.ok(validateManual({ ...f, signedUrl: 'ftp://x' }, T).signedUrl);
  });
  it('thân yêu cầu: có customerId, subtotalVnd, vatPercent là số; không có quoteId', () => {
    const f = { ...manualForm(T), contractNo: ' HD-1 ', name: 'Bảo trì', subtotalVnd: '50.000.000', vatPercent: '8', installments: defaultSplit('54000000') };
    assert.deepEqual(toManualBody(f, 'c1'), { contractNo: 'HD-1', name: 'Bảo trì', signedOn: T, customerId: 'c1', subtotalVnd: '50000000', vatPercent: 8,
      installments: [{ name: 'Tạm ứng', amountVnd: '16200000', dueDate: null }, { name: 'Trước giao hàng', amountVnd: '37800000', dueDate: null }] });
  });
});

const C = { id: 'k1', version: 4, contractNo: 'HD-1', name: 'Bảo trì', signedOn: '2026-12-20', signedUrl: 'https://d.vn/x', note: null, totalVnd: '54000000',
  installments: [{ id: 'i1', seq: 1, name: 'Tạm ứng', amountVnd: '16200000', dueDate: null }, { id: 'i2', seq: 2, name: 'Trước giao hàng', amountVnd: '37800000', dueDate: '2027-01-15' }],
  can: { update: true, editInstallments: true, manage: false } };
describe('sửa hợp đồng', () => {
  it('biểu mẫu sửa lấy từ hợp đồng; không đổi gì => không gửi gì ngoài version', () => {
    const f = editForm(C);
    assert.deepEqual(f.installments.map((i) => [i.name, i.amountVnd, i.dueDate]), [['Tạm ứng', '16.200.000', ''], ['Trước giao hàng', '37.800.000', '2027-01-15']]);
    assert.deepEqual(validateEdit(f, C, T), {});
    assert.equal(toUpdateBody(f, C), null);
  });
  it('chỉ gửi trường đã đổi; xoá link => gửi null; đổi đợt => gửi cả danh sách đợt', () => {
    const f = editForm(C);
    assert.deepEqual(toUpdateBody({ ...f, name: 'Bảo trì 2027', signedUrl: '' }, C), { version: 4, name: 'Bảo trì 2027', signedUrl: null });
    const g = { ...f, installments: [{ ...f.installments[0], dueDate: '2026-12-30' }, f.installments[1]] };
    assert.deepEqual(toUpdateBody(g, C), { version: 4, installments: [{ name: 'Tạm ứng', amountVnd: '16200000', dueDate: '2026-12-30' }, { name: 'Trước giao hàng', amountVnd: '37800000', dueDate: '2027-01-15' }] });
  });
  it('không được sửa đợt (đã có lần thu, không phải Quản trị) => không kiểm, không gửi đợt', () => {
    const locked = { ...C, can: { update: true, editInstallments: false } };
    const f = { ...editForm(locked), name: 'Tên mới', installments: [] };
    assert.deepEqual(validateEdit(f, locked, T), {});
    assert.deepEqual(toUpdateBody(f, locked), { version: 4, name: 'Tên mới' });
  });
  it('tổng các đợt sau khi sửa phải bằng giá trị hợp đồng', () => {
    const f = editForm(C);
    assert.ok(validateEdit({ ...f, installments: [f.installments[0]] }, C, T).installments);
    assert.ok(validateEdit({ ...f, contractNo: ' ' }, C, T).contractNo);
  });
});
