import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { getMongoDb } from "@/lib/mongodb";
import { getTab, type Field, type Tab } from "@/lib/modules";

export const dynamic = "force-dynamic";
const MAX_FILE_CHARS = 2_500_000; // ~1.8 MB base64

type Ctx = { params: Promise<{ collection: string }> };

function sanitize(tab: Tab, body: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {};
  for (const f of tab.fields) {
    if (!(f.key in body)) {
      if (!partial && f.required) throw new Error(`${f.label} megadása kötelező.`);
      continue;
    }
    const raw = body[f.key];
    // A listában a csatolt fájl tartalma nem utazik (csak a neve) – ha így jön vissza, a tárolt fájl marad.
    if (f.type === "file" && raw && typeof raw === "object" && (raw as { stored?: boolean }).stored && !(raw as { data?: string }).data) continue;
    out[f.key] = coerce(f, raw);
    if (f.required && (out[f.key] === "" || out[f.key] === null)) throw new Error(`${f.label} megadása kötelező.`);
  }
  return out;
}

function coerce(f: Field, raw: unknown) {
  if (raw === null || raw === undefined || raw === "") return f.type === "number" || f.type === "money" ? null : "";
  if (f.type === "number" || f.type === "money") {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${f.label}: érvénytelen szám.`);
    return n;
  }
  if (f.type === "select" && f.options && !f.options.some((o) => o.value === raw)) {
    throw new Error(`${f.label}: érvénytelen érték.`);
  }
  if (f.type === "file") {
    const v = raw as { name?: string; data?: string } | string;
    if (typeof v === "string") return "";
    if (!v?.data || !v.data.startsWith("data:")) return "";
    if (v.data.length > MAX_FILE_CHARS) throw new Error(`${f.label}: a fájl túl nagy (max. 1,8 MB).`);
    return { name: String(v.name || "dokumentum").slice(0, 160), data: v.data };
  }
  return String(raw).trim().slice(0, 4000);
}

async function col(tab: Tab) {
  return (await getMongoDb()).collection(tab.key);
}

/**
 * A "Kapcsolattartók" fülön cégenként csak egy e-mail lehet aktív: ha egy
 * rekordot aktívra állítunk, ugyanannak a cégnek a többi rekordját
 * inaktívra állítjuk. Csak ezt az egy kollekciót érinti.
 */
async function enforceSingleActiveContact(tab: Tab, company: unknown, exceptId: ObjectId) {
  if (tab.key !== "fin_contacts" || typeof company !== "string" || !company.trim()) return;
  await (await col(tab)).updateMany(
    { company, active: "active", _id: { $ne: exceptId } },
    { $set: { active: "inactive", updatedAt: Date.now() } }
  );
}

export async function GET(req: Request, ctx: Ctx) {
  try {
    if (!(await requireUser())) return unauthorized();
    const tab = getTab((await ctx.params).collection);
    if (!tab) return fail("Ismeretlen kollekció.", 404);
    const fileFields = tab.fields.filter((f) => f.type === "file");

    // Egy csatolt fájl letöltése: ?file=<rekord azonosító>&field=<mező>
    const url = new URL(req.url);
    const fileId = url.searchParams.get("file");
    if (fileId) {
      const field = fileFields.find((f) => f.key === url.searchParams.get("field"));
      if (!field || !ObjectId.isValid(fileId)) return fail("Hiányzó fájl.", 404);
      const doc = await (await col(tab)).findOne({ _id: new ObjectId(fileId) }, { projection: { [field.key]: 1 } });
      const file = doc?.[field.key] as { name?: string; data?: string } | undefined;
      const m = /^data:([^;,]+)[^,]*;base64,(.*)$/.exec(file?.data || "");
      if (!m) return fail("Hiányzó fájl.", 404);
      return new Response(Buffer.from(m[2], "base64"), {
        headers: { "Content-Type": m[1], "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file?.name || "dokumentum")}`, "Cache-Control": "private, no-store" },
      });
    }

    // A listában a fájlok tartalma nem utazik (akár 1,8 MB rekordonként) – csak a nevük.
    const projection = Object.fromEntries(fileFields.map((f) => [`${f.key}.data`, 0]));
    const docs = await (await col(tab)).find({}, { projection }).sort({ createdAt: -1 }).limit(2000).toArray();
    return NextResponse.json({
      records: docs.map((d) => {
        const out: Record<string, unknown> = { ...d, _id: String(d._id) };
        for (const f of fileFields) if (d[f.key] && typeof d[f.key] === "object") out[f.key] = { name: d[f.key].name, stored: true };
        return out;
      }),
    });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const tab = getTab((await ctx.params).collection);
    if (!tab) return fail("Ismeretlen kollekció.", 404);
    const data = sanitize(tab, await req.json(), false);
    const now = Date.now();
    const r = await (await col(tab)).insertOne({ ...data, createdBy: user.email, createdAt: now, updatedAt: now });
    if (data.active === "active") await enforceSingleActiveContact(tab, data.company, r.insertedId);
    return NextResponse.json({ ok: true, id: String(r.insertedId) });
  } catch (e) {
    return fail(e, 400);
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const tab = getTab((await ctx.params).collection);
    if (!tab) return fail("Ismeretlen kollekció.", 404);
    const { id, ...rest } = await req.json();
    if (!id || !ObjectId.isValid(id)) return fail("Hiányzó azonosító.", 400);
    const data = sanitize(tab, rest, true);
    const oid = new ObjectId(id);
    const r = await (await col(tab)).updateOne(
      { _id: oid },
      { $set: { ...data, updatedBy: user.email, updatedAt: Date.now() } }
    );
    if (data.active === "active") {
      const company = data.company ?? (await (await col(tab)).findOne({ _id: oid }))?.company;
      await enforceSingleActiveContact(tab, company, oid);
    }
    return NextResponse.json({ ok: r.matchedCount > 0 });
  } catch (e) {
    return fail(e, 400);
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  try {
    if (!(await requireUser())) return unauthorized();
    const tab = getTab((await ctx.params).collection);
    if (!tab) return fail("Ismeretlen kollekció.", 404);
    const { id } = await req.json();
    if (!id || !ObjectId.isValid(id)) return fail("Hiányzó azonosító.", 400);
    const r = await (await col(tab)).deleteOne({ _id: new ObjectId(id) });
    return NextResponse.json({ ok: r.deletedCount > 0 });
  } catch (e) {
    return fail(e, 400);
  }
}
