import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { getMongoDb } from "@/lib/mongodb";
import { NI_TABLES, PRICE_FIELDS, TERM_SLOTS, type PricingChange, type PricingDoc } from "@/lib/pricing";

export const dynamic = "force-dynamic";

/** A partner árlisták ugyanabban a kollekcióban élnek, amit a CRM és a foglalási rendszer is használ. */
const PRICING = "partner_pricing";
/** Minden módosítás előtti állapot – ebből lehet visszaállítani. */
const HISTORY = "fin_pricing_history";

type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);

/** Üres → null; különben nem negatív szám. Hibás értékre kivételt dob. */
function price(raw: unknown, label: string, allowEmpty: boolean): number | null {
  const text = String(raw ?? "").replace(/\s/g, "").replace(",", ".");
  if (text === "") {
    if (allowEmpty) return null;
    throw new Error(`${label}: az ár nem lehet üres.`);
  }
  const x = Number(text);
  if (!Number.isFinite(x) || x < 0) throw new Error(`${label}: érvénytelen szám.`);
  return Math.round(x * 100) / 100;
}
const text = (raw: unknown, max = 200) => String(raw ?? "").trim().slice(0, max);
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : typeof v === "number" ? v.toLocaleString("hu-HU") : String(v));

const snapshot = (doc: Row) => ({ vehicles: doc.vehicles ?? [], terms: doc.terms ?? {}, meta: doc.meta ?? null });

export async function GET() {
  try {
    if (!(await requireUser())) return unauthorized();
    const db = await getMongoDb();
    const [docs, history] = await Promise.all([
      db.collection(PRICING).find().toArray(),
      db.collection(HISTORY).find({}, { projection: { before: 0 } }).sort({ at: -1 }).limit(200).toArray(),
    ]);
    return NextResponse.json({
      pricing: docs.map((d) => ({ ...d, _id: d._id.toString() })) as unknown as PricingDoc[],
      history: history.map((h) => ({ ...h, _id: h._id.toString() })),
    });
  } catch (e) {
    return fail(e);
  }
}

/**
 * Árlista módosítása. A járműkategóriák azonosítója és száma nem változhat (a foglalási űrlapok ezekre
 * hivatkoznak) – az árak, a megnevezés, a férőhely, a módosítási/lemondási feltételek és az NI
 * útvonal-tábláinak árai szerkeszthetők (az útvonalak neve nem). A mentés előtti állapot bekerül az előzmények közé.
 */
export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const body = (await req.json()) as Row;
    const partnerKey = text(body.partnerKey, 60);
    const db = await getMongoDb();
    const col = db.collection(PRICING);
    const existing = await col.findOne({ partnerKey });
    if (!existing) return fail("Nincs ilyen árlista.", 404);

    const changes: PricingChange[] = [];
    const note = (label: string, from: unknown, to: unknown) => {
      if (show(from) !== show(to)) changes.push({ label, from: show(from), to: show(to) });
    };
    const set: Row = {};

    // Járműkategóriák: azonosító szerint párosítva, csak az ismert mezők írhatók.
    if (Array.isArray(body.vehicles)) {
      const incoming = new Map(body.vehicles.filter(isObj).map((v) => [String(v.id), v]));
      set.vehicles = ((existing.vehicles || []) as Row[]).map((old) => {
        const next = incoming.get(String(old.id));
        if (!next) return old;
        const out: Row = { ...old };
        const who = String(old.name || old.id);
        for (const key of ["name", "capacity"] as const) {
          if (key in next) {
            const v = text(next[key], 80);
            if (key === "name" && !v) throw new Error("A jármű megnevezése nem lehet üres.");
            note(`${who} – ${key === "name" ? "megnevezés" : "férőhely"}`, old[key], v);
            out[key] = v;
          }
        }
        for (const f of PRICE_FIELDS) {
          if (!(f.key in next)) continue;
          const v = price(next[f.key], `${who} – ${f.label}`, old[f.key] === null || old[f.key] === undefined || f.key === "dbDbAirport");
          note(`${who} – ${f.label}`, old[f.key], v);
          out[f.key] = v;
        }
        return out;
      });
    }

    // Módosítási és lemondási feltételek.
    if (isObj(body.terms)) {
      const terms = JSON.parse(JSON.stringify(existing.terms || {})) as Record<string, Record<string, Row>>;
      for (const slot of TERM_SLOTS) {
        const next = (body.terms[slot.group] as Row | undefined)?.[slot.window];
        if (!isObj(next)) continue;
        terms[slot.group] ||= {};
        const old = terms[slot.group][slot.window] || {};
        const percentage = price(next.percentage, slot.label, false);
        const description = text(next.description, 200);
        note(`${slot.label} – százalék`, old.percentage, percentage);
        note(`${slot.label} – szöveg`, old.description, description);
        terms[slot.group][slot.window] = { ...old, percentage, description };
      }
      set.terms = terms;
    }

    // Egyedi táblák (NI) és megjegyzés a meta mezőben.
    if (isObj(body.meta)) {
      const meta = JSON.parse(JSON.stringify(existing.meta || {})) as Row;
      for (const table of NI_TABLES) {
        const rows = body.meta[table.key];
        const oldRows = meta[table.key];
        if (!Array.isArray(rows) || !Array.isArray(oldRows)) continue;
        if (rows.length !== oldRows.length) throw new Error(`${table.label}: a sorok száma nem változhat.`);
        meta[table.key] = (oldRows as Row[]).map((old, i) => {
          const next = rows[i];
          if (!isObj(next)) return old;
          const out: Row = { ...old };
          const who = `${table.label} – ${old.origin} → ${old.destination}`;
          // Az útvonal neve nem írható: a foglalási rendszer ebből a szövegből keresi ki a sort.
          for (const c of table.columns) {
            if (!(c.key in next)) continue;
            const v = price(next[c.key], `${who} – ${c.label}`, old[c.key] === null || old[c.key] === undefined);
            note(`${who} – ${c.label}`, old[c.key], v);
            out[c.key] = v;
          }
          return out;
        });
      }
      if ("note" in body.meta) {
        const v = text(body.meta.note, 500);
        note("Megjegyzés", meta.note, v);
        meta.note = v;
      }
      set.meta = meta;
    }

    if (!changes.length) return NextResponse.json({ ok: true, changes: 0 });

    const now = Date.now();
    await db.collection(HISTORY).insertOne({ partnerKey, partnerName: existing.partnerName, at: now, by: user.email, byName: user.name, action: "edit", changes, before: snapshot(existing) });
    await col.updateOne({ _id: existing._id }, { $set: { ...set, updatedAt: now, updatedBy: user.email } });
    return NextResponse.json({ ok: true, changes: changes.length });
  } catch (e) {
    return fail(e, 400);
  }
}

/** Visszaállítás egy korábbi módosítás előtti állapotra: { restore: <előzmény azonosító> }. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const { restore } = (await req.json()) as { restore?: string };
    if (!restore || !ObjectId.isValid(restore)) return fail("Hiányzó azonosító.", 400);
    const db = await getMongoDb();
    const entry = await db.collection(HISTORY).findOne({ _id: new ObjectId(restore) });
    if (!entry?.before) return fail("Ez az előzmény nem állítható vissza.", 404);
    const col = db.collection(PRICING);
    const existing = await col.findOne({ partnerKey: entry.partnerKey });
    if (!existing) return fail("Nincs ilyen árlista.", 404);
    const now = Date.now();
    const when = new Date(entry.at).toLocaleString("hu-HU", { timeZone: "Europe/Budapest" });
    await db.collection(HISTORY).insertOne({ partnerKey: entry.partnerKey, partnerName: existing.partnerName, at: now, by: user.email, byName: user.name, action: "restore", changes: [{ label: "Visszaállítás", from: "jelenlegi árlista", to: `a ${when} előtti állapot` }], before: snapshot(existing) });
    const before = entry.before as { vehicles: unknown; terms: unknown; meta: unknown };
    await col.updateOne({ _id: existing._id }, { $set: { vehicles: before.vehicles, terms: before.terms, ...(before.meta === null ? {} : { meta: before.meta }), updatedAt: now, updatedBy: user.email } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e, 400);
  }
}
