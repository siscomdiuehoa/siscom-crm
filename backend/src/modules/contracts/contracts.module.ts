import { Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { AuthModule } from '../../common/auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { OpportunitiesModule } from '../opportunities/opportunities.module';
import { QuotesModule } from '../quotes/quotes.module';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';

// Hợp đồng đợt 1: ghi nhận hợp đồng + theo dõi thanh toán. Dùng lại OpportunityLifecycleService.winInTx (chốt Thắng) và
// QuotesWriteService.acceptInTx (khách đồng ý) trong giao dịch tạo hợp đồng.
@Module({
  imports: [AuthModule, AuditModule, PrismaModule, OpportunitiesModule, QuotesModule],
  controllers: [ContractsController],
  providers: [ContractsService],
})
export class ContractsModule {}
