#!/usr/bin/env bash
# Go cac migration MOI HON Bao gia Q2 ma co doi tuong tro toi bang bao gia (Bang gia...), neu da ap, theo thu tu NGUOC.
# Dung trong cac bai dien tap rollback Bao gia Q2 (DB tam, bang rong). Owner cho phep sua CI 14/12/2026.
# Dung: unapply-after-q2.sh <db ten hoac URL> <thu muc docs>
set -euo pipefail
db="$1"; docs="$2"
applied() { [ "$(psql -X -At -d "$db" -c "SELECT count(*) FROM public._prisma_migrations WHERE migration_name = '$1'")" = 1 ]; }
# Moi hon dung truoc.
for pair in 20261223000000_contracts:CONTRACTS_ROLLBACK 20261219000000_price_tiers_images:PRICE_TIERS_IMAGES_ROLLBACK 20261218000000_price_item_sizes:PRICE_ITEM_SIZES_ROLLBACK 20261215000000_quote_fixed_labels:QUOTE_FIXED_LABELS_ROLLBACK 20261214000000_quote_line_price_factor:QUOTE_LINE_PRICE_FACTOR_ROLLBACK 20261211000000_price_list:PRICE_LIST_ROLLBACK; do
  m="${pair%%:*}"; f="${pair#*:}"
  if applied "$m"; then psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$docs/$f.sql.txt" >/dev/null || { echo "FAIL go $m truoc rollback Bao gia Q2"; exit 1; }; fi
done
