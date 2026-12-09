import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CustomersModule } from '../customers/customers.module';
import { OpportunitiesModule } from '../opportunities/opportunities.module';
import { quoteNoStore, QuotesModule } from '../quotes/quotes.module';
import { QuickQuoteController } from './quick-quote.controller';
import { QuickQuoteService } from './quick-quote.service';

// BIZ-02 — POST /quotes/quick: một giao dịch gộp khách mới / người liên hệ chính / cơ hội mới / báo giá / nội dung phiên bản 1.
// Không có bảng mới, migration mới hay quyền mới: chỉ gọi lại lõi ghi của các module đã có. Phản hồi no-store như mọi API báo giá.
@Module({
  imports: [AuthModule, PrismaModule, CustomersModule, OpportunitiesModule, QuotesModule],
  controllers: [QuickQuoteController],
  providers: [QuickQuoteService],
})
export class QuickQuoteModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(quoteNoStore).forRoutes(QuickQuoteController);
  }
}
