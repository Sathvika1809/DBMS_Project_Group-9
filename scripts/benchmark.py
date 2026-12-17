"""API latency / throughput benchmark for the Paper-Trading Exchange.

    pip install httpx "psycopg[binary]"
    python scripts/benchmark.py

It WRITES orders and trades. Reset afterwards: docker compose down -v && docker compose up -d
"""
import asyncio, os, statistics, time
import httpx, psycopg

API = os.getenv("API_URL", "http://localhost:8000")
DSN = os.getenv("DSN", "host=localhost port=5432 dbname=paper_trading user=trader password=changeme")
LEVELS = [1, 10, 50]
READS, ORDERS, WARMUP = 1000, 1000, 50
HOUSE, TRADER, INSTR, PRICE = 1, 2, 1, 2850

READ_PATHS = [
    "/instruments",
    f"/instruments/{INSTR}/order-book",
    f"/accounts/{TRADER}/positions",
    f"/analytics/portfolio/{TRADER}",
    f"/analytics/vwap/{INSTR}",
    f"/analytics/rolling-returns/{INSTR}",
]
# Repeating cycle: a resting order, then one that crosses it, in both directions
CYCLE = [(HOUSE, "SELL"), (TRADER, "BUY"), (HOUSE, "BUY"), (TRADER, "SELL")]


async def run(client, n, conc, make_request):
    sem = asyncio.Semaphore(conc)
    times, errors = [], 0

    async def one(i):
        nonlocal errors
        async with sem:
            start = time.perf_counter()
            try:
                ok = (await make_request(client, i)).is_success
            except httpx.HTTPError:
                ok = False
            if ok:
                times.append((time.perf_counter() - start) * 1000)
            else:
                errors += 1

    start = time.perf_counter()
    await asyncio.gather(*(one(i) for i in range(n)))
    elapsed = time.perf_counter() - start
    q = statistics.quantiles(times, n=100) if len(times) > 1 else [float("nan")] * 99
    return q[49], q[94], q[98], len(times) / elapsed, errors


def get(path):
    return lambda c, i: c.get(path)


def order(c, i):
    account, side = CYCLE[i % 4]
    return c.post("/orders", json={"account_id": account, "instrument_id": INSTR,
                                   "side": side, "price": PRICE, "qty": 1})


def report(name, conc, r):
    print(f"{name:<36}{conc:>5}{r[0]:>9.1f}{r[1]:>9.1f}{r[2]:>9.1f}{r[3]:>9.0f}{r[4]:>7}")


def count_trades():
    with psycopg.connect(DSN) as db:
        return db.execute("SELECT count(*) FROM trade").fetchone()[0]


def invariants():
    checks = {
        "cash ledger = balance": """SELECT count(*) FROM account a WHERE a.cash_balance <>
            (SELECT coalesce(sum(amount),0) FROM cash_ledger l WHERE l.account_id=a.account_id)""",
        "fills = filled_qty": """SELECT count(*) FROM trade_order o WHERE o.filled_qty <>
            (SELECT coalesce(sum(qty),0) FROM order_fill f WHERE f.order_id=o.order_id)""",
        "no negative positions": "SELECT count(*) FROM position WHERE qty < 0",
    }
    with psycopg.connect(DSN) as db:
        for name, sql in checks.items():
            bad = db.execute(sql).fetchone()[0]
            print(f"  {'PASS' if bad == 0 else 'FAIL'}  {name} ({bad} violations)")


async def main():
    limits = httpx.Limits(max_connections=max(LEVELS))
    async with httpx.AsyncClient(base_url=API, timeout=60, limits=limits) as client:
        print(f"{'endpoint':<36}{'conc':>5}{'p50 ms':>9}{'p95 ms':>9}{'p99 ms':>9}{'req/s':>9}{'errors':>7}")
        for path in READ_PATHS:
            await run(client, WARMUP, 1, get(path))
            for conc in LEVELS:
                report("GET " + path, conc, await run(client, READS, conc, get(path)))
        for conc in LEVELS:
            before = count_trades()
            result = await run(client, ORDERS, conc, order)
            report("POST /orders", conc, result)
            print(f"    trades executed: {count_trades() - before}")
    print("\nInvariants after load:")
    invariants()


if __name__ == "__main__":
    asyncio.run(main())