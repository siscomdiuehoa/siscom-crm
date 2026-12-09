// Lớp dữ liệu và đối tượng nguồn (docs/SISCOM_AI_ARCHITECTURE_R0.md mục 5.3, 5.3a; docs/SISCOM_AI_R1_DB_PLAN.md mục 3.10, 3.11).
// Tệp này chỉ có hàm thuần: không đọc cơ sở dữ liệu, không gọi mạng.

export const DATA_CLASSES = ['PUBLIC_KNOWLEDGE', 'INTERNAL_KNOWLEDGE', 'CUSTOMER_DATA', 'SELLING_PRICE', 'PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

// Ba lớp Restricted: KHÔNG BAO GIỜ gửi ra nhà cung cấp AI (QĐ-11), kể cả khi người hỏi có quyền xem.
export const RESTRICTED_DATA_CLASSES: readonly DataClass[] = ['PURCHASE_PRICE', 'GROSS_MARGIN', 'FINANCIAL_DATA'];

export const isDataClass = (v: unknown): v is DataClass => typeof v === 'string' && (DATA_CLASSES as readonly string[]).includes(v);
export const isRestricted = (c: DataClass): boolean => RESTRICTED_DATA_CLASSES.includes(c);

// Hợp các lớp, bỏ trùng, theo thứ tự cố định của DATA_CLASSES (để so sánh và lưu ổn định).
export function unionClasses(...lists: readonly (readonly DataClass[])[]): DataClass[] {
  const seen = new Set<DataClass>();
  for (const list of lists) for (const c of list) seen.add(c);
  return DATA_CLASSES.filter((c) => seen.has(c));
}

// Trả null nếu có phần tử không thuộc bảy lớp.
export function normalizeClasses(raw: unknown): DataClass[] | null {
  if (!Array.isArray(raw)) return null;
  const out: DataClass[] = [];
  for (const v of raw) {
    if (!isDataClass(v)) return null;
    out.push(v);
  }
  return unionClasses(out);
}

// Danh sách đóng các loại đối tượng nguồn của R1. R2 thêm loại của Brain bằng kế hoạch riêng.
export const SOURCE_REF_TYPES = ['customer', 'contact', 'activity', 'opportunity', 'quote'] as const;
export type SourceRefType = (typeof SOURCE_REF_TYPES)[number];
export interface SourceRef {
  type: SourceRefType;
  id: string;
}

// Vượt số này thì coi như "không liệt kê được nguồn": nội dung không được tái dùng.
export const MAX_SOURCE_REFS = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const sourceRefKey = (r: SourceRef): string => `${r.type}:${r.id}`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Kiểm hình dạng, loại hợp lệ, bỏ trùng. Trả null nếu sai hình dạng hoặc vượt số phần tử tối đa.
export function normalizeSourceRefs(raw: unknown): SourceRef[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, SourceRef>();
  for (const item of raw) {
    if (!isObject(item) || Object.keys(item).length !== 2) return null;
    const { type, id } = item;
    if (typeof type !== 'string' || !(SOURCE_REF_TYPES as readonly string[]).includes(type)) return null;
    if (typeof id !== 'string' || !UUID.test(id)) return null;
    const ref: SourceRef = { type: type as SourceRefType, id };
    out.set(sourceRefKey(ref), ref);
    if (out.size > MAX_SOURCE_REFS) return null;
  }
  return [...out.values()];
}

// Nguồn gốc của một nội dung: lớp dữ liệu, đối tượng nguồn, và có được nạp lại vào ngữ cảnh các lượt sau hay không.
export interface Provenance {
  dataClasses: DataClass[];
  sourceRefs: SourceRef[];
  isReusable: boolean;
}

export const emptyProvenance = (): Provenance => ({ dataClasses: [], sourceRefs: [], isReusable: true });

// Luật mà cơ sở dữ liệu cũng chặn (mục 3.11): có CUSTOMER_DATA mà không có đối tượng nguồn thì không được tái dùng.
export function sealProvenance(p: Provenance): Provenance {
  const orphanCustomerData = p.dataClasses.includes('CUSTOMER_DATA') && p.sourceRefs.length === 0;
  return { dataClasses: unionClasses(p.dataClasses), sourceRefs: [...p.sourceRefs], isReusable: p.isReusable && !orphanCustomerData };
}

// Nội dung phái sinh thừa hưởng TOÀN BỘ nguồn: hợp lớp dữ liệu, hợp đối tượng nguồn; một phần không tái dùng được thì cả
// kết quả không tái dùng được; hợp nguồn vượt số tối đa thì cũng không tái dùng được (không có đường "rơi" bớt nguồn).
export function mergeProvenance(items: readonly Provenance[]): Provenance {
  const refs = new Map<string, SourceRef>();
  let reusable = true;
  for (const p of items) {
    if (!p.isReusable) reusable = false;
    for (const r of p.sourceRefs) refs.set(sourceRefKey(r), r);
  }
  let sourceRefs = [...refs.values()];
  if (sourceRefs.length > MAX_SOURCE_REFS) {
    sourceRefs = [];
    reusable = false;
  }
  return sealProvenance({ dataClasses: unionClasses(...items.map((p) => p.dataClasses)), sourceRefs, isReusable: reusable });
}
