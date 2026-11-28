#!/usr/bin/env bash
set -euo pipefail
clickhouse client --user "$CLICKHOUSE_USER" --password "$CLICKHOUSE_PASSWORD" \
    --param_loader="$CLICKHOUSE_LOADER_PASSWORD" --param_reader="$CLICKHOUSE_READER_PASSWORD" --multiquery <<'SQL'
CREATE DATABASE IF NOT EXISTS rfm;
CREATE DATABASE IF NOT EXISTS rfm_test;
CREATE USER IF NOT EXISTS rfm_loader IDENTIFIED WITH sha256_password BY {loader:String};
ALTER USER rfm_loader IDENTIFIED WITH sha256_password BY {loader:String};
CREATE USER IF NOT EXISTS rfm_reader IDENTIFIED WITH sha256_password BY {reader:String};
ALTER USER rfm_reader IDENTIFIED WITH sha256_password BY {reader:String};
GRANT ALL ON rfm.* TO rfm_loader;
GRANT ALL ON rfm_test.* TO rfm_loader;
GRANT SELECT ON rfm.active_publication TO rfm_reader;
GRANT SELECT ON rfm.segment_summary TO rfm_reader;
GRANT SELECT ON rfm.household_rfm TO rfm_reader;
GRANT SELECT ON rfm.household_visits TO rfm_reader;
GRANT SELECT ON rfm.basket_comparison TO rfm_reader;
GRANT SELECT ON rfm.basket_totals TO rfm_reader;
GRANT SELECT ON rfm.last_basket_lines TO rfm_reader;
GRANT SELECT ON rfm.hypothesis_evidence TO rfm_reader;
GRANT SELECT ON rfm.retention_actions TO rfm_reader;
GRANT SELECT ON rfm.sale_lines TO rfm_reader;
GRANT SELECT ON rfm.receipts TO rfm_reader;
SQL
