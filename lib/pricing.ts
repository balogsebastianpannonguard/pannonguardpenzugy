/** Partner árlisták – közös leírás a szerkesztőnek és a mentésnek. */

export const PRICE_FIELDS = [
  { key: "bpBudAirport", label: "Bp. / reptér" },
  { key: "dbDbAirport", label: "Debrecen / reptér" },
  { key: "newPrice2026", label: "2026-os ár" },
  { key: "modification12to24h", label: "Módosítás 12–24 ó" },
  { key: "modification0to12h", label: "Módosítás 0–12 ó" },
  { key: "cancellation12to24h", label: "Lemondás 12–24 ó" },
  { key: "cancellation0to12h", label: "Lemondás 0–12 ó" },
  { key: "extraWaitingPerHour", label: "Várakozás / óra" },
  { key: "dailyRate", label: "Napidíj" },
] as const;

export const TERM_SLOTS = [
  { group: "modification", window: "12-24h", label: "Módosítás 12–24 órán belül" },
  { group: "modification", window: "0-12h", label: "Módosítás 0–12 órán belül" },
  { group: "cancellation", window: "12-24h", label: "Lemondás 12–24 órán belül" },
  { group: "cancellation", window: "0-12h", label: "Lemondás 0–12 órán belül" },
] as const;

/** Az NI egyedi, útvonalankénti árazása (a meta mezőben). */
export const NI_TABLES = [
  {
    key: "standardTransfers",
    label: "Normál transzfer",
    columns: [
      { key: "oldNet", label: "Régi nettó" }, { key: "currentNet", label: "Nettó" }, { key: "grossOnePerson", label: "Bruttó 1 fő" },
      { key: "twoPersonNetTotal", label: "2 fő nettó össz." }, { key: "twoPersonNetPerPerson", label: "2 fő nettó / fő" }, { key: "twoPersonGrossPerPerson", label: "2 fő bruttó / fő" },
      { key: "threePersonNetTotal", label: "3 fő nettó össz." }, { key: "threePersonNetPerPerson", label: "3 fő nettó / fő" }, { key: "threePersonGrossPerPerson", label: "3 fő bruttó / fő" },
      { key: "fourPlusGrossPerPerson", label: "4+ fő bruttó / fő" },
    ],
  },
  { key: "vipVClass", label: "VIP – V osztály", columns: [{ key: "oldNet", label: "Régi nettó" }, { key: "currentNet", label: "Nettó" }, { key: "gross", label: "Bruttó" }] },
  { key: "vipSClass", label: "VIP – S osztály", columns: [{ key: "oldNet", label: "Régi nettó" }, { key: "currentNet", label: "Nettó" }, { key: "gross", label: "Bruttó" }] },
] as const;

export interface PricingChange {
  label: string;
  from: string;
  to: string;
}

export interface PricingHistory {
  _id: string;
  partnerKey: string;
  at: number;
  by: string;
  byName: string;
  action: "edit" | "restore";
  changes: PricingChange[];
}

export type PricingRow = Record<string, string | number | null | undefined>;

export interface PricingDoc {
  _id: string;
  partnerKey: string;
  partnerName: string;
  isActive?: boolean;
  vehicles: (PricingRow & { id: string; name: string; capacity: string })[];
  terms?: Record<string, Record<string, { percentage?: number; description?: string }>>;
  meta?: (Record<string, unknown> & { currency?: string; note?: string }) | null;
  updatedAt?: number;
  updatedBy?: string;
}
