import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsString, IsUrl, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { SkipIfBlank, SkipIfUndefined, Trim } from '../../customers/dto/dto-helpers';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YMD_MESSAGE = 'Ngày phải ở dạng YYYY-MM-DD.';
// Số tiền VNĐ: chuỗi chữ số, tối đa 15 chữ số (JSON không có bigint; không nhận số thực để khỏi mất chính xác).
const AMOUNT = /^(0|[1-9]\d{0,14})$/;
const AMOUNT_MESSAGE = 'Số tiền phải là chuỗi số nguyên không âm (VNĐ), tối đa 15 chữ số.';
const URL_MESSAGE = 'Đường dẫn tệp hợp đồng phải là địa chỉ https hợp lệ';

export class InstallmentDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên đợt' }) @MaxLength(120)
  name!: string;

  @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE })
  amountVnd!: string;

  @SkipIfBlank() @Matches(YMD, { message: YMD_MESSAGE })
  dueDate?: string | null;
}

// POST /contracts (đặc tả mục 5.1, 7). HAI nguồn, chọn MỘT:
//   (a) từ báo giá: quoteId + versionNo => khách, cơ hội, giá trị lấy từ phiên bản báo giá (không nhận customerId / subtotalVnd / vatPercent);
//   (b) tạo tay: customerId + subtotalVnd + vatPercent (+ opportunityId tuỳ chọn).
// handoverToId: bắt buộc khi cơ hội của hợp đồng còn mở (CRM tự chốt Thắng — quyết định 8).
export class CreateContractDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập số hợp đồng' }) @MaxLength(100)
  contractNo!: string;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên hợp đồng' }) @MaxLength(200)
  name!: string;

  @Matches(YMD, { message: YMD_MESSAGE })
  signedOn!: string;

  @SkipIfBlank() @IsString() @MaxLength(1000) @IsUrl({ protocols: ['https'], require_protocol: true }, { message: URL_MESSAGE })
  signedUrl?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(2000)
  note?: string | null;

  @SkipIfBlank() @IsUUID(undefined, { message: 'quoteId phải là uuid của báo giá' })
  quoteId?: string | null;

  @SkipIfUndefined() @IsInt() @Min(1)
  versionNo?: number;

  @SkipIfBlank() @IsUUID(undefined, { message: 'customerId phải là uuid của khách hàng' })
  customerId?: string | null;

  @SkipIfBlank() @IsUUID(undefined, { message: 'opportunityId phải là uuid của cơ hội' })
  opportunityId?: string | null;

  @SkipIfBlank() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE })
  subtotalVnd?: string | null;

  @SkipIfUndefined() @IsInt() @Min(0) @Max(100)
  vatPercent?: number;

  @IsArray() @ArrayMinSize(1, { message: 'Hợp đồng phải có ít nhất một đợt thanh toán' }) @ArrayMaxSize(12, { message: 'Tối đa 12 đợt thanh toán' })
  @ValidateNested({ each: true }) @Type(() => InstallmentDto)
  installments!: InstallmentDto[];

  @SkipIfBlank() @IsUUID(undefined, { message: 'handoverToId phải là uuid của nhân viên' })
  handoverToId?: string | null;

  @SkipIfBlank() @Matches(YMD, { message: YMD_MESSAGE })
  handoverDueDate?: string | null;
}

// PATCH /contracts/:id. Chỉ trường gửi lên mới đổi. installments: thay toàn bộ danh sách đợt (theo thứ tự).
// subtotalVnd / vatVnd / ownerId: chỉ người có contract.manage.
export class UpdateContractDto {
  @IsInt({ message: 'version phải là số nguyên' }) @Min(1)
  version!: number;

  @SkipIfUndefined() @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập số hợp đồng' }) @MaxLength(100)
  contractNo?: string;

  @SkipIfUndefined() @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên hợp đồng' }) @MaxLength(200)
  name?: string;

  @SkipIfUndefined() @Matches(YMD, { message: YMD_MESSAGE })
  signedOn?: string;

  @SkipIfBlank() @IsString() @MaxLength(1000) @IsUrl({ protocols: ['https'], require_protocol: true }, { message: URL_MESSAGE })
  signedUrl?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(2000)
  note?: string | null;

  @SkipIfUndefined() @IsArray() @ArrayMinSize(1, { message: 'Hợp đồng phải có ít nhất một đợt thanh toán' }) @ArrayMaxSize(12, { message: 'Tối đa 12 đợt thanh toán' })
  @ValidateNested({ each: true }) @Type(() => InstallmentDto)
  installments?: InstallmentDto[];

  @SkipIfUndefined() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE })
  subtotalVnd?: string;

  @SkipIfUndefined() @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE })
  vatVnd?: string;

  @SkipIfUndefined() @IsUUID(undefined, { message: 'ownerId phải là uuid của nhân viên' })
  ownerId?: string;
}

export class CancelContractDto {
  @IsInt({ message: 'version phải là số nguyên' }) @Min(1)
  version!: number;

  @Trim() @IsString() @IsNotEmpty({ message: 'Huỷ hợp đồng phải ghi lý do' }) @MaxLength(500)
  reason!: string;
}

// POST /contracts/:id/payments — một lần khách trả tiền.
export class RecordPaymentDto {
  @IsUUID(undefined, { message: 'installmentId phải là uuid của đợt thanh toán' })
  installmentId!: string;

  @Matches(YMD, { message: YMD_MESSAGE })
  paidOn!: string;

  @IsString() @Matches(AMOUNT, { message: AMOUNT_MESSAGE })
  amountVnd!: string;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(500)
  note?: string | null;
}

export class VoidPaymentDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Huỷ lần thu phải ghi lý do' }) @MaxLength(500)
  reason!: string;
}

export class QueryContractsDto {
  @SkipIfBlank() @IsIn(['ACTIVE', 'PAID', 'CANCELLED'], { message: 'status không hợp lệ' })
  status?: 'ACTIVE' | 'PAID' | 'CANCELLED';

  @SkipIfBlank() @IsIn(['true', 'false'])
  overdue?: 'true' | 'false';

  @SkipIfBlank() @IsUUID()
  ownerId?: string;

  @SkipIfBlank() @IsUUID()
  customerId?: string;

  @SkipIfBlank() @IsUUID()
  opportunityId?: string;

  @SkipIfBlank() @IsUUID()
  quoteId?: string;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(100)
  q?: string;
}

export class QueryPrefillDto {
  @IsUUID(undefined, { message: 'quoteId phải là uuid của báo giá' })
  quoteId!: string;

  @Type(() => Number) @IsInt() @Min(1)
  versionNo!: number;
}
