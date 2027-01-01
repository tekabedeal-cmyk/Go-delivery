"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { track } from "@/lib/analytics";
import {
  ApiError,
  createZone,
  listZones,
  Polygon,
  setZoneActive,
  updateZone,
  ZoneView,
} from "@/lib/api";

/**
 * Zones manager (MVP-SPEC §13.5, §18.9, §9.1.11): zones are DB-driven
 * configuration, never hard-coded. MVP has no delete — deactivate only, so
 * historical delivery references survive. Deactivating a zone with in-flight
 * deliveries is Sensitive (§9.2): the row expands into a typed-reason
 * confirmation instead of acting immediately.
 *
 * The polygon is edited as GeoJSON Polygon coordinates (the same array the
 * API validates in PostGIS); map drawing lands with the §16 maps integration.
 */

const TEMPLATE: Polygon = [
  [
    [38.7, 9.0],
    [38.75, 9.0],
    [38.75, 9.05],
    [38.7, 9.05],
    [38.7, 9.0],
  ],
];

function parsePolygon(text: string): Polygon {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Polygon must be valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("Polygon must be an array of rings");
  return parsed as Polygon;
}

export default function ZonesScreen() {
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [polygonText, setPolygonText] = useState(() => JSON.stringify(TEMPLATE, null, 2));
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setZones(await listZones());
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to load zones");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm(): void {
    setEditingId(null);
    setName("");
    setPolygonText(JSON.stringify(TEMPLATE, null, 2));
    setShowForm(false);
  }

  function startEdit(zone: ZoneView): void {
    setEditingId(zone.id);
    setName(zone.name);
    setPolygonText(JSON.stringify(zone.polygon, null, 2));
    setShowForm(true);
    setConfirmingId(null);
  }

  async function submitZone(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const polygon = parsePolygon(polygonText);
      const payload = { name: name.trim(), polygon };
      if (editingId) {
        const updated = await updateZone(editingId, payload);
        setZones((current) => current.map((z) => (z.id === updated.id ? updated : z)));
        setNotice(`Zone "${updated.name}" updated and audited (§9.2).`);
        track("zone_updated", { zone_id: updated.id });
      } else {
        const created = await createZone(payload);
        setZones((current) => [...current, created]);
        setNotice(`Zone "${created.name}" created and audited (§9.2).`);
        track("zone_created", { zone_id: created.id });
      }
      resetForm();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}${err.details?.length ? ` — ${err.details.join("; ")}` : ""}`
          : err instanceof Error
            ? err.message
            : "Failed to save zone",
      );
    } finally {
      setBusy(false);
    }
  }

  async function applyStatus(zone: ZoneView, active: boolean, typedReason?: string): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const needsReason = !active && zone.activeDeliveries > 0;
      const updated = await setZoneActive(zone.id, active, {
        ...(needsReason ? { confirm: true, reason: typedReason ?? "" } : {}),
      });
      setZones((current) => current.map((z) => (z.id === updated.id ? updated : z)));
      setNotice(
        active
          ? `Zone "${zone.name}" is active again — quotes and new orders resume (§13.4).`
          : `Zone "${zone.name}" deactivated; in-flight deliveries are unaffected (§13.4).`,
      );
      track(active ? "zone_activated" : "zone_deactivated", {
        zone_id: zone.id,
        in_flight_deliveries: zone.activeDeliveries,
      });
      setConfirmingId(null);
      setReason("");
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to change status");
    } finally {
      setBusy(false);
    }
  }

  const totalActive = useMemo(() => zones.filter((z) => z.isActive).length, [zones]);

  return (
    <>
      <div className="pageHead">
        <div>
          <h1>Service zones</h1>
          <p>
            Where Go Foodie operates (§13). Zones are stored in PostGIS: overlaps between active
            zones and invalid rings are rejected by the database (§13.3). Deactivate instead of
            deleting so historical deliveries keep their reference (§9.1.11).
          </p>
        </div>
        <button
          className="btn btnPrimary"
          type="button"
          onClick={() => {
            resetForm();
            setShowForm((v) => !v);
          }}
        >
          {showForm && !editingId ? "Cancel" : "New zone"}
        </button>
      </div>

      {error ? <div className="error">{error}</div> : null}
      {notice ? <div className="notice">{notice}</div> : null}

      {showForm ? (
        <form className="card" onSubmit={(e) => void submitZone(e)}>
          <h2 className="cardTitle">{editingId ? "Edit zone" : "Create zone"}</h2>
          <div className="stack">
            <div className="formGrid">
              <label className="field">
                <span className="label">Name</span>
                <input
                  className="input"
                  required
                  minLength={2}
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Bole corridor"
                />
              </label>
            </div>

            <label className="field">
              <span className="label">Polygon — GeoJSON coordinates [lng, lat]</span>
              <textarea
                className="textarea"
                required
                value={polygonText}
                onChange={(e) => setPolygonText(e.target.value)}
                spellCheck={false}
              />
              <span className="hint">
                Single outer ring, closed (first point repeated last). Validity and overlap are
                checked server-side by PostGIS before anything is written.
              </span>
            </label>

            <div className="row">
              <button className="btn btnPrimary" type="submit" disabled={busy}>
                {busy ? "Saving…" : editingId ? "Save changes" : "Create zone"}
              </button>
              <button className="btn btnQuiet" type="button" onClick={resetForm}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      ) : null}

      <div className="card">
        <h2 className="cardTitle">
          Zones <span className="muted">({zones.length} total, {totalActive} active)</span>
        </h2>

        {loading ? (
          <p className="empty">Loading zones…</p>
        ) : zones.length === 0 ? (
          <p className="empty">No zones yet — create the first one to define where Go Foodie operates.</p>
        ) : (
          <div className="tableWrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>In-flight</th>
                  <th>Vertices</th>
                  <th>Settings</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {zones.map((zone) => (
                  <tr key={zone.id}>
                    <td>
                      <strong>{zone.name}</strong>
                      <div className="mono muted small">{zone.id}</div>
                    </td>
                    <td>
                      <span className={`badge ${zone.isActive ? "badgeOn" : "badgeOff"}`}>
                        {zone.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      {zone.activeDeliveries > 0 ? (
                        <span className="badge badgeWarn">{zone.activeDeliveries} in flight</span>
                      ) : (
                        <span className="muted">0</span>
                      )}
                    </td>
                    <td>{zone.polygon[0]?.length ?? 0}</td>
                    <td className="mono small">
                      {Object.keys(zone.settings).length ? JSON.stringify(zone.settings) : "—"}
                    </td>
                    <td>
                      <div className="row">
                        <button
                          className="btn btnQuiet btnSmall"
                          type="button"
                          onClick={() => startEdit(zone)}
                        >
                          Edit
                        </button>
                        {zone.isActive ? (
                          <button
                            className="btn btnDanger btnSmall"
                            type="button"
                            onClick={() => {
                              setConfirmingId(zone.id);
                              setReason("");
                            }}
                          >
                            Deactivate
                          </button>
                        ) : (
                          <button
                            className="btn btnQuiet btnSmall"
                            type="button"
                            onClick={() => void applyStatus(zone, true)}
                            disabled={busy}
                          >
                            Activate
                          </button>
                        )}
                      </div>

                      {confirmingId === zone.id ? (
                        <div className="confirmPanel">
                          <strong className="small">
                            Deactivate “{zone.name}”?
                            {zone.activeDeliveries > 0
                              ? ` ${zone.activeDeliveries} in-flight deliver${
                                  zone.activeDeliveries === 1 ? "y uses" : "ies use"
                                } it — confirmation and a typed reason are required (§9.2).`
                              : " New quotes and orders in this zone stop (§13.4)."}
                          </strong>
                          {zone.activeDeliveries > 0 ? (
                            <label className="field">
                              <span className="label">Reason (required)</span>
                              <input
                                className="input"
                                value={reason}
                                minLength={3}
                                maxLength={500}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="Planned maintenance closure"
                              />
                            </label>
                          ) : null}
                          <div className="row">
                            <button
                              className="btn btnDanger btnSmall"
                              type="button"
                              disabled={
                                busy ||
                                (zone.activeDeliveries > 0 && reason.trim().length < 3)
                              }
                              onClick={() => void applyStatus(zone, false, reason.trim())}
                            >
                              {busy ? "Working…" : "Confirm deactivate"}
                            </button>
                            <button
                              className="btn btnQuiet btnSmall"
                              type="button"
                              onClick={() => setConfirmingId(null)}
                            >
                              Keep active
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
