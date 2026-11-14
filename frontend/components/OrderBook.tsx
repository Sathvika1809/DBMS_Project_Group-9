"use client";
import { money, num } from "@/lib/api";

function Side({ rows, kind, onPick }: { rows: any[]; kind: "b" | "s"; onPick?: (p: number) => void }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.cumulative_qty)));
  return (
    <>
      {rows.map((r) => (
        <tr
          key={`${kind}${r.price}`}
          className="depth pick"
          onClick={() => onPick?.(Number(r.price))}
          title="Click to use this price in the order ticket"
        >
          <td className={kind === "b" ? "buy" : "sell"} style={{ position: "relative" }}>
            <span className={`bar ${kind}`} style={{ width: `${(Number(r.cumulative_qty) / max) * 100}%` }} />
            <span style={{ position: "relative" }}>{money(r.price)}</span>
          </td>
          <td>{num(r.total_qty)}</td>
          <td>{r.num_orders}</td>
        </tr>
      ))}
    </>
  );
}

export default function OrderBook({
  book,
  last,
  onPick,
}: {
  book: any;
  last: any;
  onPick?: (price: number) => void;
}) {
  const asks = [...(book?.asks ?? [])].reverse(); // best ask nearest the middle
  const bids = book?.bids ?? [];

  const bidQty = bids.reduce((a: number, r: any) => a + Number(r.total_qty), 0);
  const askQty = asks.reduce((a: number, r: any) => a + Number(r.total_qty), 0);
  const total = bidQty + askQty;
  const bestAsk = book?.asks?.[0]?.price;
  const bestBid = book?.bids?.[0]?.price;
  const spread = bestAsk != null && bestBid != null ? Number(bestAsk) - Number(bestBid) : null;

  return (
    <div className="panel">
      <h2>
        <span>Order book</span>
        <span className="muted" style={{ fontWeight: 400 }}>click a price to trade it</span>
      </h2>

      {total > 0 && (
        <>
          <div className="pressure-labels">
            <span className="buy">Bids {num(bidQty)}</span>
            <span className="sell">Asks {num(askQty)}</span>
          </div>
          <div className="pressure">
            <div className="b" style={{ width: `${(bidQty / total) * 100}%` }} />
            <div className="s" style={{ width: `${(askQty / total) * 100}%` }} />
          </div>
        </>
      )}

      <table>
        <thead><tr><th>Price</th><th>Qty</th><th>Orders</th></tr></thead>
        <tbody>
          <Side rows={asks} kind="s" onPick={onPick} />
          <tr>
            <td colSpan={3} className="big" style={{ textAlign: "center" }}>
              {last ? money(last) : "-"}
              {spread != null && (
                <div className="muted" style={{ fontSize: 11, fontWeight: 400, letterSpacing: 0 }}>
                  Spread {money(spread)}
                </div>
              )}
            </td>
          </tr>
          <Side rows={bids} kind="b" onPick={onPick} />
        </tbody>
      </table>
      {!asks.length && !bids.length && <p className="muted">No open orders. Place one to start the book.</p>}
    </div>
  );
}