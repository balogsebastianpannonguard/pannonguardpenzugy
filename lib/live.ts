/**
 * Élő adatok a pénzügyi modulokhoz: amit a többi rendszer (foglalási rendszer, diszpécser, Sofőr app,
 * CRM) már tud, azt a pénzügynek nem kell újra begépelnie. Itt csak típusok és tiszta számolás van,
 * a kliens és a szerver is ezt használja.
 */
import { dateOf, n, paymentsOf, plateKey, type Waybill, type WaybillPayload } from "./waybills";

export const CRM_URL = "https://pannontransferkomplexxfoglalasikozp.vercel.app";
/** A CRM „Ügyfelek" oldalán szereplő partnerek – csak ezeknek van megnyitható oldala a CRM-ben. */
export const CRM_CLIENT_KEYS = ["catl", "ecoproinnovation", "ecoprobm", "schaefflermotion", "schaefflerdebrecen", "ibusz", "tama", "ni", "krones", "keter", "diehl", "detka"];

export interface LiveBooking {
  id: string;
  code: string;
  portal: string;
  company: string;
  traveler: string;
  bookedBy: string;
  payment: "card" | "bank" | "cash" | string;
  date: string;
  time: string;
  from: string;
  to: string;
  price: number;
  currency: string;
  status: string;
  driver: string;
  vehicle: string;
  travelers: number;
  isTest: boolean;
}

export interface PortalUser {
  email: string;
  activated: boolean;
  lastLoginAt: number | null;
  createdAt: number | null;
}

/** Egy partnercég, ahogy a CRM „Ügyfelek" oldalán is szerepel, a pénzügy saját e-mail listájával együtt. */
export interface Partner {
  key: string;
  name: string;
  /** Van-e saját foglalási portálja a CRM-ben. */
  hasPortal: boolean;
  /** A CRM-ben meghívott portál-felhasználók. */
  users: PortalUser[];
  /** Akik ténylegesen foglaltak a cég nevében (a foglalásokból), a legaktívabb elöl. */
  bookers: { email: string; count: number; last: string }[];
  /** A pénzügy saját kapcsolattartói listája (fin_contacts) ehhez a céghez. */
  contacts: { id: string; emails: string[]; active: boolean; note: string }[];
  bookingCount: number;
  hasPricing: boolean;
}

export interface PricingVehicle {
  name: string;
  capacity: string;
  bpBudAirport: number | null;
  dbDbAirport: number | null;
  newPrice2026: number | null;
  modification12to24h: number | null;
  modification0to12h: number | null;
  cancellation12to24h: number | null;
  cancellation0to12h: number | null;
  extraWaitingPerHour: number | null;
  dailyRate: number | null;
}

export interface PartnerPricing {
  key: string;
  name: string;
  active: boolean;
  currency: string;
  vehicles: PricingVehicle[];
  terms: string[];
  updatedAt: number | null;
}

export interface LivePayload extends WaybillPayload {
  bookings: LiveBooking[];
  partners: Partner[];
  pricing: PartnerPricing[];
  /** Azok a menetlevelek, amelyek készpénze már be van vételezve a házipénztárba. */
  cashBookedWaybillIds: string[];
}

export const STATUS_LABEL: Record<string, string> = {
  pending: "Függőben",
  confirmed: "Visszaigazolva",
  modified: "Módosítva",
  "in-progress": "Úton",
  completed: "Teljesítve",
  cancelled: "Lemondva",
};

export const thisMonth = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Budapest" }).format(new Date()).slice(0, 7);
export const todayStr = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Budapest" }).format(new Date());

/** Cégnév összehasonlításhoz: "IBUSZ Hungary Kft." és "ibusz" ugyanaz a cég. */
export const companyKey = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(kft|zrt|bt|nyrt|ag|gmbh|hungary|magyarorszag|technologies)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "");

/** A hónap foglalásai egy fizetési móddal (teszt nélkül, hacsak nem kérjük). */
export function monthBookings(data: LivePayload, month: string, payment: string, tests = false): LiveBooking[] {
  return data.bookings
    .filter((b) => b.payment === payment && b.date.slice(0, 7) === month && (tests || !b.isTest))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

/** Hónapok, amelyekre van foglalás vagy menetlevél – a legfrissebb elöl, az aktuális mindig benne van. */
export function liveMonths(data: LivePayload): string[] {
  const set = new Set<string>([thisMonth()]);
  for (const b of data.bookings) if (/^20\d\d-\d\d/.test(b.date)) set.add(b.date.slice(0, 7));
  for (const w of data.waybills) if (/^20\d\d-\d\d/.test(dateOf(w))) set.add(dateOf(w).slice(0, 7));
  return [...set].sort().reverse();
}

export const waybillByBooking = (data: LivePayload) => {
  const map = new Map<string, Waybill>();
  for (const w of data.waybills) if (w.bookingId) map.set(String(w.bookingId), w);
  return map;
};

export interface CardRow {
  b: LiveBooking | null;
  w: Waybill | null;
  /** Amit a sofőr / pénzügy a menetlevélen kártyás fizetésként rögzített. */
  cardOnWaybill: number;
  issue: "" | "no-waybill" | "other-method" | "amount" | "no-booking";
}

/**
 * Kártyás fuvarok egyeztetése: a foglalás szerint kártyával fizetendő utak mellé tesszük, amit a sofőr
 * a menetlevélen rögzített. Ami nem egyezik (más fizetési mód, más összeg, hiányzó menetlevél), azt jelöljük.
 */
export function cardRows(data: LivePayload, month: string, tests = false): CardRow[] {
  const byBooking = waybillByBooking(data);
  const rows: CardRow[] = [];
  const seen = new Set<string>();
  for (const b of monthBookings(data, month, "card", tests)) {
    if (b.status === "cancelled") continue;
    const w = byBooking.get(b.id) || null;
    if (w) seen.add(w._id);
    const cardOnWaybill = w ? paymentsOf(w).cardGross : 0;
    const p = w ? paymentsOf(w) : null;
    const anyPaid = p ? p.cashGross + p.cardGross + p.transferGross + p.eurFee > 0 : false;
    const issue: CardRow["issue"] = !w
      ? b.status === "completed" ? "no-waybill" : ""
      : !cardOnWaybill && anyPaid ? "other-method"
      : cardOnWaybill && b.price && Math.abs(cardOnWaybill - b.price) > 1 ? "amount"
      : "";
    rows.push({ b, w, cardOnWaybill, issue });
  }
  // Menetlevelek, amelyeken kártyás fizetés van, de a foglalás nem kártyás (vagy nincs is foglalás).
  for (const w of data.waybills) {
    if (seen.has(w._id) || dateOf(w).slice(0, 7) !== month || (!tests && w.isTest)) continue;
    const card = paymentsOf(w).cardGross;
    if (!card) continue;
    const b = data.bookings.find((x) => x.id === String(w.bookingId || "")) || null;
    rows.push({ b, w, cardOnWaybill: card, issue: b ? "other-method" : "no-booking" });
  }
  return rows;
}

export interface CashRow {
  w: Waybill;
  amount: number;
  currency: "HUF" | "RON";
  booked: boolean;
}

/** A sofőröknél lévő készpénz a menetlevelek alapján – ezt kell a házipénztárba bevételezni. */
export function cashRows(data: LivePayload, currency: "HUF" | "RON", tests = false): CashRow[] {
  const booked = new Set(data.cashBookedWaybillIds);
  const rows: CashRow[] = [];
  for (const w of data.waybills) {
    if (!tests && w.isTest) continue;
    const p = paymentsOf(w);
    const amount = currency === "HUF" ? p.cashGross : p.unbooked?.currency === "RON" && /készpénz/i.test(String(w.farePaymentMethod || "")) ? p.unbooked.amount : 0;
    if (amount > 0) rows.push({ w, amount, currency, booked: booked.has(w._id) });
  }
  return rows.sort((a, b) => dateOf(b.w).localeCompare(dateOf(a.w)));
}

export interface FuelRow {
  w: Waybill;
  liters: number;
  cost: number;
  odometer: number;
}

/** Tankolások a menetlevelekről (a sofőr a litert írja be, az árat a pénzügy adhatja meg). */
export function fuelRows(data: LivePayload, month: string, tests = false): FuelRow[] {
  return data.waybills
    .filter((w) => n(w.fuelLiters) > 0 && dateOf(w).slice(0, 7) === month && (tests || !w.isTest))
    .map((w) => ({ w, liters: n(w.fuelLiters), cost: n(w.fin?.fuelCost), odometer: n(w.endKm) }))
    .sort((a, b) => dateOf(b.w).localeCompare(dateOf(a.w)) || plateKey(a.w.licensePlate).localeCompare(plateKey(b.w.licensePlate)));
}

/** Pontosvesszős CSV letöltése (Excel ékezethelyesen megnyitja). */
export function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const text = "\uFEFF" + [header, ...rows].map((r) => r.map(esc).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
