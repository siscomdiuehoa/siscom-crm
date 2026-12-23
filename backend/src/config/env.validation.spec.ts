import { validateEnv } from './env.validation';

// Giá trị giả, chỉ dùng cho test (không phải bí mật thật).
const BASE = { DATABASE_URL: 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_test_unit?schema=public' };
const SECRET = 'unit-test-secret-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SECRET_PREV = 'unit-test-secret-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const run = (o: Record<string, unknown> = {}) => validateEnv({ ...BASE, ...o });
const errorOf = (o: Record<string, unknown>): string => {
  try { run(o); } catch (e) { return (e as Error).message; }
  throw new Error('expected validateEnv to throw');
};

describe('validateEnv — biến xác thực (B1.3.2-A)', () => {
  it('không có biến auth: vẫn hợp lệ (JWT_ACCESS_SECRET chưa bắt buộc ở gói A), trả mặc định an toàn', () => {
    const env = run();
    expect(env.JWT_ACCESS_SECRET).toBeUndefined();
    expect(env.JWT_ACCESS_SECRET_PREV).toBeUndefined();
    expect(env.ACCESS_TTL_SECONDS).toBe(600);
    expect(env.REFRESH_IDLE_DAYS).toBe(7);
    expect(env.REFRESH_ABS_DAYS).toBe(30);
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.AUTH_ALLOWED_ORIGIN_LIST).toEqual(env.CORS_ORIGIN_LIST);
  });

  it('không đổi kết quả các biến cũ', () => {
    const env = run({ PORT: '3001', LOG_LEVEL: 'warn' });
    expect(env.PORT).toBe(3001);
    expect(env.NODE_ENV).toBe('development');
    expect(env.LOG_LEVELS).toEqual(['error', 'fatal', 'warn']);
  });

  it('nhận JWT_ACCESS_SECRET >= 32 byte và khóa cũ khác khóa hiện tại', () => {
    const env = run({ JWT_ACCESS_SECRET: SECRET, JWT_ACCESS_SECRET_PREV: SECRET_PREV });
    expect(env.JWT_ACCESS_SECRET).toBe(SECRET);
    expect(env.JWT_ACCESS_SECRET_PREV).toBe(SECRET_PREV);
  });

  it('từ chối khóa ngắn, chỉ nêu TÊN biến, không in giá trị', () => {
    const short = 'short-secret-value-123';
    const msg = errorOf({ JWT_ACCESS_SECRET: short });
    expect(msg).toContain('JWT_ACCESS_SECRET phải dài tối thiểu 32 byte');
    expect(msg).not.toContain(short);
  });

  it('từ chối khóa mẫu CHANGE_ME và không in giá trị', () => {
    const sample = 'CHANGE_ME_' + 'x'.repeat(40);
    const msg = errorOf({ JWT_ACCESS_SECRET: sample });
    expect(msg).toContain('JWT_ACCESS_SECRET vẫn là giá trị mẫu');
    expect(msg).not.toContain(sample);
  });

  it('từ chối JWT_ACCESS_SECRET_PREV khi thiếu khóa hiện tại hoặc trùng khóa hiện tại', () => {
    expect(errorOf({ JWT_ACCESS_SECRET_PREV: SECRET_PREV })).toContain('JWT_ACCESS_SECRET_PREV chỉ dùng khi đã có JWT_ACCESS_SECRET');
    const msg = errorOf({ JWT_ACCESS_SECRET: SECRET, JWT_ACCESS_SECRET_PREV: SECRET });
    expect(msg).toContain('JWT_ACCESS_SECRET_PREV phải khác JWT_ACCESS_SECRET');
    expect(msg).not.toContain(SECRET);
  });

  it('kiểm tra khoảng thời hạn token/phiên', () => {
    expect(run({ ACCESS_TTL_SECONDS: '900', REFRESH_IDLE_DAYS: '3', REFRESH_ABS_DAYS: '14' })).toMatchObject({ ACCESS_TTL_SECONDS: 900, REFRESH_IDLE_DAYS: 3, REFRESH_ABS_DAYS: 14 });
    expect(errorOf({ ACCESS_TTL_SECONDS: '59' })).toContain('ACCESS_TTL_SECONDS phải là số nguyên từ 60 đến 3600');
    expect(errorOf({ ACCESS_TTL_SECONDS: 'abc' })).toContain('ACCESS_TTL_SECONDS');
    expect(errorOf({ REFRESH_IDLE_DAYS: '0' })).toContain('REFRESH_IDLE_DAYS phải là số nguyên từ 1 đến 30');
    expect(errorOf({ REFRESH_ABS_DAYS: '91' })).toContain('REFRESH_ABS_DAYS phải là số nguyên từ 1 đến 90');
    expect(errorOf({ REFRESH_IDLE_DAYS: '10', REFRESH_ABS_DAYS: '5' })).toContain('REFRESH_IDLE_DAYS không được lớn hơn REFRESH_ABS_DAYS');
  });

  it('COOKIE_SECURE: chỉ true/false; production cấm false', () => {
    expect(run({ COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(false);
    expect(errorOf({ COOKIE_SECURE: 'yes' })).toContain('COOKIE_SECURE phải là true hoặc false');
    expect(errorOf({ NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.vn', COOKIE_SECURE: 'false' })).toContain('production không được đặt COOKIE_SECURE=false');
  });

  it('AUTH_ALLOWED_ORIGINS: danh sách riêng hợp lệ; cấm * và URL có đường dẫn', () => {
    expect(run({ AUTH_ALLOWED_ORIGINS: 'https://crm.example.vn, http://localhost:5173' }).AUTH_ALLOWED_ORIGIN_LIST).toEqual(['https://crm.example.vn', 'http://localhost:5173']);
    expect(errorOf({ AUTH_ALLOWED_ORIGINS: '*' })).toContain('AUTH_ALLOWED_ORIGINS không được dùng *');
    expect(errorOf({ AUTH_ALLOWED_ORIGINS: 'https://crm.example.vn/app' })).toContain('AUTH_ALLOWED_ORIGINS có giá trị sai định dạng');
    expect(errorOf({ AUTH_ALLOWED_ORIGINS: 'not a url' })).toContain('AUTH_ALLOWED_ORIGINS có giá trị không phải URL hợp lệ');
  });

  it('TRUST_PROXY: false/loopback/1..5; từ chối true', () => {
    expect(run({ TRUST_PROXY: 'loopback' }).TRUST_PROXY).toBe('loopback');
    expect(run({ TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(errorOf({ TRUST_PROXY: 'true' })).toContain('TRUST_PROXY phải là false, loopback hoặc số nguyên từ 1 đến 5');
    expect(errorOf({ TRUST_PROXY: '6' })).toContain('TRUST_PROXY');
  });
});

describe('validateEnv — biến AI (R1-3)', () => {
  it('mặc định: adapter giả tắt, thời gian chờ 60 giây', () => {
    const env = run();
    expect(env.AI_FAKE_PROVIDER_ENABLED).toBe(false);
    expect(env.AI_PROVIDER_TIMEOUT_MS).toBe(60000);
  });

  it('nhận giá trị hợp lệ', () => {
    const env = run({ AI_FAKE_PROVIDER_ENABLED: 'true', AI_PROVIDER_TIMEOUT_MS: '15000' });
    expect(env.AI_FAKE_PROVIDER_ENABLED).toBe(true);
    expect(env.AI_PROVIDER_TIMEOUT_MS).toBe(15000);
  });

  it('production không được bật adapter giả', () => {
    const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
    expect(errorOf({ ...prod, AI_FAKE_PROVIDER_ENABLED: 'true' })).toContain('AI_FAKE_PROVIDER_ENABLED');
    expect(run({ ...prod, AI_FAKE_PROVIDER_ENABLED: 'false' }).AI_FAKE_PROVIDER_ENABLED).toBe(false);
  });

  it('từ chối giá trị sai', () => {
    expect(errorOf({ AI_FAKE_PROVIDER_ENABLED: 'yes' })).toContain('AI_FAKE_PROVIDER_ENABLED phải là true hoặc false');
    expect(errorOf({ AI_PROVIDER_TIMEOUT_MS: '500' })).toContain('AI_PROVIDER_TIMEOUT_MS');
    expect(errorOf({ AI_PROVIDER_TIMEOUT_MS: '999999' })).toContain('AI_PROVIDER_TIMEOUT_MS');
    expect(errorOf({ AI_PROVIDER_TIMEOUT_MS: 'abc' })).toContain('AI_PROVIDER_TIMEOUT_MS');
  });
});

describe('validateEnv — API trò chuyện AI (R1-5b-2)', () => {
  it('mặc định: API tắt, bộ quét bật (chỉ chạy khi module được nạp)', () => {
    const env = run();
    expect(env.AI_CHAT_ENABLED).toBe(false);
    expect(env.AI_SWEEPER_ENABLED).toBe(true);
  });
  it('nhận giá trị hợp lệ, từ chối giá trị sai', () => {
    expect(run({ AI_CHAT_ENABLED: 'TRUE', AI_SWEEPER_ENABLED: 'false' })).toMatchObject({ AI_CHAT_ENABLED: true, AI_SWEEPER_ENABLED: false });
    expect(errorOf({ AI_CHAT_ENABLED: '1' })).toContain('AI_CHAT_ENABLED phải là true hoặc false');
    expect(errorOf({ AI_SWEEPER_ENABLED: 'on' })).toContain('AI_SWEEPER_ENABLED phải là true hoặc false');
  });
  it('production chưa được bật API trò chuyện AI', () => {
    const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
    expect(errorOf({ ...prod, AI_CHAT_ENABLED: 'true' })).toContain('AI_CHAT_ENABLED');
    expect(run({ ...prod, AI_CHAT_ENABLED: 'false' }).AI_CHAT_ENABLED).toBe(false);
  });
});

describe('validateEnv — adapter Anthropic (R1-4)', () => {
  // Giá trị giả cho test, không phải khoá thật.
  const KEY = 'unit-test-only-not-a-real-key-000000';

  it('mặc định: tắt, không có khoá', () => {
    const env = run();
    expect(env.AI_ANTHROPIC_ENABLED).toBe(false);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('bật ở môi trường phát triển khi có khoá hợp lệ', () => {
    const env = run({ AI_ANTHROPIC_ENABLED: 'true', ANTHROPIC_API_KEY: ` ${KEY} ` });
    expect(env.AI_ANTHROPIC_ENABLED).toBe(true);
    expect(env.ANTHROPIC_API_KEY).toBe(KEY);
  });

  it('bật mà thiếu khoá thì từ chối khởi động', () => {
    expect(errorOf({ AI_ANTHROPIC_ENABLED: 'true' })).toContain('Thiếu ANTHROPIC_API_KEY');
  });

  it('production không được bật adapter Anthropic ở R1-4, kể cả khi có khoá', () => {
    const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
    expect(errorOf({ ...prod, AI_ANTHROPIC_ENABLED: 'true', ANTHROPIC_API_KEY: KEY })).toContain('AI_ANTHROPIC_ENABLED');
    expect(run({ ...prod, AI_ANTHROPIC_ENABLED: 'false' }).AI_ANTHROPIC_ENABLED).toBe(false);
  });

  it('giá trị sai bị từ chối và thông báo lỗi không bao giờ chứa khoá', () => {
    expect(errorOf({ AI_ANTHROPIC_ENABLED: 'yes' })).toContain('AI_ANTHROPIC_ENABLED phải là true hoặc false');
    for (const bad of ['ngan', `${KEY} co dau cach`, `${KEY}\nx-evil: 1`, 'CHANGE_ME_CHANGE_ME_CHANGE_ME', 'k'.repeat(400)]) {
      const msg = errorOf({ AI_ANTHROPIC_ENABLED: 'true', ANTHROPIC_API_KEY: bad });
      expect(msg).toContain('ANTHROPIC_API_KEY');
      if (bad.length > 8) expect(msg).not.toContain(bad);
    }
    // Khoá sai dạng bị bắt cả khi adapter đang tắt, để lỗi cấu hình lộ ra sớm.
    expect(errorOf({ ANTHROPIC_API_KEY: 'ngan' })).toContain('ANTHROPIC_API_KEY');
  });
});

// T1 (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026): gõ tự do tới AI thật CHỈ trên bản thử cục bộ.
describe('validateEnv — gõ tự do tới AI thật trên bản thử (T1)', () => {
  const TRIAL_DB = { DATABASE_URL: 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_test_unit_t1?schema=public' };
  it('mặc định: tắt', () => {
    expect(run().AI_TRIAL_FREE_INPUT_ENABLED).toBe(false);
  });
  it('nhận true khi database là database thử siscom_crm_test_*', () => {
    expect(run({ ...TRIAL_DB, AI_TRIAL_FREE_INPUT_ENABLED: 'true' }).AI_TRIAL_FREE_INPUT_ENABLED).toBe(true);
  });
  it('từ chối giá trị sai', () => {
    expect(errorOf({ AI_TRIAL_FREE_INPUT_ENABLED: 'yes' })).toContain('AI_TRIAL_FREE_INPUT_ENABLED phải là true hoặc false');
  });
  it('production: không được bật', () => {
    const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
    expect(errorOf({ ...TRIAL_DB, ...prod, AI_TRIAL_FREE_INPUT_ENABLED: 'true' })).toContain('AI_TRIAL_FREE_INPUT_ENABLED');
    expect(run({ ...prod, AI_TRIAL_FREE_INPUT_ENABLED: 'false' }).AI_TRIAL_FREE_INPUT_ENABLED).toBe(false);
  });
  it('database không phải database thử: không được bật', () => {
    const msg = errorOf({ DATABASE_URL: 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_prod?schema=public', AI_TRIAL_FREE_INPUT_ENABLED: 'true' });
    expect(msg).toContain('AI_TRIAL_FREE_INPUT_ENABLED');
    expect(msg).toContain('siscom_crm_test_');
    expect(msg).not.toContain('unit-test-only');
  });
});

// Đọc tệp báo giá (Owner chốt 10/12/2026): công tắc riêng, mặc định TẮT ở mọi môi trường (thiết kế C.2.4a). Bật ở production
// cần K7 + Owner duyệt riêng, nên production bị từ chối khi bật.
describe('validateEnv — đọc tệp của khách trong trang Tạo báo giá', () => {
  it('mặc định: tắt', () => {
    expect(run().QUOTE_FILE_READER_ENABLED).toBe(false);
  });
  it('nhận true ngoài production', () => {
    expect(run({ QUOTE_FILE_READER_ENABLED: 'true' }).QUOTE_FILE_READER_ENABLED).toBe(true);
  });
  it('từ chối giá trị sai', () => {
    expect(errorOf({ QUOTE_FILE_READER_ENABLED: '1' })).toContain('QUOTE_FILE_READER_ENABLED phải là true hoặc false');
  });
  it('production: không được bật', () => {
    const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
    expect(errorOf({ ...prod, QUOTE_FILE_READER_ENABLED: 'true' })).toContain('QUOTE_FILE_READER_ENABLED');
    expect(run({ ...prod, QUOTE_FILE_READER_ENABLED: 'false' }).QUOTE_FILE_READER_ENABLED).toBe(false);
  });
});

describe('validateEnv — nút Tải bảng giá (PRICE_LIST_UPLOAD_ENABLED, K7)', () => {
  const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
  const ok = () => ({ ok: true as const });
  const bad = () => ({ ok: false as const, reason: 'SWAP_ALLOWED' as const });
  it('mặc định: tắt', () => {
    expect(run().PRICE_LIST_UPLOAD_ENABLED).toBe(false);
  });
  it('từ chối giá trị sai', () => {
    expect(errorOf({ PRICE_LIST_UPLOAD_ENABLED: 'yes' })).toContain('PRICE_LIST_UPLOAD_ENABLED phải là true hoặc false');
  });
  it('ngoài production: bật được, không cần kiểm hệ điều hành', () => {
    expect(validateEnv({ ...BASE, PRICE_LIST_UPLOAD_ENABLED: 'true' }, bad).PRICE_LIST_UPLOAD_ENABLED).toBe(true);
  });
  it('production + đủ điều kiện K7 => bật', () => {
    expect(validateEnv({ ...BASE, ...prod, PRICE_LIST_UPLOAD_ENABLED: 'true' }, ok).PRICE_LIST_UPLOAD_ENABLED).toBe(true);
  });
  it('production + thiếu điều kiện K7 => TẮT (CRM vẫn khởi động, không báo lỗi cấu hình)', () => {
    const r = validateEnv({ ...BASE, ...prod, PRICE_LIST_UPLOAD_ENABLED: 'true' }, bad);
    expect(r.PRICE_LIST_UPLOAD_ENABLED).toBe(false);
    expect(r.PRICE_LIST_UPLOAD_BLOCKED).toBe('SWAP_ALLOWED');
  });
  it('không đụng công tắc đọc tệp của khách: production vẫn cấm QUOTE_FILE_READER_ENABLED', () => {
    expect(errorOf({ ...prod, PRICE_LIST_UPLOAD_ENABLED: 'true', QUOTE_FILE_READER_ENABLED: 'true' })).toContain('QUOTE_FILE_READER_ENABLED');
  });
});

describe('validateEnv — AI đọc tệp trên production (AI_PRODUCTION_FILE_READER, Owner chốt 21/12/2026)', () => {
  const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
  const ok = () => ({ ok: true as const });
  const bad = () => ({ ok: false as const, reason: 'OOM_POLICY' as const });
  const KEY = 'unit-test-only-key-aaaaaaaaaaaaaaaa';
  const all = { AI_PRODUCTION_FILE_READER: 'true', QUOTE_FILE_READER_ENABLED: 'true', AI_CHAT_ENABLED: 'true', AI_ANTHROPIC_ENABLED: 'true', ANTHROPIC_API_KEY: KEY };
  it('mặc định: tắt', () => {
    expect(run().AI_PRODUCTION_FILE_READER).toBe(false);
  });
  it('từ chối giá trị sai', () => {
    expect(errorOf({ AI_PRODUCTION_FILE_READER: 'on' })).toContain('AI_PRODUCTION_FILE_READER phải là true hoặc false');
  });
  it('production + công tắc + đủ K7 => mở đọc tệp, Agent, Anthropic', () => {
    const r = validateEnv({ ...BASE, ...prod, ...all }, ok);
    expect(r.AI_PRODUCTION_FILE_READER).toBe(true);
    expect(r.QUOTE_FILE_READER_ENABLED).toBe(true);
    expect(r.AI_CHAT_ENABLED).toBe(true);
    expect(r.AI_ANTHROPIC_ENABLED).toBe(true);
  });
  it('production + công tắc + thiếu K7 => TẮT cả ba kèm lý do, CRM vẫn khởi động', () => {
    const r = validateEnv({ ...BASE, ...prod, ...all }, bad);
    expect(r.AI_PRODUCTION_FILE_READER).toBe(false);
    expect(r.AI_PRODUCTION_BLOCKED).toBe('OOM_POLICY');
    expect(r.QUOTE_FILE_READER_ENABLED).toBe(false);
    expect(r.AI_CHAT_ENABLED).toBe(false);
    expect(r.AI_ANTHROPIC_ENABLED).toBe(false);
  });
  it('production không có công tắc: vẫn cấm như cũ', () => {
    const { AI_PRODUCTION_FILE_READER: _x, ...rest } = all;
    const msg = (() => { try { validateEnv({ ...BASE, ...prod, ...rest }, ok); } catch (e) { return (e as Error).message; } return ''; })();
    expect(msg).toContain('QUOTE_FILE_READER_ENABLED');
    expect(msg).toContain('AI_CHAT_ENABLED');
    expect(msg).toContain('AI_ANTHROPIC_ENABLED');
  });
  it('công tắc không mở adapter giả hay gõ tự do của bản thử ở production', () => {
    const msg = (o: Record<string, unknown>) => { try { validateEnv({ ...BASE, ...prod, ...all, ...o }, ok); } catch (e) { return (e as Error).message; } return ''; };
    expect(msg({ AI_FAKE_PROVIDER_ENABLED: 'true' })).toContain('AI_FAKE_PROVIDER_ENABLED');
    expect(msg({ AI_TRIAL_FREE_INPUT_ENABLED: 'true' })).toContain('AI_TRIAL_FREE_INPUT_ENABLED');
  });
  it('không bật cùng lúc với chế độ gõ tự do của bản thử', () => {
    expect(errorOf({ AI_PRODUCTION_FILE_READER: 'true', AI_TRIAL_FREE_INPUT_ENABLED: 'true' })).toContain('không bật cùng lúc');
  });
  it('ngoài production: bật được để thử trên bản thử, không cần K7', () => {
    expect(validateEnv({ ...BASE, AI_PRODUCTION_FILE_READER: 'true' }, bad).AI_PRODUCTION_FILE_READER).toBe(true);
  });
});

describe('validateEnv — AI đọc tệp chỉ Quản trị (AI_FILE_READER_ADMIN_ONLY; Owner cho mở cho Kinh doanh 23/12/2026)', () => {
  it('mặc định BẬT (chỉ Quản trị); chữ "false" trong tệp cấu hình phải thành giá trị false thật để công tắc có hiệu lực', () => {
    expect(run().AI_FILE_READER_ADMIN_ONLY).toBe(true);
    expect(run({ AI_FILE_READER_ADMIN_ONLY: 'true' }).AI_FILE_READER_ADMIN_ONLY).toBe(true);
    expect(run({ AI_FILE_READER_ADMIN_ONLY: 'false' }).AI_FILE_READER_ADMIN_ONLY).toBe(false);
    expect(run({ AI_FILE_READER_ADMIN_ONLY: 'FALSE' }).AI_FILE_READER_ADMIN_ONLY).toBe(false);
  });
  it('từ chối giá trị sai', () => {
    expect(errorOf({ AI_FILE_READER_ADMIN_ONLY: 'off' })).toContain('AI_FILE_READER_ADMIN_ONLY phải là true hoặc false');
  });
});

describe('validateEnv — AI đọc ảnh (AI_FILE_IMAGE_ENABLED, Owner chốt 22/12/2026)', () => {
  const prod = { NODE_ENV: 'production', CORS_ORIGINS: 'https://crm.example.test' };
  const ok = () => ({ ok: true as const });
  const bad = () => ({ ok: false as const, reason: 'OOM_POLICY' as const });
  const all = { AI_PRODUCTION_FILE_READER: 'true', QUOTE_FILE_READER_ENABLED: 'true', AI_CHAT_ENABLED: 'true', AI_ANTHROPIC_ENABLED: 'true', ANTHROPIC_API_KEY: 'unit-test-only-key-aaaaaaaaaaaaaaaa' };
  it('mặc định tắt; từ chối giá trị sai', () => {
    expect(run().AI_FILE_IMAGE_ENABLED).toBe(false);
    expect(errorOf({ AI_FILE_IMAGE_ENABLED: 'on' })).toContain('AI_FILE_IMAGE_ENABLED phải là true hoặc false');
  });
  it('ngoài production: bật được', () => {
    expect(run({ AI_FILE_IMAGE_ENABLED: 'true' }).AI_FILE_IMAGE_ENABLED).toBe(true);
  });
  it('production: chỉ bật khi công tắc đọc tệp production đang mở (đạt K7); không thì TẮT, CRM vẫn khởi động', () => {
    expect(validateEnv({ ...BASE, ...prod, ...all, AI_FILE_IMAGE_ENABLED: 'true' }, ok).AI_FILE_IMAGE_ENABLED).toBe(true);
    expect(validateEnv({ ...BASE, ...prod, ...all, AI_FILE_IMAGE_ENABLED: 'true' }, bad).AI_FILE_IMAGE_ENABLED).toBe(false);
    expect(validateEnv({ ...BASE, ...prod, AI_FILE_IMAGE_ENABLED: 'true' }, ok).AI_FILE_IMAGE_ENABLED).toBe(false);
  });
});
