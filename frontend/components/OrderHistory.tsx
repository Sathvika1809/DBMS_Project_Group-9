"use client";
import { useEffect, useState } from "react";
import { api, money, num } from "@/lib/api";

const asUtc = (s: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
const at = (s: string) => new Date(asUtc(s)).toLocaleTimeString();

// Turn one AUDIT_LOG row into a sentence.
function describe(a: any): string {
  const n = a.new_values ?? {}, o = a.old_values ?? {};
  if (a.action === "INSERT") return `Order placed: ${n.side} ${num(n.qty)} @ ${money(n.price)}`;
  const parts: string[] = [];
  if (o.status !== n.status) parts.push(`status ${o.status} → ${n.status}`);
  if (o.filled_qty !== n.filled_qty) parts.push(`filled ${num(o.filled_qty)} → ${num(n.filled_qty)}`);
  if (o.price !== n.price) parts.push(`price ${money(o.price)} → ${money(n.price)}`);
  if (o.qty !== n.qty) parts.push(`quantity ${num(o.qty)} → ${num(n.qty)}`);
  return parts.length ? parts.join(", ") : "Updated";
}

export default function OrderHistory({ orderId, accountId, onClose }: { orderId: number; accountId: number; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/orders/${orderId}/history?account_id=${accountId}`).then(setData).catch((e) => setError(e.message));
  }, [orderId, accountId]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const o = data?.order;
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", zIndex: 40 }} />
      <aside
        role="dialog"
        aria-label={`Order ${orderId} history`}
        style={{
          position: "fixed", top: 0, right: 0, bottom: 0, width: "min(440px, 100vw)", zIndex: 41, overflowY: "auto",
          background: "var(--panel)", borderLeft: "1px solid var(--line)", padding: 20,
        }}
      >
        <h2 style={{ display: "flex", justifyContent: "space-between", margin: "0 0 14px" }}>
          <span>Order #{orderId}</span>
          <button type="button" className="ghost" onClick={onClose}>Close</button>
        </h2>
        {error && <div className="msg err">{error}</div>}
        {o && (
          <>
            <div className="row"><span className="muted">Order</span>
              <span><span className={o.side === "BUY" ? "buy" : "sell"}>{o.side}</span> {o.symbol} @ {money(o.price)}</span></div>
            <div className="row"><span className="muted">Filled</span><span>{num(o.filled_qty)} / {num(o.qty)}</span></div>
            <div className="row"><span className="muted">Status</span><span className={`st st-${o.status}`}>{o.status}</span></div>

            <h2 style={{ margin: "20px 0 8px" }}>Fills</h2>
            <table>
              <thead><tr><th>#</th><th>Qty</th><th>Price</th><th>Trade</th><th>Against order</th></tr></thead>
              <tbody>
                {data.fills.map((f: any) => (
                  <tr key={f.fill_seq}>
                    <td>{f.fill_seq}</td><td>{num(f.qty)}</td><td>{money(f.price)}</td>
                    <td>{f.trade_id}</td><td>#{f.counterparty_order}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.fills.length && <p className="muted">No fills yet. The order is resting on the book.</p>}

            <h2 style={{ margin: "20px 0 8px" }}>Audit trail</h2>
            {data.audit.map((a: any) => (
              <div className="row" key={a.log_id}>
                <span>{describe(a)}</span><span className="muted">{at(a.changed_at)}</span>
              </div>
            ))}
            <p className="muted" style={{ fontSize: 11, marginTop: 10 }}>
              Written by database triggers on every change to this order, not by the application.
            </p>
          </>
        )}
      </aside>
    </>
  );
}