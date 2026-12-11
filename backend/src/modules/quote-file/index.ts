// Giao diện công khai của module đọc tệp báo giá (module khác chỉ dùng qua đây — AGENTS.md mục 3, Modular Monolith).
export { QuoteFileModule } from './quote-file.module';
export { QuoteFileService, quoteFileErrors } from './quote-file.service';
export { visibleTexts } from './contacts';
export { isOwnCompanyText, sellerCellKeys, stripSellerLines } from './seller';
export { firstHeader, headText, textChoices, visibleCells, type TextChoice } from './text-choices';
