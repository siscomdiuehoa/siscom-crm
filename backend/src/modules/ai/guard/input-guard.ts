import type { Actor } from '../../../common/auth/actor';
import type { InputGuardPort, InputVerdict } from '../execution/ports';
import { classifyText } from './rules';

// Cổng kiểm câu hỏi thật (R1-5b-2). Áp cho MỌI nhà cung cấp, kể cả adapter giả: không có cờ nào tắt được bước này.
// Câu có lớp Restricted bị bộ chạy từ chối nguyên câu (Q1); câu có lớp người hỏi không được xem cũng bị từ chối.
export class RuleInputGuard implements InputGuardPort {
  async classify(_actor: Actor, text: string): Promise<InputVerdict> {
    if (typeof text !== 'string') throw new Error('AI_INPUT_GUARD_BAD_INPUT');
    return { dataClasses: classifyText(text) };
  }
}
