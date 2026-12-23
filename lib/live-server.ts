import { getMongoDb } from "./mongodb";
import { CASH_COLLECTIONS } from "./modules";
import { companyKey, type LiveBooking, type LivePayload, type Partner, type PartnerPricing, type PricingVehicle } from "./live";
import { loadWaybillPayload } from "./waybills-server";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ms = (v: unknown) => (typeof v === "number" ? v : v ? new Date(String(v)).getTime() || null : null);

/** A CRM partnerkulcsai, amelyeknek a cégnevét a foglalásokból nem lehet kitalálni (még nincs foglalásuk). */
const FALLBACK_NAMES: Record<string, string> = {
  ni: "National Instruments", catl: "CATL", ecoprobm: "Ecopro BM", ecoproinnovation: "Ecopro Innovation", ecopro: "EcoPro Global",
  eccoino: "EcoInno", schaeffler: "Schaeffler", schaefflermotion: "Schaeffler Motion", schaefflerdebrecen: "Schaeffler Debrecen",
  ibusz: "IBUSZ Hungary Kft.", tama: "TAMA Hungary Kft.", krones: "Krones", keter: "Keter", diehl: "Diehl Aviation", detka: "DETKA",
  enterair: "Enter Air", vitesco: "Vitesco Technologies",
};

/**
 * Minden élő adat egy lekérdezésben: menetlevelek (Sofőr app), foglalások (foglalási rendszer),
 * partnercégek és portál-felhasználóik (CRM), árlisták, és a pénzügy saját kapcsolattartói listája.
 */
export async function loadLivePayload(): Promise<LivePayload> {
  const db = await getMongoDb();
  const [base, bookingDocs, pricingDocs, contactDocs, collections, cashDocs] = await Promise.all([
    loadWaybillPayload(),
    db
      .collection("bookings")
      .find({}, { projection: { bookingCode: 1, portal: 1, companyName: 1, travelerName: 1, userEmail: 1, paymentMethod: 1, pickupDate: 1, pickupTime: 1, fromAddress: 1, toAddress: 1, price: 1, priceCurrency: 1, status: 1, assignedDriverName: 1, assignedVehicleName: 1, travelers: 1, isTest: 1 } })
      .toArray(),
    db.collection("partner_pricing").find().toArray(),
    db.collection("fin_contacts").find().toArray(),
    db.listCollections({}, { nameOnly: true }).toArray(),
    db.collection(CASH_COLLECTIONS.movements).find({ waybillId: { $exists: true } }, { projection: { waybillId: 1 } }).toArray(),
  ]);

  const bookings: LiveBooking[] = bookingDocs
    .filter((b) => /^20\d\d-\d\d-\d\d$/.test(String(b.pickupDate || "")))
    .map((b) => ({
      id: b._id.toString(),
      code: String(b.bookingCode || ""),
      portal: String(b.portal || ""),
      company: String(b.companyName || ""),
      traveler: String(b.travelerName || ""),
      bookedBy: String(b.userEmail || "").toLowerCase(),
      payment: String(b.paymentMethod || ""),
      date: String(b.pickupDate),
      time: String(b.pickupTime || ""),
      from: String(b.fromAddress || ""),
      to: String(b.toAddress || ""),
      price: Number(b.price) || 0,
      currency: String(b.priceCurrency || "HUF"),
      status: String(b.status || ""),
      driver: String(b.assignedDriverName || ""),
      vehicle: String(b.assignedVehicleName || ""),
      travelers: Number(b.travelers) || 0,
      isTest: b.isTest === true || /^teszt\b/i.test(String(b.companyName || "")),
    }));

  // Partnercégek: minden, aminek portálja (…_portal_users), árlistája vagy foglalása van.
  const portalKeys = collections.filter((c) => /_portal_users$/.test(c.name)).map((c) => c.name.replace(/_portal_users$/, ""));
  const users = new Map(
    await Promise.all(
      portalKeys.map(async (key) => {
        const docs = await db.collection(`${key}_portal_users`).find({}, { projection: { email: 1, isActivated: 1, lastLoginAt: 1, createdAt: 1 } }).toArray();
        return [key, docs.map((u) => ({ email: String(u.email || "").toLowerCase(), activated: !!u.isActivated, lastLoginAt: ms(u.lastLoginAt), createdAt: ms(u.createdAt) }))] as const;
      })
    )
  );
  const real = bookings.filter((b) => !b.isTest);
  const nameFromBookings = (key: string) => {
    const counts = new Map<string, number>();
    for (const b of real) if (b.portal === key && b.company) counts.set(b.company, (counts.get(b.company) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const keys = new Set<string>([...portalKeys, ...pricingDocs.map((p) => String(p.partnerKey)), ...real.map((b) => b.portal).filter((p) => p && p !== "weboldal")]);
  const partners: Partner[] = [...keys].map((key) => {
    const pricing = pricingDocs.find((p) => p.partnerKey === key);
    const name = nameFromBookings(key) || FALLBACK_NAMES[key] || String(pricing?.partnerName || key);
    const mine = real.filter((b) => b.portal === key);
    const byEmail = new Map<string, { email: string; count: number; last: string }>();
    for (const b of mine) {
      if (!b.bookedBy) continue;
      const e = byEmail.get(b.bookedBy) || { email: b.bookedBy, count: 0, last: "" };
      e.count++;
      if (b.date > e.last) e.last = b.date;
      byEmail.set(b.bookedBy, e);
    }
    return {
      key,
      name,
      hasPortal: portalKeys.includes(key),
      users: (users.get(key) || []).sort((a, b) => Number(b.activated) - Number(a.activated) || a.email.localeCompare(b.email)),
      bookers: [...byEmail.values()].sort((a, b) => b.count - a.count),
      contacts: [],
      bookingCount: mine.length,
      hasPricing: !!pricing,
    };
  });

  // A pénzügy saját listája: cégnév alapján a megfelelő partnerhez; ami egyikhez sem illik, külön "cég" lesz.
  const aliases = (p: Partner) => [p.key, p.name, FALLBACK_NAMES[p.key], String(pricingDocs.find((d) => d.partnerKey === p.key)?.partnerName || "")].map(companyKey).filter(Boolean);
  for (const c of contactDocs) {
    const key = companyKey(c.company);
    const contact = { id: c._id.toString(), emails: String(c.email || "").split(/[;,\s]+/).map((e) => e.trim()).filter(Boolean), active: c.active !== "inactive", note: String(c.note || "") };
    let target = partners.find((p) => aliases(p).includes(key));
    if (!target) {
      target = { key: `sajat-${key || c._id.toString()}`, name: String(c.company || "Ismeretlen cég"), hasPortal: false, users: [], bookers: [], contacts: [], bookingCount: 0, hasPricing: false };
      partners.push(target);
    }
    target.contacts.push(contact);
  }
  // Elöl azok, akikkel tényleg dolgozunk (van foglalás), utána név szerint.
  partners.sort((a, b) => b.bookingCount - a.bookingCount || a.name.localeCompare(b.name, "hu"));

  const pricing: PartnerPricing[] = pricingDocs
    .map((p) => {
      const terms: string[] = [];
      for (const group of ["modification", "cancellation"]) for (const t of Object.values((p.terms?.[group] || {}) as Record<string, { description?: string }>)) if (t?.description) terms.push(String(t.description));
      return {
        key: String(p.partnerKey),
        name: partners.find((x) => x.key === p.partnerKey)?.name || String(p.partnerName || p.partnerKey),
        active: p.isActive !== false,
        currency: String(p.meta?.currency || (p.partnerKey === "enterair" ? "EUR" : "HUF")),
        vehicles: ((p.vehicles || []) as Record<string, unknown>[]).map(
          (v): PricingVehicle => ({
            name: String(v.name || ""), capacity: String(v.capacity || ""),
            bpBudAirport: num(v.bpBudAirport), dbDbAirport: num(v.dbDbAirport), newPrice2026: num(v.newPrice2026),
            modification12to24h: num(v.modification12to24h), modification0to12h: num(v.modification0to12h),
            cancellation12to24h: num(v.cancellation12to24h), cancellation0to12h: num(v.cancellation0to12h),
            extraWaitingPerHour: num(v.extraWaitingPerHour), dailyRate: num(v.dailyRate),
          })
        ),
        terms,
        updatedAt: ms(p.updatedAt),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "hu"));

  return { ...base, bookings, partners, pricing, cashBookedWaybillIds: cashDocs.map((d) => String(d.waybillId)) };
}
