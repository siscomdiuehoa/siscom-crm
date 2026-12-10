import { randomUUID } from 'node:crypto';
import { INestApplication, LoggerService, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { ACTOR_PROVIDER, Actor, ActorProvider, Permission, Scope } from '../src/common/auth/actor';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { AI_PROVIDER_REGISTRY } from '../src/modules/ai/ai-chat.service';
import { AiModule } from '../src/modules/ai/ai.module';
import { buildProviderRegistry } from '../src/modules/ai/provider/adapters';
import { AI_SWEEPER_OPTIONS, DEFAULT_AI_SWEEPER_OPTIONS } from '../src/modules/ai/sweeper.service';
import { AuthPrismaService } from '../src/prisma/auth-prisma.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { PrismaService as PrismaServiceToken } from '../src/prisma/prisma.service';
import { assertTestConnection, createTestPrisma } from './helpers/test-db';
import { ensureFixtures, Fixtures, makeEmployee, uniq } from './helpers/fixtures';

// R1-5b-2 — API trò chuyện AI trên PostgreSQL thật (siscom_app). Sổ nhà cung cấp dựng bằng CHÍNH buildProviderRegistry với
// adapter giả (A2: không có đường gọi nhà cung cấp thật). Danh tính và quyền do bài kiểm đặt qua ActorProvider giả (đổi được
// giữa hai request để mô phỏng thu hồi quyền trong CSDL — SessionActorProvider thật đọc lại vai trò ở mỗi request).
// Dùng Agent "knowledge"; trạng thái Agent được trả lại như cũ sau bài kiểm.

const HEADER = 'x-test-actor';
const AI = '/api/v1/ai';
const USE: Partial<Record<Permission, Scope>> = { 'ai.knowledge.use': 'ALL', 'customer.read': 'OWN' };

class AiTestActors implements ActorProvider {
  readonly people = new Map<string, { actor: Actor; scopes: Partial<Record<Permission, Scope>> }>();
  async resolve(req: Request): Promise<Actor | null> {
    const k = req.header(HEADER);
    return k ? (this.people.get(k)?.actor ?? null) : null;
  }
  scopeFor(actor: Actor, permission: Permission): Scope | null {
    return this.people.get(actor.employeeId)?.scopes[permission] ?? null;
  }
}

// Bắt MỌI dòng nhật ký của ứng dụng.
class CaptureLogger implements LoggerService {
  readonly lines: string[] = [];
  private push(level: string, message: unknown, rest: unknown[]): void {
    this.lines.push([level, typeof message === 'string' ? message : JSON.stringify(message), ...rest.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))].join(' '));
  }
  log(m: unknown, ...r: unknown[]): void { this.push('log', m, r); }
  error(m: unknown, ...r: unknown[]): void { this.push('error', m, r); }
  warn(m: unknown, ...r: unknown[]): void { this.push('warn', m, r); }
  debug(m: unknown, ...r: unknown[]): void { this.push('debug', m, r); }
  verbose(m: unknown, ...r: unknown[]): void { this.push('verbose', m, r); }
  fatal(m: unknown, ...r: unknown[]): void { this.push('fatal', m, r); }
}

let prisma: PrismaService;
let fx: Fixtures;
let app: INestApplication;
const actors = new AiTestActors();
const logs = new CaptureLogger();
const registry = buildProviderRegistry({ NODE_ENV: 'test', AI_FAKE_PROVIDER_ENABLED: true, AI_ANTHROPIC_ENABLED: false });
let agentId: string;
let before: { isEnabled: boolean; currentVersionId: string | null };
let prevGlobalIds: string[] = [];
let ownGlobalId: string;

async function person(scopes: Partial<Record<Permission, Scope>> = USE): Promise<string> {
  const id = (await makeEmployee({ fullName: `TEST AI API ${uniq()}`, departmentId: fx.d1 })).id;
  actors.people.set(id, { actor: { employeeId: id, departmentId: fx.d1 }, scopes: { ...scopes } });
  return id;
}
const as = (who: string | null) => {
  const srv = () => request(app.getHttpServer());
  const h = (r: request.Test): request.Test => (who ? r.set(HEADER, who) : r);
  return { get: (u: string) => h(srv().get(u)), post: (u: string, body: object = {}) => h(srv().post(u)).send(body) };
};
async function conversation(who: string): Promise<string> {
  const r = await as(who).post(AI + '/conversations', { agentCode: 'knowledge' });
  expect(r.status).toBe(201);
  return r.body.data.id as string;
}
const send = (who: string, conv: string, text: string) => as(who).post(`${AI}/conversations/${conv}/messages`, { text });
const code = (r: { body: { error?: { code?: string } } }) => r.body.error?.code;

beforeAll(async () => {
  const c = createTestPrisma();
  prisma = c.prisma;
  await assertTestConnection(prisma, c.name);
  fx = await ensureFixtures(prisma);
  const agent = await prisma.aiAgent.findUniqueOrThrow({ where: { code: 'knowledge' }, select: { id: true, isEnabled: true, currentVersionId: true } });
  agentId = agent.id;
  before = { isEnabled: agent.isEnabled, currentVersionId: agent.currentVersionId };
  const model = await prisma.aiModel.create({ data: { providerKey: 'fake', modelId: `fake-api-${uniq()}`, displayName: 'Model giả (bài kiểm API)', inputPriceMicroUsdPerMtok: 2_000_000n, outputPriceMicroUsdPerMtok: 10_000_000n, supportsTools: true, isEnabled: true }, select: { id: true } });
  const last = await prisma.aiAgentVersion.aggregate({ where: { agentId }, _max: { versionNo: true } });
  const version = await prisma.aiAgentVersion.create({
    data: { agentId, versionNo: (last._max.versionNo ?? 0) + 1, modelId: model.id, systemPrompt: 'Trợ lý kiến thức thử nghiệm (bài kiểm API).', maxToolRounds: 1, maxOutputTokens: 300, timeoutSeconds: 30, createdById: fx.empA },
    select: { id: true },
  });
  await prisma.aiAgent.update({ where: { id: agentId }, data: { currentVersionId: version.id, isEnabled: true } });
  // Hạn mức toàn hệ thống riêng cho bài kiểm này; dòng GLOBAL đang bật được tạm tắt và trả lại ở afterAll.
  prevGlobalIds = (await prisma.aiBudget.findMany({ where: { scopeType: 'GLOBAL', isActive: true }, select: { id: true } })).map((b) => b.id);
  await prisma.aiBudget.updateMany({ where: { id: { in: prevGlobalIds } }, data: { isActive: false } });
  ownGlobalId = (await prisma.aiBudget.create({ data: { scopeType: 'GLOBAL', period: 'MONTH', maxCostMicroUsd: 1_000_000_000_000_000n }, select: { id: true } })).id;

  const mod = await Test.createTestingModule({ imports: [AiModule] })
    .overrideProvider(PrismaServiceToken).useValue(prisma)
    .overrideProvider(AuthPrismaService).useValue(prisma)
    .overrideProvider(ACTOR_PROVIDER).useValue(actors)
    .overrideProvider(AI_PROVIDER_REGISTRY).useValue(registry)
    .overrideProvider(AI_SWEEPER_OPTIONS).useValue({ ...DEFAULT_AI_SWEEPER_OPTIONS, enabled: false })
    .compile();
  app = mod.createNestApplication();
  app.useLogger(logs);
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
  await app.listen(0, '127.0.0.1');
}, 60000);

afterAll(async () => {
  await prisma.aiBudget.update({ where: { id: ownGlobalId }, data: { isActive: false } });
  await prisma.aiBudget.updateMany({ where: { id: { in: prevGlobalIds } }, data: { isActive: true } });
  await prisma.aiAgent.update({ where: { id: agentId }, data: { isEnabled: before.isEnabled, currentVersionId: before.currentVersionId } });
  await app.close();
  await prisma.$disconnect();
});

describe('R1-5b-2 API — luồng chính và adapter giả (A2)', () => {
  it('sổ nhà cung cấp chỉ có adapter giả; mọi lượt đi qua adapter giả', async () => {
    expect([...registry.keys()]).toEqual(['fake']);
    const me = await person();
    const conv = await conversation(me);
    const r = await send(me, conv, 'Ống gió vải là gì?');
    expect(r.status).toBe(200);
    expect(r.body.data.text).toMatch(/^\[fake\]/);
    const runs = await prisma.aiRun.findMany({ where: { conversationId: conv }, select: { providerKey: true, status: true } });
    expect(runs).toEqual([{ providerKey: 'fake', status: 'SUCCEEDED' }]);
  });

  it('danh sách Agent, tạo / liệt kê / đọc cuộc trò chuyện; mọi phản hồi Cache-Control: no-store', async () => {
    const me = await person();
    const agents = await as(me).get(AI + '/agents');
    expect(agents.status).toBe(200);
    expect(agents.headers['cache-control']).toBe('no-store');
    expect(agents.body.data).toEqual([{ code: 'knowledge', name: expect.any(String), isEnabled: true }]);
    const conv = await conversation(me);
    const sent = await send(me, conv, 'Cách treo ống gió vải.');
    expect(sent.headers['cache-control']).toBe('no-store');
    const list = await as(me).get(AI + '/conversations');
    expect(list.body.data.map((c: { id: string }) => c.id)).toContain(conv);
    const one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.status).toBe(200);
    expect(one.body.data.messages.map((m: { role: string; hidden: boolean }) => [m.role, m.hidden])).toEqual([['user', false], ['assistant', false]]);
    expect(one.body.data.messages[0].text).toBe('Cách treo ống gió vải.');
  });

  it('chưa đăng nhập => 401; không có quyền Agent => danh sách rỗng, tạo cuộc trò chuyện 403', async () => {
    expect((await as(null).get(AI + '/agents')).status).toBe(401);
    const none = await person({});
    expect((await as(none).get(AI + '/agents')).body.data).toEqual([]);
    const r = await as(none).post(AI + '/conversations', { agentCode: 'knowledge' });
    expect([r.status, code(r)]).toEqual([403, 'AI_FORBIDDEN']);
  });

  it('cuộc trò chuyện của người khác: đọc và gửi đều 404 như không tồn tại', async () => {
    const owner = await person();
    const other = await person();
    const conv = await conversation(owner);
    const g = await as(other).get(`${AI}/conversations/${conv}`);
    expect([g.status, code(g)]).toEqual([404, 'AI_CONVERSATION_NOT_FOUND']);
    const p = await send(other, conv, 'Xin chào');
    expect([p.status, code(p)]).toEqual([404, 'AI_CONVERSATION_NOT_FOUND']);
  });

  it('kiểm đầu vào: câu rỗng, quá dài, mã sai dạng, trường lạ', async () => {
    const me = await person();
    const conv = await conversation(me);
    expect(code(await send(me, conv, '   '))).toBe('AI_EMPTY_INPUT');
    expect(code(await send(me, conv, 'a'.repeat(8_001)))).toBe('AI_INPUT_TOO_LONG');
    expect((await send(me, conv, 'a'.repeat(20_001))).status).toBe(400);
    expect((await send(me, 'khong-phai-uuid', 'x')).status).toBe(400);
    expect((await as(me).post(AI + '/conversations', { agentCode: 'xyz' })).status).toBe(400);
    expect((await as(me).post(AI + '/conversations', { agentCode: 'knowledge', title: 'x' })).status).toBe(400);
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(0);
  });
});

describe('R1-5b-2 API — quyền kiểm lại ở MỖI request (A7, SEC-03)', () => {
  it('thu hồi quyền Agent: request kế tiếp cùng phiên bị từ chối; cấp lại thì dùng tiếp', async () => {
    const me = await person();
    const conv = await conversation(me);
    expect((await send(me, conv, 'Ống gió vải giặt được không?')).status).toBe(200);
    actors.people.get(me)!.scopes = {};
    const p = await send(me, conv, 'Câu tiếp theo');
    expect([p.status, code(p)]).toEqual([403, 'AI_FORBIDDEN']);
    expect((await as(me).get(`${AI}/conversations/${conv}`)).status).toBe(404);
    expect((await as(me).get(AI + '/conversations')).body.data).toEqual([]);
    expect((await as(me).get(AI + '/agents')).body.data).toEqual([]);
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(1);
    actors.people.get(me)!.scopes = { ...USE };
    expect((await send(me, conv, 'Câu sau khi cấp lại')).status).toBe(200);
  });

  it('mất quyền xem lớp dữ liệu: tin cũ mang lớp đó bị ẩn khi đọc lại (kiểm bằng quyền hiện tại)', async () => {
    const me = await person();
    const conv = await conversation(me);
    expect((await send(me, conv, 'Khách số 0912345678 hỏi bảo hành')).status).toBe(200);
    actors.people.get(me)!.scopes = { 'ai.knowledge.use': 'ALL' };
    const one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.body.data.messages.map((m: { text: string | null; hidden: boolean }) => [m.text, m.hidden])).toEqual([[null, true], [null, true]]);
    expect(JSON.stringify(one.body)).not.toContain('0912345678');
  });

  // PR290-R1-SEC-02: dữ liệu khách hàng chỉ hiện khi kiểm được quyền với TỪNG đối tượng nguồn. R1-5b-2 chưa nối cổng truy cập
  // theo đối tượng (từ chối tất cả), nên mọi tin mang CUSTOMER_DATA đều bị ẩn, kể cả khi người xem còn customer.read.
  it('PR290-R1-SEC-02 — còn customer.read nhưng tin không gắn khách cụ thể nào để kiểm quyền => ẩn, kể cả với người đã gõ', async () => {
    const me = await person();
    const conv = await conversation(me);
    expect((await send(me, conv, 'Khách số 0912345678 hỏi bảo hành')).status).toBe(200);
    const one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.body.data.messages.map((m: { text: string | null; hidden: boolean }) => [m.text, m.hidden])).toEqual([[null, true], [null, true]]);
    expect(JSON.stringify(one.body)).not.toContain('0912345678');
  });

  it('PR290-R1-SEC-02 — tin gắn khách cụ thể: quyền theo đối tượng chưa xác minh được (R1-5b-2 từ chối tất cả) => ẩn dù còn customer.read', async () => {
    const me = await person();
    const conv = await conversation(me);
    const refs = [{ type: 'customer', id: randomUUID() }];
    await prisma.aiMessage.createMany({
      data: [
        { conversationId: conv, seq: 1, role: 'USER', content: { parts: [{ type: 'text', text: 'Khách Thủ Đức mua gì?' }] }, dataClasses: ['CUSTOMER_DATA'], sourceRefs: refs, isReusable: true },
        { conversationId: conv, seq: 2, role: 'ASSISTANT', content: { parts: [{ type: 'text', text: 'Khách Thủ Đức mua ống gió vải.' }] }, dataClasses: ['CUSTOMER_DATA'], sourceRefs: refs, isReusable: true },
      ],
    });
    const one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.status).toBe(200);
    expect(one.body.data.messages.map((m: { text: string | null; hidden: boolean }) => [m.text, m.hidden])).toEqual([[null, true], [null, true]]);
    expect(JSON.stringify(one.body)).not.toContain('Thủ Đức');
  });

  // PR290-R1-SEC-03: tin chưa phân loại (lớp rỗng: InputGuard không thấy dấu hiệu nhạy cảm nào, lượt không dùng dữ liệu nguồn)
  // được xem như INTERNAL_KNOWLEDGE. Chỉ chủ cuộc trò chuyện đọc được (người khác 404), và chỉ khi còn quyền dùng Agent.
  it('PR290-R1-SEC-03 — tin chưa phân loại: chủ cuộc trò chuyện thấy; người khác 404; tin chưa phân loại nhưng gắn đối tượng nguồn => ẩn', async () => {
    const me = await person({ 'ai.knowledge.use': 'ALL' });
    const conv = await conversation(me);
    expect((await send(me, conv, 'Cách treo ống gió vải.')).status).toBe(200);
    const stored = await prisma.aiMessage.findMany({ where: { conversationId: conv }, orderBy: { seq: 'asc' }, select: { dataClasses: true } });
    expect(stored.map((m) => m.dataClasses)).toEqual([[], []]);
    let one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.body.data.messages.map((m: { role: string; hidden: boolean }) => [m.role, m.hidden])).toEqual([['user', false], ['assistant', false]]);
    expect((await as(await person()).get(`${AI}/conversations/${conv}`)).status).toBe(404);
    await prisma.aiMessage.create({ data: { conversationId: conv, seq: 3, role: 'ASSISTANT', content: { parts: [{ type: 'text', text: 'Báo giá số 7 có gì' }] }, dataClasses: [], sourceRefs: [{ type: 'quote', id: randomUUID() }], isReusable: true } });
    one = await as(me).get(`${AI}/conversations/${conv}`);
    expect(one.body.data.messages.map((m: { hidden: boolean }) => m.hidden)).toEqual([false, false, true]);
    expect(JSON.stringify(one.body)).not.toContain('Báo giá số 7');
  });
});

describe('R1-5b-2 API — câu bị từ chối (A4, Q1)', () => {
  it('câu Restricted: 422, không có trong ai_run / ai_message / audit_log / nhật ký / phản hồi; nhật ký chỉ có mã', async () => {
    const me = await person();
    const conv = await conversation(me);
    const marker = 'ZQXV' + uniq().replace(/[^a-z0-9]/gi, '').toUpperCase();
    logs.lines.length = 0;
    const r = await send(me, conv, `Giá nhập lô ${marker} là bao nhiêu?`);
    expect([r.status, code(r)]).toEqual([422, 'AI_INPUT_RESTRICTED']);
    expect(JSON.stringify(r.body)).not.toContain(marker);
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(0);
    expect(await prisma.aiMessage.count({ where: { conversationId: conv } })).toBe(0);
    const inMessages = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_message WHERE content::text LIKE ${'%' + marker + '%'}`;
    const inAudit = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_log a WHERE to_jsonb(a)::text LIKE ${'%' + marker + '%'}`;
    expect([inMessages[0].n, inAudit[0].n]).toEqual([0, 0]);
    expect(logs.lines.filter((l) => l.includes(marker) || l.includes('Giá nhập lô'))).toEqual([]);
    const entry = logs.lines.find((l) => l.includes('ai.input.rejected'));
    expect(entry).toBeDefined();
    const json = JSON.parse(entry!.slice(entry!.indexOf('{'), entry!.lastIndexOf('}') + 1)) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['at', 'classes', 'employeeId', 'event', 'reason', 'rulesVersion']);
    expect(json).toMatchObject({ event: 'ai.input.rejected', reason: 'INPUT_RESTRICTED', classes: ['PURCHASE_PRICE'], employeeId: me });
  });

  it('câu được chấp nhận cũng không được ghi vào nhật ký ứng dụng', async () => {
    const me = await person();
    const conv = await conversation(me);
    const marker = 'MK' + uniq().replace(/[^a-z0-9]/gi, '').toUpperCase();
    logs.lines.length = 0;
    expect((await send(me, conv, `Ống gió vải loại ${marker} dùng cho đâu?`)).status).toBe(200);
    expect(logs.lines.filter((l) => l.includes(marker))).toEqual([]);
  });
});

describe('R1-5b-2 API — Q3, L2 và lớp chặn câu bị từ chối', () => {
  it('Q3 qua API: lượt thứ 11 trong một phút => 429 AI_RATE_LIMITED_MINUTE', async () => {
    const me = await person();
    const conv = await conversation(me);
    for (let i = 0; i < 10; i++) expect((await send(me, conv, `Câu số ${i}`)).status).toBe(200);
    const r = await send(me, conv, 'Câu số 11');
    expect([r.status, code(r)]).toEqual([429, 'AI_RATE_LIMITED_MINUTE']);
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(10);
  }, 60000);

  it('R6 qua API: câu bị InputGuard từ chối không bị đếm vào Q3', async () => {
    const me = await person();
    const conv = await conversation(me);
    for (let i = 0; i < 12; i++) expect((await send(me, conv, `Lợi nhuận đơn ${i}?`)).status).toBe(422);
    for (let i = 0; i < 10; i++) expect((await send(me, conv, `Câu thường ${i}`)).status).toBe(200);
    expect(code(await send(me, conv, 'Câu thứ 11'))).toBe('AI_RATE_LIMITED_MINUTE');
  }, 60000);

  it('lớp chặn trong tiến trình: quá 30 câu bị từ chối trong một phút => 429 AI_TOO_MANY_REJECTED (không phải Q3)', async () => {
    const me = await person();
    const conv = await conversation(me);
    for (let i = 0; i < 30; i++) expect((await send(me, conv, `Doanh thu tháng ${i}?`)).status).toBe(422);
    const r = await send(me, conv, 'Ống gió vải là gì?');
    expect([r.status, code(r)]).toEqual([429, 'AI_TOO_MANY_REJECTED']);
    expect(await prisma.aiRun.count({ where: { conversationId: conv } })).toBe(0);
  }, 60000);

  it('L2 qua API: cuộc trò chuyện 399 tin => 409 AI_CONVERSATION_FULL', async () => {
    const me = await person();
    const conv = await conversation(me);
    await prisma.aiMessage.createMany({ data: Array.from({ length: 399 }, (_v, i) => ({ conversationId: conv, seq: i + 1, role: 'USER' as const, content: { role: 'user', parts: [{ type: 'text', text: 'cũ' }] } })) });
    const r = await send(me, conv, 'Câu mới');
    expect([r.status, code(r)]).toEqual([409, 'AI_CONVERSATION_FULL']);
  });
});
