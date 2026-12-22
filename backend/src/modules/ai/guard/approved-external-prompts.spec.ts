import { isRestricted } from '../execution/data-policy';
import { AI_EGRESS_ALLOWED_CLASSES, approvedPromptClass, isSystemPromptApproved } from '../execution/egress';
import { APPROVED_EXTERNAL, TRIAL_SYSTEM_PROMPTS, buildApprovedExternal, isTrialDatabaseUrl } from './approved-external-prompts';
import { classifyText } from './rules';

// T1 (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026): gõ tự do tới AI thật CHỈ trên bản thử cục bộ.
// Ba điều kiện cùng lúc: cờ bật, không phải production, database có tên siscom_crm_test_*. Thiếu một điều là hành vi cũ.

// URL giả cho test, không phải thông tin thật.
const TEST_DB = 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_test_unit_t1?schema=public';
const PROD_DB = 'postgresql://siscom_app:unit-test-only@127.0.0.1:5432/siscom_crm_prod?schema=public';
const FREE_Q = 'Ống gió vải có giặt được không, giặt thế nào?';

describe('isTrialDatabaseUrl (T1)', () => {
  it('chỉ nhận database có tên bắt đầu bằng siscom_crm_test_', () => {
    expect(isTrialDatabaseUrl(TEST_DB)).toBe(true);
    expect(isTrialDatabaseUrl(PROD_DB)).toBe(false);
    expect(isTrialDatabaseUrl('postgresql://u:p@h:5432/siscom_crm_staging')).toBe(false);
    expect(isTrialDatabaseUrl('postgresql://u:p@h:5432/siscom_crm_test_')).toBe(false);
    expect(isTrialDatabaseUrl('postgresql://u:p@h:5432/x_siscom_crm_test_1')).toBe(false);
    expect(isTrialDatabaseUrl('không phải URL')).toBe(false);
    expect(isTrialDatabaseUrl(undefined)).toBe(false);
  });
});

describe('buildApprovedExternal (T1)', () => {
  it('mặc định (cờ tắt): đúng bộ đã duyệt hiện hành, không có gõ tự do', () => {
    const a = buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: false, databaseUrl: TEST_DB });
    expect(a).toBe(APPROVED_EXTERNAL);
    expect(a.freeTextClass).toBeUndefined();
    expect(approvedPromptClass(FREE_Q, a)).toBeNull();
  });

  it('cờ bật + development + database thử: câu tự do mang lớp INTERNAL_KNOWLEDGE, thêm lời dẫn của bản thử', () => {
    const a = buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: TEST_DB });
    expect(a.freeTextClass).toBe('INTERNAL_KNOWLEDGE');
    expect(approvedPromptClass(FREE_Q, a)).toBe('INTERNAL_KNOWLEDGE');
    expect(a.prompts).toEqual(APPROVED_EXTERNAL.prompts);
    expect(a.systemPrompts).toEqual([...APPROVED_EXTERNAL.systemPrompts, ...TRIAL_SYSTEM_PROMPTS]);
    for (const s of TRIAL_SYSTEM_PROMPTS) expect(isSystemPromptApproved(s.text, a)).toBe(true);
    expect(Object.isFrozen(a)).toBe(true);
  });

  it('production: KHÔNG BAO GIỜ bật, kể cả khi cờ bật và database mang tên thử', () => {
    for (const nodeEnv of ['production', ' production ']) {
      expect(buildApprovedExternal({ nodeEnv, trialFreeInput: true, databaseUrl: TEST_DB })).toBe(APPROVED_EXTERNAL);
    }
  });

  it('database không phải database thử: không bật', () => {
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: PROD_DB })).toBe(APPROVED_EXTERNAL);
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: undefined })).toBe(APPROVED_EXTERNAL);
  });

  it('bộ đã duyệt hiện hành không đổi: vẫn rỗng (production không có câu nào được gửi ra ngoài)', () => {
    expect(APPROVED_EXTERNAL.prompts).toEqual([]);
    expect(APPROVED_EXTERNAL.systemPrompts).toEqual([]);
    expect(APPROVED_EXTERNAL.freeTextClass).toBeUndefined();
  });
});

describe('TRIAL_SYSTEM_PROMPTS — lời dẫn của bản thử (Owner duyệt nguyên văn trước khi merge)', () => {
  it('đúng một lời dẫn cho mỗi Agent', () => {
    expect(TRIAL_SYSTEM_PROMPTS.map((s) => s.agentCode)).toEqual(['sales', 'knowledge']);
  });

  it('lớp khai báo thuộc danh sách được gửi ra ngoài', () => {
    for (const s of TRIAL_SYSTEM_PROMPTS) expect(AI_EGRESS_ALLOWED_CLASSES).toContain(s.dataClass);
  });

  it('không rỗng, trong giới hạn 20.000 ký tự của cột system_prompt', () => {
    for (const s of TRIAL_SYSTEM_PROMPTS) {
      expect(s.text.trim().length).toBeGreaterThan(0);
      expect(s.text.length).toBeLessThanOrEqual(20000);
    }
  });

  it('bản thân lời dẫn không chứa từ khoá của lớp Restricted (giá nhập, biên, tài chính)', () => {
    for (const s of TRIAL_SYSTEM_PROMPTS) expect(classifyText(s.text).filter(isRestricted)).toEqual([]);
  });
});

describe('TRIAL_SYSTEM_PROMPTS — cách trình bày', () => {
  it('dặn AI viết văn bản thường (khung trò chuyện hiện nguyên ký hiệu Markdown)', () => {
    for (const s of TRIAL_SYSTEM_PROMPTS) expect(s.text).toContain('không dùng ký hiệu định dạng như ** hay #');
  });
});

describe('buildApprovedExternal — công tắc ảnh (AI_FILE_IMAGE_ENABLED, Owner chốt 22/12/2026)', () => {
  it('chỉ mở cùng chế độ gửi chữ tự do (bản thử hoặc production đọc tệp); đứng riêng thì vô tác dụng', () => {
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: false, databaseUrl: TEST_DB, imageInput: true })).toBe(APPROVED_EXTERNAL);
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: TEST_DB, imageInput: true }).imageInput).toBe(true);
    expect(buildApprovedExternal({ nodeEnv: 'production', trialFreeInput: false, databaseUrl: PROD_DB, productionFileReader: true, imageInput: true }).imageInput).toBe(true);
    expect(buildApprovedExternal({ nodeEnv: 'production', trialFreeInput: true, databaseUrl: PROD_DB, imageInput: true })).toBe(APPROVED_EXTERNAL);
  });
  it('mặc định tắt; giá trị không phải boolean true không mở', () => {
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: TEST_DB }).imageInput).toBeUndefined();
    expect(buildApprovedExternal({ nodeEnv: 'production', trialFreeInput: false, databaseUrl: PROD_DB, productionFileReader: true }).imageInput).toBeUndefined();
    expect(buildApprovedExternal({ nodeEnv: 'development', trialFreeInput: true, databaseUrl: TEST_DB, imageInput: 'true' as never }).imageInput).toBeUndefined();
  });
});
