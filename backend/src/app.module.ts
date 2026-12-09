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
import { QuotesModule } from './modules/quotes/quotes.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }), PrismaModule, HealthModule, AuthApiModule, CustomersModule, LookupsModule, ActivitiesModule, OpportunitiesModule, AccountsModule, QuotesModule, QuickQuoteModule],
})
export class AppModule {}
