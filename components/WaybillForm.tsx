"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { btnGhost, btnPrimary, fmtMoney, inputClass, Label, Modal } from "./ui";
import { computedPaxKm, dateOf, destinationsOf, MAX_PLAUSIBLE_KM, paymentsOf, pickupsOf, plateKey, scopeOf, VAT, type Driver, type Stop, type Vehicle, type Waybill } from "@/lib/waybills";

interface StopForm {
  address: string;
  time: string;
  km: string;
}

interface FormState {
  driverId: string;
  startDate: string;
  licensePlate: string;
  companyName: string;
  bookingCode: string;
  scope: "domestic" | "foreign";
  startLocation: string;
  startTime: string;
  startKm: string;
  pickupStops: StopForm[];
  destinationStops: StopForm[];
  endTime: string;
  endKm: string;
  paxKm: string;
  transportedPassengers: string;
  transportedPackages: string;
  deviationStatus: "ok" | "deviation";
  cashGross: string;
  cardGross: string;
  transferGross: string;
  eurFee: string;
  electronicInvoice: "yes" | "no";
  fuelLiters: string;
  fuelCost: string;
  parkingCardBalance: string;
  washCardBalance: string;
  adBlue: string;
  transferTime: string;
  notes: string;
}

const s = (v: unknown) => (v === undefined || v === null || v === 0 ? "" : String(v));
const stopForm = (x: Stop): StopForm => ({ address: x.address || "", time: x.time || "", km: s(x.km) });
const emptyStop = (): StopForm => ({ address: "", time: "", km: "" });
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Budapest" }).format(new Date());
const toNum = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) && x > 0 ? x : 0;
};

function initial(w: Waybill | null, driverId: string): FormState {
  if (!w) {
    return {
      driverId, startDate: today(), licensePlate: "", companyName: "", bookingCode: "", scope: "domestic",
      startLocation: "", startTime: "", startKm: "", pickupStops: [emptyStop()], destinationStops: [emptyStop()],
      endTime: "", endKm: "", paxKm: "", transportedPassengers: "", transportedPackages: "", deviationStatus: "ok",
      cashGross: "", cardGross: "", transferGross: "", eurFee: "", electronicInvoice: "yes",
      fuelLiters: "", fuelCost: "", parkingCardBalance: "", washCardBalance: "", adBlue: "", transferTime: "", notes: "",
    };
  }
  const p = paymentsOf(w);
  const pickups = pickupsOf(w).map(stopForm);
  const dests = destinationsOf(w).map(stopForm);
  return {
    driverId: w.driverId,
    startDate: dateOf(w),
    licensePlate: w.licensePlate || "",
    companyName: w.companyName || "",
    bookingCode: w.bookingCode || "",
    scope: scopeOf(w),
    startLocation: w.startLocation || w.startBaseLocation || "",
    startTime: w.startTime || "",
    startKm: s(w.startKm),
    pickupStops: pickups.length ? pickups : [emptyStop()],
    destinationStops: dests.length ? dests : [emptyStop()],
    endTime: w.endTime || "",
    endKm: s(w.endKm),
    paxKm: w.fin?.paxKm === null || w.fin?.paxKm === undefined ? "" : String(w.fin.paxKm),
    transportedPassengers: s(w.transportedPassengers),
    transportedPackages: s(w.transportedPackages),
    deviationStatus: w.deviationStatus === "deviation" ? "deviation" : "ok",
    cashGross: s(p.cashGross),
    cardGross: s(p.cardGross),
    transferGross: s(p.transferGross),
    eurFee: s(p.eurFee),
    electronicInvoice: w.electronicInvoice === "no" ? "no" : "yes",
    fuelLiters: s(w.fuelLiters),
    fuelCost: s(w.fin?.fuelCost),
    parkingCardBalance: s(w.parkingCardBalance),
    washCardBalance: s(w.washCardBalance),
    adBlue: w.adBlue || "",
    transferTime: w.fin?.transferTime || "",
    notes: w.notes || "",
  };
}

const section = "rounded-2xl border border-slate-100 bg-white p-5";
const sectionTitle = "mb-4 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600";

/** Új menetlevél rögzítése vagy meglévő javítása a pénzügyből. A fizetés több módra is megbontható. */
export default function WaybillForm({
  waybill,
  drivers,
  vehicles,
  defaultDriverId,
  template,
  companies = [],
  lastKm = {},
  onClose,
  onSaved,
}: {
  /** Meglévő menetlevél javítása; null = új. */
  waybill: Waybill | null;
  /** Új menetlevél egy meglévő másolataként (pl. ugyanaz az út másik napon vagy másik utassal). */
  template?: Waybill | null;
  /** A már használt cégnevek – gépelés közben felajánljuk őket, hogy egy cég ne szerepeljen kétféleképp. */
  companies?: string[];
  /** Autónként az utolsó ismert záró km-állás. */
  lastKm?: Record<string, number>;
  drivers: Driver[];
  vehicles: Vehicle[];
  defaultDriverId?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [f, setF] = useState<FormState>(() => (waybill ? initial(waybill, "") : template ? { ...initial(template, ""), bookingCode: "", fuelLiters: "", fuelCost: "" } : initial(null, defaultDriverId || "")));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setF((prev) => ({ ...prev, [key]: value }));

  const km = toNum(f.endKm) && toNum(f.startKm) && toNum(f.endKm) >= toNum(f.startKm) ? toNum(f.endKm) - toNum(f.startKm) : null;
  const autoPaxKm = useMemo(
    () =>
      computedPaxKm({
        pickupStops: f.pickupStops.map((x) => ({ address: x.address, km: toNum(x.km) })),
        destinationStops: f.destinationStops.map((x) => ({ address: x.address, km: toNum(x.km) })),
      } as Waybill),
    [f.pickupStops, f.destinationStops]
  );
  const gross = toNum(f.cashGross) + toNum(f.cardGross) + toNum(f.transferGross);
  const usedMethods = [f.cashGross, f.cardGross, f.transferGross, f.eurFee].filter((v) => toNum(v) > 0).length;
  const kmWrong = toNum(f.endKm) > 0 && toNum(f.startKm) > 0 && toNum(f.endKm) < toNum(f.startKm);
  const kmTooBig = km !== null && km > MAX_PLAUSIBLE_KM;
  const knownKm = lastKm[plateKey(f.licensePlate)] || 0;
  // Új lapnál szólunk, ha a kezdő km nem az autó utolsó ismert záró állásától indul.
  const kmJump = !waybill && knownKm > 0 && toNum(f.startKm) > 0 && Math.abs(toNum(f.startKm) - knownKm) > 5 ? toNum(f.startKm) - knownKm : 0;

  async function restore() {
    if (!waybill || !confirm("Visszaállítod a sofőr által eredetileg rögzített adatokat? A pénzügyi javítások eltűnnek erről a menetlevélről (az előzményekben megmaradnak).")) return;
    setSaving(true);
    const res = await fetch("/api/waybills", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: waybill._id, restoreOriginal: true }) });
    const j = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setError(j.error || "A visszaállítás nem sikerült.");
    onSaved("Visszaállítva a sofőr eredeti adataira.");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/waybills", {
        method: waybill ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, id: waybill?._id }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "A mentés nem sikerült.");
      onSaved(waybill ? "A menetlevél módosítása elmentve." : "Az új menetlevél elmentve.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "A mentés nem sikerült.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!waybill || !confirm("Biztosan törlöd ezt a menetlevelet? A sofőr appjából is eltűnik.")) return;
    setSaving(true);
    const res = await fetch("/api/waybills", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: waybill._id }) });
    const j = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setError(j.error || "A törlés nem sikerült.");
    onSaved("A menetlevél törölve.");
  }

  const text = (key: keyof FormState, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <Label>{label}</Label>
      <input value={f[key] as string} onChange={(e) => set(key, e.target.value as never)} className={inputClass} {...props} />
    </div>
  );
  const number = (key: keyof FormState, label: string, placeholder = "") => text(key, label, { inputMode: "decimal", placeholder });

  const stopList = (key: "pickupStops" | "destinationStops", label: string, addLabel: string) => (
    <div>
      <Label>{label}</Label>
      <div className="space-y-2">
        {f[key].map((stop, i) => {
          const change = (patch: Partial<StopForm>) => set(key, f[key].map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div key={i} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_7rem_8rem_auto]">
              <input value={stop.address} onChange={(e) => change({ address: e.target.value })} placeholder="Cím" className={inputClass} />
              <button type="button" onClick={() => set(key, f[key].length > 1 ? f[key].filter((_, j) => j !== i) : [emptyStop()])} className="flex h-[46px] w-11 items-center justify-center rounded-2xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 sm:order-last" aria-label="Sor törlése">
                <X className="h-4 w-4" />
              </button>
              <input type="time" value={stop.time} onChange={(e) => change({ time: e.target.value })} className={inputClass} aria-label="Időpont" />
              <input value={stop.km} onChange={(e) => change({ km: e.target.value })} placeholder="Km-óra állás" inputMode="numeric" className={inputClass} />
            </div>
          );
        })}
      </div>
      <button type="button" onClick={() => set(key, [...f[key], emptyStop()])} className="mt-2 inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600 hover:underline">
        <Plus className="h-3.5 w-3.5" /> {addLabel}
      </button>
    </div>
  );

  return (
    <Modal
      wide
      title={waybill ? "Menetlevél javítása" : template ? "Új menetlevél másolatból" : "Új menetlevél"}
      subtitle={waybill ? `${waybill.driverName} · ${dateOf(waybill)} · a változások bekerülnek a menetlevél előzményei közé` : "A pénzügy által rögzített menetlevél – a sofőr appjában is megjelenik."}
      onClose={onClose}
    >
      <form onSubmit={save} className="space-y-5">
        <div className={section}>
          <div className={sectionTitle}>Alapadatok</div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label>Sofőr</Label>
              <select value={f.driverId} onChange={(e) => set("driverId", e.target.value)} className={inputClass} required>
                <option value="">Válassz sofőrt…</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
                {waybill && !drivers.some((d) => d.id === waybill.driverId) && <option value={waybill.driverId}>{waybill.driverName}</option>}
              </select>
            </div>
            {text("startDate", "Dátum", { type: "date", required: true })}
            <div>
              <Label>Rendszám</Label>
              <input value={f.licensePlate} onChange={(e) => set("licensePlate", e.target.value.toUpperCase())} list="waybill-plates" className={inputClass} required placeholder="pl. TCR-365" />
              <datalist id="waybill-plates">
                {vehicles.map((v) => (
                  <option key={v.plates} value={v.plates}>{v.type}</option>
                ))}
              </datalist>
            </div>
            {text("companyName", "Cég (akit vittek)", { placeholder: "pl. CATL, Magánszemély", list: "waybill-companies" })}
            <datalist id="waybill-companies">
              {companies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            {text("bookingCode", "Foglalás kódja", { placeholder: "nem kötelező" })}
            <div>
              <Label>Belföld / külföld</Label>
              <div className="grid grid-cols-2 gap-2">
                {(["domestic", "foreign"] as const).map((v) => (
                  <button key={v} type="button" onClick={() => set("scope", v)} className={clsx("rounded-2xl border px-3 py-3 text-sm font-semibold transition", f.scope === v ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-blue-300")}>
                    {v === "domestic" ? "Belföld" : "Külföld"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className={section}>
          <div className={sectionTitle}>Útvonal és km-óra</div>
          <div className="grid gap-4 sm:grid-cols-3">
            {text("startLocation", "Indulás helye (bázis)", { placeholder: "pl. Debrecen Főnix" })}
            {text("startTime", "Indulás ideje", { type: "time" })}
            {number("startKm", "Kezdő km-óra állás", knownKm ? `utolsó záró: ${knownKm.toLocaleString("hu-HU")}` : "")}
          </div>
          <div className="mt-4 space-y-4">
            {stopList("pickupStops", "Felvételi címek", "Felvételi cím hozzáadása")}
            {stopList("destinationStops", "Célállomások", "Célállomás hozzáadása")}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {text("endTime", "Érkezés ideje", { type: "time" })}
            {number("endKm", "Záró km-óra állás")}
            {number("paxKm", "Utas km", autoPaxKm === null ? "kézzel megadható" : `számolt: ${autoPaxKm} km`)}
          </div>
          <div className={clsx("mt-3 rounded-xl px-4 py-2.5 text-sm", kmWrong ? "bg-rose-50 font-semibold text-rose-700" : "bg-slate-50 text-slate-600")}>
            {kmWrong ? "A záró km kisebb a kezdő km-nél – valamelyik el van írva." : <>Megtett km: <strong className="text-slate-900">{km === null ? "–" : km.toLocaleString("hu-HU")}</strong>{f.paxKm === "" && autoPaxKm !== null && <> · Utas km (a megállók km-állásaiból): <strong className="text-slate-900">{autoPaxKm.toLocaleString("hu-HU")}</strong></>}</>}
          </div>
          {!kmWrong && kmTooBig && <div className="mt-2 rounded-xl bg-[#FFD700]/20 px-4 py-2.5 text-sm font-medium text-amber-900">Egy úton {MAX_PLAUSIBLE_KM.toLocaleString("hu-HU")} km-nél több valószínűleg elírás – az ilyen lap kimarad a km-számításból.</div>}
          {kmJump !== 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-3 rounded-xl bg-[#FFD700]/20 px-4 py-2.5 text-sm font-medium text-amber-900">
              <span>Ennek az autónak az utolsó ismert záró állása {knownKm.toLocaleString("hu-HU")} km – a megadott kezdő km ettől {Math.abs(kmJump).toLocaleString("hu-HU")} km-rel {kmJump > 0 ? "több" : "kevesebb"}.</span>
              <button type="button" onClick={() => set("startKm", String(knownKm))} className="font-mono text-[10px] font-bold uppercase tracking-widest text-blue-700 hover:underline">Átírom {knownKm.toLocaleString("hu-HU")}-ra</button>
            </div>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {number("transportedPassengers", "Utasok száma")}
            {number("transportedPackages", "Csomagok (db)")}
            <div>
              <Label>Eltérés</Label>
              <select value={f.deviationStatus} onChange={(e) => set("deviationStatus", e.target.value as "ok" | "deviation")} className={inputClass}>
                <option value="ok">Nincs eltérés</option>
                <option value="deviation">Eltérés volt</option>
              </select>
            </div>
          </div>
        </div>

        <div className={section}>
          <div className={sectionTitle}>Fizetés – megbontható több fizetési módra</div>
          <p className="mb-4 text-sm text-slate-500">Írd be bruttóban, melyik módon mennyit fizettek. Ha egy utat részben kártyával, részben utalással fizettek, mindkét mezőt töltsd ki – nem kell két menetlevél.</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {number("cashGross", "Készpénz (bruttó Ft)")}
            {number("cardGross", "Bankkártya (bruttó Ft)")}
            {number("transferGross", "Utalás (bruttó Ft)")}
            {number("eurFee", "Külföldi viteldíj (EUR)")}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-600">
            <span>Viteldíj bruttó: <strong className="text-slate-900">{fmtMoney(gross)}</strong></span>
            <span>nettó: <strong className="text-slate-900">{fmtMoney(Math.round(gross / VAT))}</strong></span>
            {toNum(f.eurFee) > 0 && <span>+ <strong className="text-slate-900">{fmtMoney(toNum(f.eurFee), "EUR")}</strong></span>}
            {usedMethods > 1 && <span className="font-semibold text-blue-700">Megbontva {usedMethods} fizetési módra</span>}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <Label>Elektronikus számla</Label>
              <select value={f.electronicInvoice} onChange={(e) => set("electronicInvoice", e.target.value as "yes" | "no")} className={inputClass}>
                <option value="yes">Igen</option>
                <option value="no">Nem</option>
              </select>
            </div>
            {text("transferTime", "Transzfer időigénye", { placeholder: "nem kötelező" })}
          </div>
        </div>

        <div className={section}>
          <div className={sectionTitle}>Tankolás, kártyák, megjegyzés</div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {number("fuelLiters", "Tankolt liter")}
            {number("fuelCost", "Tankolás ára (Ft)", "beszámít a Teljesítésbe")}
            {number("parkingCardBalance", "Parkolókártya egyenleg")}
            {number("washCardBalance", "Mosókártya egyenleg")}
            {text("adBlue", "AdBlue")}
          </div>
          <div className="mt-4">
            <Label>Megjegyzés</Label>
            <textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} rows={3} className={inputClass} />
          </div>
        </div>

        {error && <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-700">{error}</div>}

        <div className="flex flex-wrap items-center gap-3">
          {waybill?.source === "finance" && (
            <button type="button" onClick={remove} disabled={saving} className={clsx(btnGhost, "!text-rose-600 hover:!bg-rose-50")}>
              <Trash2 className="h-4 w-4" /> Törlés
            </button>
          )}
          {waybill?.finOriginal && (
            <button type="button" onClick={restore} disabled={saving} className={btnGhost} title="A sofőr által eredetileg rögzített adatok visszaállítása">
              <RotateCcw className="h-4 w-4" /> Eredeti visszaállítása
            </button>
          )}
          <button type="button" onClick={onClose} className={clsx(btnGhost, "ml-auto")}>Mégse</button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            <Save className="h-4 w-4" /> {saving ? "Mentés…" : waybill ? "Módosítás mentése" : "Menetlevél mentése"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
