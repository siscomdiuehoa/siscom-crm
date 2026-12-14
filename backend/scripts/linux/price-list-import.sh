#!/usr/bin/env bash
# SISCOM CRM - nap bang gia (vd VRV_DAIKIN) tu tep .xlsx => ban NHAP tren DB hien hanh (Owner 14/12/2026).
# Thay cho nut "Tai bang gia" tren web khi production CHUA bat bo doc tep (QUOTE_FILE_READER_ENABLED, K7). Ca tien trinh (node + tien
# trinh con doc tep) chay trong mot scope systemd co GIOI HAN BO NHO CUNG cua he dieu hanh (MemoryMax, khong swap): tep doc hai => bi giet,
# may chu khong anh huong. Chi tao ban NHAP: Quan tri vao trang Bang gia xem roi bam Ap dung. Khong in gia, khong in bi mat.
# Dung (root): price-list-import.sh <MA_BANG_GIA> <tep.xlsx> <ma nhan vien Quan tri CRM, vd NV-0001>
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"

[ "$#" -eq 3 ] || die "Dung: price-list-import.sh <MA_BANG_GIA> <tep.xlsx> <ma nhan vien, vd NV-0001>"
[ "${SISCOM_REHEARSAL:-}" = 1 ] || require_root
require_cmd node systemd-run
mem="${SISCOM_IMPORT_MEMORY_MAX:-1G}"
[[ "$mem" =~ ^[0-9]{3,4}M$|^[1-2]G$ ]] || die "SISCOM_IMPORT_MEMORY_MAX sai (vd 768M, 1G)."
file="$(readlink -f -- "$2")" || die "Khong thay tep."
[ -f "$file" ] || die "Khong thay tep."

backend_env="$SISCOM_ETC/backend.env"; migrate_env="$SISCOM_ETC/migrate.env"
load_db_env_triplet "$backend_env" "$migrate_env" || die "Cau hinh ket noi DB khong hop le (chi tiet o tren). Khong nap."
require_ops_db "$DB_NAME"
cors="$(env_get "$backend_env" CORS_ORIGINS)" && aorig="$(env_get "$backend_env" AUTH_ALLOWED_ORIGINS)" \
  || die "backend.env thieu CORS_ORIGINS/AUTH_ALLOWED_ORIGINS."

dir="$SISCOM_OPT/current/backend"
[ -f "$dir/dist/cli/price-list-import.js" ] || die "Thieu $dir/dist/cli/price-list-import.js (da deploy ban co lenh nay chua?)."

echo "Nap bang gia $1 vao DB $DB_NAME (gioi han bo nho $mem)."
cd "$dir"
# export (khong dung `env VAR=...`) de bi mat khong xuat hien trong tham so tien trinh. --scope: lenh chay ngay trong phien nay, giu moi truong.
export NODE_ENV=production HOST=127.0.0.1 PORT=3000 TRUST_PROXY=loopback COOKIE_SECURE=true
export DATABASE_URL="$APP_URL" AUTH_DATABASE_URL="$AUTH_URL" CORS_ORIGINS="$cors" AUTH_ALLOWED_ORIGINS="$aorig"
exec systemd-run --quiet --scope --collect -p MemoryMax="$mem" -p MemorySwapMax=0 -- node dist/cli/price-list-import.js "$1" "$file" "$3"
