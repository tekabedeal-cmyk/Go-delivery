"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { listDriverApprovals, approveDriver } from "@/lib/api";
import type { DriverApprovalView } from "@/lib/api";

function statusBadge(status: string, approved: boolean) {
  if (approved) return <span className="badge badgeOk">Approved</span>;
  if (status === "PENDING") return <span className="badge badgePending">Pending</span>;
  if (status === "REJECTED") return <span className="badge badgeDanger">Rejected</span>;
  if (status === "SUSPENDED") return <span className="badge badgeWarning">Suspended</span>;
  return <span className="badge">{status}</span>;
}

function roleLabel(status: string) {
  if (status === "APPROVED") return "Approved driver";
  if (status === "REJECTED") return "Rejected driver";
  if (status === "SUSPENDED") return "Suspended driver";
  return "Pending driver";
}

export default function DriverApprovalsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialId = searchParams.get("driverId") ?? "";

  const [rows, setRows] = useState<DriverApprovalView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!initialId) return rows;
    return rows.filter((r) => r.id === initialId);
  }, [rows, initialId]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await listDriverApprovals();
      setRows(res.data);
    } catch (e) {
      setError(String(e));
    }
    setLoading(false);
  }

  async function handleAction(row: DriverApprovalView, status: "APPROVED" | "REJECTED" | "SUSPENDED") {
    setTogglingId(row.id);
    try {
      await approveDriver(row.id, status);
      setRows((prev) => prev.map((r) =>
        r.id === row.id ? { ...r, status } : r,
      ));
      setTogglingId(null);
      if (initialId) router.refresh();
    } catch (e) {
      setError(`Failed to ${status.toLowerCase()} driver: ${e}`);
      setTogglingId(null);
    }
  }

  function openDocuments(driverId: string) {
    router.push(`/driver-approvals/upload-documents?driverId=${driverId}`);
  }

  return (
    <div className="page">
      <header className="pageHeader">
        <div>
          <h1>Driver approvals</h1>
          <p className="muted">Review driver applications and approve, reject, or suspend them.</p>
        </div>
        <button className="btn btnQuiet" type="button" onClick={load}>
          Refresh
        </button>
      </header>

      {loading && (
        <div className="centered">
          <p className="muted">Loading approvals…</p>
        </div>
      )}

      {error && (
        <div className="callout calloutError">
          <p>{error}</p>
        </div>
      )}

      {!loading && !error && rows.length === 0 && (
        <div className="callout">
          <p>No driver applications yet.</p>
        </div>
      )}

      <ul className="driverList">
        {(initialId ? filtered : rows).map((row) => {
          const approved = row.status === "APPROVED";
          return (
            <li key={row.id} className="driverCard">
              <div className="driverCardHead">
                <div>
                  <h3>{row.name ?? "Driver"}</h3>
                  <p className="muted">{row.phone} · {row.city ?? ""}</p>
                </div>
                <div className="driverCardMeta">
                  {statusBadge(row.status, approved)}
                </div>
              </div>

              <dl className="driverDetails">
                <div>
                  <dt>Vehicle</dt>
                  <dd>{row.vehicleType} · {row.vehiclePlate}</dd>
                </div>
                <div>
                  <dt>Preferred zone</dt>
                  <dd>{row.preferredZoneId ?? "—"}</dd>
                </div>
                <div>
                  <dt>Documents</dt>
                  <dd>
                    {row.docsStatus === "READY"
                      ? "Ready"
                      : row.docsStatus === "PENDING"
                        ? "Awaiting upload"
                        : "Not submitted"}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{roleLabel(row.status)}</dd>
                </div>
              </dl>

              <div className="driverCardActions">
                {approved ? (
                  <>
                    <button
                      className="btn btnGhost btnSmall"
                      type="button"
                      onClick={() => openDocuments(row.id)}
                      disabled={togglingId === row.id}
                    >
                      {row.docsStatus === "READY" ? "View documents" : "Upload documents"}
                    </button>
                    <button
                      className="btn btnDanger btnSmall"
                      type="button"
                      onClick={() => handleAction(row, "SUSPENDED")}
                      disabled={togglingId === row.id}
                    >
                      Suspend
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn btnPrimary btnSmall"
                      type="button"
                      onClick={() => handleAction(row, "APPROVED")}
                      disabled={togglingId === row.id}
                    >
                      {togglingId === row.id ? "…" : "Approve"}
                    </button>
                    <button
                      className="btn btnQuiet btnSmall"
                      type="button"
                      onClick={() => handleAction(row, "REJECTED")}
                      disabled={togglingId === row.id}
                    >
                      {togglingId === row.id ? "…" : "Reject"}
                    </button>
                    <button
                      className="btn btnGhost btnSmall"
                      type="button"
                      onClick={() => openDocuments(row.id)}
                      disabled={togglingId === row.id}
                    >
                      Upload documents
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
