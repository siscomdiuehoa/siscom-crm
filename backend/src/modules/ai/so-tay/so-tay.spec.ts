import { createHash } from 'node:crypto';
import { hasRestrictedKeyword } from '../../file-reader';
import { classifyText } from '../guard/rules';
import { TRIAL_SYSTEM_PROMPTS } from '../guard/approved-external-prompts';
import { buildPrompts } from '../quote-file/prompt';
import type { SendUnit } from '../quote-file/gate';
import { SO_TAY_DOC_TEP, SO_TAY_HOI_AI } from './so-tay';

// Sổ tay AI Sales bản 1: Owner "Duyệt nguyên văn" ngày 11/12/2026. Mã băm khoá từng chữ (chữ dạng LF, không xuống dòng cuối):
// sửa một chữ thì bài này đỏ => phải làm bản mới và Owner duyệt lại.
const sha = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');

describe('Sổ tay AI Sales bản 1 — đúng nguyên văn Owner đã duyệt', () => {
  it('phần đọc tệp đúng từng chữ', () => {
    expect(sha(SO_TAY_DOC_TEP)).toBe('a4fac19f6071d99c6a289d2eeb284c5231d1a437110fad07c8a7b1b5e216e28c');
  });
  it('phần Hỏi AI đúng từng chữ', () => {
    expect(sha(SO_TAY_HOI_AI)).toBe('5bbc2f40da9a97a6438b3a13d792f78ccb7861543222f86b5a3a424dfac4e861');
  });
  it('trong giới hạn Owner chốt: đọc tệp ~2.000 ký tự, Hỏi AI ~6.000 ký tự', () => {
    expect(SO_TAY_DOC_TEP.length).toBeLessThanOrEqual(2_000);
    expect(SO_TAY_HOI_AI.length).toBeLessThanOrEqual(6_000);
  });
  it('không chạm bộ chặn đầu vào AI (không giá nhập, biên, tài chính, dữ liệu khách)', () => {
    for (const t of [SO_TAY_DOC_TEP, SO_TAY_HOI_AI]) {
      expect(classifyText(t)).toEqual([]);
      expect(hasRestrictedKeyword(t)).toBe(false);
    }
  });
});

describe('Sổ tay được nạp vào AI (chỉ bản thử)', () => {
  it('mỗi tin đọc tệp mang phần đọc tệp của Sổ tay', () => {
    const units: SendUnit[] = [{ no: 1, ref: 't#1', kind: 'row', section: 'Bảng', text: 'STT=1 | Tên hàng=Ống gió vải D400 | ĐVT=m | SL=10', numbers: ['10'] }];
    const { messages } = buildPrompts(units, { templates: [], templateId: null, columns: [] });
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain(SO_TAY_DOC_TEP);
  });
  it('lời dẫn của trợ lý bán hàng và trợ lý kỹ thuật trên bản thử đều kết thúc bằng phần Hỏi AI của Sổ tay', () => {
    expect(TRIAL_SYSTEM_PROMPTS.map((p) => p.agentCode).sort()).toEqual(['knowledge', 'sales']);
    for (const p of TRIAL_SYSTEM_PROMPTS) expect(p.text.endsWith('\n\n' + SO_TAY_HOI_AI)).toBe(true);
  });
});
