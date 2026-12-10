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

// Người dùng đã đồng ý rời trang: bỏ chốt để lần đổi địa chỉ ngay sau đó không hỏi lại.
export function clearLeaveGuard() { current = null; }

// getHash(): địa chỉ hiện tại ('#/…'); setHash(h): đặt địa chỉ (trình duyệt sẽ phát hashchange); onRoute(h): chuyển trang theo địa chỉ;
// ask(o): hiện hộp hỏi với o = nội dung chốt + onConfirm (chọn ở lại = không gọi gì).
export function createHashNavigator({ getHash, setHash, onRoute, ask }) {
  let shown = getHash();      // địa chỉ của trang đang hiện
  let reverting = null;       // địa chỉ chính bộ điều hướng vừa đặt lại => hashchange kế tiếp mang địa chỉ này thì bỏ qua
  const leave = (h) => () => { clearLeaveGuard(); reverting = null; setHash(h); };
  return {
    navigate(path) {
      const h = '#' + String(path || '/').replace(/^#/, '');
      const g = activeLeaveGuard();
      if (g) { ask({ ...g, onConfirm: leave(h) }); return; }
      setHash(h);
    },
    onHashChange() {
      const h = getHash();
      if (reverting !== null && h === reverting) { reverting = null; return; }
      const g = h === shown ? null : activeLeaveGuard();   // cùng địa chỉ => không rời trang nào, chuyển trang như cũ (giữ hành vi App trước đây)
      if (g) { reverting = shown; setHash(shown); ask({ ...g, onConfirm: leave(h) }); return; }
      shown = h; onRoute(h);
    },
  };
}
