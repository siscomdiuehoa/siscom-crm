import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AGENT_CODES, AgentCode } from '../execution/ports';

// POST /ai/conversations. Không có tiêu đề do người dùng đặt: tiêu đề không đi qua cổng kiểm câu hỏi nên không nhận.
export class CreateConversationDto {
  @IsIn(AGENT_CODES)
  agentCode!: AgentCode;
}

export class ListConversationsDto {
  @IsOptional() @IsIn(AGENT_CODES)
  agentCode?: AgentCode;
}

// POST /ai/conversations/:id/messages. Độ dài thật được bộ chạy kiểm (8.000 ký tự, mã AI_INPUT_TOO_LONG); trần ở đây chỉ để
// chặn thân yêu cầu quá lớn.
export class SendMessageDto {
  @IsString() @MaxLength(20_000)
  text!: string;
}
