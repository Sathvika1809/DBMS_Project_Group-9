-- Best-price lookup with and without the partial index. Everything is rolled back.
-- psql -U trader -d paper_trading -f index_benchmark.sql
BEGIN;
INSERT INTO trade_order (account_id, instrument_id, side, price, qty, filled_qty, status)
SELECT 1, 1 + g % 5, CASE WHEN random() < 0.5 THEN 'BUY' ELSE 'SELL' END,
       1000 + (g % 2000), 1, 0, CASE WHEN random() < 0.05 THEN 'OPEN' ELSE 'CANCELLED' END
FROM generate_series(1, 200000) g;
ANALYZE trade_order;

\echo ===== WITH INDEX =====
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM trade_order
WHERE instrument_id = 1 AND side = 'SELL' AND status IN ('OPEN','PARTIAL') AND price <= 2850
ORDER BY price, created_at LIMIT 1;

DROP INDEX idx_trade_order_book;
\echo ===== WITHOUT INDEX =====
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM trade_order
WHERE instrument_id = 1 AND side = 'SELL' AND status IN ('OPEN','PARTIAL') AND price <= 2850
ORDER BY price, created_at LIMIT 1;
ROLLBACK;