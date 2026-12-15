import { osMemoryGuard } from './os-memory-guard';

// K7 (thiết kế đọc tệp C.2.4a, Owner duyệt 15/12/2026): nút Tải bảng giá chỉ bật trên production khi dịch vụ có trần bộ nhớ CỨNG của hệ
// điều hành, không dùng swap, và hết bộ nhớ thì chỉ dừng tiến trình đọc tệp (OOMPolicy=continue).
const files = (o: Record<string, string>) => (p: string): string => {
  if (!(p in o)) throw new Error('ENOENT ' + p);
  return o[p];
};
const CG = '/sys/fs/cgroup/system.slice/siscom-crm-backend.service';
const GOOD = {
  '/proc/self/cgroup': '0::/system.slice/siscom-crm-backend.service\n',
  [CG + '/memory.max']: '1073741824\n',
  [CG + '/memory.swap.max']: '0\n',
};
const ENV = { SISCOM_OOM_POLICY: 'continue' };

describe('osMemoryGuard — điều kiện K7', () => {
  it('đủ: trần 1 GB, không swap, OOMPolicy continue, Linux => đạt', () => {
    expect(osMemoryGuard(files(GOOD), ENV, 'linux')).toEqual({ ok: true });
  });
  it('không phải Linux => không đạt', () => {
    expect(osMemoryGuard(files(GOOD), ENV, 'win32')).toEqual({ ok: false, reason: 'NOT_LINUX' });
  });
  it('không có trần bộ nhớ (max) => không đạt', () => {
    expect(osMemoryGuard(files({ ...GOOD, [CG + '/memory.max']: 'max\n' }), ENV, 'linux')).toEqual({ ok: false, reason: 'NO_MEMORY_MAX' });
  });
  it('trần quá lớn (trên 2 GB) => không đạt', () => {
    expect(osMemoryGuard(files({ ...GOOD, [CG + '/memory.max']: String(3 * 1024 ** 3) }), ENV, 'linux')).toEqual({ ok: false, reason: 'MEMORY_MAX_TOO_HIGH' });
  });
  it('còn dùng swap => không đạt', () => {
    expect(osMemoryGuard(files({ ...GOOD, [CG + '/memory.swap.max']: 'max\n' }), ENV, 'linux')).toEqual({ ok: false, reason: 'SWAP_ALLOWED' });
  });
  it('thiếu tệp swap (nhân không bật swap accounting) => không đạt', () => {
    const g: Record<string, string> = { ...GOOD };
    delete g[CG + '/memory.swap.max'];
    expect(osMemoryGuard(files(g), ENV, 'linux')).toEqual({ ok: false, reason: 'SWAP_ALLOWED' });
  });
  it('OOMPolicy không phải continue => không đạt', () => {
    expect(osMemoryGuard(files(GOOD), {}, 'linux')).toEqual({ ok: false, reason: 'OOM_POLICY' });
  });
  it('không đọc được nhóm tài nguyên (cgroup v1 / không có dòng 0::) => không đạt', () => {
    expect(osMemoryGuard(files({ ...GOOD, '/proc/self/cgroup': '12:memory:/x\n' }), ENV, 'linux')).toEqual({ ok: false, reason: 'NO_CGROUP_V2' });
    expect(osMemoryGuard(files({}), ENV, 'linux')).toEqual({ ok: false, reason: 'NO_CGROUP_V2' });
  });
});
