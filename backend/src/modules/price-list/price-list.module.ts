import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { AuthModule } from '../../common/auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { FileReaderRunner } from '../file-reader';
import { quoteNoStore } from '../quotes/quotes.module';
import { PriceListController } from './price-list.controller';
import { PRICE_LIST_READER, PriceListService } from './price-list.service';

// Bảng giá (docs/PRICE_LIST_DESIGN.md). Dùng bộ đọc tệp F-2 (tiến trình con riêng mỗi lượt đọc); tải tệp chỉ chạy khi
// QUOTE_FILE_READER_ENABLED=true (production bị chặn ở kiểm cấu hình). Mọi phản hồi no-store (có giá nhập, hệ số).
@Module({
  imports: [AuthModule, AuditModule, PrismaModule],
  controllers: [PriceListController],
  providers: [PriceListService, { provide: PRICE_LIST_READER, useFactory: () => new FileReaderRunner({ formulas: true }) }],
})
export class PriceListModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(quoteNoStore).forRoutes(PriceListController);
  }
}
