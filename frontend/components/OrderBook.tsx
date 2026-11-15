"use client";
import { useState } from "react";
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
  const [levels, setLevels] = useState(5);

  const allAsks: any[] = book?.asks ?? []; // best (lowest) first
  const allBids: any[] = book?.bids ?? []; // best (highest) first
  const asks = allAsks.slice(0, levels).reverse(); // best ask nearest the middle
  const bids = allBids.slice(0, levels);
  const hidden = Math.max(0, allAsks.length - levels) + Math.max(0, allBids.length - levels);

  const bidQty = allBids.reduce((a, r) => a + Number(r.total_qty), 0);
  const askQty = allAsks.reduce((a, r) => a + Number(r.total_qty), 0);
  const total = bidQty + askQty;

  const bestAsk = allAsks[0] ? Number(allAsks[0].price) : null;
  const bestBid = allBids[0] ? Number(allBids[0].price) : null;
  const spread = bestAsk != null && bestBid != null ? bestAsk - bestBid : null;
  const mid = bestAsk != null && bestBid != null ? (bestAsk + bestBid) / 2 : null;
  const spreadPct = spread != null && mid ? (spread / mid) * 100 : null;

  return (
    <div className="panel">
      <h2>
        <span>Market depth</span>
        <span style={{ display: "flex", gap: 4 }}>
          {[5, 10, 1000].map((n) => (
            <button
              key={n}
              type="button"
              className={`ghost ${levels === n ? "on" : ""}`}
              onClick={() => setLevels(n)}
            >
              {n === 1000 ? "All" : n}
            </button>
          ))}
        </span>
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
            <td colSpan={3} style={{ textAlign: "center", padding: "10px 0" }}>
              <div className="big">{last ? money(last) : "-"}</div>
              <div className="muted" style={{ fontSize: 11 }}>
                {spread != null
                  ? `Spread ${money(spread)} (${spreadPct!.toFixed(2)}%) · Mid ${money(mid)}`
                  : "No two-sided market yet"}
              </div>
            </td>
          </tr>
          <Side rows={bids} kind="b" onPick={onPick} />
        </tbody>
      </table>

      {hidden > 0 && <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>+{hidden} more price levels</p>}
      {!allAsks.length && !allBids.length && <p className="muted">No open orders. Place one to start the book.</p>}
    </div>
  );
}