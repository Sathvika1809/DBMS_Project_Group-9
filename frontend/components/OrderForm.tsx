"use client";
import { useEffect, useState } from "react";
import { api, money, num } from "@/lib/api";

export default function OrderForm({
  accountId,
  instrument,
  onDone,
  cash,
  held,
  prefill,
  notify,
  band,
}: {
  accountId: number;
  instrument: any;
  onDone: () => void;
  cash?: number | string | null; // available cash, for the funds check
  held?: number | string | null; // units of this instrument held, for sells
  prefill?: { price: number; n: number } | null; // set when a price is clicked in the order book
  notify?: (ok: boolean, text: string) => void;
  band?: { lo: number; hi: number; pct: number } | null; // allowed price range (db price-band trigger)
}) {
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("1");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const lotSize = Number(instrument?.lot_size ?? 1);
  const multiplier = Number(instrument?.multiplier ?? 1);

  useEffect(() => {
    setQty(String(lotSize));
    setMsg(null);
  }, [instrument?.instrument_id, lotSize]);

  // Clicking a price in the order book fills the limit price.
  useEffect(() => {
    if (prefill) setPrice(String(prefill.price));
  }, [prefill?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const numPrice = Number(price);
  const numQty = Number(qty);
  const estTotal = numPrice > 0 && numQty > 0 ? numPrice * numQty * multiplier : 0;

  const cashN = cash == null ? null : Number(cash);
  const heldN = held == null ? 0 : Number(held);
  const unit = numPrice * multiplier;
  const maxQty =
    side === "BUY"
      ? cashN != null && unit > 0
        ? Math.floor(cashN / unit / lotSize) * lotSize
        : 0
      : heldN;

  const tooExpensive = side === "BUY" && cashN != null && estTotal > cashN;
  const tooMany = side === "SELL" && numQty > heldN;
  const outOfBand = !!band && numPrice > 0 && (numPrice < band.lo - 0.005 || numPrice > band.hi + 0.005);

  function report(ok: boolean, text: string) {
    if (notify) notify(ok, text);
    else setMsg({ ok, text });
  }

  async function submit() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api("/orders", {
        method: "POST",
        body: JSON.stringify({
          account_id: accountId,
          instrument_id: instrument.instrument_id,
          side,
          price: numPrice,
          qty: numQty,
        }),
      });
      const fills = r.fills.length
        ? ` Filled ${r.filled_qty} at ${r.fills.map((f: any) => money(f.price)).join(", ")}.`
        : " Resting on the book.";
      report(true, `${side} ${instrument.symbol}: order #${r.order_id} is ${r.status}.${fills}`);
      onDone();
    } catch (e: any) {
      report(false, e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h2>
        <span>Order ticket</span>
        <span className="muted">{instrument?.symbol}</span>
      </h2>
      <div className="seg">
        <button type="button" className={`side-buy ${side === "BUY" ? "on" : ""}`} onClick={() => setSide("BUY")}>
          Buy
        </button>
        <button type="button" className={`side-sell ${side === "SELL" ? "on" : ""}`} onClick={() => setSide("SELL")}>
          Sell
        </button>
      </div>

      <div className="field">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <label htmlFor="price" style={{ margin: 0 }}>Limit price (tick {instrument?.tick_size})</label>
          {instrument?.last_price && (
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: "2px 6px" }}
              onClick={() => setPrice(String(instrument.last_price))}
            >
              Last {money(instrument.last_price)}
            </button>
          )}
        </div>
        <input
          id="price"
          inputMode="decimal"
          value={price}
          placeholder={instrument?.last_price ? String(instrument.last_price) : ""}
          onChange={(e) => setPrice(e.target.value)}
          style={outOfBand ? { borderColor: "var(--sell)" } : undefined}
        />
        {band && (
          <div className={outOfBand ? "sell" : "muted"} style={{ fontSize: 11, marginTop: 4 }}>
            Allowed range (±{Math.round(band.pct * 100)}%): {money(band.lo)} – {money(band.hi)}
          </div>
        )}
      </div>

      <div className="field">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <label htmlFor="qty" style={{ margin: 0 }}>Quantity (lot {lotSize})</label>
          <div style={{ display: "flex", gap: 4 }}>
            {[1, 5, 10].map((m) => (
              <button
                key={m}
                type="button"
                className="ghost"
                style={{ fontSize: 11, padding: "2px 6px" }}
                onClick={() => setQty(String(m * lotSize))}
              >
                {m * lotSize}
              </button>
            ))}
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: "2px 6px" }}
              disabled={maxQty <= 0}
              onClick={() => setQty(String(maxQty))}
              title={side === "BUY" ? "Most you can afford at this price" : "Everything you hold"}
            >
              Max
            </button>
          </div>
        </div>
        <input id="qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
      </div>

      <div className="ticket-sum">
        <div className="row">
          <span className="muted">Order value {multiplier > 1 ? `(${multiplier}x)` : ""}</span>
          <strong>{estTotal > 0 ? `₹${money(estTotal)}` : "-"}</strong>
        </div>
        {side === "BUY" ? (
          <>
            <div className="row">
              <span className="muted">Available funds</span>
              <span>{cashN != null ? `₹${money(cashN)}` : "-"}</span>
            </div>
            <div className="row">
              <span className="muted">Funds after order</span>
              <span className={tooExpensive ? "sell" : ""}>
                {cashN != null && estTotal > 0 ? `₹${money(cashN - estTotal)}` : "-"}
              </span>
            </div>
          </>
        ) : (
          <div className="row">
            <span className="muted">You hold</span>
            <span className={tooMany ? "sell" : ""}>{num(heldN)}</span>
          </div>
        )}
      </div>

      {(tooExpensive || tooMany || outOfBand) && (
        <div className="warn">
          {outOfBand
            ? "Price is outside the allowed band."
            : tooExpensive
            ? "Not enough funds for this order."
            : "You hold less than this quantity."}{" "}
          The database will reject it.
        </div>
      )}

      <button
        type="button"
        className="big-btn"
        onClick={submit}
        disabled={busy || !price || !qty || numPrice <= 0 || numQty <= 0}
        style={{
          background: side === "BUY" ? "var(--buy)" : "var(--sell)",
          borderColor: side === "BUY" ? "var(--buy)" : "var(--sell)",
          color: "#fff",
        }}
      >
        {busy ? "Placing..." : `${side === "BUY" ? "Buy" : "Sell"} ${instrument?.symbol ?? ""}`}
      </button>

      {msg && <div className={`msg ${msg.ok ? "ok" : "err"}`}>{msg.text}</div>}
    </div>
  );
}