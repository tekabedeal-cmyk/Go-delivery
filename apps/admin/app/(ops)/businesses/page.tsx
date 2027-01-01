"use client";

import { useEffect, useState } from "react";
import { listBusinessMenu, listBusinesses, updateBusinessMenuItem, type BusinessMenuItemView, type BusinessView } from "@/lib/api";

/** One restaurant's customer-facing menu is managed from delivery operations. */
export default function MenuControlPage() {
  const [kitchen, setKitchen] = useState<BusinessView | null>(null);
  const [menu, setMenu] = useState<BusinessMenuItemView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load(): Promise<void> {
    setLoading(true); setError("");
    try {
      const kitchens = await listBusinesses();
      const goFoodie = kitchens.find((row) => row.slug === "go-foodie") ?? kitchens[0] ?? null;
      if (!goFoodie) { setError("The Go Foodie restaurant has not been configured yet."); return; }
      setKitchen(goFoodie); setMenu(await listBusinessMenu(goFoodie.id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load the Go Foodie menu."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function setAvailability(item: BusinessMenuItemView): Promise<void> {
    if (!kitchen) return;
    try { await updateBusinessMenuItem(kitchen.id, item.id, { isAvailable: !item.isAvailable }); setMenu((rows) => rows.map((row) => row.id === item.id ? { ...row, isAvailable: !row.isAvailable } : row)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update availability."); }
  }
  async function setPrice(item: BusinessMenuItemView): Promise<void> {
    if (!kitchen) return;
    const etb = window.prompt(`New price for ${item.name} (ETB)`, String(item.price / 100));
    if (etb === null) return;
    const price = Math.round(Number(etb) * 100);
    if (!Number.isInteger(price) || price <= 0) { setError("Enter a valid positive ETB price."); return; }
    try { await updateBusinessMenuItem(kitchen.id, item.id, { price }); setMenu((rows) => rows.map((row) => row.id === item.id ? { ...row, price } : row)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update the price."); }
  }

  return <div className="page"><header className="pageHeader"><div><h1>Menu control</h1><p className="muted">One Go Foodie menu. Price and availability reach customer checkout immediately.</p></div><button className="btn btnQuiet" onClick={() => void load()}>Refresh</button></header>{error ? <div className="callout calloutError">{error}</div> : null}<section className="configCard"><div className="pageHeader"><div><h2>{kitchen?.name ?? "Go Foodie Café & Restaurant"}</h2><p className="muted">{kitchen ? `${kitchen.address} · ${kitchen.orders} recorded orders` : "Loading restaurant details…"}</p></div><span className="badge badgeOk">Direct ordering</span></div>{loading ? <p className="muted">Loading menu…</p> : <div className="tableWrap"><table><thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Availability</th><th /></tr></thead><tbody>{menu.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.category}</td><td>{(item.price / 100).toFixed(2)} ETB</td><td><span className={`badge ${item.isAvailable ? "badgeOk" : "badgeDanger"}`}>{item.isAvailable ? "Available" : "Hidden"}</span></td><td><button className="btn btnQuiet btnSmall" onClick={() => void setPrice(item)}>Edit price</button> <button className="btn btnQuiet btnSmall" onClick={() => void setAvailability(item)}>{item.isAvailable ? "Hide" : "Restore"}</button></td></tr>)}</tbody></table></div>}</section></div>;
}
