import { ArgumentsHost, BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { DomainException } from '../errors/domain.exception';
import { AllExceptionsFilter } from './all-exceptions.filter';

function run(exception: unknown, url = '/api/v1/x?secret=1') {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const req = { originalUrl: url, method: 'GET', requestId: 'rid-1' };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0] as number, body: res.json.mock.calls[0][0] as Record<string, any> };
}

describe('AllExceptionsFilter (B1.2.3, cộng thêm vào B1.1)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('giữ nguyên các trường B1.1 và thêm error.code', () => {
    const { status, body } = run(new NotFoundException());
    expect(status).toBe(404);
    expect(body.statusCode).toBe(404);
    expect(body.message).toBe('Không tìm thấy đường dẫn yêu cầu.');
    expect(body.path).toBe('/api/v1/x');
    expect(body.requestId).toBe('rid-1');
    expect(typeof body.timestamp).toBe('string');
    expect(body.error).toEqual({ code: 'NOT_FOUND', message: 'Không tìm thấy đường dẫn yêu cầu.' });
  });
  it('400 từ ValidationPipe: details là mảng ở cả hai nơi', () => {
    const { body } = run(new BadRequestException(['tên quá ngắn', 'thiếu điện thoại']));
    expect(body.details).toEqual(['tên quá ngắn', 'thiếu điện thoại']);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details).toEqual(['tên quá ngắn', 'thiếu điện thoại']);
  });
  it('DomainException: mã và thông điệp riêng; details đối tượng chỉ nằm trong error', () => {
    const { status, body } = run(new DomainException(409, 'CUSTOMER_DUPLICATE_TAX_ID', 'Trùng MST.', { visibleConflict: null }));
    expect(status).toBe(409);
    expect(body.message).toBe('Trùng MST.');
    expect(body.error).toEqual({ code: 'CUSTOMER_DUPLICATE_TAX_ID', message: 'Trùng MST.', details: { visibleConflict: null } });
    expect(body.details).toBeUndefined();
  });
  it('lỗi lạ -> 500 thông điệp chung, không lộ nội dung', () => {
    const { status, body } = run(new Error('postgresql://u:pw@127.0.0.1/db password=hunter2'));
    expect(status).toBe(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toMatch(/postgres|hunter2|password|stack/i);
  });
  it('lỗi Prisma nhận diện được -> lỗi nghiệp vụ, không lộ tên constraint', () => {
    const { status, body } = run({ code: 'P2002', message: 'Unique constraint failed uq_customer_tax_id_active', meta: { target: ['uq_customer_tax_id_active'] } });
    expect(status).toBe(409);
    expect(body.error.code).toBe('CUSTOMER_DUPLICATE_TAX_ID');
    expect(JSON.stringify(body)).not.toMatch(/uq_customer|constraint failed/i);
  });
  // P1: hai mã 503 của module accounts phải tới được giao diện (để hiện "chưa được bật"), mọi 5xx khác vẫn bị che như cũ.
  it('503 ACCOUNT_ADMIN_UNAVAILABLE / SYSTEM_REQUESTER_UNAVAILABLE giữ mã và thông điệp riêng', () => {
    for (const code of ['ACCOUNT_ADMIN_UNAVAILABLE', 'SYSTEM_REQUESTER_UNAVAILABLE']) {
      const { status, body } = run(new DomainException(503, code, 'Chưa bật.'));
      expect(status).toBe(503);
      expect(body.error).toEqual({ code, message: 'Chưa bật.' });
      expect(body.message).toBe('Chưa bật.');
    }
  });
  // BIZ-02: 503 QUICK_RETRY_LATER của POST /quotes/quick phải tới được giao diện kèm retryable (gửi lại đúng khoá cũ là an toàn).
  it('503 QUICK_RETRY_LATER giữ mã, thông điệp và details.retryable', () => {
    const { status, body } = run(new DomainException(503, 'QUICK_RETRY_LATER', 'Hệ thống đang bận.', { retryable: true }));
    expect(status).toBe(503);
    expect(body.error).toEqual({ code: 'QUICK_RETRY_LATER', message: 'Hệ thống đang bận.', details: { retryable: true } });
  });
  // PR287-R1-BIZ-02: không kiểm lại được khoá => giao diện phải biết "chưa rõ đã lưu chưa" để gửi lại đúng khoá cũ, không báo "chưa lưu".
  it('503 QUICK_OUTCOME_UNKNOWN giữ mã, thông điệp và details', () => {
    const { status, body } = run(new DomainException(503, 'QUICK_OUTCOME_UNKNOWN', 'Chưa xác nhận được.', { retryable: true, outcomeUnknown: true }));
    expect(status).toBe(503);
    expect(body.error).toEqual({ code: 'QUICK_OUTCOME_UNKNOWN', message: 'Chưa xác nhận được.', details: { retryable: true, outcomeUnknown: true } });
  });
  it('503 với mã khác và mọi 5xx khác vẫn là INTERNAL_ERROR, thông điệp chung', () => {
    const a = run(new DomainException(503, 'MA_KHAC', 'noi dung noi bo'));
    expect(a.status).toBe(503);
    expect(a.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(a.body)).not.toContain('noi dung noi bo');
    const b = run(new DomainException(500, 'ACCOUNT_ADMIN_UNAVAILABLE', 'noi dung noi bo'));
    expect(b.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(b.body)).not.toContain('noi dung noi bo');
  });
});
