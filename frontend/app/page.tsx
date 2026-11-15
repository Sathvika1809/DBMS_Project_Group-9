"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, money } from "@/lib/api";
import PriceChart from "@/components/PriceChart";
import OrderBook from "@/components/OrderBook";
import OrderForm from "@/components/OrderForm";
import Portfolio from "@/components/Portfolio";
import MyOrders from "@/components/MyOrders";
import CashLedger from "@/components/CashLedger";
import OrderHistory from "@/components/OrderHistory";

type RightTab = "portfolio" | "orders" | "ledger";

// Number of daily bars shown per range (0 = all)
const RANGES: Record<string, number> = { "1D": 1, "1M": 22, "3M": 66, "6M": 132, "1Y": 252, ALL: 0 };

// Must match fn_price_band() in db/03_triggers.sql
const BAND: Record<string, number> = { STOCK: 0.1, BOND: 0.05, OPTION: 0.3 };

// The API returns naive UTC timestamps; mark them as UTC so the browser shows local time.
const asUtc = (s: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");

export default function Trade() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [instruments, setInstruments] = useState<any[]>([]);
  const [instId, setInstId] = useState<number | null>(null);
  const [bars, setBars] = useState<any[]>([]);
  const [book, setBook] = useState<any>(null);
  const [trades, setTrades] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [portfolio, setPortfolio] = useState<any>(null);
  const [ledger, setLedger] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [rightTab, setRightTab] = useState<RightTab>("portfolio");
  const [orderView, setOrderView] = useState<"open" | "done">("open");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [autoMarket, setAutoMarket] = useState(false);
  const [range, setRange] = useState("3M");
  const [chartMode, setChartMode] = useState<"candles" | "line">("candles");
  const [pick, setPick] = useState<{ price: number; n: number } | null>(null);
  const [toasts, setToasts] = useState<{ id: number; ok: boolean; text: string }[]>([]);
  const [integrity, setIntegrity] = useState<{ ok: boolean; bad: number } | null>(null);
  const prevStatus = useRef<Record<number, string>>({});
  const lastBotErr = useRef("");
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [balHist, setBalHist] = useState<any[]>([]);

  const notify = useCallback((ok: boolean, text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, ok, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  useEffect(() => {
    const saved = (localStorage.getItem("kite-theme") as "dark" | "light") || "dark";
    setTheme(saved);
    document.documentElement.dataset.theme = saved;
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("kite-theme", next);
  };

  useEffect(() => {
    Promise.all([api("/accounts"), api("/instruments")])
      .then(([a, i]) => {
        setAccounts(a);
        setInstruments(i);
        setAccountId((a.find((x: any) => x.account_type === "RETAIL") ?? a[0])?.account_id ?? null);
        setInstId(i[0]?.instrument_id ?? null);
      })
      .catch((e) => setError(e.message));
  }, []);

  const refresh = useCallback(async () => {
    if (accountId == null || instId == null) return;
    try {
      const [b, t, o, p, l, i] = await Promise.all([
        api(`/instruments/${instId}/book`),
        api(`/instruments/${instId}/trades?limit=100`),
        api(`/orders?account_id=${accountId}`),
        api(`/accounts/${accountId}/portfolio`),
        api(`/accounts/${accountId}/ledger?limit=15`),
        api("/instruments"),
      ]);
      setBook(b);
      setTrades(t);
      setOrders(o);
      setPortfolio(p);
      setLedger(l);
      setInstruments(i);
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }, [accountId, instId]);

  const triggerMarketTick = useCallback(async () => {
    try {
      const r = await api(`/simulate/tick${instId ? `?instrument_id=${instId}` : ""}`, { method: "POST" });
      const err = r?.errors?.[0] ?? "";
      if (err && err !== lastBotErr.current) notify(false, `Bot: ${err}`); // show each new error once
      lastBotErr.current = err;
      await refresh();
    } catch (e: any) {
      if (e.message !== lastBotErr.current) notify(false, `Bot: ${e.message}`);
      lastBotErr.current = e.message;
    }
  }, [instId, refresh, notify]);

  useEffect(() => {
    if (!autoMarket) return;
    triggerMarketTick();
    const timer = setInterval(triggerMarketTick, 4000);
    return () => clearInterval(timer);
  }, [autoMarket, triggerMarketTick]);

  useEffect(() => {
    if (instId != null) api(`/instruments/${instId}/bars?limit=300`).then(setBars).catch(() => {});
  }, [instId]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  // Cash balance history (running SUM over the ledger), refreshed while the Funds Ledger tab is open
  useEffect(() => {
    if (rightTab !== "ledger" || accountId == null) return;
    const load = () => api(`/accounts/${accountId}/balance-history`).then(setBalHist).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [rightTab, accountId]);

  // Live integrity badge (reads the integrity_report view)
  useEffect(() => {
    const load = () =>
      api("/analytics/integrity")
        .then((r) => setIntegrity({ ok: r.ok, bad: r.checks.filter((c: any) => c.violations > 0).length }))
        .catch(() => setIntegrity(null));
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  // Toast when a resting order is filled later (e.g. by the bot or another client)
  useEffect(() => {
    prevStatus.current = {};
  }, [accountId]);
  useEffect(() => {
    const prev = prevStatus.current;
    const first = Object.keys(prev).length === 0;
    orders.forEach((o) => {
      const old = prev[o.order_id];
      if (!first && old && old !== o.status && (o.status === "FILLED" || o.status === "PARTIAL")) {
        notify(true, `Order #${o.order_id} ${o.status.toLowerCase()}: ${o.side} ${o.symbol} @ ${money(o.price)}`);
      }
      prev[o.order_id] = o.status;
    });
  }, [orders, notify]);

  const inst = instruments.find((i) => i.instrument_id === instId);
  const filteredInstruments = instruments.filter(
    (i) =>
      i.symbol.toLowerCase().includes(search.toLowerCase()) ||
      i.instrument_type.toLowerCase().includes(search.toLowerCase())
  );
  const openOrderCount = orders.filter((o) => o.status === "OPEN" || o.status === "PARTIAL").length;
  const viewOrders = orders.filter((o) =>
    orderView === "open" ? o.status === "OPEN" || o.status === "PARTIAL" : o.status === "FILLED" || o.status === "CANCELLED"
  );

  // Chart range + stat cards.
  const shownBars = RANGES[range] ? bars.slice(-RANGES[range]) : bars;
  // 1D = intraday view drawn from the live trades
  const intraday = range === "1D";
  const tradeBars = [...trades]
    .sort((a, b) => new Date(asUtc(a.executed_at)).getTime() - new Date(asUtc(b.executed_at)).getTime())
    .map((t) => ({ trade_date: t.executed_at, close: Number(t.price), volume: Number(t.qty) }));
  const chartBars = intraday ? tradeBars : shownBars;
  const pv = portfolio?.total_equity;
  const pnl = portfolio?.unrealized_pnl;
  const cash = portfolio?.cash_balance;
  const posCount = portfolio?.holdings?.length;
  const fmt = (v: any) => (v == null ? "—" : money(v));
  // % change against the latest daily close (prev_close from the API)
  const chg = (i: any) => {
    const lp = Number(i?.last_price), pc = Number(i?.prev_close);
    return lp > 0 && pc > 0 ? ((lp - pc) / pc) * 100 : 0;
  };
  const sign = (v: number) => (v >= 0 ? "+" : "");
  const lastBar = bars[bars.length - 1];
  const heldQty = portfolio?.holdings?.find((h: any) => h.instrument_id === instId)?.quantity;

  // Allowed price range (price band) for the selected instrument
  const bandPct = BAND[inst?.instrument_type] ?? 0.1;
  const bandRef = Number(inst?.prev_close);
  const bandLo = bandRef > 0 ? bandRef * (1 - bandPct) : null;
  const bandHi = bandRef > 0 ? bandRef * (1 + bandPct) : null;

  return (
    <div className="kite-shell">
      {error && <div className="msg err" style={{ margin: "8px 12px 0" }}>Cannot reach the API: {error}</div>}

      {/* Top Market Tape & Account Bar */}
      <div className="kite-subbar">
        <div className="ticker-strip">
          {instruments.map((item) => {
            const active = item.instrument_id === instId;
            return (
              <button
                key={item.instrument_id}
                type="button"
                className={`ticker-chip ${active ? "on" : ""}`}
                onClick={() => setInstId(item.instrument_id)}
              >
                <span className="ticker-sym">{item.symbol}</span>
                <span className="ticker-ltp">{item.last_price ? money(item.last_price) : "—"}</span>
                <span className={`ticker-chg ${chg(item) >= 0 ? "buy" : "sell"}`}>
                  {sign(chg(item))}{chg(item).toFixed(2)}%
                </span>
              </button>
            );
          })}
        </div>

        <div className="account-strip">
          {integrity && (
            <Link
              href="/integrity"
              className="margin-pill"
              style={{ textDecoration: "none" }}
              title="Cash, fills and subtype rules are re-checked from the ledger every 5 seconds"
            >
              <strong className={integrity.ok ? "buy" : "sell"}>
                {integrity.ok ? "✔ Ledger reconciled" : `✖ ${integrity.bad} integrity check(s) failing`}
              </strong>
            </Link>
          )}
          {portfolio && (
            <div className="margin-pill">
              <span className="muted">AVAILABLE FUNDS</span>
              <strong className="buy">
                ₹{money(portfolio.cash_balance ?? portfolio.cash ?? portfolio.available_cash ?? 0)}
              </strong>
            </div>
          )}
          <div className="acct-select-wrap">
            <label htmlFor="acct" className="muted">CLIENT</label>
            <select
              id="acct"
              value={accountId ?? ""}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.map((a) => (
                <option key={a.account_id} value={a.account_id}>
                  {a.name} ({a.account_type}) • #{a.account_id}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="theme-toggle"
            style={autoMarket ? { borderColor: "var(--buy)", color: "var(--buy)" } : undefined}
            onClick={() => setAutoMarket((v) => !v)}
            title="Toggle automated market-maker liquidity bot"
          >
            {autoMarket ? "● Live Bot ON" : "○ Live Bot OFF"}
          </button>
          <button
            type="button"
            className="theme-toggle"
            onClick={toggleTheme}
            title="Switch color theme"
          >
            {theme === "dark" ? "☀ Light" : "☾ Dark"}
          </button>
        </div>
      </div>

      {/* Summary cards */}
      <div style={{ padding: "16px 16px 0" }}>
        <section className="stats">
          <div className="stat">
            <span className="muted">Portfolio Value</span>
            <div className="stat-val">₹{fmt(pv)}</div>
          </div>
          <div className="stat">
            <span className="muted">Unrealised P&amp;L</span>
            <div className={`stat-val ${Number(pnl) >= 0 ? "buy" : "sell"}`}>
              {pnl == null ? "—" : `${Number(pnl) >= 0 ? "+" : ""}₹${money(pnl)}`}
            </div>
          </div>
          <div className="stat">
            <span className="muted">Available Funds</span>
            <div className="stat-val">₹{fmt(cash)}</div>
          </div>
          <div className="stat">
            <span className="muted">Open Positions</span>
            <div className="stat-val">{posCount ?? "—"}</div>
            <span className="muted">{openOrderCount} open orders</span>
          </div>
        </section>
      </div>

      {/* 3-Pane Terminal Cockpit */}
      <div className="kite-grid">
        {/* LEFT PANE: Marketwatch & Contract Specs */}
        <aside className="kite-sidebar">
          <div className="panel kite-watchlist">
            <div className="mw-search-wrap">
              <input
                type="text"
                className="mw-search"
                placeholder="Search eg: reliance, tcs, bond, option..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <span className="mw-count">{filteredInstruments.length} / {instruments.length}</span>
            </div>

            <div className="mw-list">
              {filteredInstruments.map((i) => (
                <button
                  key={i.instrument_id}
                  type="button"
                  className={`mw-row ${i.instrument_id === instId ? "on" : ""}`}
                  onClick={() => setInstId(i.instrument_id)}
                >
                  <div className="mw-left">
                    <span className="mw-sym">{i.symbol}</span>
                    <span className={`badge badge-${i.instrument_type.toLowerCase()}`}>
                      {i.instrument_type === "STOCK" ? "NSE EQ" : i.instrument_type}
                    </span>
                  </div>
                  <div className="mw-right">
                    <span key={String(i.last_price)} className="mw-price flash">{i.last_price ? money(i.last_price) : "-"}</span>
                    <span className={`mw-chg ${chg(i) >= 0 ? "buy" : "sell"}`}>
                      {sign(chg(i))}{chg(i).toFixed(2)}%
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {inst && (
            <div className="panel kite-specs">
              <h2>
                <span>Contract Info</span>
                <span className="badge badge-stock">{inst.instrument_type}</span>
              </h2>
              <div className="row"><span className="muted">Status</span><span className="buy">{inst.status}</span></div>
              <div className="row"><span className="muted">Lot / Tick Size</span><span>{inst.multiplier}x / {inst.tick_size}</span></div>
              {bandLo != null && bandHi != null && (
                <div className="row" title="Orders outside this range are rejected by a database trigger">
                  <span className="muted">Price band (±{Math.round(bandPct * 100)}%)</span>
                  <span>{money(bandLo)} – {money(bandHi)}</span>
                </div>
              )}
              {inst.instrument_type === "BOND" && (
                <>
                  <div className="row"><span className="muted">Face / Coupon</span><span>{money(inst.face_value)} @ {(Number(inst.coupon_rate) * 100).toFixed(2)}%</span></div>
                  <div className="row"><span className="muted">Maturity</span><span>{inst.maturity_date}</span></div>
                  <div className="row"><span className="muted">Approx. YTM</span><span className="buy">{inst.approx_ytm ? `${(Number(inst.approx_ytm) * 100).toFixed(2)}%` : "-"}</span></div>
                </>
              )}
              {inst.instrument_type === "OPTION" && (
                <>
                  <div className="row"><span className="muted">Underlying</span><span>{inst.underlying_symbol}</span></div>
                  <div className="row"><span className="muted">Type / Strike</span><span>{inst.option_type} @ {money(inst.strike)}</span></div>
                  <div className="row"><span className="muted">Expiry</span><span>{inst.expiry}</span></div>
                </>
              )}
            </div>
          )}
        </aside>

        {/* CENTER PANE: Chart + Market Depth & Time/Sales */}
        <section className="kite-center">
          <div className="panel kite-chart-panel">
            <div className="chart-header">
              <div>
                <span className="chart-title">{inst?.symbol ?? "—"}</span>
                <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                  {inst?.instrument_type} • DAILY CLOSE
                </span>
              </div>
              {inst?.last_price && (
                <div className="chart-ltp">
                  <span className="muted" style={{ fontSize: 11, marginRight: 6 }}>LTP</span>
                  <strong>₹{money(inst.last_price)}</strong>
                </div>
              )}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {!intraday && (
                  <>
                    <button type="button" className={`ghost ${chartMode === "candles" ? "on" : ""}`} onClick={() => setChartMode("candles")}>Candles</button>
                    <button type="button" className={`ghost ${chartMode === "line" ? "on" : ""}`} onClick={() => setChartMode("line")}>Line</button>
                  </>
                )}
                {Object.keys(RANGES).map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`ghost ${range === r ? "on" : ""}`}
                    onClick={() => setRange(r)}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            {inst && (
              <div className="quote-strip">
                <div><span className="muted">Change</span><strong className={chg(inst) >= 0 ? "buy" : "sell"}>{sign(chg(inst))}{chg(inst).toFixed(2)}%</strong></div>
                <div><span className="muted">Prev close</span><strong>{inst.prev_close ? money(inst.prev_close) : "—"}</strong></div>
                <div><span className="muted">Open</span><strong>{lastBar ? money(lastBar.open) : "—"}</strong></div>
                <div><span className="muted">High</span><strong>{lastBar ? money(lastBar.high) : "—"}</strong></div>
                <div><span className="muted">Low</span><strong>{lastBar ? money(lastBar.low) : "—"}</strong></div>
                <div><span className="muted">Volume</span><strong>{lastBar ? Number(lastBar.volume).toLocaleString("en-IN") : "—"}</strong></div>
              </div>
            )}
            <PriceChart bars={chartBars} intraday={intraday} mode={chartMode} />
          </div>

          <div className="kite-bottom-split">
            <OrderBook book={book} last={inst?.last_price} onPick={(p) => setPick({ price: p, n: Date.now() })} />

            <div className="panel">
              <h2>
                <span>Time & Sales (Recent Trades)</span>
                <span className="muted">{trades.length} fills</span>
              </h2>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Price</th>
                    <th>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice(0, 20).map((t, idx, arr) => {
                    // green when the price is at or above the previous trade, red when below
                    const older = arr[idx + 1];
                    const up = !older || Number(t.price) >= Number(older.price);
                    return (
                      <tr key={t.trade_id}>
                        <td className="muted">{new Date(asUtc(t.executed_at)).toLocaleTimeString()}</td>
                        <td className={up ? "buy" : "sell"}>{money(t.price)}</td>
                        <td>{Number(t.qty)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!trades.length && <p className="muted" style={{ marginTop: 12 }}>No trades executed on {inst?.symbol} yet.</p>}
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Order Ticket + Tabbed Holdings / Orders / Ledger */}
        <aside className="kite-right">
          {inst && accountId != null && (
            <OrderForm
              accountId={accountId}
              instrument={inst}
              onDone={refresh}
              cash={portfolio?.cash_balance}
              held={heldQty}
              prefill={pick}
              notify={notify}
              band={bandLo != null && bandHi != null ? { lo: Math.round(bandLo * 100) / 100, hi: Math.round(bandHi * 100) / 100, pct: bandPct } : null}
            />
          )}

          <div className="kite-tabs-wrap">
            <div className="kite-tabs">
              <button
                type="button"
                className={`kite-tab ${rightTab === "portfolio" ? "on" : ""}`}
                onClick={() => setRightTab("portfolio")}
              >
                Holdings
              </button>
              <button
                type="button"
                className={`kite-tab ${rightTab === "orders" ? "on" : ""}`}
                onClick={() => setRightTab("orders")}
              >
                Orders {openOrderCount > 0 && <span className="tab-pill">{openOrderCount}</span>}
              </button>
              <button
                type="button"
                className={`kite-tab ${rightTab === "ledger" ? "on" : ""}`}
                onClick={() => setRightTab("ledger")}
              >
                Funds Ledger
              </button>
            </div>

            <div className="kite-tab-body">
              {rightTab === "portfolio" && <Portfolio data={portfolio} />}
              {rightTab === "orders" && accountId != null && (
                <>
                  <div style={{ display: "flex", gap: 6, padding: "12px 16px 0" }}>
                    <button type="button" className={`ghost ${orderView === "open" ? "on" : ""}`} onClick={() => setOrderView("open")}>
                      Open ({openOrderCount})
                    </button>
                    <button type="button" className={`ghost ${orderView === "done" ? "on" : ""}`} onClick={() => setOrderView("done")}>
                      Executed / Cancelled ({orders.length - openOrderCount})
                    </button>
                  </div>
                  <MyOrders orders={viewOrders} accountId={accountId} onDone={refresh} notify={notify} onSelect={setHistoryId} />
                </>
              )}
              {rightTab === "ledger" && (
                <>
                  <div className="panel">
                    <h2><span>Cash balance</span></h2>
                    <PriceChart
                      bars={balHist.map((b) => ({ trade_date: b.created_at, close: Number(b.balance) }))}
                      intraday
                      mode="line"
                    />
                  </div>
                  <CashLedger entries={ledger} />
                </>
              )}
            </div>
          </div>
        </aside>
      </div>

      {historyId != null && accountId != null && (
        <OrderHistory orderId={historyId} accountId={accountId} onClose={() => setHistoryId(null)} />
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.ok ? "ok" : "err"}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}