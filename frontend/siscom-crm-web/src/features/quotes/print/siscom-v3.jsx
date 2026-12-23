import React from 'react';
import logo from '../../../assets/logo-siscom.png';
import { fmtQty, fmtVnd, termLines } from '../quotesModel.js';

// Bố cục in mã `siscom-v3` và `siscom-pl3` (Owner 22/12/2026: "làm bản in màn hình khớp tệp xuất"). Bản chép của `siscom-v2` (không sửa tệp đó), khác:
//  - Khối Ghi chú như tệp PDF / Excel do máy chủ dựng: nhãn "Ghi chú:" gạch chân, "Hiệu lực đến" chung hàng với nhãn, bỏ dòng trống, mỗi dòng
//    trải hết bề ngang bảng và cách đều; dòng có số thứ tự / gạch đầu dòng khi xuống hàng thì thụt vào sau dấu (termLines).
//  - Ô của dòng hàng căn giữa theo chiều dọc; Số lượng và các cột riêng căn giữa (như tệp xuất, Owner 14/12 và 19/12/2026).
//  - sectionNumbers (bố cục pl3 — báo giá lấy từ bảng giá): in số thứ tự kiểu bảng giá ở ô TT của dòng tiêu đề; v3 để trống.
// SAU KHI PHÁT HÀNH KHÔNG SỬA tệp này: đổi mẫu = thêm bố cục mới với mã mới (mục 4.3). Mọi chữ lấy từ CHÍNH phiên bản; React tự thoát ký tự.
// Màu cố định trắng / đen: không dùng biến màu của giao diện (nền tối vẫn in nền trắng). Giá vốn và ghi chú nội bộ không có ở đây.
const dmy = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
const B = '1px solid #000';
const th = { border: B, padding: '6px 6px', fontWeight: 700, textAlign: 'center', verticalAlign: 'middle', background: '#f0f0f0' };
const td = { border: B, padding: '6px 6px', verticalAlign: 'top', overflowWrap: 'anywhere' };
const num = { ...td, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const tdm = { ...td, verticalAlign: 'middle' };   // ô của dòng hàng: căn giữa dọc
const numm = { ...num, verticalAlign: 'middle' };
const mid = { ...tdm, textAlign: 'center' };

// Thông tin công ty in ở đầu trang — thông tin liên hệ CÔNG KHAI của công ty (như trên website / đầu thư).
const COMPANY = {
  name: 'CÔNG TY CỔ PHẦN THƯƠNG MẠI KỸ THUẬT SISCOM',
  address: 'Số 105 Hoàng Văn Thái - P. Phương Liệt - TP. Hà Nội',
  office: '458 Liên Phường - P. Phước Long - TP. HCM',
  tel: '0242.3480.777', mobile: '0969.777.854', email: 'contact@siscom.vn', website: 'siscom.vn',
};
const GREEN = '#1a9c3e';

export const SISCOM_V3_CSS = `
.qp-sheet { font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif; font-size: 11px; line-height: 1.6; }
.qp-sheet table { width: 100%; border-collapse: collapse; }
.qp-sheet thead { display: table-header-group; }
.qp-sheet tr, .qp-keep { break-inside: avoid; page-break-inside: avoid; }
.qp-totals { break-inside: avoid; page-break-inside: avoid; }
.qp-term { break-inside: avoid; page-break-inside: avoid; }
.qp-totals tr + tr { break-before: avoid; page-break-before: avoid; }
.qp-watermark { position: absolute; top: 38%; left: 0; right: 0; text-align: center; font-size: 84px; font-weight: 700; letter-spacing: 6px; color: rgba(0, 0, 0, 0.09); transform: rotate(-28deg); pointer-events: none; user-select: none; }
@media print { .qp-watermark { position: fixed; } }
`;

function Info({ rows }) {
  return (
    <div style={{ flex: '1 1 0', minWidth: 0 }}>
      {rows.map(([k, val]) => <div key={k} style={{ display: 'flex', gap: 6, padding: '1px 0' }}><span style={{ flex: '0 0 46%', fontWeight: 700 }}>{k + ':'}</span><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{val || ''}</span></div>)}
    </div>
  );
}

export function SiscomV3Sheet({ v, layout, seal, sectionNumbers = false }) {
  const c = v.client || {}; const q = v.quoter || {};
  const cols = layout.columns;
  const H = layout.labels;
  const span = 6 + cols.length + (layout.vatColumn ? 1 : 0);
  const totalRow = (label, value, strong) => (
    <tr key={label} className="qp-keep">
      <td style={{ ...td, textAlign: 'right', fontWeight: strong ? 700 : 400 }} colSpan={span - 1}>{label}</td>
      <td style={{ ...num, fontWeight: strong ? 700 : 400 }} colSpan={2}>{fmtVnd(value)}</td>
    </tr>
  );
  return (
    <>
      {layout.draft ? <div className="qp-watermark" aria-hidden="true">BẢN NHÁP</div> : null}
      {/* Đầu trang công ty (Owner 04/12/2026): logo bên trái, thông tin công ty bên phải — giống đầu thư của SISCOM. */}
      <div className="qp-company" style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 12 }}>
        <img src={logo} alt="SISCOM" style={{ height: 58, width: 'auto', flex: '0 0 auto' }} />
        <div style={{ flex: 1, minWidth: 0, lineHeight: 1.6 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{COMPANY.name}</div>
          <div style={{ fontWeight: 700 }}>{'Địa chỉ: ' + COMPANY.address}</div>
          <div style={{ fontWeight: 700 }}>{'Vp đại diện: ' + COMPANY.office}</div>
          <div style={{ display: 'flex', gap: 12, fontWeight: 700 }}><span style={{ flex: '0 0 46%' }}>{'Tel: ' + COMPANY.tel}</span><span>{'Mobi: ' + COMPANY.mobile}</span></div>
          <div style={{ display: 'flex', gap: 12, fontWeight: 700 }}><span style={{ flex: '0 0 46%' }}>Email: <span style={{ color: GREEN }}>{COMPANY.email}</span></span><span>Website: <span style={{ color: GREEN }}>{COMPANY.website}</span></span></div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 24, marginBottom: 12 }}>
        <Info rows={[['Khách hàng / Client', c.name], ['Dự án / Project', v.projectName], ['Điện thoại / Mobile', c.phone], ['Email', c.email], ['Công ty / Company', c.company], ['Địa chỉ / Address', c.address]]} />
        <Info rows={[['Báo giá bởi / Quotation by', q.name], ['Chức vụ / Position', q.title], ['Điện thoại / Mobile', q.phone], ['Email', q.email], ['Ngày báo giá / Date', dmy(v.quoteDate)], ['Mã báo giá / Seri no.', layout.codeLabel]]} />
      </div>
      <div style={{ textAlign: 'center', fontSize: 15, fontWeight: 700, margin: '6px 0 8px', overflowWrap: 'anywhere' }}>{v.title}</div>
      {v.intro ? <div style={{ whiteSpace: 'pre-line', marginBottom: 8, overflowWrap: 'anywhere' }}>{v.intro}</div> : null}
      <table>
        <thead>
          <tr>
            <th style={{ ...th, width: 28 }}>{H.tt}</th><th style={th}>{H.description}</th>
            {cols.map((x) => <th key={x.key} style={th}>{x.label + (x.unit ? ' (' + x.unit + ')' : '')}</th>)}
            <th style={th}>{H.unit}</th><th style={th}>{H.quantity}</th><th style={th}>{H.unit_price}</th>{layout.vatColumn ? <th style={th}>{H.vat}</th> : null}<th style={th}>{H.amount}</th><th style={th}>{H.note}</th>
          </tr>
        </thead>
        <tbody>
          {layout.rows.map(({ line: l, no }) => (l.kind !== 'ITEM'
            ? <tr key={l.lineNo}><td style={{ ...mid, fontWeight: 700, whiteSpace: 'nowrap' }}>{sectionNumbers ? no : null}</td><td style={{ ...tdm, fontWeight: 700 }} colSpan={span}>{l.description}</td></tr>
            : <tr key={l.lineNo}>
              <td style={{ ...mid, whiteSpace: 'nowrap' }}>{no}</td><td style={tdm}>{l.description}</td>
              {cols.map((x) => <td key={x.key} style={mid}>{(l.extra || {})[x.key] || ''}</td>)}
              <td style={mid}>{l.unit}</td><td style={{ ...mid, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtQty(l.quantity)}</td><td style={numm}>{fmtVnd(l.unitPriceVnd)}</td>
              {layout.vatColumn ? <td style={mid}>{l.vatPercent}</td> : null}
              <td style={numm}>{fmtVnd(l.amountVnd)}</td><td style={tdm}>{l.note || ''}</td>
            </tr>))}
        </tbody>
        <tbody className="qp-totals">
          {totalRow('Tổng giá trị trước VAT', v.subtotalVnd)}
          {layout.vatRows.map((r) => totalRow('VAT ' + r.percent + ' %', r.value))}
          {totalRow('Tổng giá trị sau VAT', v.totalVnd, true)}
        </tbody>
      </table>
      {/* Ghi chú (Owner 22/12/2026) — như tệp xuất: nhãn gạch chân chung hàng với "Hiệu lực đến"; các dòng trải hết bề ngang bảng, cách đều, bỏ dòng trống. */}
      <div className="qp-keep" style={{ display: 'flex', gap: 24, marginTop: 14 }}>
        <div style={{ flex: 1, minWidth: 0 }}><b style={{ textDecoration: 'underline' }}>Ghi chú:</b></div>
        <div style={{ flex: '0 0 auto', whiteSpace: 'nowrap' }}><b>Hiệu lực đến: </b>{dmy(v.validUntil)}</div>
      </div>
      <div className="qp-terms">
        {termLines(v.terms).map((l, i) => (l.marker
          ? <div key={i} className="qp-term qp-term-mark" style={{ marginTop: 2, paddingLeft: 28, textIndent: -14, overflowWrap: 'anywhere' }}>{l.text}</div>
          : <div key={i} className="qp-term" style={{ marginTop: 2, paddingLeft: 14, overflowWrap: 'anywhere' }}>{l.text}</div>))}
      </div>
      {v.paymentInfo ? <div className="qp-keep" style={{ marginTop: 12, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}><b>Thông tin tài khoản: </b>{v.paymentInfo}</div> : null}
      <div className="qp-keep" style={{ display: 'flex', justifyContent: 'space-around', gap: 24, marginTop: 26, textAlign: 'center', fontWeight: 700 }}>
        <div style={{ minHeight: 90 }}>XÁC NHẬN ĐẶT HÀNG</div>
        {/* Con dấu (Owner 04/12/2026): ảnh do máy chủ trả về — KHÔNG nằm trong mã nguồn; bản nháp không đóng dấu. Cỡ ảnh tính theo mm để vòng dấu ra giấy A4 gần cỡ dấu thật (~36 mm); ảnh đặt tuyệt đối (không đẩy hai cột chữ) và nhô lên để vòng dấu đè lên chữ như mẫu của Owner. */}
        <div style={{ minHeight: 90 }}>XÁC NHẬN CÔNG TY{seal && !layout.draft ? <div style={{ position: 'relative', height: '50mm' }}><img src={seal} alt="Con dấu công ty" style={{ position: 'absolute', top: '-11mm', left: '50%', marginLeft: '-32mm', height: '60mm', width: 'auto', maxWidth: 'none' }} /></div> : null}</div>
      </div>
    </>
  );
}
