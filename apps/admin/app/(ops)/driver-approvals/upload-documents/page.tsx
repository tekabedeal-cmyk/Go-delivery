"use client";

import { useState } from "react";
import { API_PREFIX } from "@/lib/api";
import { useRouter, useSearchParams } from "next/navigation";

import { listDriverApprovals } from "@/lib/api";
import type { DriverApprovalView } from "@/lib/api";

function kindLabel(kind: string) {
  return kind === "id_card" ? "ID card" :
    kind === "drivers_license" ? "Driver's license" :
    kind === "vehicle_registration" ? "Vehicle registration" : kind;
}

export default function UploadDocumentsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const driverId = searchParams.get("driverId") ?? "";

  const [rows, setRows] = useState<DriverApprovalView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function load() {
    setLoading(true);
    setError(null);
    listDriverApprovals().then((res) => {
      setRows(res.data);
      setLoading(false);
    }).catch((e) => {
      setError(String(e));
      setLoading(false);
    });
  }

  function docsStatus(row: DriverApprovalView) {
    return row.docsStatus;
  }

  function readyCount(row: DriverApprovalView) {
    return row.docsStatus === "READY" ? 3 : 0;
  }

  async function handleUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    row: DriverApprovalView,
    kind: "id_card" | "drivers_license" | "vehicle_registration",
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type)) {
      alert("Please upload a JPEG, PNG, WebP, or PDF document.");
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      alert("File is too large (max 5 MB).");
      e.target.value = "";
      return;
    }
    const form = new FormData();
    form.append("document", file);
    form.append("kind", kind);

    const res = await fetch(`${API_PREFIX}/media/documents`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${row.id}`,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: form,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      alert(`Upload failed: ${body.error?.message ?? res.statusText}`);
      return;
    }
    load();
  }

  const filtered = rows.filter((r) => r.id === driverId);

  return (
    <div className="page">
      <header className="pageHeader">
        <div>
          <h1>Driver documents</h1>
          <p className="muted">Review and upload each driver's ID card, driver's license, and vehicle registration.</p>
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

      {!loading && !error && filtered.length === 0 && (
        <div className="callout">
          <p>No driver application found.</p>
        </div>
      )}

      <ul className="docList">
        {filtered.map((row) => {
          const needed = 3 - readyCount(row);
          return (
            <li key={row.id} className="docCard">
              <div className="docCardHead">
                <div>
                  <h3>{row.name ?? "Driver"}</h3>
                  <p className="muted">{row.phone} · {row.vehicleType} · {row.city}</p>
                </div>
                <div className="docCardMeta">
                  <span className={`badge ${row.docsStatus === "READY" ? "badgeOk" : "badgeMuted"}`}>
                    {row.docsStatus === "READY" ? "Documents ready" : row.docsStatus === "PENDING" ? "Awaiting documents" : row.docsStatus}
                  </span>
                  {needed > 0 && (
                    <span className="docCount">{needed} of 3 documents needed</span>
                  )}
                </div>
              </div>

              <ul className="docKinds">
                {(["id_card", "drivers_license", "vehicle_registration"] as const).map((kind) => {
                  const have = row.docsStatus === "READY";
                  return (
                    <li key={kind} className={`docKind ${have ? "docKindReady" : "docKindMissing"}`}>
                      <span className="docKindLabel">{kindLabel(kind)}</span>
                      <span className="docKindStatus">
                        {have ? "Uploaded" : "Not uploaded"}
                      </span>
                      {!have && (
                        <label className="uploadChip">
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            onChange={(e) => handleUpload(e, row, kind)}
                          />
                          <span>Upload</span>
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>

              <div className="docCardFoot">
                <button
                  className="btn btnGhost btnSmall"
                  type="button"
                  onClick={() => router.push(`/driver-approvals?driverId=${row.id}`)}
                >
                  Back to approval
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
