import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { ActivitiesModule } from './modules/activities/activities.module';
import { AuthApiModule } from './modules/auth/auth-api.module';
import { CustomersModule } from './modules/customers/customers.module';
import { LookupsModule } from './modules/lookups/lookups.module';
import { OpportunitiesModule } from './modules/opportunities/opportunities.module';
import { QuickQuoteModule } from './modules/quick-quote/quick-quote.module';
import { QuoteFileModule } from './modules/quote-file/quote-file.module';
import { PriceListModule } from './modules/price-list/price-list.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { aiModulesFromEnv } from './modules/ai/ai.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }), PrismaModule, HealthModule, AuthApiModule, CustomersModule, LookupsModule, ActivitiesModule, OpportunitiesModule, AccountsModule, QuotesModule, QuickQuoteModule, QuoteFileModule, PriceListModule, ContractsModule,
    // R1-5b-2: module AI chỉ được nạp khi AI_CHAT_ENABLED=true (mặc định tắt => mọi đường /api/v1/ai/* là 404). Đọc SAU
    // ConfigModule.forRoot ở phần tử đầu mảng (đã nạp .env vào process.env).
    ...aiModulesFromEnv()],
})
export class AppModule {}
