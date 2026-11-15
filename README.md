# Paper-Trading Exchange: CS F212 Database Systems, Group 9
BITS Pilani, Hyderabad Campus

A mini stock exchange with fake money, built around the database. Users place **limit orders** on stocks, bonds and options. Matching and settlement run **inside PostgreSQL as one atomic transaction**, so cash, positions and the order book stay correct under concurrent trading.

## Final submission
| Git tag | `final` |
| Final commit hash | `0e52b09ce0b7ee1d61c811f75bf5baa0170aaa7b` |
| Repository | https://github.com/Sathvika1809/DBMS_Project_Group-9 |

Only the commit tagged `final` is evaluated.

## Technology stack
| Layer | Technology |
|---|---|
| Database | PostgreSQL 16 (PL/pgSQL procedures, triggers, views, partial indexes, advisory locks) |
| Backend | FastAPI (Python 3.11), psycopg 3 with a connection pool, raw SQL, no ORM |
| Frontend | Next.js 14 (React 18, TypeScript) |
| Data pipeline | Python, yfinance (real NSE bars), Black-Scholes and yield-curve models |
| Deployment | Docker Compose |

## Quick start
```bash
docker compose down -v        # only needed when re-seeding
docker compose up --build
# UI        http://localhost:3000
# API docs  http://localhost:8000/docs
```
Check the seed: `docker exec -it paper_trading_db psql -U postgres -d papertrading -c "SELECT * FROM integrity_report;"` (all zeros).

### Reproducibility
- The seed CSVs in `data_pipeline/seed_csvs/` are committed, so `docker compose up --build` on an empty volume loads identical data every time (no internet needed).
- Init scripts run in filename order: `01_schema.sql`, `02_views_indexes.sql`, `03_triggers.sql`, `04_procedures.sql`, `05_seed_data.sql`.
- Seeded rows before any trading: 7 users, 7 accounts, 5 instruments, 1 bond, 1 option, 1,240 price bars, 5 positions, 7 ledger rows (1,273 total).
- Regenerating the CSVs is optional and changes the data: `pip install -r data_pipeline/requirements.txt && python data_pipeline/generate_data.py`.

## Architecture
```
Next.js (React)  ->  FastAPI + psycopg3 (raw SQL, no ORM)  ->  PostgreSQL 16
 thin UI              validation, calls procedures              12 tables, triggers, views,
                                                                 matching engine, end-of-day
```

## Workflows
| # | Workflow | UI action | Database effect |
|---|---|---|---|
| 1 | Place, match and settle an order | Order ticket: Buy / Sell | `ORDER` insert, then `match_and_settle` creates `TRADE`, `ORDER_FILL`, `CASH_LEDGER` rows and updates `POSITION`, `ACCOUNT`, `ORDER` in one transaction |
| 2 | Portfolio and P&L | Holdings and Funds Ledger tabs | Reads `portfolio_view`, `last_price_view` and a window function over `CASH_LEDGER` |
| 3 | Constraint enforcement | Orders that overspend, oversell, break the tick size or price band | Rejected by CHECKs and triggers; the transaction rolls back |
| 4 | Cancel / modify an order | Orders tab | `cancel_order` / `modify_order` under the per-book advisory lock; audit trail in `AUDIT_LOG` |
| 5 | End of day | `POST /api/analytics/eod` | `end_of_day`: coupons, bond redemption, option cash settlement (idempotent) |
| 6 | Integrity check | Database health page | `integrity_report` recomputes denormalized columns from the ledger and fills |

## Database features (the point of the project)
| Feature | Where |
|---|---|
| 12 relations in BCNF, EER specialization (INSTRUMENT -> BOND / OPTION, option 8A), 2 weak entities, 1 M:N | `db/01_schema.sql` |
| Matching engine: price-time priority, partial fills, buying-power and holdings checks, one atomic transaction | `match_and_settle` in `db/04_procedures.sql` |
| Locking: per-book advisory lock + `SELECT ... FOR UPDATE` on accounts and positions (sorted order to avoid deadlocks) | `_match_core` |
| Unlocked variant to demonstrate lost updates | `match_and_settle_unsafe` |
| Triggers: audit log, subtype disjointness, order validation (tick, lot, status, expiry), trade validation, fill sync, append-only ledger, price band | `db/03_triggers.sql` |
| Views: `portfolio_view`, `order_book_view`, `last_price_view`, `integrity_report` | `db/02_views_indexes.sql` |
| Partial indexes, one per book side, in price-time order | `db/02_views_indexes.sql` |
| End of day: coupons, bond redemption, option cash settlement (idempotent through a UNIQUE constraint) | `end_of_day` |
| 7 analytical queries (CTE, window functions, LATERAL, correlated subquery, FILTER) | `db/analytics_queries.sql` |

## Design decisions
| Decision | Why |
|---|---|
| Limit orders only | Cost is bounded by the limit price, so buying power can be checked up front. Market orders add edge cases without adding DBMS concepts. |
| Matching in PL/pgSQL | Trade, fills, ledger, positions and balances commit or roll back together. |
| Buying power is net of open orders | Each order is checked against cash minus what the account's other open buys reserve (same for holdings and sells). Resting orders therefore never become unfundable. |
| One matcher per instrument | `pg_advisory_xact_lock` serializes a book, like a real exchange's single-threaded engine. Account and position rows are still locked with `FOR UPDATE` because accounts trade several instruments. |
| Trades execute at the resting order's price | Standard price-time priority. |
| Deliberate denormalization | `ACCOUNT.cash_balance`, `POSITION`, `ORDER.filled_qty` are derivable from `CASH_LEDGER`, `TRADE` and `ORDER_FILL`. They are updated in the same transaction and verified by `integrity_report`. |
| `AUDIT_LOG` has no foreign keys | History must survive deletes. |
| Ledger and trades are append-only | Enforced by trigger. |
| Raw SQL, no ORM | The queries are what is assessed. |

## Demos for the viva
1. **Constraints:** `docker exec -i paper_trading_db psql -U postgres -d papertrading < db/demo/constraint_demo.sql` (ten rejections).
2. **Locking and isolation:** two psql sessions, see `db/demo/isolation_demo.md`.
3. **Concurrency stress test:**
   ```bash
   pip install requests "psycopg[binary]"
   python backend/tests/stress_test_concurrency.py            # all invariants PASS
   python backend/tests/stress_test_concurrency.py --unsafe   # invariants break or requests abort
   ```
   Then open http://localhost:3000/integrity and show the integrity report.

## Data pipeline
`data_pipeline/generate_data.py` builds the seed CSVs: real NSE bars via yfinance, Black-Scholes bars for the option, yield-curve bars for the bond. yfinance output changes on every run, so **the CSVs are committed and regenerated only deliberately**.

## Team and individual contributions
| Name | Student ID | Contribution |
|---|---|---|
| Devansh Rupesh Anadkat | 2024ADPS0198H | ER/EER modelling, schema mapping, matching engine design |
| Akarsh Ramadugu | 2024ADPS0196H | BCNF verification, denormalization trade-offs, analytical SQL, indexes, views |
| Shashank Bodala | 2024ADPS0186H | Integrity constraints, trigger specifications |
| Druhin Sourya Datta Bommisetti | 2024ADPS0182H | Application architecture, workflows, API |
| Hakimkari Sathvika | 2024ADPS0192H | Data pipeline, seeding, stress test, repository |

Report, ER and schema diagrams: `MidsemSubmissions/`.