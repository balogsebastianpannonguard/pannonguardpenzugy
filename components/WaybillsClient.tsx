"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ChevronDown, RefreshCw, Search } from "lucide-react";
import { Badge, btnGhost, fmtMoney, inputClass, Modal } from "./ui";

interface Stop {
  address: string;
  time?: string;
  km?: number;
}

interface Waybill {
  _id: string;
  driverId: string;
  driverName: string;
  entryDateTime?: string;
  startDate?: string;
  deviationStatus?: string;
  licensePlate?: string;
  startLocation?: string;
  startBaseLocation?: string;
  startTime?: string;
  startKm?: number;
  pickupStops?: Stop[];
  destinationStops?: Stop[];
  pickupAddresses?: string[];
  destinationAddresses?: string[];
  endBaseLocation?: string;
  endTime?: string;
  endKm?: number;
  transportedPassengers?: number;
  transportedPackages?: number;
  fareAmount?: number;
  farePaymentMethod?: string;
  electronicInvoice?: string;
  fuelLiters?: number;
  parkingCardBalance?: number;
  washCardBalance?: number;
  adBlue?: string;
  notes?: string;
  companyName?: string;
  bookingCode?: string;
  createdAt?: number;
  updatedAt?: number;
  currency: string;
  isTest: boolean;
}

interface Driver {
  id: string;
  name: string;
  driverType: "permanent" | "substitute";
}

interface Payload {
  waybills: Waybill[];
  drivers: Driver[];
  generatedAt: number;
}

/** Ilyen gyakran kérdezzük le újra a menetleveleket, amíg a lap látszik. */
const REFRESH_MS = 15_000;

const num = (n: number) => n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });
const unitOf = (currency: string) => (currency === "HUF" ? "Ft" : currency);
const dateOf = (w: Waybill) => w.startDate || (w.entryDateTime || "").slice(0, 10);

function fmtDate(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || "–";
  return new Date(`${d}T12:00:00`).toLocaleDateString("hu-HU", { year: "numeric", month: "short", day: "numeric", weekday: "short" });
}

function fmtMonth(m: string) {
  const label = new Date(`${m}-15T12:00:00`).toLocaleDateString("hu-HU", { year: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function fmtStamp(ts?: number) {
  if (!ts) return "–";
  return new Date(ts).toLocaleString("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Egy menetlevélen ennél több km már biztosan elírás a km-óra állásban. */
const MAX_PLAUSIBLE_KM = 3000;

/** Megtett km – csak ha mindkét óraállás megvan és nem ellentmondásos. */
function distanceOf(w: Waybill): number | null {
  const a = Number(w.startKm) || 0;
  const b = Number(w.endKm) || 0;
  return a > 0 && b >= a && b - a <= MAX_PLAUSIBLE_KM ? b - a : null;
}

/** Mindkét óraállás meg van adva, de ellentmondanak egymásnak (elírás) – a pénzügynek érdemes ránézni. */
function kmSuspect(w: Waybill): boolean {
  const a = Number(w.startKm) || 0;
  const b = Number(w.endKm) || 0;
  return a > 0 && b > 0 && (b < a || b - a > MAX_PLAUSIBLE_KM);
}

const pickupsOf = (w: Waybill): Stop[] =>
  w.pickupStops?.length ? w.pickupStops : (w.pickupAddresses || []).filter(Boolean).map((address) => ({ address }));
const destinationsOf = (w: Waybill): Stop[] =>
  w.destinationStops?.length
    ? w.destinationStops
    : (w.destinationAddresses || []).filter(Boolean).map((address) => ({ address }));

function fareTotals(list: Waybill[]) {
  const sums = new Map<string, number>();
  for (const w of list) {
    const amount = Number(w.fareAmount) || 0;
    if (amount) sums.set(w.currency, (sums.get(w.currency) || 0) + amount);
  }
  return [...sums.entries()].sort(([a], [b]) => (a === "HUF" ? -1 : b === "HUF" ? 1 : a.localeCompare(b)));
}

const fareLabel = (list: Waybill[]) =>
  fareTotals(list)
    .map(([currency, sum]) => fmtMoney(sum, unitOf(currency)))
    .join(" + ") || "–";

export default function WaybillsClient() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [month, setMonth] = useState("all");
  const [query, setQuery] = useState("");
  const [showTests, setShowTests] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const knownIds = useRef<Set<string> | null>(null);

  const reload = useCallback(() => {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/waybills", { cache: "no-store" })
      .then(async (res) => {
        const j = await res.json();
        if (cancelled) return;
        if (!res.ok) return setError(j.error || "Nem sikerült betölteni a menetleveleket.");
        const payload = j as Payload;
        const ids = new Set(payload.waybills.map((w) => w._id));
        // Ami az előző lekérdezés óta érkezett: kiemeljük, és szólunk róla.
        if (knownIds.current) {
          const known = knownIds.current;
          const added = payload.waybills.filter((w) => !known.has(w._id));
          if (added.length) {
            setFreshIds((prev) => new Set([...prev, ...added.map((w) => w._id)]));
            setNotice(
              added.length === 1
                ? `Új menetlevél érkezett: ${added[0].driverName}${added[0].licensePlate ? ` · ${added[0].licensePlate}` : ""}`
                : `${added.length} új menetlevél érkezett`
            );
          }
        }
        knownIds.current = ids;
        setError("");
        setData(payload);
      })
      .catch(() => !cancelled && setError("Hálózati hiba – a lista a következő frissítésnél újrapróbálkozik."))
      .finally(() => !cancelled && setRefreshing(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Élő frissítés: időzítve, és amikor a lapra visszatérnek.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const months = useMemo(() => {
    const set = new Set<string>();
    for (const w of data?.waybills || []) {
      const m = dateOf(w).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) set.add(m);
    }
    return [...set].sort().reverse();
  }, [data]);

  const testCount = useMemo(() => (data?.waybills || []).filter((w) => w.isTest).length, [data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.waybills || []).filter((w) => {
      if (!showTests && w.isTest) return false;
      if (month !== "all" && dateOf(w).slice(0, 7) !== month) return false;
      if (!q) return true;
      return [w.driverName, w.licensePlate, w.companyName, w.bookingCode, w.notes, ...pickupsOf(w).map((s) => s.address), ...destinationsOf(w).map((s) => s.address)]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [data, month, query, showTests]);

  const groups = useMemo(() => {
    const nameById = new Map((data?.drivers || []).map((d) => [d.id, d]));
    const map = new Map<string, { id: string; name: string; driver?: Driver; list: Waybill[] }>();
    for (const w of filtered) {
      const driver = nameById.get(w.driverId);
      const g = map.get(w.driverId) || { id: w.driverId, name: driver?.name || w.driverName || "Ismeretlen sofőr", driver, list: [] };
      g.list.push(w);
      map.set(w.driverId, g);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "hu"));
  }, [data, filtered]);

  const idle = useMemo(() => {
    const withAny = new Set((data?.waybills || []).filter((w) => showTests || !w.isTest).map((w) => w.driverId));
    return (data?.drivers || []).filter((d) => !withAny.has(d.id));
  }, [data, showTests]);

  const opened = useMemo(() => (data?.waybills || []).find((w) => w._id === openId) || null, [data, openId]);

  if (!data) {
    return (
      <div className="rounded-[2rem] border border-white bg-white/70 p-10 text-center text-sm text-slate-500 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl">
        {error || "Menetlevelek betöltése…"}
      </div>
    );
  }

  const totalKm = filtered.reduce((s, w) => s + (distanceOf(w) || 0), 0);
  const totalFuel = filtered.reduce((s, w) => s + (Number(w.fuelLiters) || 0), 0);
  const suspectCount = filtered.filter(kmSuspect).length;

  const stat = (label: string, value: string, hint?: string) => (
    <div className="rounded-[2rem] border border-white bg-white/70 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl">
      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
    </div>
  );

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-700">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Élő
        </span>
        <span className="text-xs text-slate-500">
          Utoljára frissítve: {new Date(data.generatedAt).toLocaleTimeString("hu-HU", { timeZone: "Europe/Budapest" })} · {REFRESH_MS / 1000} másodpercenként magától frissül
        </span>
        <button onClick={reload} disabled={refreshing} className={clsx(btnGhost, "ml-auto !px-4 !py-2.5")}>
          <RefreshCw className={clsx("h-3.5 w-3.5", refreshing && "animate-spin")} /> Frissítés
        </button>
      </div>

      {error && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-700">{error}</div>}
      {notice && (
        <div className="mb-5 flex items-center justify-between gap-4 rounded-2xl border border-[#FFD700]/60 bg-[#FFD700]/15 px-5 py-3 text-sm font-semibold text-amber-900">
          <span>{notice}</span>
          <button onClick={() => { setNotice(""); setFreshIds(new Set()); }} className="font-mono text-[10px] font-bold uppercase tracking-widest text-amber-800 hover:underline">
            Rendben
          </button>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {stat("Menetlevél", String(filtered.length), month === "all" ? "összesen" : fmtMonth(month))}
        {stat("Sofőr", String(groups.length), "akinek van menetlevele")}
        {stat("Megtett út", `${num(totalKm)} km`, suspectCount ? `${suspectCount} menetlevél km-állása hibás, az nincs benne` : "a km-óra állásokból")}
        {stat("Viteldíj", fareLabel(filtered), `tankolás: ${num(totalFuel)} liter`)}
      </div>

      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Keresés: sofőr, rendszám, cég, foglalás, cím…" className={clsx(inputClass, "pl-11")} />
        </div>
        <select value={month} onChange={(e) => setMonth(e.target.value)} className={clsx(inputClass, "lg:w-56")} aria-label="Hónap">
          <option value="all">Minden hónap</option>
          {months.map((m) => (
            <option key={m} value={m}>{fmtMonth(m)}</option>
          ))}
        </select>
        {testCount > 0 && (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white bg-white/70 px-4 py-3 text-sm font-medium text-slate-600 shadow-sm">
            <input type="checkbox" checked={showTests} onChange={(e) => setShowTests(e.target.checked)} className="h-4 w-4 accent-blue-600" />
            Teszt menetlevelek is ({testCount})
          </label>
        )}
      </div>

      <div className="mt-8 space-y-6">
        {groups.length === 0 && (
          <div className="rounded-[2rem] border border-white bg-white/70 p-10 text-center text-sm text-slate-500 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl">
            Nincs a szűrésnek megfelelő menetlevél.
          </div>
        )}

        {groups.map((g) => {
          const isOpen = !collapsed.has(g.id);
          const km = g.list.reduce((s, w) => s + (distanceOf(w) || 0), 0);
          const hasFresh = g.list.some((w) => freshIds.has(w._id));
          const initials = g.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
          return (
            <section key={g.id} className={clsx("overflow-hidden rounded-[2rem] border bg-white/70 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl", hasFresh ? "border-[#FFD700]" : "border-white")}>
              <button onClick={() => toggle(g.id)} className="flex w-full flex-wrap items-center gap-4 px-6 py-5 text-left transition hover:bg-white/60" aria-expanded={isOpen}>
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-blue-700 font-mono text-sm font-bold text-white">{initials}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-semibold tracking-tight text-slate-900">{g.name}</h2>
                    {g.driver && <Badge tone={g.driver.driverType === "substitute" ? "violet" : "blue"}>{g.driver.driverType === "substitute" ? "Beugrós" : "Állandós"}</Badge>}
                    {hasFresh && <Badge tone="amber" dot>Új</Badge>}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Utolsó menetlevél: {fmtDate(dateOf(g.list[0]))}</div>
                </div>
                <div className="flex items-center gap-6 text-right">
                  <div>
                    <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Menetlevél</div>
                    <div className="text-lg font-semibold tabular-nums text-slate-900">{g.list.length}</div>
                  </div>
                  <div>
                    <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Megtett út</div>
                    <div className="text-lg font-semibold tabular-nums text-slate-900">{num(km)} km</div>
                  </div>
                  <div className="hidden sm:block">
                    <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Viteldíj</div>
                    <div className="text-lg font-semibold tabular-nums text-slate-900">{fareLabel(g.list)}</div>
                  </div>
                  <ChevronDown className={clsx("h-5 w-5 text-slate-400 transition-transform", isOpen && "rotate-180")} />
                </div>
              </button>

              {isOpen && (
                <div className="overflow-x-auto border-t border-slate-100">
                  <table className="w-full min-w-[920px] text-sm">
                    <thead>
                      <tr className="text-left font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        <th className="px-6 py-3">Dátum</th>
                        <th className="px-3 py-3">Idő</th>
                        <th className="px-3 py-3">Rendszám</th>
                        <th className="px-3 py-3">Cég · foglalás</th>
                        <th className="px-3 py-3">Útvonal</th>
                        <th className="px-3 py-3 text-right">Km</th>
                        <th className="px-3 py-3 text-right">Utas</th>
                        <th className="px-3 py-3 text-right">Viteldíj</th>
                        <th className="px-6 py-3">Állapot</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.list.map((w) => {
                        const from = pickupsOf(w)[0]?.address || w.startLocation || w.startBaseLocation || "–";
                        const dest = destinationsOf(w);
                        const to = dest[dest.length - 1]?.address || w.endBaseLocation || "–";
                        const d = distanceOf(w);
                        return (
                          <tr key={w._id} onClick={() => setOpenId(w._id)} className={clsx("cursor-pointer border-t border-slate-100 align-top transition hover:bg-blue-50/60", freshIds.has(w._id) && "bg-[#FFD700]/15")}>
                            <td className="whitespace-nowrap px-6 py-3.5 font-medium text-slate-900">{fmtDate(dateOf(w))}</td>
                            <td className="whitespace-nowrap px-3 py-3.5 tabular-nums text-slate-600">{w.startTime || "–"}{w.endTime ? ` – ${w.endTime}` : ""}</td>
                            <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs font-bold text-slate-700">{w.licensePlate || "–"}</td>
                            <td className="px-3 py-3.5">
                              <div className="font-medium text-slate-800">{w.companyName || "–"}</div>
                              {w.bookingCode && <div className="font-mono text-[11px] text-slate-400">#{w.bookingCode}</div>}
                            </td>
                            <td className="max-w-[320px] px-3 py-3.5 text-slate-600">
                              <div className="truncate" title={from}>{from}</div>
                              <div className="truncate text-slate-400" title={to}>→ {to}</div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums text-slate-700">{d === null ? "–" : num(d)}</td>
                            <td className="px-3 py-3.5 text-right tabular-nums text-slate-700">{w.transportedPassengers ?? 0}</td>
                            <td className="whitespace-nowrap px-3 py-3.5 text-right">
                              <div className="font-semibold tabular-nums text-slate-900">{fmtMoney(Number(w.fareAmount) || 0, unitOf(w.currency))}</div>
                              <div className="text-[11px] text-slate-400">{w.farePaymentMethod || "–"}</div>
                            </td>
                            <td className="px-6 py-3.5">
                              <div className="flex flex-wrap gap-1.5">
                                {freshIds.has(w._id) && <Badge tone="amber" dot>Új</Badge>}
                                {w.deviationStatus === "deviation" ? <Badge tone="rose">Eltérés</Badge> : <Badge tone="emerald">Rendben</Badge>}
                                {kmSuspect(w) && <Badge tone="amber">Km elírás?</Badge>}
                                {w.isTest && <Badge tone="slate">Teszt</Badge>}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {idle.length > 0 && month === "all" && !query.trim() && (
        <p className="mt-8 text-sm text-slate-500">
          <span className="font-semibold text-slate-600">Még nincs menetlevele ({idle.length}):</span> {idle.map((d) => d.name).join(", ")}
        </p>
      )}

      {opened && <WaybillModal w={opened} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function WaybillModal({ w, onClose }: { w: Waybill; onClose: () => void }) {
  const d = distanceOf(w);
  const stopLine = (s: Stop) => [s.time, s.address, s.km ? `${num(s.km)} km` : ""].filter(Boolean).join(" · ");
  const pickups = pickupsOf(w).map(stopLine).join("\n") || "–";
  const destinations = destinationsOf(w).map(stopLine).join("\n") || w.endBaseLocation || "–";
  const unit = unitOf(w.currency);
  const sections: { title: string; rows: [string, string][] }[] = [
    {
      title: "Út",
      rows: [
        ["Cég neve (akit vittek)", w.companyName || "–"],
        ["Foglalás", w.bookingCode ? `#${w.bookingCode}` : "–"],
        ["Rendszám", w.licensePlate || "–"],
        ["Indulás", [fmtDate(dateOf(w)), w.startTime].filter(Boolean).join(" · ")],
        ["Indulás helye", w.startLocation || w.startBaseLocation || "–"],
        ["Felvételi címek", pickups],
        ["Célállomások", destinations],
        ["Érkezés időpontja", w.endTime || "–"],
        ["Eltérés", w.deviationStatus === "deviation" ? "Eltérés" : "Nincs"],
      ],
    },
    {
      title: "Km és utasok",
      rows: [
        ["Indulási km-óra állás", w.startKm ? `${num(w.startKm)} km` : "–"],
        ["Érkezési km-óra állás", w.endKm ? `${num(w.endKm)} km` : "–"],
        ["Megtett távolság", d !== null ? `${num(d)} km` : kmSuspect(w) ? "Nem számolható – a két km-óra állás ellentmond egymásnak (valószínűleg elírás)" : "–"],
        ["Szállított utasok", String(w.transportedPassengers ?? 0)],
        ["Szállított csomagok", String(w.transportedPackages ?? 0)],
      ],
    },
    {
      title: "Pénzügy",
      rows: [
        ["Viteldíj", fmtMoney(Number(w.fareAmount) || 0, unit)],
        ["Fizetési mód", w.farePaymentMethod || "–"],
        ["Elektronikus számla", w.electronicInvoice === "no" ? "Nem" : "Igen"],
        ["Tankolt üzemanyag", `${num(Number(w.fuelLiters) || 0)} liter`],
        ["Parkolókártya egyenleg", fmtMoney(Number(w.parkingCardBalance) || 0)],
        ["Mosókártya egyenleg", fmtMoney(Number(w.washCardBalance) || 0)],
        ["AdBlue", w.adBlue || "–"],
        ["Megjegyzés", w.notes || "–"],
      ],
    },
  ];
  return (
    <Modal title={`Menetlevél · ${w.driverName}`} subtitle={`Rögzítve: ${fmtStamp(w.createdAt)}${w.updatedAt && w.createdAt && w.updatedAt - w.createdAt > 60_000 ? ` · módosítva: ${fmtStamp(w.updatedAt)}` : ""}`} onClose={onClose}>
      <div className="space-y-6">
        {w.isTest && <Badge tone="slate">Teszt menetlevél – az összesítésekben csak akkor számít, ha a teszteket bekapcsolod</Badge>}
        {sections.map((s) => (
          <div key={s.title}>
            <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">{s.title}</div>
            <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
              {s.rows.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[42%_1fr] gap-3 px-4 py-2.5 text-sm">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="whitespace-pre-line break-words font-medium text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </Modal>
  );
}
