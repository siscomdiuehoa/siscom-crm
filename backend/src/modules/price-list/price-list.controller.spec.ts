import 'reflect-metadata';
import { ArgumentMetadata, ValidationPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { PriceListController } from './price-list.controller';

// Lỗi thấy khi chạy thử 11/12: tuyến có cả :code và :id mà @Param() toàn bộ dùng lớp chỉ có `code` => ValidationPipe toàn cục
// (whitelist + forbidNonWhitelisted, như app.setup.ts) trả 400 "property id should not exist". Bài này chạy ĐÚNG đường ống đó trên
// mọi đối số @Param() của từng tuyến, với đủ tham số đường dẫn mà Express đưa vào.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const UUID = '0b4f5a8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
async function runParams(method: keyof PriceListController, params: Record<string, string>) {
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, PriceListController, method) as Record<string, { index: number; data?: string; pipes: unknown[] }>;
  const types = Reflect.getMetadata('design:paramtypes', PriceListController.prototype, method) as unknown[];
  for (const [k, a] of Object.entries(args)) {
    if (Number(k.split(':')[0]) !== RouteParamtypes.PARAM) continue;
    const value = a.data === undefined ? { ...params } : params[a.data];
    const meta: ArgumentMetadata = { type: 'param', metatype: types[a.index] as ArgumentMetadata['metatype'], data: a.data };
    await pipe.transform(value, meta);
  }
}

describe('PriceListController — tham số đường dẫn qua ValidationPipe toàn cục', () => {
  it.each(['version', 'apply'] as const)('%s: /:code/versions/:id hợp lệ => không bị 400', async (m) => {
    await expect(runParams(m, { code: 'VRV_DAIKIN', id: UUID })).resolves.toBeUndefined();
  });
  it.each(['upload', 'setFactor', 'factorLog'] as const)('%s: /:code hợp lệ => không bị 400', async (m) => {
    await expect(runParams(m, { code: 'VRV_DAIKIN' })).resolves.toBeUndefined();
  });
  it('mã bảng giá sai dạng => 400', async () => {
    await expect(runParams('apply', { code: 'vrv daikin', id: UUID })).rejects.toThrow();
  });
});
