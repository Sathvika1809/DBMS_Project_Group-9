"use client";
import { useState } from "react";

// Daily bars show "14 May"; intraday points (trades) show "14:32".
function label(s: string, intraday?: boolean, withSeconds = false) {
  // Intraday timestamps from the API are naive UTC: mark them so they display in local time.
  const d = new Date(intraday && !/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s + "Z" : s);
  if (isNaN(d.getTime())) return s;
  if (intraday) {
    return d.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" } : {}),
    });
  }
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

export default function PriceChart({
  bars,
  intraday = false,
  mode = "candles",
}: {
  bars: any[];
  intraday?: boolean;
  mode?: "candles" | "line";
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!bars.length) {
    return (
      <p className="muted">
        {intraday ? "No trades yet today. Turn the Live Bot on to generate some." : "No price history."}
      </p>
    );
  }

  // Candles need OHLC; intraday (trade) points are always drawn as a line.
  const candles =
    !intraday && mode === "candles" && bars.every((b) => b.open != null && b.high != null && b.low != null);

  const closes = bars.map((b) => Number(b.close));
  const highs = candles ? bars.map((b) => Number(b.high)) : closes;
  const lows = candles ? bars.map((b) => Number(b.low)) : closes;
  const rawLo = Math.min(...lows);
  const rawHi = Math.max(...highs);
  const pad = (rawHi - rawLo) * 0.08 || rawHi * 0.01 || 1;
  const lo = rawLo - pad;
  const hi = rawHi + pad;
  const first = closes[0];
  const last = closes[closes.length - 1];
  const stroke = "var(--focus)";

  // Plot area: price on top, volume strip underneath (candle mode), time labels at the bottom.
  const W = 700, H = 330, L = 58, R = 10, T = 10, B = 26;
  const volH = candles ? 52 : 0;
  const plotBottom = H - B - (candles ? volH + 8 : 0);
  const plotW = W - L - R;
  const n = bars.length;

  const x = (i: number) => (candles ? L + ((i + 0.5) / n) * plotW : L + (i / Math.max(1, n - 1)) * plotW);
  const y = (v: number) => T + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (plotBottom - T);

  const yTicks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * (3 - k)) / 3);
  const xTickIdx = Array.from(new Set([0, 1, 2, 3, 4].map((k) => Math.round((k / 4) * (n - 1)))));

  const linePath = closes.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${x(n - 1).toFixed(1)},${plotBottom} L${x(0).toFixed(1)},${plotBottom} Z`;

  const bw = Math.max(1.5, Math.min(14, (plotW / n) * 0.65));
  const maxVol = Math.max(1, ...bars.map((b) => Number(b.volume) || 0));

  const activeIdx = hoverIdx !== null && bars[hoverIdx] ? hoverIdx : n - 1;
  const activeBar = bars[activeIdx];
  const activeClose = Number(activeBar.close);
  const changePct = first > 0 ? ((activeClose - first) / first) * 100 : 0;

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W; // position in viewBox units
    const raw = ((vx - L) / plotW) * (candles ? n : n - 1);
    const idx = candles ? Math.floor(raw) : Math.round(raw);
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  }

  const lastUp = last >= first;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 12, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: 18 }}>{activeClose.toFixed(2)}</strong>{" "}
          <span className={changePct >= 0 ? "buy" : "sell"} style={{ fontSize: 12 }}>
            {changePct >= 0 ? "+" : ""}
            {changePct.toFixed(2)}%
          </span>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {candles && (
            <>
              O {Number(activeBar.open).toFixed(2)} &nbsp;H {Number(activeBar.high).toFixed(2)} &nbsp;L{" "}
              {Number(activeBar.low).toFixed(2)} &nbsp;C {activeClose.toFixed(2)} &nbsp;·&nbsp;{" "}
            </>
          )}
          {intraday ? label(activeBar.trade_date, true, true) : activeBar.trade_date}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        style={{ display: "block", cursor: "crosshair", aspectRatio: `${W} / ${H}` }}
        role="img"
        aria-label={intraday ? "Intraday price" : "Price chart"}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.35" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Price axis */}
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray="3 4" strokeWidth="1" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">
              {t.toFixed(2)}
            </text>
          </g>
        ))}

        {/* Time axis */}
        {xTickIdx.map((i, k) => (
          <text
            key={i}
            x={x(i)}
            y={H - 8}
            fontSize="11"
            fill="var(--muted)"
            textAnchor={k === 0 ? "start" : i === n - 1 ? "end" : "middle"}
          >
            {label(bars[i].trade_date, intraday)}
          </text>
        ))}

        {candles ? (
          <>
            {/* Volume strip */}
            {bars.map((b, i) => {
              const up = Number(b.close) >= Number(b.open);
              const h = ((Number(b.volume) || 0) / maxVol) * volH;
              return (
                <rect
                  key={`v${i}`}
                  x={x(i) - bw / 2}
                  y={H - B - h}
                  width={bw}
                  height={h}
                  fill={up ? "var(--buy)" : "var(--sell)"}
                  opacity="0.35"
                />
              );
            })}
            {/* Candles */}
            {bars.map((b, i) => {
              const o = Number(b.open), c = Number(b.close);
              const up = c >= o;
              const color = up ? "var(--buy)" : "var(--sell)";
              const top = y(Math.max(o, c));
              const bodyH = Math.max(1, Math.abs(y(o) - y(c)));
              return (
                <g key={`c${i}`}>
                  <line x1={x(i)} x2={x(i)} y1={y(Number(b.high))} y2={y(Number(b.low))} stroke={color} strokeWidth="1" />
                  <rect x={x(i) - bw / 2} y={top} width={bw} height={bodyH} fill={color} />
                </g>
              );
            })}
          </>
        ) : (
          <>
            <path d={areaPath} fill="url(#priceAreaGrad)" />
            <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
          </>
        )}

        {/* Last-price line with a tag */}
        <line x1={L} x2={W - R} y1={y(last)} y2={y(last)} stroke={lastUp ? "var(--buy)" : "var(--sell)"} strokeDasharray="2 3" strokeWidth="1" opacity="0.7" />
        <rect x={W - R - 52} y={y(last) - 9} width="52" height="18" rx="3" fill={lastUp ? "var(--buy)" : "var(--sell)"} />
        <text x={W - R - 26} y={y(last) + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="#fff">
          {last.toFixed(2)}
        </text>

        {/* Crosshair */}
        <line x1={x(activeIdx)} y1={T} x2={x(activeIdx)} y2={H - B} stroke="var(--muted)" strokeDasharray="2 3" strokeWidth="1" />
        {!candles && (
          <circle cx={x(activeIdx)} cy={y(activeClose)} r="4" fill="var(--panel)" stroke={stroke} strokeWidth="2" />
        )}
      </svg>

      <div className="row" style={{ marginTop: 4, fontSize: 12 }}>
        <span className="muted">Low {rawLo.toFixed(2)}</span>
        {activeBar.volume != null && <span className="muted">Vol {Number(activeBar.volume).toLocaleString()}</span>}
        <span className="muted">High {rawHi.toFixed(2)}</span>
      </div>
    </div>
  );
}