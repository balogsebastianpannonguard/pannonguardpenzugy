"use client";

import { useState } from "react";
import clsx from "clsx";
import { Download, Pencil, RotateCcw } from "lucide-react";
import { Badge, btnPrimary, fmtMoney } from "./ui";
import { buildTeljesites, financeSummary, jaratlapRows, monthName, type JaratlapRow, type VehicleRow, type Waybill, type WaybillPayload } from "@/lib/waybills";

const card = "rounded-[2rem] border border-white bg-white/70 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl";
const int = (v: number | null | undefined) => (v === null || v === undefined ? "" : Math.round(v).toLocaleString("hu-HU"));
const ft = (v: number) => (v ? fmtMoney(Math.round(v)) : "–");
const dur = (min: number | null) => (min === null ? "" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
const exportUrl = (type: string, month: string, rate: number, tests: boolean) => `/api/waybills/export?type=${type}&month=${month}&rate=${rate}${tests ? "&tests=1" : ""}`;

function SummaryBlock({ rows, rate }: { rows: JaratlapRow[]; rate: number }) {
  const s = financeSummary(rows, rate);
  const line = (label: string, value: number, strong = false) => (
    <div className={clsx("flex items-center justify-between gap-6 px-5 py-3", strong && "bg-blue-600 text-white")}>
      <span className={clsx("text-sm", strong ? "font-bold" : "text-slate-600")}>{label}</span>
      <span className={clsx("tabular-nums", strong ? "text-lg font-bold" : "font-semibold text-slate-900")}>{fmtMoney(value)}</span>
    </div>
  );
  return (
    <div className={clsx(card, "divide-y divide-slate-100 overflow-hidden")}>
      {line("Bankkártyás kifizetések értéke", s.card)}
      {line("Utalással kiegyenlített érték", s.transfer)}
      {line("Készpénzes viteldíj", s.cash)}
      {line(`EUR (${fmtMoney(s.eur, "EUR")} × ${rate} Ft)`, s.eurHuf)}
      {line("TELJES BEVÉTEL (bruttó)", s.total, true)}
    </div>
  );
}

/** A hónap Járatlapja – ugyanazok az oszlopok, mint a pénzügy Excel táblájában. Egy sorra kattintva javítható. */
export function JaratlapView({ data, month, rate, tests, onEdit }: { data: WaybillPayload; month: string; rate: number; tests: boolean; onEdit: (w: Waybill) => void }) {
  const rows = jaratlapRows(data, month, tests);
  const sum = (f: (r: JaratlapRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const th = "whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-3 text-left font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500";
  const td = "whitespace-nowrap px-3 py-2.5";
  const r = "text-right tabular-nums";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Járatlap – {month.slice(0, 4)}. {monthName(month)}</h2>
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{rows.length} út · egy sorra kattintva javítható</span>
        <a href={exportUrl("jaratlap", month, rate, tests)} className={clsx(btnPrimary, "ml-auto !py-2.5", !rows.length && "pointer-events-none opacity-50")}>
          <Download className="h-4 w-4" /> Excel letöltése
        </a>
      </div>

      {rows.length === 0 ? (
        <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Ebben a hónapban nincs menetlevél.</div>
      ) : (
        <div className={clsx(card, "overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {["", "Dátum", "Indulási hely", "Célállomás", "Bel/Kül", "Indulás", "Érkezés", "Kezdő km", "Záró km", "Megtett km", "Utas km", "EUR", "Készpénz br.", "Bankkártya br.", "Utalás br.", "Viteldíj nettó", "Viteldíj bruttó", "Ft/km", "Utas", "Vezetés", "Sofőr", "Rendszám", "Cég"].map((h, i) => (
                    <th key={i} className={clsx(th, i >= 7 && i <= 19 && "text-right")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.w._id} onClick={() => onEdit(x.w)} className="cursor-pointer border-t border-slate-100 transition hover:bg-blue-50/60">
                    <td className={clsx(td, "text-slate-300")}><Pencil className="h-3.5 w-3.5" /></td>
                    <td className={clsx(td, "font-medium text-slate-900")}>{x.date.replace(/-/g, ".")}.</td>
                    <td className={clsx(td, "max-w-[220px] truncate")} title={x.from}>{x.from || "–"}</td>
                    <td className={clsx(td, "max-w-[240px] truncate")} title={[x.stops, x.to].filter(Boolean).join(" → ")}>{x.to || "–"}{x.stops && <span className="ml-1 text-xs text-slate-400">(+megálló)</span>}</td>
                    <td className={td}>{x.scope === "foreign" ? <Badge tone="amber">Külföld</Badge> : <span className="text-slate-400">Belföld</span>}</td>
                    <td className={clsx(td, "tabular-nums")}>{x.startTime}</td>
                    <td className={clsx(td, "tabular-nums")}>{x.endTime}</td>
                    <td className={clsx(td, r)}>{int(x.startKm)}</td>
                    <td className={clsx(td, r)}>{int(x.endKm)}</td>
                    <td className={clsx(td, r, "font-semibold")}>{x.suspect ? <Badge tone="amber">Km elírás?</Badge> : int(x.km)}</td>
                    <td className={clsx(td, r)}>{int(x.paxKm)}</td>
                    <td className={clsx(td, r)}>{x.eurFee ? fmtMoney(x.eurFee, "€") : ""}</td>
                    <td className={clsx(td, r)}>{x.cashGross ? fmtMoney(x.cashGross) : ""}</td>
                    <td className={clsx(td, r)}>{x.cardGross ? fmtMoney(x.cardGross) : ""}</td>
                    <td className={clsx(td, r)}>{x.transferGross ? fmtMoney(x.transferGross) : ""}</td>
                    <td className={clsx(td, r)}>{ft(x.fareNet)}</td>
                    <td className={clsx(td, r, "font-semibold text-slate-900")}>{ft(x.fareGross)}{x.unbooked && <div className="text-[11px] font-normal text-amber-700">{fmtMoney(x.unbooked.amount, x.unbooked.currency)} – kézzel könyvelendő</div>}</td>
                    <td className={clsx(td, r)}>{x.ratePerKm === null ? "" : int(x.ratePerKm)}</td>
                    <td className={clsx(td, r)}>{x.passengers || ""}</td>
                    <td className={clsx(td, r)}>{dur(x.duration)}</td>
                    <td className={td}>{x.driver}</td>
                    <td className={clsx(td, "font-mono text-xs font-bold text-slate-700")}>{x.plate}</td>
                    <td className={td}>{x.company}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td className={td} colSpan={9}>ÖSSZESEN</td>
                  <td className={clsx(td, r)}>{int(sum((x) => x.km || 0))}</td>
                  <td className={clsx(td, r)}>{int(sum((x) => x.paxKm || 0))}</td>
                  <td className={clsx(td, r)}>{sum((x) => x.eurFee) ? fmtMoney(sum((x) => x.eurFee), "€") : ""}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.cashGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.cardGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.transferGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.fareNet))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.fareGross))}</td>
                  <td className={td} />
                  <td className={clsx(td, r)}>{sum((x) => x.passengers) || ""}</td>
                  <td className={td} colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <div className="mt-6 max-w-xl">
          <SummaryBlock rows={rows} rate={rate} />
        </div>
      )}
    </div>
  );
}

/** Kézzel felülírható cella a Teljesítés jármű-táblájában. Üresre törölve visszaáll a számolt értékre. */
function OverrideCell({ row, field, month, unit, onSaved }: { row: VehicleRow; field: "openKm" | "closeKm" | "liters" | "fuelCost"; month: string; unit?: string; onSaved: () => void }) {
  const value = row[field];
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const overridden = row.overridden[field];

  async function save(next: string) {
    setDraft(null);
    const current = value === null ? "" : String(value);
    if (next.trim() === current && overridden) return;
    if (next.trim() === current && !overridden) return;
    setBusy(true);
    await fetch("/api/waybills", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, plateKey: row.plateKey, field, value: next }) }).catch(() => undefined);
    setBusy(false);
    onSaved();
  }

  return (
    <div className="flex items-center justify-end gap-1">
      {overridden && (
        <button type="button" title="Vissza a számolt értékre" onClick={() => save("")} className="text-slate-300 hover:text-blue-600">
          <RotateCcw className="h-3 w-3" />
        </button>
      )}
      <input
        value={draft ?? (value === null ? "" : Math.round(value * 100) / 100)}
        placeholder="nincs adat"
        inputMode="decimal"
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => draft !== null && save(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={clsx(
          "w-28 rounded-lg border px-2 py-1.5 text-right text-sm tabular-nums outline-none transition placeholder:text-slate-300 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/10",
          overridden ? "border-[#FFD700] bg-[#FFD700]/15 font-semibold text-slate-900" : "border-transparent bg-transparent text-slate-700 hover:border-slate-200"
        )}
        title={overridden ? "Kézzel megadott érték" : "A menetlevelekből számolt érték – átírható"}
      />
      {unit && <span className="w-5 text-xs text-slate-400">{unit}</span>}
    </div>
  );
}

/** Havi Teljesítés: járművek km-állása és tankolása, sofőrök km-e, pénzügyi jelentés. */
export function TeljesitesView({ data, month, rate, tests, onChanged }: { data: WaybillPayload; month: string; rate: number; tests: boolean; onChanged: () => void }) {
  const t = buildTeljesites(data, month, rate, tests);
  const rows = jaratlapRows(data, month, tests);
  const th = "px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500";
  const used = t.vehicles.filter((v) => v.waybillCount > 0 || Object.values(v.overridden).some(Boolean)).length;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Teljesítés – {month.slice(0, 4)}. {monthName(month)}</h2>
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{t.vehicles.length} jármű · {used} futott a hónapban</span>
        <a href={exportUrl("teljesites", month, rate, tests)} className={clsx(btnPrimary, "ml-auto !py-2.5")}>
          <Download className="h-4 w-4" /> Excel letöltése
        </a>
      </div>

      {t.suspectCount > 0 && (
        <div className="mb-5 rounded-2xl border border-[#FFD700]/60 bg-[#FFD700]/15 px-5 py-3 text-sm font-medium text-amber-900">
          {t.suspectCount} menetlevélen ellentmond egymásnak a kezdő és a záró km – ezek kimaradtak a km-számításból. A Járatlapon „Km elírás?” jelzi őket; javítás után a számok maguktól helyreállnak.
        </div>
      )}

      <div className={clsx(card, "overflow-hidden")}>
        <div className="border-b border-slate-100 px-6 py-4">
          <div className="font-semibold text-slate-900">Gépjárművek km óra állása</div>
          <div className="mt-0.5 text-xs text-slate-500">A nyitó és záró km a hónap menetleveleiből jön. Bármelyik mező átírható (sárga = kézzel megadott); üresre törölve visszaáll a számolt értékre. A tankolás ára az Üzemanyag modulból jön, vagy ide írható be.</div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-right">
                <th className={clsx(th, "px-6 text-left")}>Rendszám</th>
                <th className={th}>Nyitó km</th>
                <th className={th}>Záró km</th>
                <th className={th}>Futott km</th>
                <th className={th}>Tankolt liter</th>
                <th className={th}>Tankolás ára</th>
                <th className={clsx(th, "px-6")}>Átlag fogy. (l/100 km)</th>
              </tr>
            </thead>
            <tbody>
              {t.vehicles.map((v) => (
                <tr key={v.plateKey} className={clsx("border-t border-slate-100", v.waybillCount === 0 && !Object.values(v.overridden).some(Boolean) && "text-slate-400")}>
                  <td className="whitespace-nowrap px-6 py-1.5 font-mono text-xs font-bold text-slate-700">{v.plate}{v.waybillCount > 0 && <span className="ml-2 font-sans font-normal text-slate-400">{v.waybillCount} út</span>}</td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="openKm" month={month} onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="closeKm" month={month} onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-slate-900">{v.km === null ? "–" : int(v.km)}</td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="liters" month={month} unit="l" onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="fuelCost" month={month} unit="Ft" onSaved={onChanged} /></td>
                  <td className="px-6 py-1.5 text-right tabular-nums">{v.consumption === null ? "–" : v.consumption.toLocaleString("hu-HU", { maximumFractionDigits: 2 })}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <td className="px-6 py-3" colSpan={3}>Összesen</td>
                <td className="px-3 py-3 text-right tabular-nums">{int(t.vehicles.reduce((s, v) => s + (v.km || 0), 0))}</td>
                <td className="px-3 py-3 pr-9 text-right tabular-nums">{int(t.totalLiters)} l</td>
                <td className="px-3 py-3 pr-9 text-right tabular-nums">{fmtMoney(Math.round(t.totalFuelCost))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className={clsx(card, "overflow-hidden")}>
          <div className="border-b border-slate-100 px-6 py-4 font-semibold text-slate-900">Sofőrök által vezetett km</div>
          <div className="divide-y divide-slate-100">
            {t.drivers.length === 0 && <div className="px-6 py-4 text-sm text-slate-500">Ebben a hónapban nincs menetlevél.</div>}
            {t.drivers.map((d) => (
              <div key={d.id} className="flex items-center justify-between px-6 py-2.5 text-sm">
                <span className="text-slate-700">{d.name}</span>
                <span className="font-semibold tabular-nums text-slate-900">{int(d.km)} km</span>
              </div>
            ))}
          </div>
          <div className="space-y-1.5 border-t-2 border-slate-200 bg-slate-50 px-6 py-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-600">Sofőrök</span><span className="font-semibold tabular-nums">{int(t.driversKm)} km</span></div>
            <div className="flex justify-between"><span className="text-slate-600">EFO{t.efoNames.length ? ` (${t.efoNames.join(", ")})` : ""}</span><span className="font-semibold tabular-nums">{int(t.efoKm)} km</span></div>
            <div className="flex justify-between text-base font-bold text-slate-900"><span>Összesen</span><span className="tabular-nums">{int(t.driversKm + t.efoKm)} km</span></div>
            <p className="pt-1 text-xs text-slate-400">EFO-s sofőrt a Sofőrök fülön, a sofőr megnyitása után lehet megjelölni.</p>
          </div>
        </div>
        <div>
          <div className="mb-3 font-semibold text-slate-900">Pénzügyi jelentés {monthName(month)} hónapra</div>
          <SummaryBlock rows={rows} rate={rate} />
          <div className={clsx(card, "mt-4 flex items-center justify-between px-5 py-3 text-sm")}>
            <span className="text-slate-600">Tankolás összesen</span>
            <span className="font-semibold tabular-nums text-slate-900">{fmtMoney(Math.round(t.totalFuelCost))}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
