import React from 'react';
import { SISCOM_V3_CSS, SiscomV3Sheet } from './siscom-v3.jsx';

// Bố cục in mã `siscom-pl3` — báo giá lấy từ BẢNG GIÁ (docs/PRICE_LIST_DESIGN.md mục 6). Như `siscom-v3` (khối Ghi chú và căn ô như tệp xuất,
// Owner 22/12/2026), khác DUY NHẤT: in số thứ tự kiểu bảng giá ở ô TT của dòng tiêu đề (như siscom-pl1 / siscom-pl2).
// SAU KHI PHÁT HÀNH KHÔNG SỬA tệp này và siscom-v3.jsx: đổi mẫu = thêm bố cục mới với mã mới (mục 4.3).
export const SISCOM_PL3_CSS = SISCOM_V3_CSS;
export function SiscomPl3Sheet(props) { return <SiscomV3Sheet {...props} sectionNumbers />; }
