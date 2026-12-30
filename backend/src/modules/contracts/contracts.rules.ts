// Hợp đồng đợt 1 — quy tắc THUẦN (đặc tả DAC-TA_HOP-DONG_2026-12-23 mục 5.1, 6). Không đọc cơ sở dữ liệu, không phụ thuộc vai trò.
// Tiền: đồng, số nguyên (bigint). Ngày: chuỗi YYYY-MM-DD theo giờ Việt Nam (so sánh chuỗi là so sánh ngày).

export interface FieldError { field: string; message: string }
export interface InstallmentInput { name: string; amountVnd: bigint; dueDate: string | null }
export type InstallmentState = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE';

export const MAX_INSTALLMENTS = 12;
export const INSTALLMENT_NAME_MAX = 120;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

// VAT làm tròn tới đồng (nửa trở lên làm tròn lên). percent là số nguyên 0..100.
export function contractAmounts(subtotalVnd: bigint, vatPercent: number): { subtotalVnd: bigint; vatVnd: bigint; totalVnd: bigint } {
  const vatVnd = (subtotalVnd * BigInt(vatPercent) + 50n) / 100n;
  return { subtotalVnd, vatVnd, totalVnd: subtotalVnd + vatVnd };
}

// Mẫu điền sẵn (quyết định 5): Tạm ứng 30 %, Trước giao hàng phần còn lại. Phần lẻ dồn vào đợt cuối.
export function defaultInstallments(totalVnd: bigint): InstallmentInput[] {
  const first = (totalVnd * 30n) / 100n;
  return [{ name: 'Tạm ứng', amountVnd: first, dueDate: null }, { name: 'Trước giao hàng', amountVnd: totalVnd - first, dueDate: null }];
}

// Quy tắc 5.1: 1..12 đợt; tên không trống; số tiền dương; hạn (nếu có) đúng định dạng; TỔNG các đợt = giá trị sau VAT.
export function installmentViolations(totalVnd: bigint, items: readonly InstallmentInput[]): FieldError[] {
  if (items.length === 0) return [{ field: 'installments', message: 'Hợp đồng phải có ít nhất một đợt thanh toán.' }];
  if (items.length > MAX_INSTALLMENTS) return [{ field: 'installments', message: 'Tối đa ' + MAX_INSTALLMENTS + ' đợt thanh toán.' }];
  const errs: FieldError[] = [];
  let sum = 0n;
  items.forEach((it, i) => {
    const name = it.name.trim();
    if (!name) errs.push({ field: 'installments.' + i + '.name', message: 'Vui lòng nhập tên đợt.' });
    else if (name.length > INSTALLMENT_NAME_MAX) errs.push({ field: 'installments.' + i + '.name', message: 'Tên đợt tối đa ' + INSTALLMENT_NAME_MAX + ' ký tự.' });
    if (it.amountVnd <= 0n) errs.push({ field: 'installments.' + i + '.amountVnd', message: 'Số tiền của đợt phải lớn hơn 0.' });
    if (it.dueDate !== null && !YMD.test(it.dueDate)) errs.push({ field: 'installments.' + i + '.dueDate', message: 'Hạn thanh toán không hợp lệ.' });
    sum += it.amountVnd;
  });
  if (errs.length === 0 && sum !== totalVnd) errs.push({ field: 'installments', message: 'Tổng các đợt thanh toán phải bằng giá trị hợp đồng sau VAT.' });
  return errs;
}

// Quy tắc 6.6: quá hạn = có hạn, hạn đã qua (sau ngày hạn), chưa thu đủ. Không có hạn => không bao giờ quá hạn.
export function installmentState(amountVnd: bigint, paidVnd: bigint, dueDate: string | null, today: string): InstallmentState {
  if (paidVnd >= amountVnd) return 'PAID';
  if (dueDate !== null && dueDate < today) return 'OVERDUE';
  return paidVnd > 0n ? 'PARTIAL' : 'UNPAID';
}

export interface InstallmentRow { id: string; seq: number; name: string; amountVnd: bigint; dueDate: string | null }
export interface PaymentRow { installmentId: string; amountVnd: bigint; voided: boolean }
export interface ContractSummary {
  paidVnd: bigint; remainingVnd: bigint; fullyPaid: boolean; hasOverdue: boolean;
  installments: Array<InstallmentRow & { paidVnd: bigint; state: InstallmentState }>;
  next: { id: string; name: string; dueDate: string | null } | null;
}
// Một nguồn tính cho danh sách, chi tiết và trạng thái "Đã thu đủ". Lần thu đã huỷ không tính.
export function summarize(totalVnd: bigint, installments: readonly InstallmentRow[], payments: readonly PaymentRow[], today: string): ContractSummary {
  const paidBy = new Map<string, bigint>();
  let paidVnd = 0n;
  for (const p of payments) {
    if (p.voided) continue;
    paidVnd += p.amountVnd;
    paidBy.set(p.installmentId, (paidBy.get(p.installmentId) ?? 0n) + p.amountVnd);
  }
  const rows = [...installments].sort((a, b) => a.seq - b.seq).map((i) => {
    const paid = paidBy.get(i.id) ?? 0n;
    return { ...i, paidVnd: paid, state: installmentState(i.amountVnd, paid, i.dueDate, today) };
  });
  const fullyPaid = paidVnd >= totalVnd;
  const nextRow = fullyPaid ? undefined : rows.find((r) => r.state !== 'PAID');
  return {
    paidVnd, remainingVnd: totalVnd - paidVnd, fullyPaid, hasOverdue: !fullyPaid && rows.some((r) => r.state === 'OVERDUE'), installments: rows,
    next: nextRow ? { id: nextRow.id, name: nextRow.name, dueDate: nextRow.dueDate } : null,
  };
}

// Quy tắc 6.4: số tiền dương; tổng đã thu không vượt giá trị hợp đồng; ngày nhận tiền không ở tương lai.
export function paymentViolations(p: { totalVnd: bigint; paidVnd: bigint; amountVnd: bigint; paidOn: string; today: string }): FieldError[] {
  const errs: FieldError[] = [];
  if (p.amountVnd <= 0n) errs.push({ field: 'amountVnd', message: 'Số tiền phải lớn hơn 0.' });
  else if (p.paidVnd + p.amountVnd > p.totalVnd) errs.push({ field: 'amountVnd', message: 'Tổng đã thu sẽ vượt giá trị hợp đồng.' });
  if (!YMD.test(p.paidOn)) errs.push({ field: 'paidOn', message: 'Ngày nhận tiền không hợp lệ.' });
  else if (p.paidOn > p.today) errs.push({ field: 'paidOn', message: 'Ngày nhận tiền không được ở tương lai.' });
  return errs;
}
