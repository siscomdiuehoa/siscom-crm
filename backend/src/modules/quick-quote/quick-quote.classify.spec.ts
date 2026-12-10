import { DomainException } from '../../common/errors/domain.exception';
import { classifyQuickError, constraintOf, MAX_ATTEMPTS, retryDelayMs } from './quick-quote.classify';
import { prefixed } from './quick-quote.service';

// BIZ-02 (kế hoạch bản 3, mục 3.3.1): hàm phân loại lỗi là hàm thuần — kiểm riêng, không cần DB.
// Hình dạng lỗi lấy theo Prisma 7 + adapter pg (meta.driverAdapterError.cause) và theo lỗi pg thô (code SQLSTATE).
const adapter = (originalCode: string, extra: Record<string, unknown> = {}) => ({ code: 'P2010', meta: { driverAdapterError: { cause: { originalCode, ...extra } } } });

describe('classifyQuickError', () => {
  it('lỗi nghiệp vụ (DomainException, kể cả trùng mã số thuế đã đổi) => domain', () => {
    expect(classifyQuickError(new DomainException(409, 'CUSTOMER_DUPLICATE_TAX_ID', 'x')).kind).toBe('domain');
    expect(classifyQuickError(new DomainException(400, 'VALIDATION_FAILED', 'x')).kind).toBe('domain');
  });
  it('P2034 / 40001 / 40P01 => retry', () => {
    expect(classifyQuickError({ code: 'P2034' }).kind).toBe('retry');
    expect(classifyQuickError(adapter('40001')).kind).toBe('retry');
    expect(classifyQuickError(adapter('40P01')).kind).toBe('retry');
    expect(classifyQuickError({ code: '40001' }).kind).toBe('retry');
  });
  it('55P03 (chờ khoá quá hạn) => lock_timeout, không thử lại', () => {
    expect(classifyQuickError(adapter('55P03')).kind).toBe('lock_timeout');
  });
  it('trùng khoá chính báo giá => quote_pk (theo tên ràng buộc hoặc model Quote + trường id)', () => {
    expect(classifyQuickError(adapter('23505', { constraint: 'quote_pkey' })).kind).toBe('quote_pk');
    expect(classifyQuickError({ code: 'P2002', meta: { modelName: 'Quote', target: ['id'] } }).kind).toBe('quote_pk');
    expect(classifyQuickError({ code: 'P2002', meta: { modelName: 'Quote', driverAdapterError: { cause: { constraint: { fields: ['id'] } } } } }).kind).toBe('quote_pk');
    expect(classifyQuickError({ code: '23505', message: 'duplicate key value violates unique constraint "quote_pkey"' }).kind).toBe('quote_pk');
  });
  it('trùng ràng buộc khác => unique, giữ tên để đối chiếu nội bộ', () => {
    expect(classifyQuickError(adapter('23505', { constraint: 'uq_customer_tax_id_active' }))).toEqual({ kind: 'unique', constraint: 'uq_customer_tax_id_active' });
    expect(classifyQuickError({ code: 'P2002', meta: { modelName: 'Customer', target: ['tax_id'] } }).kind).toBe('unique');
    expect(classifyQuickError({ code: 'P2002', meta: { modelName: 'Quote', target: ['code'] } }).kind).toBe('unique');
  });
  it('tranh chấp "báo giá đang theo đuổi" (uq_quote_primary_per_opportunity) => retry', () => {
    expect(classifyQuickError(adapter('23505', { constraint: 'uq_quote_primary_per_opportunity' })).kind).toBe('retry');
  });
  it('mọi lỗi khác => other', () => {
    expect(classifyQuickError(new Error('mất kết nối')).kind).toBe('other');
    expect(classifyQuickError({ code: 'P2028' }).kind).toBe('other');
    expect(classifyQuickError(undefined).kind).toBe('other');
  });
  it('constraintOf đọc được dạng { index } của adapter', () => {
    expect(constraintOf({ meta: { driverAdapterError: { cause: { constraint: { index: 'quote_pkey' } } } } })).toBe('quote_pkey');
    expect(constraintOf({})).toBeNull();
  });
  it('thử tối đa 3 lần, chờ ngẫu nhiên 50–200 ms', () => {
    expect(MAX_ATTEMPTS).toBe(3);
    expect(retryDelayMs(() => 0)).toBe(50);
    expect(retryDelayMs(() => 0.999999)).toBe(200);
  });
});

describe('prefixed (tên ô có tiền tố theo phần)', () => {
  it('VALIDATION_FAILED: field được gắn tiền tố; chuỗi trần thành { field: tiền tố }', () => {
    const e = prefixed('opportunity.new', new DomainException(400, 'VALIDATION_FAILED', 'x', [{ field: 'typeId', message: 'm' }, 'chuỗi'])) as DomainException;
    expect(e.details).toEqual([{ field: 'opportunity.new.typeId', message: 'm' }, { field: 'opportunity.new', message: 'chuỗi' }]);
  });
  it('trùng mã số thuế của khách mới => 400 tại ô customer.new.taxId, mã con CUSTOMER_DUPLICATE_TAX_ID, giữ visibleConflict', () => {
    const e = prefixed('customer.new', new DomainException(409, 'CUSTOMER_DUPLICATE_TAX_ID', 'x', { visibleConflict: null })) as DomainException;
    expect(e.getStatus()).toBe(400);
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.details).toEqual([{ field: 'customer.new.taxId', code: 'CUSTOMER_DUPLICATE_TAX_ID', message: 'x', visibleConflict: null }]);
  });
  it('lỗi khác giữ nguyên đối tượng', () => {
    const orig = new DomainException(404, 'OPPORTUNITY_NOT_FOUND', 'x');
    expect(prefixed('quote', orig)).toBe(orig);
    const raw = new Error('x');
    expect(prefixed('quote', raw)).toBe(raw);
  });
});
