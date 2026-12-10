import { Type } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { CreateCustomerDto } from '../../customers/dto/create-customer.dto';
import { SkipIfBlank, SkipIfUndefined, Trim } from '../../customers/dto/dto-helpers';
import { CreateQuoteDto, QuoteDraftContentDto } from '../../quotes/dto/write-quotes.dto';

// BIZ-02 — POST /quotes/quick (kế hoạch bản 3, mục 3.1). ValidationPipe toàn cục: whitelist + forbidNonWhitelisted => thuộc tính lạ bị 400.
// Không có trường tổng tiền, người tạo, mã BG / KH / CH: máy chủ tự sinh và tự tính như mọi đường ghi khác.

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^(0|[1-9]\d{0,14})$/;

// Khách mới: đúng các trường của POST /customers + tên người liên hệ chính (Q2: lưu lỗi => huỷ cả bộ, báo tại ô customer.new.contactName).
export class QuickNewCustomerDto extends CreateCustomerDto {
  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  contactName?: string | null;
}

export class QuickCustomerDto {
  @IsOptional() @IsUUID(undefined, { message: 'customer.id phải là uuid của khách hàng' })
  id?: string;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => QuickNewCustomerDto)
  new?: QuickNewCustomerDto;
}

// Cơ hội mới: các trường của POST /opportunities trừ customerId (lấy từ khách ở trên) và contactId.
export class QuickNewOpportunityDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tiêu đề cơ hội' }) @MaxLength(200)
  title!: string;

  @IsUUID(undefined, { message: 'typeId phải là uuid của loại cơ hội' })
  typeId!: string;

  @SkipIfUndefined() @IsBoolean({ message: 'isProjectLinked phải là true hoặc false' })
  isProjectLinked?: boolean;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  projectName?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(2000)
  offerScope?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(4000)
  needSummary?: string | null;

  @SkipIfBlank() @IsString() @Matches(AMOUNT, { message: 'Giá trị phải là chuỗi số nguyên không âm (VNĐ), tối đa 15 chữ số.' })
  expectedAmountVnd?: string | null;

  @SkipIfBlank() @Matches(YMD, { message: 'Ngày phải ở dạng YYYY-MM-DD.' })
  expectedCloseDate?: string | null;
}

export class QuickOpportunityDto {
  @IsOptional() @IsUUID(undefined, { message: 'opportunity.id phải là uuid của cơ hội' })
  id?: string;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => QuickNewOpportunityDto)
  new?: QuickNewOpportunityDto;
}

export class QuickQuoteDto {
  // Khoá chống ghi lặp (Q1): trình duyệt sinh MỘT lần cho mỗi lần lập; máy chủ tạo báo giá với id = clientQuoteId.
  @IsUUID('4', { message: 'clientQuoteId phải là UUID v4' })
  clientQuoteId!: string;

  @IsObject() @ValidateNested() @Type(() => QuickCustomerDto)
  customer!: QuickCustomerDto;

  @IsObject() @ValidateNested() @Type(() => QuickOpportunityDto)
  opportunity!: QuickOpportunityDto;

  @IsObject() @ValidateNested() @Type(() => CreateQuoteDto)
  quote!: CreateQuoteDto;

  @IsObject() @ValidateNested() @Type(() => QuoteDraftContentDto)
  content!: QuoteDraftContentDto;
}
