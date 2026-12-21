import { findMatches, searchTokens } from './price-list.search';

// Tìm gần đúng trong bảng giá (Owner 21/12/2026 "Làm cả 2 mức"):
//   mức 1 = từng từ, bỏ dấu, không cần thứ tự, tìm trong mã + tên + dòng cha;
//   mức 2 = chỉ khi mức 1 không ra gì: gõ sai 1 chữ (dài từ 7 ký tự: 2) vẫn gợi ý, đánh dấu fuzzy, số phải đúng.
interface Row { model: string; description: string; seq: number; group: string }
const rows: Row[] = [
  { model: 'HDPE-D75', description: 'Ống HDPE D75', seq: 1, group: 'Ống gió nhựa HDPE' },
  { model: 'HDPE-D110', description: 'Ống HDPE D110', seq: 2, group: 'Ống gió nhựa HDPE' },
  { model: 'CUT90-D110', description: 'Cút 90 độ D110', seq: 3, group: 'Phụ kiện' },
  { model: 'RXMQ5AVE', description: 'Dàn nóng 5HP', seq: 4, group: 'Dàn nóng VRV' },
  { model: 'RXMQ6AVE', description: 'Dàn nóng 6HP', seq: 5, group: 'Dàn nóng VRV' },
];
const hay = (r: Row) => r.model + ' ' + r.description + ' ' + r.group;
const find = (q: string) => findMatches(searchTokens(q), rows, hay, (r) => r.model, (r) => r.seq, 20);

describe('findMatches — mức 1', () => {
  it('không cần dấu, không cần liền mạch', () => {
    const r = find('ong d75');
    expect(r.fuzzy).toBe(false);
    expect(r.items.map((x) => x.model)).toEqual(['HDPE-D75']);
  });
  it('không cần đúng thứ tự từ', () => {
    expect(find('d110 cut').items.map((x) => x.model)).toEqual(['CUT90-D110']);
  });
  it('tìm cả trong tên dòng cha', () => {
    expect(find('nhua hdpe').items.map((x) => x.model)).toEqual(['HDPE-D75', 'HDPE-D110']);
  });
  it('gõ đ hay d đều được', () => {
    expect(find('cút 90 đo').items.map((x) => x.model)).toEqual(['CUT90-D110']);
  });
  it('mã gõ liền đứng đầu, rồi theo thứ tự tệp', () => {
    expect(find('rxmq').items.map((x) => x.model)).toEqual(['RXMQ5AVE', 'RXMQ6AVE']);
    expect(find('d110').items.map((x) => x.model)).toEqual(['HDPE-D110', 'CUT90-D110']);
    expect(find('cut90d110').items.map((x) => x.model)).toEqual(['CUT90-D110']);
  });
  it('giới hạn số gợi ý', () => {
    expect(findMatches(searchTokens('d'), rows, hay, (r) => r.model, (r) => r.seq, 2).items).toHaveLength(2);
  });
});

describe('findMatches — cách gọi quen (dữ liệu HDPE thật ghi DN)', () => {
  const real: Row[] = [
    { model: 'HG75', description: 'Ống HDPE DN75', seq: 12, group: 'Ống gió nhựa HDPE 2 lớp' },
    { model: 'Cút vuông 90° DN110', description: 'Cút vuông 90° DN110', seq: 36, group: 'Cút' },
    { model: 'VD75', description: 'Vòng đệm cao su DN75', seq: 124, group: 'Vòng đệm cao su' },
    { model: 'TEE110', description: 'Tê đều DN110', seq: 130, group: 'Tê' },
  ];
  const f = (q: string) => findMatches(searchTokens(q), real, hay, (r) => r.model, (r) => r.seq, 20);
  it('d75 = DN75 = phi 75', () => {
    expect(f('hdpe d75').items.map((x) => x.model)).toEqual(['HG75']);
    expect(f('hdpe phi 75').items.map((x) => x.model)).toEqual(['HG75']);
    expect(f('hdpe dn75').items.map((x) => x.model)).toEqual(['HG75']);
  });
  it('khớp đầu từ xếp trước khớp giữa từ: "ong" => Ống trước Vòng', () => {
    expect(f('ong d75').items.map((x) => x.model)).toEqual(['HG75', 'VD75']);
  });
  it('co = cút, tee = tê', () => {
    expect(f('co 90 d110').items.map((x) => x.model)).toEqual(['Cút vuông 90° DN110']);
    expect(f('tee d110').items.map((x) => x.model)).toEqual(['TEE110']);
  });
  it('tên khác chỉ khớp nguyên từ: "cut" không kéo theo "côn"', () => {
    const rows2: Row[] = [...real, { model: 'CT11075', description: 'Côn thu DN110-DN75', seq: 50, group: 'Côn thu' }];
    expect(findMatches(searchTokens('cut d110'), [...rows2, { model: 'NM', description: 'Đầu nối ống và cổ máy DN110-95', seq: 60, group: 'Phụ kiện khác' }], hay, (r) => r.model, (r) => r.seq, 20).items.map((x) => x.model)).toEqual(['Cút vuông 90° DN110']);
  });
  it('số sau DN tính là đầu từ: "cua gio 110" => cửa gió DN110 trước hộp chia ...-110', () => {
    const rows3: Row[] = [
      { model: 'HOP', description: 'Hộp chia kim loại 6 cửa DN150-110×6', seq: 10, group: 'Hộp chia gió' },
      { model: 'CG110', description: 'Cửa gió tròn DN110', seq: 20, group: 'Cửa gió' },
    ];
    expect(findMatches(searchTokens('cua gio 110'), rows3, hay, (r) => r.model, (r) => r.seq, 20, (r) => r.model + ' ' + r.description).items.map((x) => x.model)).toEqual(['CG110', 'HOP']);
  });
});

describe('findMatches — mức 2 (gõ sai)', () => {
  it('đảo hai chữ cái vẫn ra, đánh dấu gần đúng', () => {
    const r = find('hdep d75');
    expect(r.fuzzy).toBe(true);
    expect(r.items.map((x) => x.model)).toEqual(['HDPE-D75']);
  });
  it('sai một chữ trong mã', () => {
    const r = find('RXNQ5');
    expect(r.fuzzy).toBe(true);
    expect(r.items.map((x) => x.model)[0]).toBe('RXMQ5AVE');
  });
  it('số phải đúng: D76 không gợi ý D75', () => {
    expect(find('ong d76').items).toEqual([]);
  });
  it('từ ngắn (2 ký tự trở xuống) không đoán', () => {
    expect(find('xy').items).toEqual([]);
  });
  it('khác quá xa thì không gợi ý', () => {
    expect(find('quat hut').items).toEqual([]);
  });
  it('gần đúng xếp theo độ gần rồi thứ tự tệp', () => {
    const r = find('dan nogn');
    expect(r.fuzzy).toBe(true);
    expect(r.items.map((x) => x.model)).toEqual(['RXMQ5AVE', 'RXMQ6AVE']);
  });
});
