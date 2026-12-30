import { Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { AuthModule } from '../../common/auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ActivitiesModule } from '../activities/activities.module';
import { CustomerOpportunitiesController, OpportunitiesController } from './opportunities.controller';
import { DbOppEmployeeAccess, OPP_EMPLOYEE_ACCESS } from './opportunities.employee-access';
import { OpportunityActivitiesService } from './opportunities.activities.service';
import { OpportunityChoicesService } from './opportunities.choices.service';
import { OpportunityDocumentsService } from './opportunities.documents.service';
import { OpportunityLifecycleService } from './opportunities.lifecycle.service';
import { OpportunitiesService } from './opportunities.service';
import { OpportunityWritesService } from './opportunities.write.service';

// Sales S6: đọc (danh sách, chi tiết, theo khách). Sales S7: ghi (tạo, sửa, đổi giai đoạn) + lịch sử — mọi lần ghi có nhật ký (AuditModule).
// Sales S8: chuyển người / xoá mềm / khôi phục (S8a); vòng đời Tạm hoãn / Tiếp tục / Thắng / Thua / Mở lại (S8b) — ActivitiesModule cấp cổng việc tự sinh
// OPPORTUNITY_AUTO_TASKS.
// AuthModule cấp ACTOR_PROVIDER, ActorGuard và cổng ASSIGNEE_ELIGIBILITY (cờ ownerLostAccess).
@Module({
  imports: [AuthModule, AuditModule, PrismaModule, ActivitiesModule],
  controllers: [CustomerOpportunitiesController, OpportunitiesController],
  providers: [OpportunitiesService, OpportunityWritesService, OpportunityLifecycleService, OpportunityActivitiesService, OpportunityDocumentsService, OpportunityChoicesService, { provide: OPP_EMPLOYEE_ACCESS, useClass: DbOppEmployeeAccess }],
  // BIZ-02: QuickQuoteModule gọi OpportunityWritesService.createInTx trong giao dịch của nó.
  // Hợp đồng đợt 1: ContractsModule gọi OpportunityLifecycleService.winInTx trong giao dịch tạo hợp đồng.
  exports: [OpportunityWritesService, OpportunityLifecycleService],
})
export class OpportunitiesModule {}
