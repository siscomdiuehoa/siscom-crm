import { contractAmounts, defaultInstallments, installmentState, installmentViolations, MAX_INSTALLMENTS, paymentViolations, summarize } from './contracts.rules';

// Hợp đồng đợt 1 (đặc tả DAC-TA_HOP-DONG_2026-12-23, mục 5.1 và 6). Số liệu trong bài kiểm là số giả.
describe('contracts.rules', () => {
  describe('contractAmounts — giá trị sau VAT từ giá trị trước VAT và thuế suất', () => {
    it('tính VAT làm tròn tới đồng và cộng vào tổng', () => {
      expect(contractAmounts(1_000_000n, 10)).toEqual({ subtotalVnd: 1_000_000n, vatVnd: 100_000n, totalVnd: 1_100_000n });
      expect(contractAmounts(333n, 8)).toEqual({ subtotalVnd: 333n, vatVnd: 27n, totalVnd: 360n }); // 26,64 => 27
      expect(contractAmounts(500n, 0)).toEqual({ subtotalVnd: 500n, vatVnd: 0n, totalVnd: 500n });
    });
  });

  describe('defaultInstallments — mẫu điền sẵn 30 % và 70 %', () => {
    it('chia 30/70, phần lẻ dồn vào đợt cuối để tổng luôn khớp', () => {
      const d = defaultInstallments(1_000_001n);
      expect(d.map((x) => x.name)).toEqual(['Tạm ứng', 'Trước giao hàng']);
      expect(d[0].amountVnd).toBe(300_000n);
      expect(d[0].amountVnd + d[1].amountVnd).toBe(1_000_001n);
    });
  });

  describe('installmentViolations — các đợt phải hợp lệ và tổng bằng giá trị hợp đồng', () => {
    const ok = [{ name: 'Tạm ứng', amountVnd: 300n, dueDate: '2027-01-10' }, { name: 'Còn lại', amountVnd: 700n, dueDate: null }];
    it('đủ điều kiện => không lỗi', () => { expect(installmentViolations(1000n, ok)).toEqual([]); });
    it('không có đợt nào => lỗi', () => { expect(installmentViolations(1000n, [])).toHaveLength(1); });
    it('quá số đợt tối đa => lỗi', () => {
      const many = Array.from({ length: MAX_INSTALLMENTS + 1 }, (_, i) => ({ name: 'Đợt ' + i, amountVnd: 1n, dueDate: null }));
      expect(installmentViolations(BigInt(MAX_INSTALLMENTS + 1), many).some((e) => e.field === 'installments')).toBe(true);
    });
    it('tên trống hoặc số tiền không dương => lỗi đúng dòng', () => {
      const errs = installmentViolations(1000n, [{ name: '  ', amountVnd: 300n, dueDate: null }, { name: 'B', amountVnd: 0n, dueDate: null }]);
      expect(errs.map((e) => e.field)).toEqual(expect.arrayContaining(['installments.0.name', 'installments.1.amountVnd']));
    });
    it('tổng các đợt khác giá trị hợp đồng => lỗi', () => {
      const errs = installmentViolations(1000n, [{ name: 'A', amountVnd: 300n, dueDate: null }, { name: 'B', amountVnd: 600n, dueDate: null }]);
      expect(errs).toEqual([{ field: 'installments', message: expect.stringContaining('bằng giá trị hợp đồng') }]);
    });
    it('hạn thanh toán sai định dạng => lỗi đúng dòng', () => {
      const errs = installmentViolations(1000n, [{ name: 'A', amountVnd: 1000n, dueDate: '10/01/2027' }]);
      expect(errs.map((e) => e.field)).toEqual(['installments.0.dueDate']);
    });
  });

  describe('installmentState — trạng thái một đợt', () => {
    const today = '2027-01-15';
    it('chưa thu, chưa tới hạn hoặc không có hạn => UNPAID', () => {
      expect(installmentState(100n, 0n, '2027-01-20', today)).toBe('UNPAID');
      expect(installmentState(100n, 0n, null, today)).toBe('UNPAID');
      expect(installmentState(100n, 0n, today, today)).toBe('UNPAID'); // đúng ngày hạn chưa tính quá hạn
    });
    it('thu một phần, chưa quá hạn => PARTIAL', () => { expect(installmentState(100n, 40n, '2027-01-20', today)).toBe('PARTIAL'); });
    it('thu đủ hoặc dư => PAID, kể cả đã qua hạn', () => {
      expect(installmentState(100n, 100n, '2027-01-01', today)).toBe('PAID');
      expect(installmentState(100n, 130n, null, today)).toBe('PAID');
    });
    it('qua hạn mà chưa thu đủ => OVERDUE', () => {
      expect(installmentState(100n, 0n, '2027-01-14', today)).toBe('OVERDUE');
      expect(installmentState(100n, 40n, '2027-01-14', today)).toBe('OVERDUE');
    });
  });

  describe('summarize — đã thu, còn phải thu, đợt kế tiếp', () => {
    const inst = [
      { id: 'a', seq: 1, name: 'Tạm ứng', amountVnd: 300n, dueDate: '2027-01-10' },
      { id: 'b', seq: 2, name: 'Còn lại', amountVnd: 700n, dueDate: '2027-02-10' },
    ];
    it('chỉ tính lần thu chưa huỷ; tính theo từng đợt', () => {
      const s = summarize(1000n, inst, [{ installmentId: 'a', amountVnd: 300n, voided: false }, { installmentId: 'b', amountVnd: 100n, voided: false }, { installmentId: 'b', amountVnd: 999n, voided: true }], '2027-01-15');
      expect(s.paidVnd).toBe(400n); expect(s.remainingVnd).toBe(600n); expect(s.fullyPaid).toBe(false);
      expect(s.installments.map((i) => [i.id, i.paidVnd, i.state])).toEqual([['a', 300n, 'PAID'], ['b', 100n, 'PARTIAL']]);
      expect(s.next).toEqual({ id: 'b', name: 'Còn lại', dueDate: '2027-02-10' });
      expect(s.hasOverdue).toBe(false);
    });
    it('có đợt quá hạn => hasOverdue; thu đủ => fullyPaid và không còn đợt kế tiếp', () => {
      expect(summarize(1000n, inst, [], '2027-01-15').hasOverdue).toBe(true);
      const full = summarize(1000n, inst, [{ installmentId: 'a', amountVnd: 300n, voided: false }, { installmentId: 'b', amountVnd: 700n, voided: false }], '2027-03-01');
      expect(full.fullyPaid).toBe(true); expect(full.next).toBeNull(); expect(full.hasOverdue).toBe(false);
    });
  });

  describe('paymentViolations — một lần thu', () => {
    it('số tiền phải dương và không làm tổng đã thu vượt giá trị hợp đồng', () => {
      expect(paymentViolations({ totalVnd: 1000n, paidVnd: 400n, amountVnd: 600n, paidOn: '2027-01-15', today: '2027-01-15' })).toEqual([]);
      expect(paymentViolations({ totalVnd: 1000n, paidVnd: 400n, amountVnd: 601n, paidOn: '2027-01-15', today: '2027-01-15' }).map((e) => e.field)).toEqual(['amountVnd']);
      expect(paymentViolations({ totalVnd: 1000n, paidVnd: 0n, amountVnd: 0n, paidOn: '2027-01-15', today: '2027-01-15' }).map((e) => e.field)).toEqual(['amountVnd']);
    });
    it('ngày nhận tiền không được ở tương lai', () => {
      expect(paymentViolations({ totalVnd: 1000n, paidVnd: 0n, amountVnd: 10n, paidOn: '2027-01-16', today: '2027-01-15' }).map((e) => e.field)).toEqual(['paidOn']);
    });
  });
});
