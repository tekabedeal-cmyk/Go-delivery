"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

import { track } from "@/lib/analytics";
import {
  ApiError,
  CategoryView,
  createPricingRule,
  listCategories,
  listPricingRules,
  listZones,
  PricingRuleView,
  setPricingRuleActive,
  ZoneView,
} from "@/lib/api";

/**
 * Pricing configuration (MVP-SPEC §12, §18.9, §9.1.12).
 *
 * A price change never edits an amount in place: it creates a new
 * effective-dated version (A4 — the full version history stays visible),
 * because every delivery froze the rule version it was priced with (§12.2
 * `quotedRuleVersion`). Retiring a rule is deactivating a version.
 * Amounts are integer cents, exactly as the engine stores them.
 */

function etb(cents: number): string {
  return `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} ETB`;
}

export default function PricingScreen() {
  const [rules, setRules] = useState<PricingRuleView[]>([]);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [categories, setCategories] = useState<CategoryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [baseFee, setBaseFee] = useState("150.00");
  const [perKmFee, setPerKmFee] = useState("20.00");
  const [minFee, setMinFee] = useState("180.00");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [ruleRows, zoneRows, categoryRows] = await Promise.all([
        listPricingRules(),
        listZones(),
        listCategories(),
      ]);
      setRules(ruleRows);
      setZones(zoneRows);
      setCategories(categoryRows);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to load pricing");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitRule(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createPricingRule({
        baseFee: Math.round(Number(baseFee) * 100),
        perKmFee: Math.round(Number(perKmFee) * 100),
        minFee: Math.round(Number(minFee) * 100),
        effectiveFrom: new Date(effectiveFrom).toISOString(),
        ...(zoneId ? { zoneId } : {}),
        ...(categoryId ? { categoryId } : {}),
      });
      setRules((current) => [created, ...current]);
      setNotice(
        `Rule version created (${created.effectiveFrom}) — quotes from then on use it (§12.2).`,
      );
      track("pricing_rule_created", {
        rule_id: created.id,
        scoped_to_zone: Boolean(created.zone),
        scoped_to_category: Boolean(created.category),
      });
      setShowForm(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}${err.details?.length ? ` — ${err.details.join("; ")}` : ""}`
          : "Failed to create rule",
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggle(rule: PricingRuleView): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await setPricingRuleActive(rule.id, !rule.isActive);
      setRules((current) => current.map((r) => (r.id === updated.id ? updated : r)));
      setNotice(
        updated.isActive
          ? "Version reactivated — it competes for quotes again by specificity and date (§12.2)."
          : "Version retired — deliveries already priced with it keep their frozen quote (§12.2).",
      );
      track(updated.isActive ? "pricing_rule_reactivated" : "pricing_rule_retired", {
        rule_id: updated.id,
      });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Failed to update rule");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="pageHead">
        <div>
          <h1>Pricing rules</h1>
          <p>
            Effective-dated versions scoped by zone and category (§12). The most specific, newest
            active version wins; amounts are stored in cents. Nothing is ever rewritten — a new
            version supersedes the old one, and old versions stay listed for audit (A4).
          </p>
        </div>
        <button
          className="btn btnPrimary"
          type="button"
          onClick={() => {
            setEffectiveFrom(new Date(Date.now() + 60_000 - (Date.now() % 60_000)).toISOString().slice(0, 16));
            setShowForm((v) => !v);
          }}
        >
          {showForm ? "Cancel" : "New rule version"}
        </button>
      </div>

      {error ? <div className="error">{error}</div> : null}
      {notice ? <div className="notice">{notice}</div> : null}

      {showForm ? (
        <form className="card" onSubmit={(e) => void submitRule(e)}>
          <h2 className="cardTitle">Create rule version</h2>
          <div className="stack">
            <div className="formGrid">
              <label className="field">
                <span className="label">Base fee (ETB)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  required
                  value={baseFee}
                  onChange={(e) => setBaseFee(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Per km (ETB)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  required
                  value={perKmFee}
                  onChange={(e) => setPerKmFee(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Minimum fee (ETB)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  required
                  value={minFee}
                  onChange={(e) => setMinFee(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Effective from</span>
                <input
                  className="input"
                  type="datetime-local"
                  required
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Zone</span>
                <select className="select" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  <option value="">Global (all zones)</option>
                  {zones.map((zone) => (
                    <option key={zone.id} value={zone.id}>
                      {zone.name}
                      {zone.isActive ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">Category</span>
                <select
                  className="select"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="">Any category</option>
                  {categories
                    .filter((c) => c.isActive)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name} ({category.code})
                      </option>
                    ))}
                </select>
              </label>
            </div>

            <div className="row">
              <button className="btn btnPrimary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Create version"}
              </button>
              <button className="btn btnQuiet" type="button" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </div>
        </form>
      ) : null}

      <div className="card">
        <h2 className="cardTitle">Version history</h2>
        {loading ? (
          <p className="empty">Loading rules…</p>
        ) : rules.length === 0 ? (
          <p className="empty">No rules configured — quotes cannot price until one exists.</p>
        ) : (
          <div className="tableWrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Effective from</th>
                  <th>Scope</th>
                  <th>Base</th>
                  <th>Per km</th>
                  <th>Minimum</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="mono">{new Date(rule.effectiveFrom).toLocaleString()}</td>
                    <td className="small">
                      {rule.zone ? rule.zone.name : <span className="muted">Global</span>}
                      <br />
                      <span className="muted">
                        {rule.category ? rule.category.name : "Any category"}
                      </span>
                    </td>
                    <td>{etb(rule.baseFee)}</td>
                    <td>{etb(rule.perKmFee)}</td>
                    <td>{etb(rule.minFee)}</td>
                    <td>
                      <span className={`badge ${rule.isActive ? "badgeOn" : "badgeOff"}`}>
                        {rule.isActive ? "Active" : "Retired"}
                      </span>
                    </td>
                    <td>
                      <button
                        className={`btn btnSmall ${rule.isActive ? "btnDanger" : "btnQuiet"}`}
                        type="button"
                        disabled={busy}
                        onClick={() => void toggle(rule)}
                      >
                        {rule.isActive ? "Retire" : "Reactivate"}
                      </button>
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
