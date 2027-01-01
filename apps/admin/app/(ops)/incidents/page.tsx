"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

import { track } from "@/lib/analytics";
import {
  ApiError,
  IncidentOutcome,
  IncidentStatusFilter,
  IncidentView,
  listIncidents,
  resolveIncident,
} from "@/lib/api";

/**
 * Incident triage queue (MVP-SPEC §9.1.15, §18.10).
 *
 * The open queue is oldest-first — the ones to act on. Resolving releases
 * the §8.2 job lock: `resume` keeps the underlying status, `cancel`/`fail`
 * close the delivery through their own §10.2 rows. A note is always required
 * (§18.10) and the action is audited; the customer meanwhile just sees the
 * calm "Support is handling this delivery" banner (B12).
 */

const OUTCOMES: { value: IncidentOutcome; label: string; detail: string }[] = [
  { value: "resume", label: "Resume", detail: "Issue handled — delivery continues from where it stopped" },
  { value: "cancel", label: "Cancel delivery", detail: "Stops the delivery pre-pickup and releases everyone" },
  { value: "fail", label: "Mark failed", detail: "Delivery cannot be completed — close it as failed" },
];

export default function IncidentsScreen() {
  const [status, setStatus] = useState<IncidentStatusFilter>("OPEN");
  const [rows, setRows] = useState<IncidentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<IncidentOutcome>("resume");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (filter: IncidentStatusFilter) => {
    setError(null);
    setLoading(true);
    try {
      setRows(await listIncidents(filter));
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to load incidents");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(status);
  }, [status, load]);

  async function submitResolve(event: FormEvent, id: string): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resolveIncident(id, outcome, note.trim());
      track("incident_resolved", { outcome });
      setNotice(`Incident resolved with outcome “${outcome}” — the job lock is released (§8.2).`);
      setResolvingId(null);
      setNote("");
      await load(status);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}${err.details?.length ? ` — ${err.details.join("; ")}` : ""}`
          : "Failed to resolve incident",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="pageHead">
        <div>
          <h1>Incident queue</h1>
          <p>
            Deliveries locked by a reported problem (§8.2), oldest first (§9.1.15). Resolving with a
            note is what frees the driver and the customer — resume, cancel or fail (§18.10).
          </p>
        </div>
        <div className="row">
          {(["OPEN", "RESOLVED"] as IncidentStatusFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              className={`btn btnSmall ${status === value ? "btnPrimary" : "btnQuiet"}`}
              onClick={() => setStatus(value)}
            >
              {value === "OPEN" ? "Open" : "Resolved"}
            </button>
          ))}
          <button className="btn btnQuiet btnSmall" type="button" onClick={() => void load(status)}>
            Refresh
          </button>
        </div>
      </div>

      {error ? <div className="error">{error}</div> : null}
      {notice ? <div className="notice">{notice}</div> : null}

      <div className="card">
        <h2 className="cardTitle">
          {status === "OPEN" ? "Open incidents" : "Resolved incidents"}{" "}
          <span className="muted">({rows.length})</span>
        </h2>

        {loading ? (
          <p className="empty">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="empty">
            {status === "OPEN"
              ? "Nothing open — every reported problem has been handled."
              : "No resolved incidents yet."}
          </p>
        ) : (
          <div className="stack">
            {rows.map((incident) => (
              <div key={incident.id} className="card" style={{ padding: 16 }}>
                <div className="row" style={{ alignItems: "flex-start" }}>
                  <div style={{ flex: 1, minWidth: 260 }}>
                    <div className="row">
                      <span className={`badge ${incident.status === "OPEN" ? "badgeWarn" : "badgeOn"}`}>
                        {incident.status}
                      </span>
                      <strong>{incident.type}</strong>
                      <span className="muted small">{new Date(incident.createdAt).toLocaleString()}</span>
                    </div>
                    <p style={{ margin: "8px 0" }}>{incident.issue}</p>
                    <div className="small muted">
                      {incident.delivery ? (
                        <>
                          Delivery <span className="mono">{incident.delivery.code}</span> —{" "}
                          {incident.delivery.status}
                          {incident.delivery.problemFlag ? " (locked)" : ""}
                          {" · "}
                        </>
                      ) : null}
                      {incident.openedBy ? (
                        <>
                          reported by <span className="mono">{incident.openedBy.phone}</span> (
                          {incident.openedBy.role})
                        </>
                      ) : null}
                    </div>
                    {incident.photoUrl ? (
                      <div className="small" style={{ marginTop: 6 }}>
                        <a href={incident.photoUrl} target="_blank" rel="noreferrer">
                          Proof photo
                        </a>
                      </div>
                    ) : null}
                    {incident.status === "RESOLVED" ? (
                      <div className="small" style={{ marginTop: 8 }}>
                        <span className="badge badgeOn">{incident.outcome}</span>{" "}
                        <span className="muted">
                          {incident.resolutionNote}
                          {incident.resolvedAt ? ` — ${new Date(incident.resolvedAt).toLocaleString()}` : ""}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {incident.status === "OPEN" && incident.delivery ? (
                    <div style={{ minWidth: 280 }}>
                      {resolvingId === incident.id ? (
                        <form className="confirmPanel" onSubmit={(e) => void submitResolve(e, incident.id)}>
                          <label className="field">
                            <span className="label">Outcome</span>
                            <select
                              className="select"
                              value={outcome}
                              onChange={(e) => setOutcome(e.target.value as IncidentOutcome)}
                            >
                              {OUTCOMES.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label} — {option.detail}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="field">
                            <span className="label">Note (required)</span>
                            <textarea
                              className="textarea"
                              style={{ minHeight: 76 }}
                              required
                              minLength={3}
                              maxLength={1000}
                              value={note}
                              onChange={(e) => setNote(e.target.value)}
                              placeholder="What was wrong and how it was handled"
                            />
                          </label>
                          <div className="row">
                            <button className="btn btnPrimary btnSmall" type="submit" disabled={busy || note.trim().length < 3}>
                              {busy ? "Resolving…" : "Resolve incident"}
                            </button>
                            <button
                              className="btn btnQuiet btnSmall"
                              type="button"
                              onClick={() => setResolvingId(null)}
                            >
                              Back
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          className="btn btnPrimary btnSmall"
                          type="button"
                          onClick={() => {
                            setResolvingId(incident.id);
                            setOutcome("resume");
                            setNote("");
                          }}
                        >
                          Resolve…
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
