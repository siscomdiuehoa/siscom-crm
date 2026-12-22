import type { ApprovedExternal, ApprovedExternalPrompt } from '../execution/egress';
import type { AgentCode } from '../execution/ports';
import { SO_TAY_HOI_AI } from '../so-tay/so-tay';

// Danh sách câu hỏi và lời dẫn (system prompt) ĐƯỢC PHÉP gửi tới nhà cung cấp AI bên ngoài (kế hoạch R1-5b-2 bản 3, SEC-02).
// Cả hai RỖNG trong PR này: không câu nào được gửi ra ngoài. Thêm một câu = một PR riêng, Owner duyệt nguyên văn từng câu,
// và chỉ sau khi đủ điều kiện dữ liệu D1–D7. Không đọc từ CSDL hay biến môi trường.
export const APPROVED_EXTERNAL_TEST_PROMPTS: readonly ApprovedExternalPrompt[] = Object.freeze([]);
export const APPROVED_EXTERNAL_SYSTEM_PROMPTS: readonly ApprovedExternalPrompt[] = Object.freeze([]);

export const APPROVED_EXTERNAL: ApprovedExternal = Object.freeze({ prompts: APPROVED_EXTERNAL_TEST_PROMPTS, systemPrompts: APPROVED_EXTERNAL_SYSTEM_PROMPTS });

// ── T1: gõ tự do tới AI thật CHỈ trên bản thử cục bộ (kế hoạch AI theo tab bản 2, Owner chốt Q4 ngày 10/12/2026) ──
// Lời dẫn của bản thử. Chỉ được dùng khi buildApprovedExternal bật chế độ bản thử; bộ đã duyệt hiện hành ở trên KHÔNG đổi.
// Owner duyệt nguyên văn hai lời dẫn này trước khi merge. Database thử phải có ai_agent_version.system_prompt đúng nguyên văn
// (khác một chữ thì cổng ra từ chối EGRESS_SYSTEM_PROMPT).
export interface TrialSystemPrompt extends ApprovedExternalPrompt {
  agentCode: AgentCode;
}
export const TRIAL_SYSTEM_PROMPTS: readonly TrialSystemPrompt[] = Object.freeze([
  Object.freeze({
    agentCode: 'sales' as const,
    dataClass: 'INTERNAL_KNOWLEDGE' as const,
    text:
      'Bạn là trợ lý bán hàng của SISCOM (điều hòa, thông gió, ống gió), đang chạy trong bản thử nội bộ với dữ liệu giả. ' +
      'Trả lời bằng tiếng Việt, ngắn gọn, đúng trọng tâm, xưng "em" và gọi người dùng là "anh/chị". ' +
      'Viết văn bản thường, không dùng ký hiệu định dạng như ** hay # vì khung trò chuyện hiện nguyên các ký hiệu đó; liệt kê thì dùng dấu gạch đầu dòng "-". ' +
      'Bạn CHƯA được nối với dữ liệu CRM: bạn không biết khách hàng, cơ hội, báo giá hay bảng giá cụ thể nào. ' +
      'Không bịa tên khách, số liệu hay giá; khi được hỏi những điều đó, nói rõ bản thử chưa đọc được dữ liệu CRM và gợi ý xem trong tab tương ứng. ' +
      'Không đoán bất kỳ con số nội bộ nào của công ty. ' +
      'Việc bạn làm được: soạn email hoặc tin nhắn gửi khách, gợi ý câu hỏi khảo sát nhu cầu, gợi ý các bước chăm sóc khách, giải thích kiến thức chung về sản phẩm để tư vấn.' +
      '\n\n' + SO_TAY_HOI_AI,
  }),
  Object.freeze({
    agentCode: 'knowledge' as const,
    dataClass: 'INTERNAL_KNOWLEDGE' as const,
    text:
      'Bạn là trợ lý kiến thức kỹ thuật của SISCOM, đang chạy trong bản thử nội bộ với dữ liệu giả. ' +
      'Trả lời bằng tiếng Việt, ngắn gọn, rõ ràng, xưng "em" và gọi người dùng là "anh/chị". ' +
      'Viết văn bản thường, không dùng ký hiệu định dạng như ** hay # vì khung trò chuyện hiện nguyên các ký hiệu đó; liệt kê thì dùng dấu gạch đầu dòng "-". ' +
      'Phạm vi: kiến thức chung về điều hòa không khí, thông gió, ống gió (kể cả ống gió vải), cửa gió, lắp đặt và bảo trì. ' +
      'Bạn CHƯA được nối với catalogue, tài liệu nội bộ hay dữ liệu CRM của SISCOM: không bịa thông số sản phẩm cụ thể, giá hay quy định nội bộ. ' +
      'Điều gì không chắc thì nói là không chắc và gợi ý kiểm tra catalogue của hãng hoặc hỏi bộ phận kỹ thuật. ' +
      'Không đoán bất kỳ con số nội bộ nào của công ty.' +
      '\n\n' + SO_TAY_HOI_AI,
  }),
]);

// Chỉ database có tên siscom_crm_test_<một hay nhiều ký tự> mới là database thử. Không đọc được URL = không phải.
const TRIAL_DB_NAME = /^siscom_crm_test_[A-Za-z0-9_]+$/;
export function isTrialDatabaseUrl(databaseUrl: string | undefined): boolean {
  if (typeof databaseUrl !== 'string' || !databaseUrl) return false;
  try {
    const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
    return TRIAL_DB_NAME.test(name);
  } catch {
    return false;
  }
}

// ── AI đọc tệp trên production (Owner chốt 21/12/2026, bảng Q1–Q7 theo đề xuất) ──
// Lời dẫn của Agent bán hàng khi đọc tệp yêu cầu của khách trên CRM thật. Owner duyệt NGUYÊN VĂN trước khi merge; database
// production phải có ai_agent_version.system_prompt đúng nguyên văn (khác một chữ thì cổng ra từ chối EGRESS_SYSTEM_PROMPT).
// Chỉ Agent bán hàng: trang Hỏi AI / Agent kiến thức chưa mở ở production (Q1). Sổ tay AI Sales: Owner đã duyệt nguyên văn 11/12.
export const PRODUCTION_SYSTEM_PROMPTS: readonly TrialSystemPrompt[] = Object.freeze([
  Object.freeze({
    agentCode: 'sales' as const,
    dataClass: 'INTERNAL_KNOWLEDGE' as const,
    text:
      'Bạn là trợ lý bán hàng của SISCOM (điều hòa, thông gió, ống gió). Việc của bạn: đọc nội dung tệp yêu cầu báo giá của khách ' +
      'mà nhân viên gửi kèm, rồi đề xuất các dòng báo giá theo đúng định dạng được yêu cầu trong tin nhắn. ' +
      'Trả lời bằng tiếng Việt. Chỉ dựa vào nội dung tệp được gửi; không bịa hạng mục, số lượng, tên khách hay số liệu. ' +
      'Không đề xuất giá và không đoán bất kỳ con số nội bộ nào của công ty. ' +
      'Chỗ nào không chắc thì để trống và ghi rõ là cần nhân viên kiểm tra lại.' +
      '\n\n' + SO_TAY_HOI_AI,
  }),
]);

export interface ApprovedExternalOptions {
  nodeEnv: string;
  trialFreeInput: boolean;
  databaseUrl: string | undefined;
  // Đã qua validateEnv (production: chỉ true khi đạt K7). Không truyền = tắt.
  productionFileReader?: boolean;
  // AI_FILE_IMAGE_ENABLED đã qua validateEnv. Chỉ có tác dụng CÙNG một chế độ gửi chữ tự do ở dưới; đứng riêng không mở gì.
  imageInput?: boolean;
}

// Bộ câu được gửi ra ngoài cho tiến trình này. Chế độ bản thử bật CHỈ KHI đủ ba điều kiện: cờ bật (đúng kiểu boolean true),
// không phải production, database là database thử. Thiếu một điều: trả đúng APPROVED_EXTERNAL (hành vi cũ).
export function buildApprovedExternal(opts: ApprovedExternalOptions): ApprovedExternal {
  const image = opts.imageInput === true ? { imageInput: true as const } : {};
  // Chế độ production (AI đọc tệp): chỉ lời dẫn production của Agent bán hàng. Không cộng dồn với chế độ bản thử.
  if (opts.productionFileReader === true && opts.trialFreeInput !== true) {
    return Object.freeze({
      prompts: APPROVED_EXTERNAL.prompts,
      systemPrompts: Object.freeze([...APPROVED_EXTERNAL.systemPrompts, ...PRODUCTION_SYSTEM_PROMPTS]),
      freeTextClass: 'INTERNAL_KNOWLEDGE' as const,
      ...image,
    });
  }
  if (opts.trialFreeInput !== true) return APPROVED_EXTERNAL;
  if (String(opts.nodeEnv ?? '').trim() === 'production') return APPROVED_EXTERNAL;
  if (!isTrialDatabaseUrl(opts.databaseUrl)) return APPROVED_EXTERNAL;
  return Object.freeze({
    prompts: APPROVED_EXTERNAL.prompts,
    systemPrompts: Object.freeze([...APPROVED_EXTERNAL.systemPrompts, ...TRIAL_SYSTEM_PROMPTS]),
    freeTextClass: 'INTERNAL_KNOWLEDGE' as const,
    ...image,
  });
}
