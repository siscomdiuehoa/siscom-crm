import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { FileReaderRunner } from '../file-reader';
import { quoteNoStore } from '../quotes/quotes.module';
import { QuoteFileController, QuoteFileEnabledGuard } from './quote-file.controller';
import { QUOTE_FILE_READER, QuoteFileService } from './quote-file.service';
import { QuoteFileStore, ReadLimiter } from './quote-file.store';

// Đọc tệp báo giá (Owner chốt 10/12/2026). Module luôn được nạp để GET /quote-file/status trả "chưa bật" thay vì 404;
// công tắc QUOTE_FILE_READER_ENABLED (mặc định tắt) chặn đường đọc tệp. Một FileReaderRunner dùng chung cho cả tiến trình
// (hàng đợi và số tiến trình con đồng thời nằm trong nó). Không có bảng mới, migration mới hay quyền mới (dùng quote.create).
@Module({
  imports: [AuthModule],
  controllers: [QuoteFileController],
  providers: [
    QuoteFileService,
    QuoteFileEnabledGuard,
    { provide: QuoteFileStore, useFactory: () => new QuoteFileStore() },
    { provide: ReadLimiter, useFactory: () => new ReadLimiter() },
    { provide: QUOTE_FILE_READER, useFactory: () => new FileReaderRunner() },
  ],
  exports: [QuoteFileService, QuoteFileStore],
})
export class QuoteFileModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(quoteNoStore).forRoutes(QuoteFileController);
  }
}
