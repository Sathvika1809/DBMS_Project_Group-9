-- ============================================================================
-- db/07_price_band.sql : +/-10% price band, enforced by the database
--
-- A limit order (new or modified) must be within 10% of the latest daily close.
-- Idempotent: safe to run on a live database.
--   Get-Content db\07_price_band.sql | docker exec -i paper_trading_db psql -U postgres -d papertrading
--
-- Replaces: fn_validate_order (trigger function, was db/03_triggers.sql section 3)
--           modify_order      (procedure,        was db/04_procedures.sql)
-- ============================================================================

-- One place that knows the rule, used by both the trigger and modify_order.
CREATE OR REPLACE FUNCTION _assert_price_band(p_instrument INT, p_price NUMERIC)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_ref NUMERIC;
BEGIN
    SELECT close INTO v_ref FROM PRICE_BAR
     WHERE instrument_id = p_instrument ORDER BY trade_date DESC LIMIT 1;

    IF v_ref IS NOT NULL
       AND (p_price < ROUND(v_ref * 0.90, 2) OR p_price > ROUND(v_ref * 1.10, 2)) THEN
        RAISE EXCEPTION 'Price % is outside the allowed band (% to %): 10%% either side of the previous close %',
            p_price, ROUND(v_ref * 0.90, 2), ROUND(v_ref * 1.10, 2), v_ref
            USING ERRCODE = 'check_violation';
    END IF;
END $$;

-- New orders ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validate_order() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_inst   INSTRUMENT%ROWTYPE;
    v_expiry DATE;
BEGIN
    SELECT * INTO v_inst FROM INSTRUMENT WHERE instrument_id = NEW.instrument_id;
    IF v_inst.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'Instrument % is %: orders are rejected', v_inst.symbol, v_inst.status
            USING ERRCODE = 'check_violation';
    END IF;
    IF v_inst.instrument_type = 'OPTION' THEN
        SELECT expiry INTO v_expiry FROM OPTION WHERE instrument_id = NEW.instrument_id;
        IF v_expiry < CURRENT_DATE THEN
            RAISE EXCEPTION 'Option % expired on %', v_inst.symbol, v_expiry
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF MOD(NEW.price, v_inst.tick_size) <> 0 THEN
        RAISE EXCEPTION 'Price % is not a multiple of the tick size % for %',
            NEW.price, v_inst.tick_size, v_inst.symbol USING ERRCODE = 'check_violation';
    END IF;
    IF MOD(NEW.qty, v_inst.lot_size) <> 0 THEN
        RAISE EXCEPTION 'Quantity % is not a multiple of the lot size % for %',
            NEW.qty, v_inst.lot_size, v_inst.symbol USING ERRCODE = 'check_violation';
    END IF;

    PERFORM _assert_price_band(NEW.instrument_id, NEW.price);
    RETURN NEW;
END $$;

-- Modified orders: previously this path skipped the band check -------------
CREATE OR REPLACE PROCEDURE modify_order(
    p_order_id   INT,
    p_account_id INT,
    p_new_price  NUMERIC,
    p_new_qty    NUMERIC
)
LANGUAGE plpgsql AS $$
DECLARE
    v_ord  "ORDER"%ROWTYPE;
    v_inst INSTRUMENT%ROWTYPE;
    v_loses_priority BOOLEAN;
BEGIN
    SELECT * INTO v_ord FROM "ORDER" WHERE order_id = p_order_id AND account_id = p_account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order % not found for account %', p_order_id, p_account_id;
    END IF;

    PERFORM pg_advisory_xact_lock(1, v_ord.instrument_id);
    SELECT * INTO v_ord FROM "ORDER" WHERE order_id = p_order_id FOR UPDATE;

    IF v_ord.status NOT IN ('OPEN', 'PARTIAL') THEN
        RAISE EXCEPTION 'Order % is % and cannot be modified', p_order_id, v_ord.status;
    END IF;

    IF p_new_qty < v_ord.filled_qty OR p_new_qty <= 0 THEN
        RAISE EXCEPTION 'New quantity % cannot be less than already filled quantity %', p_new_qty, v_ord.filled_qty
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT * INTO v_inst FROM INSTRUMENT WHERE instrument_id = v_ord.instrument_id;
    IF MOD(p_new_price, v_inst.tick_size) <> 0 THEN
        RAISE EXCEPTION 'Price % is not a multiple of tick size %', p_new_price, v_inst.tick_size
            USING ERRCODE = 'check_violation';
    END IF;
    IF MOD(p_new_qty, v_inst.lot_size) <> 0 THEN
        RAISE EXCEPTION 'Quantity % is not a multiple of lot size %', p_new_qty, v_inst.lot_size
            USING ERRCODE = 'check_violation';
    END IF;

    PERFORM _assert_price_band(v_ord.instrument_id, p_new_price);

    v_loses_priority := (p_new_price <> v_ord.price) OR (p_new_qty > v_ord.qty);

    UPDATE "ORDER"
       SET price      = p_new_price,
           qty        = p_new_qty,
           status     = CASE WHEN filled_qty = p_new_qty THEN 'FILLED'
                             WHEN filled_qty > 0 THEN 'PARTIAL'
                             ELSE 'OPEN' END,
           created_at = CASE WHEN v_loses_priority THEN CURRENT_TIMESTAMP ELSE created_at END
     WHERE order_id = p_order_id;

    -- Re-check buying power / holdings and match if the new limit crosses the book
    IF p_new_qty > v_ord.filled_qty THEN
        PERFORM _match_core(p_order_id, TRUE);
    END IF;
END $$;