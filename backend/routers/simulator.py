import random
from decimal import Decimal, ROUND_HALF_UP

import psycopg
from fastapi import APIRouter, HTTPException

from database import db_error_message, get_db_connection

router = APIRouter(prefix="/api/simulate", tags=["Simulator"])

# Must match fn_price_band() in db/03_triggers.sql
BAND = {"STOCK": Decimal("0.10"), "BOND": Decimal("0.05"), "OPTION": Decimal("0.30")}

INSTRUMENT_SQL = """
SELECT i.instrument_id, i.symbol, i.instrument_type, i.tick_size,
       (SELECT lp.last_price FROM last_price_view lp WHERE lp.instrument_id = i.instrument_id) AS ref_price,
       (SELECT pb.close FROM PRICE_BAR pb WHERE pb.instrument_id = i.instrument_id
         ORDER BY pb.trade_date DESC LIMIT 1) AS prev_close
  FROM INSTRUMENT i
 WHERE i.status = 'ACTIVE'
"""


def _round_to_tick(price: Decimal, tick: Decimal) -> Decimal:
    steps = (price / tick).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return max(tick, steps * tick)


@router.post("/tick")
def simulate_market_tick(instrument_id: int | None = None):
    """
    One market-maker step on one instrument: refresh the quotes (2 bid levels from
    the market-maker account, 2 ask levels from the HOUSE account) and sometimes
    cross the spread so Time & Sales ticks. Every order is its own transaction, so
    locks are released after each one and a failed order does not affect the rest.
    """
    try:
        with get_db_connection() as conn:
            # HOUSE sells from its inventory; the next-best account (the seeded
            # INSTITUTIONAL market maker) buys with its cash.
            makers = conn.execute(
                """
                SELECT account_id FROM ACCOUNT
                 ORDER BY CASE account_type
                            WHEN 'HOUSE' THEN 0
                            WHEN 'INSTITUTIONAL' THEN 1
                            ELSE 2
                          END, account_id
                 LIMIT 2
                """
            ).fetchall()
            if len(makers) < 2:
                raise HTTPException(status_code=400, detail="Need at least 2 seeded accounts.")
            house_acct = makers[0]["account_id"]
            second_acct = makers[1]["account_id"]

            if instrument_id is not None:
                instruments = conn.execute(INSTRUMENT_SQL + " AND i.instrument_id = %s", (instrument_id,)).fetchall()
            else:
                instruments = conn.execute(INSTRUMENT_SQL).fetchall()
            if not instruments:
                return {"quoted": 0, "trades_triggered": 0}

            target = random.choice(instruments)
            inst_id = target["instrument_id"]
            tick = Decimal(str(target["tick_size"]))
            ref = target["ref_price"] if target["ref_price"] is not None else target["prev_close"]
            mid = Decimal(str(ref if ref is not None else 100))

            # Keep quotes inside the exchange price band (3 ticks of margin for the quote levels).
            if target["prev_close"] is not None:
                pct = BAND.get(target["instrument_type"], Decimal("0.10"))
                close = Decimal(str(target["prev_close"]))
                lo = close * (1 - pct) + tick * 3
                hi = close * (1 + pct) - tick * 3
                mid = min(max(mid, lo), hi)

            stale_orders = conn.execute(
                """
                SELECT order_id, account_id FROM "ORDER"
                 WHERE instrument_id = %s AND account_id = ANY(%s)
                   AND status IN ('OPEN', 'PARTIAL')
                 ORDER BY order_id ASC LIMIT 6
                """,
                (inst_id, [house_acct, second_acct]),
            ).fetchall()

            # End the read-only transaction. From here every `conn.transaction()`
            # is a real transaction that commits (and releases its locks) on exit.
            conn.commit()

            for stale in stale_orders:
                try:
                    with conn.transaction():
                        conn.execute("CALL cancel_order(%s::INT, %s::INT)", (stale["order_id"], stale["account_id"]))
                except psycopg.Error:
                    pass

            center = _round_to_tick(mid + tick * random.choice([-1, 0, 0, 1]), tick)

            def place(acct: int, side: str, px: Decimal, qty: Decimal) -> None:
                with conn.transaction():
                    row = conn.execute(
                        """
                        INSERT INTO "ORDER" (account_id, instrument_id, side, price, qty)
                        VALUES (%s, %s, %s, %s, %s) RETURNING order_id
                        """,
                        (acct, inst_id, side, px, qty),
                    ).fetchone()
                    conn.execute("CALL match_and_settle(%s::INT)", (row["order_id"],))

            placed = 0
            errors: list[str] = []
            for level in (1, 2):
                qty = Decimal(str(random.choice([1, 2, 5])))
                for acct, side, px in (
                    (second_acct, "BUY", _round_to_tick(center - tick * level, tick)),
                    (house_acct, "SELL", _round_to_tick(center + tick * level, tick)),
                ):
                    try:
                        place(acct, side, px, qty)
                        placed += 1
                    except psycopg.Error as exc:
                        errors.append(db_error_message(exc))

            crossed = 0
            if random.random() < 0.7:
                cross_side = random.choice(["BUY", "SELL"])
                taker = second_acct if cross_side == "BUY" else house_acct
                px = _round_to_tick(center + (tick if cross_side == "BUY" else -tick), tick)
                try:
                    place(taker, cross_side, px, Decimal("1"))
                    crossed = 1
                except psycopg.Error as exc:
                    errors.append(db_error_message(exc))

            return {
                "symbol": target["symbol"],
                "center_price": str(center),
                "quotes_posted": placed,
                "trades_triggered": crossed,
                "errors": errors[:2],
            }
    except HTTPException:
        raise
    except psycopg.Error as e:
        raise HTTPException(status_code=400, detail=db_error_message(e))