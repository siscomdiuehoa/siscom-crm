// Chốt rời trang (BIZ-02 PR B, kế hoạch bản 3 mục 3.4 — FE-01). Không React / DOM: App.jsx nối vào location.hash và hộp xác nhận.
// Một trang đang có việc chưa xong (ví dụ "Tạo báo giá" đang lưu / chưa rõ kết quả) đăng ký MỘT hàm chốt; hàm trả về nội dung hộp hỏi
// ({ title, description, confirmLabel, cancelLabel, icon, tone }) khi cần hỏi, hoặc null khi rời trang thoải mái.
// Bộ điều hướng hỏi trước khi rời bằng cả hai đường: navigate() (thanh bên, nút, liên kết của ứng dụng) và hashchange (liên kết href="#/…",
// nút quay lại / tiến tới của trình duyệt). Không lưu gì vào bộ nhớ trình duyệt.
let current = null;

// Đăng ký chốt; trả hàm gỡ. Hàm gỡ chỉ gỡ ĐÚNG chốt nó đã đăng ký (trang mới đã đăng ký chốt khác thì giữ nguyên).
export function setLeaveGuard(fn) {
  const g = { fn };
  current = typeof fn === 'function' ? g : null;
  return () => { if (current === g) current = null; };
}

// Nội dung hộp hỏi nếu đang có chốt cần hỏi, không thì null.
export function activeLeaveGuard() {
  if (!current) return null;
  try { return current.fn() || null; } catch (e) { return null; }
}

// Đã TỚI đúng đích người dùng đồng ý rời tới (bộ điều hướng gọi; bản xem trước chuyển trang trực tiếp cũng gọi): bỏ chốt của trang cũ.
export function clearLeaveGuard() { current = null; }

// getHash(): địa chỉ hiện tại ('#/…'); setHash(h): đặt địa chỉ (trình duyệt sẽ phát hashchange — SAU, không ngay); onRoute(h): chuyển trang theo địa chỉ;
// ask(o): hiện hộp hỏi với o = nội dung chốt + navId + onConfirm + onCancel; dismiss(navId) (tuỳ chọn): đóng hộp hỏi navId nếu nó còn mở.
// PR289-R1-NAV-01: quyết định dựa trên địa chỉ HIỆN TẠI lúc xử lý (hashchange có thể đến trễ, gộp, xen kẽ), không dựa trên thứ tự sự kiện:
//  • cùng địa chỉ trang đang hiện => không rời đâu cả (tiếng vọng của lần đặt lại, sự kiện cũ, quay lại trước khi tới đích) — không hỏi, không chuyển trang;
//  • đồng ý rời CHỈ có hiệu lực ở hộp hỏi mới nhất, mở ở chính trang đang hiện; đồng ý => ghi nhận ĐÍCH, chưa gỡ chốt;
//  • chốt chỉ được gỡ khi địa chỉ đã tới ĐÚNG đích đó; tới địa chỉ khác (kể cả quay về) thì lần đồng ý bị bỏ, rời tiếp vẫn phải hỏi;
//  • trang đổi theo đường khác (ví dụ lưu xong tự mở báo giá) => hộp hỏi cũ bị đóng và không còn tác dụng.
export function createHashNavigator({ getHash, setHash, onRoute, ask, dismiss }) {
  let shown = getHash();      // địa chỉ của trang đang hiện
  let seq = 0;                // tăng mỗi lần chuyển trang: hộp hỏi mở ở trang trước là hộp cũ
  let pending = null;         // hộp hỏi đang mở: { id, target, seq }
  let approved = null;        // đích người dùng đã đồng ý rời tới, đang chờ địa chỉ tới đó
  let lastId = 0;
  const closePending = () => { if (!pending) return; const id = pending.id; pending = null; if (typeof dismiss === 'function') dismiss(id); };
  const go = (h) => { shown = h; seq += 1; approved = null; closePending(); onRoute(h); };
  const arrive = (h) => { clearLeaveGuard(); go(h); };   // tới đúng đích đã đồng ý => mới gỡ chốt
  const confirmLeave = (p) => {
    if (pending !== p) return;          // hộp đã bị thay bằng hộp mới hơn, hoặc đã đóng
    pending = null;
    if (p.seq !== seq) return;          // trang đã đổi theo đường khác: hộp cũ, không đi đâu, không gỡ chốt
    if (getHash() === p.target) { arrive(p.target); return; }   // địa chỉ đã ở đích (không còn hashchange nào tới)
    approved = p.target; setHash(p.target);
  };
  const askLeave = (g, target) => {
    const p = { id: ++lastId, target, seq };
    pending = p;
    ask({ ...g, navId: p.id, onConfirm: () => confirmLeave(p), onCancel: () => { if (pending === p) pending = null; } });
  };
  return {
    navigate(path) {
      const h = '#' + String(path || '/').replace(/^#/, '');
      if (h === shown && getHash() === shown) return;   // tới chính trang đang ở: không rời đâu cả
      const g = activeLeaveGuard();
      if (g) { askLeave(g, h); return; }
      approved = null; setHash(h);
    },
    onHashChange() {
      const h = getHash();
      if (h === shown) { approved = null; return; }
      if (approved !== null && h === approved) { arrive(h); return; }
      approved = null;
      const g = activeLeaveGuard();
      if (!g) { go(h); return; }
      setHash(shown); askLeave(g, h);   // có chốt => đặt lại địa chỉ trang đang hiện rồi hỏi
    },
  };
}
