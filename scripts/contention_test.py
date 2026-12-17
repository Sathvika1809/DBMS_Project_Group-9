"""Many buyers hit the same resting sell order at once, then the data is checked.

Run on a freshly reset database:  python contention_test.py
"""
import asyncio, collections, os
import httpx, psycopg

API = os.getenv("API_URL", "http://localhost:8000")
DSN = os.getenv("DSN", "host=localhost port=5432 dbname=paper_trading user=trader password=changeme")
ROUNDS, BUYERS, INSTR, PRICE = 30, 20, 1, 2850

CHECKS = {
    "orders filled beyond their quantity": """SELECT count(*) FROM trade_order o WHERE o.qty <
        (SELECT coalesce(sum(qty),0) FROM order_fill f WHERE f.order_id=o.order_id)""",
    "orders whose filled_qty is wrong": """SELECT count(*) FROM trade_order o WHERE o.filled_qty <>
        (SELECT coalesce(sum(qty),0) FROM order_fill f WHERE f.order_id=o.order_id)""",
    "accounts where balance != ledger": """SELECT count(*) FROM account a WHERE a.cash_balance <>
        (SELECT coalesce(sum(amount),0) FROM cash_ledger l WHERE l.account_id=a.account_id)""",
    "negative positions": "SELECT count(*) FROM position WHERE qty < 0",
}


def order(client, account, side, qty):
    return client.post("/orders", json={"account_id": account, "instrument_id": INSTR,
                                        "side": side, "price": PRICE, "qty": qty})


async def main():
    statuses = collections.Counter()
    async with httpx.AsyncClient(base_url=API, timeout=60) as client:
        for _ in range(ROUNDS):
            (await order(client, 1, "SELL", 5)).raise_for_status()
            replies = await asyncio.gather(*(order(client, 2 + i % 2, "BUY", 1) for i in range(BUYERS)),
                                           return_exceptions=True)
            statuses.update(getattr(r, "status_code", "no reply") for r in replies)
    print(f"Buy requests by HTTP status: {dict(statuses)}")
    with psycopg.connect(DSN) as db:
        for name, sql in CHECKS.items():
            print(f"{db.execute(sql).fetchone()[0]:>5}  {name}")


asyncio.run(main())