import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { SkipIfBlank, SkipIfUndefined, Trim } from '../../customers/dto/dto-helpers';

// Báo giá Q5a — thân yêu cầu ghi (docs/QUOTES_DESIGN.md mục 6, 7.3, 9). ValidationPipe toàn cục: whitelist + forbidNonWhitelisted
// => mọi thuộc tính lạ (createdBy, createdById, subtotalVnd, amountVnd…) bị từ chối 400: người gọi KHÔNG đặt được người tạo, KHÔNG gửi được tổng.
// Tiền và số lượng chỉ nhận CHUỖI (@IsString): số JSON => 400. Mẫu chữ số / thập phân kiểm ở service (quotes.money.ts) để báo lỗi theo số dòng,
// không bao giờ lặp lại giá trị (mục 7.3).

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YMD_MESSAGE = 'Ngày phải ở dạng YYYY-MM-DD.';
const VERSION_MESSAGE = 'version phải là số nguyên ≥ 1 (phiên bản của báo giá lúc mở form).';
// Chỉ bỏ qua khi không gửi hoặc gửi null (trường được phép xoá về trống).
const SkipIfNil = () => ValidateIf((_o: unknown, v: unknown) => v !== undefined && v !== null);

// POST /opportunities/:opportunityId/quotes
export class CreateQuoteDto {
  @IsUUID(undefined, { message: 'templateId phải là uuid của loại báo giá' })
  templateId!: string;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập hạng mục' }) @MaxLength(120)
  itemName!: string;
}

// PATCH /quotes/:id — đổi hạng mục.
export class UpdateQuoteDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập hạng mục' }) @MaxLength(120)
  itemName!: string;
}

// POST /quotes/:id/versions (tạo bản mới) · DELETE /quotes/:id/versions/:no (xoá nháp)
export class QuoteVersionRefDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;
}

// DELETE /quotes/:id — xoá mềm báo giá chưa gửi; bắt buộc lý do.
export class DeleteQuoteDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng ghi lý do xoá' }) @MaxLength(500)
  reason!: string;
}

// Một dòng của bản nháp. ITEM: quantity + unitPriceVnd bắt buộc; vatPercent ở dòng chỉ với loại "VAT theo từng dòng". SECTION: chỉ có chữ.
// Không có amountVnd: thành tiền luôn do máy chủ tính.
export class QuoteLineDto {
  @IsIn(['ITEM', 'SECTION'], { message: 'kind phải là ITEM hoặc SECTION' })
  kind!: 'ITEM' | 'SECTION';

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập nội dung dòng' }) @MaxLength(500)
  description!: string;

  @SkipIfUndefined() @Trim() @IsString() @MaxLength(30)
  unit?: string;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  note?: string | null;

  // { <key của cột riêng>: chữ ≤ 200 ký tự } — khoá và giá trị kiểm ở service theo danh sách cột của phiên bản.
  @SkipIfUndefined() @IsObject({ message: 'extra phải là đối tượng { key: chữ }' })
  extra?: Record<string, unknown>;

  @SkipIfNil() @IsString({ message: 'quantity phải là chuỗi số (ví dụ "2.5")' })
  quantity?: string | null;

  @SkipIfNil() @IsString({ message: 'unitPriceVnd phải là chuỗi chữ số' })
  unitPriceVnd?: string | null;

  @SkipIfNil() @IsIn([8, 10], { message: 'vatPercent chỉ nhận 8 hoặc 10' })
  vatPercent?: 8 | 10 | null;

  // Giá vốn một đơn vị [QB23]: không gửi / null = chưa nhập.
  @SkipIfNil() @IsString({ message: 'costPriceVnd phải là chuỗi chữ số' })
  costPriceVnd?: string | null;

  // Bảng giá (docs/PRICE_LIST_DESIGN.md mục 5): khoá model (dòng hàng) hoặc khoá dòng cha (dòng tiêu đề) trong bảng giá; mẫu kiểm ở service.
  // Dòng hàng có priceKey: máy chủ tự tính đơn giá + giá vốn, đơn giá / giá vốn gửi lên bị bỏ qua.
  @SkipIfNil() @IsString({ message: 'priceKey phải là chuỗi' })
  priceKey?: string | null;

  // Hệ số lợi nhuận của dòng bảng giá (Owner 14/12/2026): chuỗi thập phân 1 – 99.9999, không gửi => 1.02; chỉ dòng có priceKey. Kiểm ở service.
  @IsOptional()
  priceFactor?: string | null;

  // Cấp dòng tiêu đề lấy từ bảng giá: 1 hệ thống, 2 nhóm, 3 loại (dùng để đánh số khi in). Chỉ dòng SECTION; kiểm ở service.
  @SkipIfNil() @IsInt({ message: 'sectionLevel phải là số nguyên' })
  sectionLevel?: number | null;
}

// Nội dung một bản nháp (mọi trường của PUT /quotes/:id/versions/:no TRỪ version). BIZ-02: POST /quotes/quick dùng lại đúng lớp này cho `content`.
// Ô đầu trang: không gửi = giữ nguyên; null / '' = để trống (trừ quoterName — bắt buộc có chữ).
export class QuoteDraftContentDto {
  // Loại "một mức VAT" [QB18]: mức chung cho mọi dòng hàng (bắt buộc khi có dòng hàng). Loại "theo từng dòng": không gửi.
  @SkipIfNil() @IsIn([8, 10], { message: 'vatPercent chỉ nhận 8 hoặc 10' })
  vatPercent?: 8 | 10 | null;

  @SkipIfBlank() @Matches(YMD, { message: YMD_MESSAGE })
  quoteDate?: string | null;

  @SkipIfBlank() @Matches(YMD, { message: YMD_MESSAGE })
  validUntil?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  clientName?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  clientContact?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  clientCompany?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(30)
  clientPhone?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(254)
  clientEmail?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(500)
  clientAddress?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(200)
  projectName?: string | null;

  @SkipIfUndefined() @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên người báo giá' }) @MaxLength(200)
  quoterName?: string;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(120)
  quoterTitle?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(30)
  quoterPhone?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(254)
  quoterEmail?: string | null;

  @SkipIfUndefined() @IsString() @MaxLength(300)
  intro?: string;

  @SkipIfUndefined() @IsString() @MaxLength(4000)
  terms?: string;

  @SkipIfUndefined() @IsString() @MaxLength(2000)
  paymentInfo?: string;

  // Ghi chú nội bộ, không in.
  @SkipIfBlank() @Trim() @IsString() @MaxLength(2000)
  note?: string | null;

  // Bảng giá nhiều mức (PRICE_LIST_DESIGN mục 9, Owner 19/12/2026): mức giá của báo giá; null = không chọn (bán lẻ). Không gửi = giữ nguyên.
  @SkipIfUndefined() @ValidateIf((_o, v) => v !== null) @IsIn(['SC_VAP', 'DAI_LY', 'THO', 'BAN_LE'], { message: 'Mức giá không hợp lệ.' })
  priceTier?: string | null;

  // Ô "Kèm hình ảnh minh hoạ": true => bản PDF / Excel có cột hình. Không gửi = giữ nguyên.
  @SkipIfUndefined() @IsBoolean({ message: 'showImages phải là true / false.' })
  showImages?: boolean;

  // Cấu hình tính giá của bản nháp (mục 28): CHỈ ba ô { factor, exchangeRate, calcUsdPerM2 } (chuỗi thập phân), gộp lên bản chép của phiên bản.
  // Không gửi = giữ nguyên. Khoá khác / giá trị sai / phiên bản không có cấu hình => 400 (kiểm ở service, quotes.pricing.ts).
  @SkipIfUndefined() @IsObject({ message: 'pricing phải là đối tượng { factor, exchangeRate, calcUsdPerM2 }' })
  pricing?: Record<string, unknown>;

  @IsArray({ message: 'lines phải là mảng' }) @ArrayMaxSize(300, { message: 'Tối đa 300 dòng mỗi phiên bản.' })
  @ValidateNested({ each: true }) @Type(() => QuoteLineDto)
  lines!: QuoteLineDto[];
}

// PUT /quotes/:id/versions/:no — lưu CẢ bản nháp trong một transaction. lines = toàn bộ danh sách dòng (thay thế).
export class SaveQuoteDraftDto extends QuoteDraftContentDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;
}

// ───── Q5b ─────
// POST /quotes/:id/versions/:no/send — đánh dấu đã gửi [QB1]. Ngày báo giá / hạn hiệu lực: không gửi = dùng giá trị đã lưu ở bản nháp.
export class SendQuoteDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;

  @SkipIfUndefined() @Matches(YMD, { message: YMD_MESSAGE })
  quoteDate?: string;

  @SkipIfUndefined() @Matches(YMD, { message: YMD_MESSAGE })
  validUntil?: string;
}

// POST /quotes/:id/versions/:no/reject — bắt buộc lý do.
export class RejectQuoteDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng ghi lý do khách từ chối' }) @MaxLength(500)
  reason!: string;
}

// ───── Q6: loại báo giá [QB17, QB19] + mặc định cá nhân [QB15] ─────
// Một cột riêng: key ^[a-z][a-z0-9_]{0,19}$, nhãn 1–40 ký tự, đơn vị ≤ 20 (không gửi = ''). Key không trùng: kiểm ở service. Cùng hình dạng với
// hàm fn_quote_columns_ok của DB (CHECK C-6) — thuộc tính lạ (ví dụ công thức) => 400.
export class TemplateColumnDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{0,19}$/, { message: 'key của cột: chữ thường không dấu, số, gạch dưới; bắt đầu bằng chữ; tối đa 20 ký tự' })
  key!: string;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên cột' }) @MaxLength(40)
  label!: string;

  @SkipIfUndefined() @Trim() @IsString() @MaxLength(20)
  unit?: string;
}

const TEMPLATE_CODE = /^[a-z0-9][a-z0-9-]{0,29}$/;
const TEMPLATE_CODE_MESSAGE = 'Mã loại báo giá: chữ thường không dấu, số, gạch nối; tối đa 30 ký tự.';

// Trường sửa được của loại báo giá (dùng chung cho thêm và sửa). Không gửi = giữ nguyên (sửa) / mặc định (thêm).
class TemplateFieldsDto {
  @SkipIfUndefined() @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên loại báo giá' }) @MaxLength(120)
  name?: string;

  @SkipIfUndefined() @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập dòng tiêu đề in' }) @MaxLength(200)
  title?: string;

  @SkipIfUndefined() @IsString() @MaxLength(300)
  intro?: string;

  @SkipIfUndefined() @IsString() @MaxLength(4000)
  defaultTerms?: string;

  @SkipIfUndefined() @IsInt({ message: 'Số ngày hiệu lực phải là số nguyên' }) @Min(1) @Max(365)
  defaultValidDays?: number;

  @SkipIfUndefined() @IsIn([8, 10], { message: 'VAT mặc định chỉ nhận 8 hoặc 10' })
  defaultVat?: 8 | 10;

  @SkipIfUndefined() @IsIn(['QUOTE', 'LINE'], { message: 'Cách tính VAT: QUOTE (một mức cho cả báo giá) hoặc LINE (theo từng dòng)' })
  vatMode?: 'QUOTE' | 'LINE';

  @SkipIfUndefined() @IsArray({ message: 'columns phải là mảng' }) @ArrayMaxSize(10, { message: 'Tối đa 10 cột riêng.' })
  @ValidateNested({ each: true }) @Type(() => TemplateColumnDto)
  columns?: TemplateColumnDto[];

  // Cấu hình tính giá (mục 28): đối tượng đúng 11 khoá hoặc null. Thêm: không gửi / null = không có. Sửa: không gửi = giữ nguyên, null = bỏ cấu hình.
  // Hình dạng, mẫu số thập phân và khoá cột kiểm ở service (quotes.pricing.ts) để báo lỗi theo trường `pricing.<tên>`.
  @SkipIfNil() @IsObject({ message: 'pricing phải là đối tượng cấu hình tính giá hoặc null' })
  pricing?: Record<string, unknown> | null;

  // Hàng mặc định (mục 32): đối tượng { rows, lines } hoặc null. Thêm: không gửi / null = không có. Sửa: không gửi = giữ nguyên, null = bỏ.
  // Hình dạng, giới hạn và từng hàng điền sẵn kiểm ở service (quotes.starter.ts) để báo lỗi theo trường `starter.<tên>` / `starter.lines[i].<tên>`.
  @SkipIfNil() @IsObject({ message: 'starter phải là đối tượng { rows, lines } hoặc null' })
  starter?: Record<string, unknown> | null;

  // Tên cột cố định (mục 36): { tt|description|unit|quantity|unit_price|vat|amount|note: tên }. Thêm: không gửi / null = tên mặc định.
  // Sửa: không gửi = giữ nguyên, null hoặc {} = về tên mặc định; ô rỗng = tên mặc định cột đó. Khoá lạ / quá 40 ký tự kiểm ở service (quotes.labels.ts).
  @SkipIfNil() @IsObject({ message: 'fixedLabels phải là đối tượng { cột: tên } hoặc null' })
  fixedLabels?: Record<string, unknown> | null;

  @SkipIfUndefined() @IsBoolean({ message: 'isActive phải là true hoặc false' })
  isActive?: boolean;

  @SkipIfUndefined() @IsInt({ message: 'sortOrder phải là số nguyên' }) @Min(-32768) @Max(32767)
  sortOrder?: number;
}

// POST /quotes/templates — name, title bắt buộc; mã đặt một lần, sau đó không đổi.
export class CreateTemplateDto extends TemplateFieldsDto {
  @IsString() @Matches(TEMPLATE_CODE, { message: TEMPLATE_CODE_MESSAGE })
  code!: string;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập tên loại báo giá' }) @MaxLength(120)
  declare name: string;

  @Trim() @IsString() @IsNotEmpty({ message: 'Vui lòng nhập dòng tiêu đề in' }) @MaxLength(200)
  declare title: string;
}

// PATCH /quotes/templates/:id — kèm version (khoá lạc quan riêng của loại báo giá). Không có `code`.
export class UpdateTemplateDto extends TemplateFieldsDto {
  @IsInt({ message: VERSION_MESSAGE }) @Min(1, { message: VERSION_MESSAGE })
  version!: number;
}

// PUT /quotes/my-defaults — LUÔN của chính người gọi (không có tham số nhân viên). Thay toàn bộ: không gửi = để trống.
export class MyDefaultsDto {
  @SkipIfBlank() @Trim() @IsString() @MaxLength(120)
  quoterTitle?: string | null;

  @SkipIfBlank() @Trim() @IsString() @MaxLength(30)
  quoterPhone?: string | null;

  @SkipIfBlank() @Trim() @IsEmail({}, { message: 'Email không hợp lệ' }) @MaxLength(254)
  quoterEmail?: string | null;

  @SkipIfUndefined() @IsString() @MaxLength(2000)
  paymentInfo?: string;
}

// PUT /quotes/my-template-defaults/:templateId (mục 29) — LUÔN của chính người gọi, cho MỘT loại báo giá. Thay toàn bộ: không gửi = để trống ('').
// Độ dài như các ô cùng tên của bản nháp (SaveQuoteDraftDto) và của cột quote_version. Ghi chú nội bộ được bỏ khoảng trắng hai đầu như ở bản nháp.
export class MyTemplateDefaultsDto {
  @SkipIfUndefined() @IsString() @MaxLength(300)
  intro?: string;

  @SkipIfUndefined() @IsString() @MaxLength(4000)
  terms?: string;

  @SkipIfUndefined() @IsString() @MaxLength(2000)
  paymentInfo?: string;

  @SkipIfUndefined() @Trim() @IsString() @MaxLength(2000)
  note?: string;
}
