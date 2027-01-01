"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { actOnFoodOrder, ApiError, listFoodOrders, type FoodOrderAction, type FoodOrderStatus, type FoodOrderView } from "@/lib/api";

const LANES: Array<{ status: FoodOrderStatus; title: string; hint: string }> = [
  { status: "SUBMITTED", title: "New paid orders", hint: "Confirm what GoFoodie can prepare." },
  { status: "ACCEPTED", title: "Accepted", hint: "Move to preparation when work begins." },
  { status: "PREPARING", title: "Preparing", hint: "Mark packed when ready for rider collection." },
  { status: "READY_FOR_RIDER", title: "Rider handoff", hint: "A delivery is being matched automatically." },
];

const money = (value: number) => new Intl.NumberFormat("en-ET", { style: "currency", currency: "ETB", maximumFractionDigits: 0 }).format(value / 100);
const elapsed = (date: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60_000));
  return minutes ? `${minutes} min ago` : "Just now";
};

export default function OrderFlowPage() {
  const [orders, setOrders] = useState<FoodOrderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setOrders(await listFoodOrders()); }
    catch (cause) { setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : "Unable to load the order flow."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 10_000); return () => window.clearInterval(timer); }, [load]);

  const waiting = useMemo(() => orders.filter((order) => order.status === "SUBMITTED").length, [orders]);
  async function transition(order: FoodOrderView, action: FoodOrderAction) {
    const rejectionReason = action === "REJECT" ? window.prompt("Why can this order not be prepared?")?.trim() : undefined;
    if (action === "REJECT" && !rejectionReason) return;
    setBusyId(order.id); setError(null);
    try { await actOnFoodOrder(order.id, action, rejectionReason); await load(); }
    catch (cause) { setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : "Unable to update this order."); }
    finally { setBusyId(null); }
  }

  return (
    <div className="page">
      <header className="pageHeader">
        <div><h1>Order flow</h1><p className="muted">The preparation and rider handoff queue lives inside Delivery Management—there is no separate kitchen dashboard.</p></div>
        <button className="btn btnQuiet" onClick={() => void load()}>Refresh</button>
      </header>
      {error ? <div className="callout calloutError">{error}</div> : null}
      <section className="metricGrid">
        <div className="metricCard metricCardLead"><span className="metricLabel">Needs decision</span><strong className="metricValue">{waiting}</strong><span className="metricDetail">Paid orders awaiting acceptance</span></div>
        <div className="metricCard"><span className="metricLabel">In preparation</span><strong className="metricValue">{orders.filter((order) => order.status === "PREPARING").length}</strong><span className="metricDetail">Orders being made now</span></div>
        <div className="metricCard"><span className="metricLabel">Ready for rider</span><strong className="metricValue">{orders.filter((order) => order.status === "READY_FOR_RIDER").length}</strong><span className="metricDetail">Automatic dispatch in progress</span></div>
      </section>
      {loading ? <p className="empty">Loading order flow…</p> : <section className="orderBoard">
        {LANES.map((lane) => {
          const laneOrders = orders.filter((order) => order.status === lane.status);
          return <section className="card" key={lane.status}>
            <header><h2 className="cardTitle">{lane.title} <span className="muted">({laneOrders.length})</span></h2><p className="muted small">{lane.hint}</p></header>
            <div className="stack">
              {laneOrders.map((order) => <article className="configCard" key={order.id}>
                <div className="pageHead"><div><strong>{order.code}</strong><p className="muted small">{elapsed(order.createdAt)}</p></div><strong>{money(order.total)}</strong></div>
                <p className="small">{order.lines.map((line) => `${line.quantity}× ${line.name}`).join(" · ")}</p>
                {order.customerNote ? <p className="muted small">Note: {order.customerNote}</p> : null}
                <div className="row">
                  {order.status === "SUBMITTED" ? <><button className="btn btnQuiet btnSmall" disabled={busyId === order.id} onClick={() => void transition(order, "REJECT")}>Decline</button><button className="btn btnPrimary btnSmall" disabled={busyId === order.id} onClick={() => void transition(order, "ACCEPT")}>Accept</button></> : null}
                  {order.status === "ACCEPTED" ? <button className="btn btnPrimary btnSmall" disabled={busyId === order.id} onClick={() => void transition(order, "PREPARE")}>Start preparing</button> : null}
                  {order.status === "PREPARING" ? <button className="btn btnPrimary btnSmall" disabled={busyId === order.id} onClick={() => void transition(order, "READY")}>Packed — ready for rider</button> : null}
                  {order.status === "READY_FOR_RIDER" ? <span className="badge badgeOk">Dispatch is active</span> : null}
                </div>
              </article>)}
              {!laneOrders.length ? <p className="empty small">Nothing here right now.</p> : null}
            </div>
          </section>;
        })}
      </section>}
    </div>
  );
}
