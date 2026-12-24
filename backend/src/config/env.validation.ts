import { osMemoryGuard, type OsGuardResult } from './os-memory-guard';
import { isTrialDatabaseUrl } from '../modules/ai/guard/approved-external-prompts';

type LogLevelName = 'log' | 'error' | 'warn' | 'debug' | 'verbose' | 'fatal';

const LEVELS: Record<string, LogLevelName[]> = {
  error: ['error', 'fatal'],
  warn: ['error', 'fatal', 'warn'],
  log: ['error', 'fatal', 'warn', 'log'],
  debug: ['error', 'fatal', 'warn', 'log', 'debug'],
  verbose: ['error', 'fatal', 'warn', 'log', 'debug', 'verbose'],
};
const DEFAULT_CORS = 'http://localhost:5173,http://127.0.0.1:5173';

// Kiem tra bien moi truong luc khoi dong. Thông báo lỗi chỉ nêu TÊN biến, không bao giờ in giá trị (tránh lộ mật khẩu).
export function validateEnv(raw: Record<string, unknown>, osGuard: () => OsGuardResult = () => osMemoryGuard()): Record<string, unknown> {
  const errors: string[] = [];
  const str = (k: string): string => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');

  const nodeEnv = str('NODE_ENV') || 'development';
  if (!['development', 'production', 'test'].includes(nodeEnv)) errors.push('NODE_ENV phải là development, production hoặc test');

  const host = str('HOST') || '127.0.0.1';
  const portRaw = str('PORT') || '3000';
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('PORT phải là số nguyên từ 1 đến 65535');

  const dbUrl = str('DATABASE_URL');
  if (!dbUrl) {
    errors.push('Thiếu DATABASE_URL (chạy scripts\\windows\\setup-db.bat để tạo file .env)');
  } else {
    try {
      const u = new URL(dbUrl);
      if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') errors.push('DATABASE_URL phải bắt đầu bằng postgresql://');
      if (!u.username) errors.push('DATABASE_URL thiếu tên tài khoản');
      if (decodeURIComponent(u.username).toLowerCase() === 'postgres') errors.push('DATABASE_URL không được dùng tài khoản postgres (superuser); hãy dùng siscom_app');
      if (u.pathname.length < 2) errors.push('DATABASE_URL thiếu tên database');
      if (decodeURIComponent(u.password).includes('CHANGE_ME')) errors.push('DATABASE_URL vẫn là mật khẩu mẫu; hãy chạy setup-db.bat');
    } catch {
      errors.push('DATABASE_URL sai định dạng (có thể mật khẩu chứa ký tự đặc biệt chưa mã hoá URL)');
    }
  }

  const corsRaw = str('CORS_ORIGINS');
  if (nodeEnv === 'production' && !corsRaw) errors.push('Môi trường production bắt buộc khai báo CORS_ORIGINS');
  const corsList = (corsRaw || DEFAULT_CORS).split(',').map((s) => s.trim()).filter(Boolean);
  for (const o of corsList) {
    if (o === '*') { errors.push('CORS_ORIGINS không được dùng *'); continue; }
    try {
      const u = new URL(o);
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.pathname !== '/') errors.push('CORS_ORIGINS có giá trị sai định dạng (cần dạng http://host:cổng, không có đường dẫn)');
    } catch {
      errors.push('CORS_ORIGINS có giá trị không phải URL hợp lệ');
    }
  }

  const level = (str('LOG_LEVEL') || 'log').toLowerCase();
  if (!LEVELS[level]) errors.push('LOG_LEVEL phải là error, warn, log, debug hoặc verbose');

  const auth = validateAuthEnv(str, nodeEnv, corsList, errors);

  const ai = validateAiEnv(str, nodeEnv, errors, osGuard);

  // Nút Tải bảng giá (Owner duyệt 15/12/2026, chỉ trang Bảng giá — Quản trị CRM). Công tắc riêng, mặc định TẮT. Production: chỉ bật khi
  // đạt K7 (os-memory-guard.ts); thiếu điều kiện thì TẮT kèm lý do — không báo lỗi cấu hình, để CRM vẫn khởi động.
  const uploadRaw = (str('PRICE_LIST_UPLOAD_ENABLED') || 'false').toLowerCase();
  if (uploadRaw !== 'true' && uploadRaw !== 'false') errors.push('PRICE_LIST_UPLOAD_ENABLED phải là true hoặc false');
  let uploadOn = uploadRaw === 'true';
  let uploadBlocked: string | undefined;
  if (uploadOn && nodeEnv === 'production') {
    const g = osGuard();
    if (!g.ok) { uploadOn = false; uploadBlocked = g.reason; }
  }

  if (errors.length) throw new Error('Cấu hình không hợp lệ:\n - ' + errors.join('\n - '));

  return { ...raw, NODE_ENV: nodeEnv, HOST: host, PORT: port, DATABASE_URL: dbUrl, CORS_ORIGIN_LIST: corsList, LOG_LEVELS: LEVELS[level], ...auth, ...ai, PRICE_LIST_UPLOAD_ENABLED: uploadOn, PRICE_LIST_UPLOAD_BLOCKED: uploadBlocked };
}

// SISCOM AI R1-3 và R1-4 (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 6). Khoá nhà cung cấp chỉ đọc từ biến môi trường, không lưu ở nơi nào khác.
// Adapter giả chỉ dành cho phát triển và kiểm thử — cấm bật ở production để không ai nhận câu trả lời giả như thật.
// Cùng mẫu với adapter: khoá là một chuỗi ký tự in được, không khoảng trắng, không xuống dòng (tránh chèn tiêu đề HTTP).
const ANTHROPIC_KEY_SHAPE = /^[!-~]{20,300}$/;

function validateAiEnv(str: (k: string) => string, nodeEnv: string, errors: string[], osGuard: () => OsGuardResult): Record<string, unknown> {
  // AI đọc tệp trên production (Owner chốt 21/12/2026: Q1 đọc tệp trước, Q2 chỉ Quản trị, Q6 K7). Công tắc riêng, mặc định TẮT.
  // Bật thì production được phép đặt QUOTE_FILE_READER_ENABLED, AI_CHAT_ENABLED, AI_ANTHROPIC_ENABLED = true, CHỈ khi đạt K7
  // (os-memory-guard.ts); thiếu K7 thì cả ba TẮT kèm lý do (CRM vẫn khởi động). Không mở adapter giả, không mở gõ tự do của bản thử.
  // Ngoài production: bật được (không cần K7) để thử đúng chế độ production trên bản thử.
  const prodReaderRaw = (str('AI_PRODUCTION_FILE_READER') || 'false').toLowerCase();
  if (prodReaderRaw !== 'true' && prodReaderRaw !== 'false') errors.push('AI_PRODUCTION_FILE_READER phải là true hoặc false');
  let prodReader = prodReaderRaw === 'true';
  let prodBlocked: string | undefined;
  if (prodReader && nodeEnv === 'production') {
    const g = osGuard();
    if (!g.ok) { prodReader = false; prodBlocked = g.reason; }
  }
  // Ở production, công tắc (đã qua K7) thay cho lệnh cấm; thiếu K7 thì ba công tắc dưới bị ép TẮT thay vì báo lỗi.
  const prodOpen = nodeEnv !== 'production' || prodReader;
  const prodForced = nodeEnv === 'production' && prodReaderRaw === 'true' && !prodReader;

  const fakeRaw = (str('AI_FAKE_PROVIDER_ENABLED') || 'false').toLowerCase();
  if (fakeRaw !== 'true' && fakeRaw !== 'false') errors.push('AI_FAKE_PROVIDER_ENABLED phải là true hoặc false');
  if (nodeEnv === 'production' && fakeRaw === 'true') errors.push('Môi trường production không được đặt AI_FAKE_PROVIDER_ENABLED=true');

  const timeoutRaw = str('AI_PROVIDER_TIMEOUT_MS');
  const timeout = timeoutRaw ? Number(timeoutRaw) : 60000;
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 300000) errors.push('AI_PROVIDER_TIMEOUT_MS phải là số nguyên từ 1000 đến 300000');

  // R1-4: adapter thật cho Anthropic. Mặc định tắt. Chưa được phép bật ở production: bật thì backend từ chối khởi động;
  // gỡ điều kiện này là một PR riêng sau khi Owner duyệt. Thông báo lỗi chỉ nêu TÊN biến, không bao giờ in giá trị khoá.
  const anthropicRaw = (str('AI_ANTHROPIC_ENABLED') || 'false').toLowerCase();
  if (anthropicRaw !== 'true' && anthropicRaw !== 'false') errors.push('AI_ANTHROPIC_ENABLED phải là true hoặc false');
  if (!prodOpen && !prodForced && anthropicRaw === 'true') errors.push('Môi trường production chưa được phép đặt AI_ANTHROPIC_ENABLED=true');
  const anthropicKey = str('ANTHROPIC_API_KEY');
  if (anthropicKey && (!ANTHROPIC_KEY_SHAPE.test(anthropicKey) || anthropicKey.includes('CHANGE_ME'))) errors.push('ANTHROPIC_API_KEY sai định dạng (20 đến 300 ký tự in được, không có khoảng trắng) hoặc vẫn là giá trị mẫu');
  if (anthropicRaw === 'true' && !anthropicKey) errors.push('Thiếu ANTHROPIC_API_KEY khi AI_ANTHROPIC_ENABLED=true');

  // R1-5b-2: API trò chuyện AI. Mặc định TẮT: module AI không được nạp và mọi đường /api/v1/ai/* trả 404. Bộ quét lượt treo
  // chạy cùng module (mặc định bật khi module được nạp; đặt false để tắt riêng bộ quét).
  const chatRaw = (str('AI_CHAT_ENABLED') || 'false').toLowerCase();
  if (chatRaw !== 'true' && chatRaw !== 'false') errors.push('AI_CHAT_ENABLED phải là true hoặc false');
  // Chưa được phép bật Agent ở production (cùng hai lớp chặn như adapter giả / Anthropic): gỡ là một PR riêng sau khi Owner duyệt.
  if (!prodOpen && !prodForced && chatRaw === 'true') errors.push('Môi trường production chưa được phép đặt AI_CHAT_ENABLED=true');
  const sweeperRaw = (str('AI_SWEEPER_ENABLED') || 'true').toLowerCase();
  if (sweeperRaw !== 'true' && sweeperRaw !== 'false') errors.push('AI_SWEEPER_ENABLED phải là true hoặc false');

  // T1 (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026): gõ tự do tới AI thật CHỈ trên bản thử cục bộ. Mặc định
  // tắt; production cấm; chỉ nhận khi DATABASE_URL trỏ tới database thử siscom_crm_test_*. Lớp chặn thứ hai nằm trong
  // buildApprovedExternal (cùng ba điều kiện), nên bỏ qua validateEnv cũng không bật được ở production.
  const trialFreeRaw = (str('AI_TRIAL_FREE_INPUT_ENABLED') || 'false').toLowerCase();
  if (trialFreeRaw !== 'true' && trialFreeRaw !== 'false') errors.push('AI_TRIAL_FREE_INPUT_ENABLED phải là true hoặc false');
  if (trialFreeRaw === 'true' && nodeEnv === 'production') errors.push('Môi trường production không được đặt AI_TRIAL_FREE_INPUT_ENABLED=true');
  if (trialFreeRaw === 'true' && !isTrialDatabaseUrl(str('DATABASE_URL'))) errors.push('AI_TRIAL_FREE_INPUT_ENABLED=true chỉ dùng được với database thử (tên bắt đầu bằng siscom_crm_test_)');
  if (trialFreeRaw === 'true' && prodReaderRaw === 'true') errors.push('AI_PRODUCTION_FILE_READER và AI_TRIAL_FREE_INPUT_ENABLED không bật cùng lúc');

  // Đọc tệp của khách trong trang Tạo báo giá (Owner chốt 10/12/2026). Công tắc riêng, mặc định TẮT ở mọi môi trường (thiết kế
  // đọc tệp C.2.4a): tắt thì đường đọc tệp trả mã cố định và không sinh tiến trình con. Production cần K7 + Owner duyệt riêng.
  const fileReaderRaw = (str('QUOTE_FILE_READER_ENABLED') || 'false').toLowerCase();
  if (fileReaderRaw !== 'true' && fileReaderRaw !== 'false') errors.push('QUOTE_FILE_READER_ENABLED phải là true hoặc false');
  if (fileReaderRaw === 'true' && !prodOpen && !prodForced) errors.push('Môi trường production chưa được phép đặt QUOTE_FILE_READER_ENABLED=true');

  // AI đọc ẢNH yêu cầu báo giá (Owner chốt 22/12/2026). Công tắc riêng, mặc định TẮT. Ảnh không quét được bằng bộ chặn chữ,
  // nên bật công tắc này là chấp nhận ảnh của khách đi tới nhà cung cấp AI (người dùng vẫn phải xác nhận từng ảnh).
  // Production: chỉ có hiệu lực khi công tắc đọc tệp production đang mở (đã đạt K7); không thì tắt, không báo lỗi.
  const imageRaw = (str('AI_FILE_IMAGE_ENABLED') || 'false').toLowerCase();
  if (imageRaw !== 'true' && imageRaw !== 'false') errors.push('AI_FILE_IMAGE_ENABLED phải là true hoặc false');

  // AI đọc tệp trên production chỉ cho Quản trị CRM (Owner chốt 21/12/2026, Q2). Mặc định BẬT; đặt false để mở cho người có quyền tạo báo giá
  // (Owner cho mở 23/12/2026). Phải đổi chữ trong tệp cấu hình thành boolean: quote-file.service so sánh === false.
  const adminOnlyRaw = (str('AI_FILE_READER_ADMIN_ONLY') || 'true').toLowerCase();
  if (adminOnlyRaw !== 'true' && adminOnlyRaw !== 'false') errors.push('AI_FILE_READER_ADMIN_ONLY phải là true hoặc false');

  return {
    AI_FILE_READER_ADMIN_ONLY: adminOnlyRaw !== 'false',
    AI_FILE_IMAGE_ENABLED: imageRaw === 'true' && (nodeEnv !== 'production' || prodReader),
    AI_PRODUCTION_FILE_READER: prodReader,
    AI_PRODUCTION_BLOCKED: prodBlocked,
    QUOTE_FILE_READER_ENABLED: fileReaderRaw === 'true' && !prodForced,
    AI_FAKE_PROVIDER_ENABLED: fakeRaw === 'true',
    AI_PROVIDER_TIMEOUT_MS: timeout,
    AI_ANTHROPIC_ENABLED: anthropicRaw === 'true' && !prodForced,
    ANTHROPIC_API_KEY: anthropicKey || undefined,
    AI_CHAT_ENABLED: chatRaw === 'true' && !prodForced,
    AI_SWEEPER_ENABLED: sweeperRaw === 'true',
    AI_TRIAL_FREE_INPUT_ENABLED: trialFreeRaw === 'true',
  };
}

// B1.3.2-A: JWT_ACCESS_SECRET chưa bắt buộc (module auth chưa bật). Gói C đổi thành true khi nhập AuthApiModule.
const AUTH_SECRET_REQUIRED = false;
const MIN_SECRET_BYTES = 32;

// Bien moi truong cho xac thuc (B1.3.1_FINAL_DESIGN). Chỉ kiểm tra khi có khai báo; mặc định an toàn. Không in giá trị.
function validateAuthEnv(str: (k: string) => string, nodeEnv: string, corsList: string[], errors: string[]): Record<string, unknown> {
  const intIn = (k: string, def: number, min: number, max: number): number => {
    const v = str(k);
    const n = v ? Number(v) : def;
    if (!Number.isInteger(n) || n < min || n > max) errors.push(`${k} phải là số nguyên từ ${min} đến ${max}`);
    return n;
  };
  const secretOk = (k: string, v: string): boolean => {
    if (Buffer.byteLength(v, 'utf8') < MIN_SECRET_BYTES) { errors.push(`${k} phải dài tối thiểu ${MIN_SECRET_BYTES} byte`); return false; }
    if (v.includes('CHANGE_ME')) { errors.push(`${k} vẫn là giá trị mẫu; hãy sinh khóa ngẫu nhiên`); return false; }
    return true;
  };

  const secret = str('JWT_ACCESS_SECRET');
  const secretPrev = str('JWT_ACCESS_SECRET_PREV');
  if (!secret) {
    if (AUTH_SECRET_REQUIRED) errors.push('Thiếu JWT_ACCESS_SECRET');
    if (secretPrev) errors.push('JWT_ACCESS_SECRET_PREV chỉ dùng khi đã có JWT_ACCESS_SECRET');
  } else {
    secretOk('JWT_ACCESS_SECRET', secret);
    if (secretPrev && secretOk('JWT_ACCESS_SECRET_PREV', secretPrev) && secretPrev === secret) errors.push('JWT_ACCESS_SECRET_PREV phải khác JWT_ACCESS_SECRET');
  }

  const accessTtl = intIn('ACCESS_TTL_SECONDS', 600, 60, 3600);
  const idleDays = intIn('REFRESH_IDLE_DAYS', 7, 1, 30);
  const absDays = intIn('REFRESH_ABS_DAYS', 30, 1, 90);
  if (idleDays > absDays) errors.push('REFRESH_IDLE_DAYS không được lớn hơn REFRESH_ABS_DAYS');

  // B1.3 MVP session cookie (Issue #8, 28/10/2026): phien idle truot + han tuyet doi; gioi han dang nhap theo nguon; khoa credential tam.
  const sessionIdle = intIn('SESSION_IDLE_MINUTES', 480, 5, 1440);
  const sessionAbs = intIn('SESSION_ABS_HOURS', 12, 1, 24 * 30);
  if (sessionIdle > sessionAbs * 60) errors.push('SESSION_IDLE_MINUTES không được lớn hơn SESSION_ABS_HOURS (tính theo phút)');
  const loginWindow = intIn('LOGIN_WINDOW_MINUTES', 15, 1, 1440);
  const loginMaxSource = intIn('LOGIN_MAX_PER_SOURCE', 30, 1, 10000);
  const loginMaxIdent = intIn('LOGIN_MAX_PER_IDENTIFIER', 5, 1, 1000);
  const lockMinutes = intIn('LOGIN_LOCK_MINUTES', 15, 1, 1440);
  const lockAfter = intIn('LOGIN_LOCK_AFTER_FAILURES', 5, 1, 100);

  const cookieRaw = (str('COOKIE_SECURE') || 'true').toLowerCase();
  if (cookieRaw !== 'true' && cookieRaw !== 'false') errors.push('COOKIE_SECURE phải là true hoặc false');
  if (nodeEnv === 'production' && cookieRaw === 'false') errors.push('Môi trường production không được đặt COOKIE_SECURE=false');

  // Mặc định trùng CORS_ORIGINS (proxy cùng origin, D7).
  const originsRaw = str('AUTH_ALLOWED_ORIGINS');
  const origins = originsRaw ? originsRaw.split(',').map((s) => s.trim()).filter(Boolean) : corsList;
  for (const o of origins) {
    if (o === '*') { errors.push('AUTH_ALLOWED_ORIGINS không được dùng *'); continue; }
    try {
      const u = new URL(o);
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.pathname !== '/') errors.push('AUTH_ALLOWED_ORIGINS có giá trị sai định dạng (cần dạng http://host:cổng, không có đường dẫn)');
    } catch {
      errors.push('AUTH_ALLOWED_ORIGINS có giá trị không phải URL hợp lệ');
    }
  }

  // Không nhận "true" (tin mọi proxy => giả mạo IP, vô hiệu throttle). Chỉ false, loopback hoặc số hop 1..5.
  const proxyRaw = (str('TRUST_PROXY') || 'false').toLowerCase();
  let trustProxy: false | 'loopback' | number = false;
  if (proxyRaw === 'loopback') trustProxy = 'loopback';
  else if (/^[1-5]$/.test(proxyRaw)) trustProxy = Number(proxyRaw);
  else if (proxyRaw !== 'false') errors.push('TRUST_PROXY phải là false, loopback hoặc số nguyên từ 1 đến 5');

  return {
    JWT_ACCESS_SECRET: secret || undefined,
    JWT_ACCESS_SECRET_PREV: secretPrev || undefined,
    ACCESS_TTL_SECONDS: accessTtl,
    REFRESH_IDLE_DAYS: idleDays,
    REFRESH_ABS_DAYS: absDays,
    COOKIE_SECURE: cookieRaw !== 'false',
    SESSION_IDLE_MINUTES: sessionIdle,
    SESSION_ABS_HOURS: sessionAbs,
    LOGIN_WINDOW_MINUTES: loginWindow,
    LOGIN_MAX_PER_SOURCE: loginMaxSource,
    LOGIN_MAX_PER_IDENTIFIER: loginMaxIdent,
    LOGIN_LOCK_MINUTES: lockMinutes,
    LOGIN_LOCK_AFTER_FAILURES: lockAfter,
    AUTH_ALLOWED_ORIGIN_LIST: origins,
    TRUST_PROXY: trustProxy,
  };
}
