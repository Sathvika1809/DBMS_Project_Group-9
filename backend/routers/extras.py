from decimal import Decimal

import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from database import db_error_message, get_db_connection

router = APIRouter(prefix="/api", tags=["Order history"])


class ModifyRequest(BaseModel):
    account_id: int
    price: Decimal = Field(..., gt=0, max_digits=12, decimal_places=2)
    qty: Decimal = Field(..., gt=0, max_digits=12, decimal_places=4)


@router.post("/orders/{order_id}/modify")
def modify_order(order_id: int, body: ModifyRequest):
    try:
        with get_db_connection() as conn:
            conn.execute(
                "CALL modify_order(%s::INT, %s::INT, %s::NUMERIC, %s::NUMERIC)",
                (order_id, body.account_id, body.price, body.qty),
            )
        return {"order_id": order_id, "modified": True}
    except psycopg.Error as e:
        raise HTTPException(status_code=400, detail=db_error_message(e))


@router.get("/orders/{order_id}/history")
def order_history(order_id: int, account_id: int):
    """The order, its fills (ORDER_FILL) and the trigger-written audit trail (AUDIT_LOG)."""
    with get_db_connection() as conn:
        order = conn.execute(
            """
            SELECT o.order_id, i.symbol, o.side, o.price, o.qty, o.filled_qty, o.status, o.created_at
              FROM "ORDER" o JOIN INSTRUMENT i ON i.instrument_id = o.instrument_id
             WHERE o.order_id = %s AND o.account_id = %s
            """,
            (order_id, account_id),
        ).fetchone()
        if not order:
            raise HTTPException(status_code=404, detail="Order not found for this account.")
        fills = conn.execute(
            """
            SELECT f.fill_seq, f.trade_id, f.qty, f.price, f.filled_at,
                   CASE WHEN t.buy_order_id = f.order_id THEN t.sell_order_id ELSE t.buy_order_id END
                       AS counterparty_order
              FROM ORDER_FILL f JOIN TRADE t ON t.trade_id = f.trade_id
             WHERE f.order_id = %s ORDER BY f.fill_seq
            """,
            (order_id,),
        ).fetchall()
        audit = conn.execute(
            """
            SELECT log_id, action, old_values, new_values, changed_at
              FROM AUDIT_LOG WHERE table_name = 'ORDER' AND row_id = %s ORDER BY log_id
            """,
            (order_id,),
        ).fetchall()
    return {"order": order, "fills": fills, "audit": audit}


@router.get("/accounts/{account_id}/balance-history")
def balance_history(account_id: int, limit: int = 200):
    """Running cash balance after each ledger entry (window function over CASH_LEDGER)."""
    with get_db_connection() as conn:
        rows = conn.execute(
            """
            SELECT created_at, balance FROM (
                SELECT ledger_id, created_at,
                       SUM(amount) OVER (ORDER BY ledger_id) AS balance
                  FROM CASH_LEDGER WHERE account_id = %s
            ) x ORDER BY ledger_id DESC LIMIT %s
            """,
            (account_id, limit),
        ).fetchall()
    return list(reversed(rows))