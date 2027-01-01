"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { track } from "@/lib/analytics";
import {
  assignDriver,
  cancelDelivery,
  completeDelivery,
  getAdminDelivery,
  listAdminDeliveries,
  reassignDriver,
  ApiError,
  type AdminDeliveryView,
  type AdminDeliveryListMeta,
} from "@/lib/api";

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "REQUESTED", label: "Requested" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "DRIVER_ASSIGNED", label: "Assigned" },
  { value: "DRIVER_EN_ROUTE", label: "En route" },
  { value: "ARRIVED_AT_PICKUP", label: "At pickup" },
  { value: "PICKED_UP", label: "Picked up" },
  { value: "IN_TRANSIT", label: "In transit" },
  { value: "ARRIVED_AT_DROPOFF", label: "At dropoff" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "FAILED", label: "Failed" },
];

function statusLabel(status: string): string {
  return status.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function DeliveriesScreen() {
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [deliveries, setDeliveries] = useState<AdminDeliveryView[]>([]);
  const [meta, setMeta] = useState<AdminDeliveryListMeta>({ page: 1, limit: 20, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminDeliveryView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [assigningDriverId, setAssigningDriverId] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [reassignReason, setReassignReason] = useState("");

  const load = useCallback(async (pageNum: number, status: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await listAdminDeliveries({
        status: status || undefined,
        page: pageNum,
        limit: 20,
      });
      setDeliveries(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to load deliveries");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(page, statusFilter);
  }, [statusFilter, page, load]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const res = await getAdminDelivery(id);
      setDetail(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to load delivery");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  async function handleAssign(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || !assigningDriverId) return;
    setAssigning(true);
    setError(null);
    try {
      await assignDriver(selectedId, assigningDriverId);
      setNotice("Driver assigned — delivery is now `Assigned`.");
      track("delivery_assigned", { delivery_id: selectedId, driver_id: assigningDriverId });
      setAssigningDriverId("");
      await loadDetail(selectedId);
      await load(page, statusFilter);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to assign driver");
    } finally {
      setAssigning(false);
    }
  }

  async function handleReassign(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || !reassignReason.trim()) return;
    setError(null);
    try {
      await reassignDriver(selectedId, reassignReason.trim());
      setNotice("Driver reassigned — delivery back to `Confirmed`.");
      track("delivery_reassigned", { delivery_id: selectedId });
      setReassignReason("");
      await loadDetail(selectedId);
      await load(page, statusFilter);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to reassign");
    }
  }

  async function handleCancel(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || !cancelReason.trim()) return;
    setError(null);
    try {
      await cancelDelivery(selectedId, cancelReason.trim());
      setNotice("Delivery cancelled.");
      track("delivery_cancelled_admin", { delivery_id: selectedId });
      setCancelReason("");
      await loadDetail(selectedId);
      await load(page, statusFilter);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to cancel");
    }
  }

  async function handleComplete(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    setError(null);
    try {
      await completeDelivery(selectedId);
      setNotice("Delivery marked complete.");
      track("delivery_completed_admin", { delivery_id: selectedId });
      await loadDetail(selectedId);
      await load(page, statusFilter);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to complete");
    }
  }

  const activeDeliveries = deliveries.filter((d) => !["COMPLETED", "CANCELLED", "FAILED"].includes(d.status));
  const totalActive = useMemo(() => activeDeliveries.length, [deliveries]);
  const attentionCount = useMemo(
    () => deliveries.filter((d) => d.problemFlag || ["REQUESTED", "CONFIRMED"].includes(d.status)).length,
    [deliveries],
  );
  const completedCount = useMemo(
    () => deliveries.filter((d) => d.status === "COMPLETED").length,
    [deliveries],
  );

  return (
    <>
      <div className="pageHead">
        <div>
          <h1>Deliveries</h1>
          <p>
            Keep the delivery network moving. Review active work, resolve exceptions, and assign riders from one operations view.
          </p>
        </div>
        <div className="row">
          <select
            className="select"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            aria-label="Filter by status"
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </div>
      </div>

      {error ? <div className="error">{error}</div> : null}
      {notice ? <div className="notice">{notice}</div> : null}

      <section className="metricGrid" aria-label="Delivery overview">
        <div className="metricCard metricCardLead">
          <span className="metricLabel">Active now</span>
          <strong className="metricValue">{totalActive}</strong>
          <span className="metricDetail">Deliveries in motion</span>
        </div>
        <div className="metricCard">
          <span className="metricLabel">Needs attention</span>
          <strong className="metricValue">{attentionCount}</strong>
          <span className="metricDetail">Open or awaiting action</span>
        </div>
        <div className="metricCard">
          <span className="metricLabel">Completed</span>
          <strong className="metricValue">{completedCount}</strong>
          <span className="metricDetail">In this filtered view</span>
        </div>
      </section>

      <div className="card">
        <h2 className="cardTitle">
          Deliveries <span className="muted">({meta.total} total, {totalActive} active)</span>
        </h2>

        {loading ? (
          <p className="empty">Loading deliveries…</p>
        ) : deliveries.length === 0 ? (
          <p className="empty">No deliveries found.</p>
        ) : (
          <div className="tableWrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Status</th>
                  <th>Item</th>
                  <th>Customer</th>
                  <th>Driver</th>
                  <th>Placed</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.code}</strong>
                    </td>
                    <td>
                      <span className={`badge ${d.problemFlag ? "badgeWarn" : "badgeOn"}`}>
                        {statusLabel(d.status)}
                        {d.problemFlag ? " (locked)" : ""}
                      </span>
                    </td>
                    <td className="small">{d.itemDescription}</td>
                    <td className="small">
                      {d.customer ? (
                        <>
                          {d.customer.name ?? "Unknown"}
                          <br />
                          <span className="muted">{d.customer.phone}</span>
                        </>
                      ) : "—"}
                    </td>
                    <td className="small">
                      {d.assignedDriver ? (
                        <>
                          {d.assignedDriver.name}
                          <br />
                          <span className="muted">{d.assignedDriver.vehiclePlate}</span>
                        </>
                      ) : "—"}
                    </td>
                    <td className="small muted">
                      {new Date(d.placedAt).toLocaleDateString()}
                    </td>
                    <td>
                      <button
                        className="btn btnQuiet btnSmall"
                        type="button"
                        onClick={() => { setSelectedId(d.id); setPage(1); }}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {meta.total > 20 && (
          <div className="row" style={{ marginTop: 12 }}>
            <button
              className="btn btnQuiet btnSmall"
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="muted small">
              Page {page} of {Math.ceil(meta.total / 20)}
            </span>
            <button
              className="btn btnQuiet btnSmall"
              type="button"
              disabled={page * 20 >= meta.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>

      {selectedId && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="cardTitle" style={{ marginBottom: 0 }}>
              Delivery {detail?.code ?? "…"}
            </h2>
            <button
              className="btn btnQuiet btnSmall"
              type="button"
              onClick={() => { setSelectedId(null); setDetail(null); setError(null); }}
            >
              Close
            </button>
          </div>

          {detailLoading ? (
            <p className="empty">Loading detail…</p>
          ) : detail ? (
            <>
              <div className="row">
                <div style={{ flex: 1 }}>
                  <span className={`badge ${detail.problemFlag ? "badgeWarn" : "badgeOn"}`}>
                    {statusLabel(detail.status)}
                    {detail.problemFlag ? " (locked)" : ""}
                  </span>
                  <span className="muted small" style={{ marginLeft: 8 }}>
                    {detail.status === "DELIVERED" ? "Awaiting customer confirmation" : ""}
                  </span>
                </div>
                <div className="small muted">
                  {detail.finalPrice ? ` ${(detail.finalPrice / 100).toFixed(2)} ETB` : ""}
                </div>
              </div>

              <div className="stack" style={{ marginTop: 12 }}>
                <div className="field">
                  <span className="label">Item</span>
                  <p className="small">{detail.itemDescription}</p>
                  {detail.notes ? <p className="small muted">Note: {detail.notes}</p> : null}
                </div>

                <div className="field">
                  <span className="label">Pickup</span>
                  <p className="small">{detail.pickup.address}</p>
                  <p className="small muted">
                    {detail.pickup.contactName} · {detail.pickup.contactPhone}
                  </p>
                </div>

                <div className="field">
                  <span className="label">Drop-off</span>
                  <p className="small">{detail.dropoff.address}</p>
                  <p className="small muted">
                    {detail.dropoff.contactName} · {detail.dropoff.contactPhone}
                  </p>
                </div>

                <div className="field">
                  <span className="label">Customer</span>
                  <p className="small">
                    {detail.customer?.name ?? "Unknown"} · {detail.customer?.phone}
                  </p>
                </div>

                <div className="field">
                  <span className="label">Assigned driver</span>
                  <p className="small">
                    {detail.assignedDriver
                      ? `${detail.assignedDriver.name} · ${detail.assignedDriver.vehiclePlate} · ${detail.assignedDriver.phone}`
                      : "Not assigned"}
                  </p>
                </div>

                <div className="field">
                  <span className="label">Timeline</span>
                  {detail.events.length === 0 ? (
                    <p className="small muted">No events yet.</p>
                  ) : (
                    <div className="stack">
                      {detail.events.map((e) => (
                        <div key={e.id} className="row" style={{ justifyContent: "space-between" }}>
                          <span className="small">{e.type.replace(/_/g, " ")}</span>
                          <span className="small muted">
                            {new Date(e.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="row" style={{ marginTop: 16, gap: 8 }}>
                {detail.status === "CONFIRMED" && !detail.assignedDriver && (
                  <form onSubmit={handleAssign} style={{ flex: 1 }}>
                    <label className="field" style={{ marginBottom: 8 }}>
                      <span className="label">Assign driver ID</span>
                      <input
                        className="input"
                        value={assigningDriverId}
                        onChange={(e) => setAssigningDriverId(e.target.value)}
                        placeholder="Driver user ID"
                        required
                        style={{ marginBottom: 8 }}
                      />
                    </label>
                    <button
                      className="btn btnPrimary btnSmall"
                      type="submit"
                      disabled={assigning || !assigningDriverId}
                    >
                      {assigning ? "Assigning…" : "Assign driver"}
                    </button>
                  </form>
                )}

                {detail.status === "CONFIRMED" && detail.assignedDriver && (
                  <form onSubmit={handleReassign} style={{ flex: 1 }}>
                    <label className="field" style={{ marginBottom: 8 }}>
                      <span className="label">Reassign reason</span>
                      <input
                        className="input"
                        value={reassignReason}
                        onChange={(e) => setReassignReason(e.target.value)}
                        placeholder="Driver unavailable"
                        required
                        style={{ marginBottom: 8 }}
                      />
                    </label>
                    <button
                      className="btn btnQuiet btnSmall"
                      type="submit"
                      disabled={!reassignReason.trim()}
                    >
                      Reassign
                    </button>
                  </form>
                )}

                {!["COMPLETED", "CANCELLED", "FAILED"].includes(detail.status) &&
                  (detail.status === "CONFIRMED" ? (
                    <form onSubmit={handleCancel} style={{ flex: 1 }}>
                      <label className="field" style={{ marginBottom: 8 }}>
                        <span className="label">Cancel reason</span>
                        <input
                          className="input"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="No longer needed"
                          required
                          style={{ marginBottom: 8 }}
                        />
                      </label>
                      <button
                        className="btn btnDanger btnSmall"
                        type="submit"
                        disabled={assigning || !cancelReason.trim()}
                      >
                        {assigning ? "Cancelling…" : "Cancel"}
                      </button>
                    </form>
                  ) : detail.status === "DELIVERED" ? (
                    <form onSubmit={handleComplete} style={{ flex: 1 }}>
                      <button
                        className="btn btnPrimary btnSmall"
                        type="submit"
                        disabled={assigning}
                      >
                        {assigning ? "Completing…" : "Confirm completed"}
                      </button>
                    </form>
                  ) : null)}
              </div>
            </>
          ) : null}
        </div>
      )}
    </>
  );
}
