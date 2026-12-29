// The go-between for the work computer, which asks here every few minutes. It connects outward only, so nothing on the
// company server is opened up. Its key can ask what was confirmed in the app, get those photos, and send back
// report numbers, copied photos and the service reports it read. It cannot read anything else.
import postgres from "npm:postgres@3.4.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false, idle_timeout: 20 });
const API = Deno.env.get("SUPABASE_URL")!, SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, BUCKET = "trip-photos";
const NUMBER = /^SR \d{2}-\d{3,5}$/;
// deno-lint-ignore no-explicit-any
type Doc = Record<string, any>;
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const text = (v: unknown) => String(v ?? "").replace(/[\x00-\x1f]/g, " ").slice(0, 200);
const save = (c: string, id: string, v: Doc) => sql`select travel.save(${c}, ${id}, ${sql.json(v)})`;

async function allowed(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))), (b) => b.toString(16).padStart(2, "0")).join("");
  const [k] = await sql`select value from travel.server_keys where name = 'work_pc_hash'`;
  if (!k || k.value.length !== h.length) return false;
  let d = 0;
  for (let i = 0; i < h.length; i++) d |= h.charCodeAt(i) ^ k.value.charCodeAt(i);
  return d === 0;
}
const trips = async (id?: string) => (await sql`select id, data from travel.docs where collection = 'trips' and deleted_at is null and not (data ? 'cancelled' and data->>'cancelled' is not null)
  and (${id ?? null}::text is null or id = ${id ?? null})`).map((r) => ({ ...r.data, id: r.id }) as Doc);
// Photos that are not on the server yet, and those the person wants back in the second folder. They are copied by themselves once the trip has a report number. Nothing is ever deleted there.
const due = async (t: Doc) => {
  const all = (await sql`select id, data from travel.docs where collection = 'photos' and deleted_at is null and data->>'tripId' = ${t.id} order by id`).map((r) => ({ ...r.data, id: r.id }) as Doc);
  return all.filter((p) => !p.onServer || p.readd)
    .map((p) => ({ ...p, name: `${p.date} ${p.time}${all.some((o) => o.id !== p.id && o.date === p.date && o.time === p.time) ? " " + p.id.slice(-5) : ""}.jpg` }) as Doc);
};

// A service report read from the ERP. It belongs to a trip that already names it, or to the one trip it fits. A finished
// one that fits no trip becomes a finished trip. Nothing the person typed in the app is changed.
const words = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const days = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const cut = (v: unknown, n: number) => String(v ?? "").slice(0, n);
async function erp(r: Doc, at: string) {
  const DAY = /^\d{4}-\d\d-\d\d$/;
  if (!NUMBER.test(r?.number ?? "") || !Number.isInteger(r.id) || !DAY.test(r.date ?? "") || !Array.isArray(r.lines) || r.lines.length > 300) return "bad report";
  const lines = r.lines.map((l: Doc) => ({ date: DAY.test(l.date ?? "") ? l.date : r.date, group: cut(l.group, 20), type: cut(l.type, 40), desc: cut(l.desc, 300), vendor: cut(l.vendor, 100),
    from: cut(l.from, 5), to: cut(l.to, 5), amount: typeof l.amount === "number" ? l.amount : null, hours: typeof l.hours === "number" ? l.hours : null }));
  const dates = lines.map((l: Doc) => l.date).sort(), start = dates[0] ?? r.date, end = dates.at(-1) ?? r.date, done = /submitted|confirmed|closed/i.test(r.status ?? "");
  const sr = { no: r.number, id: r.id, status: cut(r.status, 30), done, at };
  const id = "erp-" + r.number.slice(3), all = await trips();
  let t = all.find((x) => x.sr?.no === r.number || x.sr?.id === r.id), what = "updated";
  if (!t) {
    const free = all.filter((x) => !x.sr?.no && x.source !== "erp" && (words(r.customer) && words(x.customer) === words(r.customer) || words(r.order) && words(x.so) === words(r.order))
      && (done || lines.length ? x.start <= days(end, 3) && x.end >= days(start, -3) : x.end >= days(r.date, -60)));
    if (free.length === 1) { t = free[0]; what = "linked"; }
  }
  if (!t) {
    if (!done) return "waiting";
    // One the person removed from the app stays away.
    if ((await sql`select 1 from travel.docs where collection = 'trips' and id = ${id}`).length) return "removed";
    t = { id };
    await save("trips", id, { source: "erp", customer: cut(r.customer || "Service report " + r.number, 120), contact: cut(r.contact, 80), so: cut(r.order, 60), start, end, needs: { flight: false, hotel: false, car: false }, picks: {}, completed: true, createdAt: at });
    what = "added";
  }
  const same = t.sr && t.sr.no === sr.no && t.sr.status === sr.status;
  if (!same) await save("trips", t.id, { sr, srError: null });
  const v = { erp: { lines, notes: cut(r.notes, 20000), total: typeof r.total === "number" ? r.total : null } };
  if (!(await sql`select 1 from travel.docs where collection = 'reports' and id = ${t.id} and deleted_at is null and data @> ${sql.json(v)}`).length) await save("reports", t.id, v);
  return what;
}

async function jobs() {
  const reports: Doc[] = [], photos: Doc[] = [], have: Doc[] = [];
  // Copied photos: the work computer looks if they are still in its second folder.
  const copied = await sql`select id, data from travel.docs where collection = 'photos' and deleted_at is null and data->>'onServer' is not null order by id`;
  for (const t of await trips()) {
    const own = copied.filter((p) => p.data.tripId === t.id);
    if (own.length && NUMBER.test(t.sr?.no ?? "")) have.push({ tripId: t.id, number: t.sr.no, files: own.map((p) => ({ id: p.id, size: p.data.size, gone: !!p.data.gone })) });
    if (t.srAsk && !t.sr?.no && !t.srError) reports.push({ tripId: t.id, askedAt: t.srAsk });
    // After a problem it tries again on its own once an hour, or at once when the person asks.
    if (t.photoError && Date.now() - Date.parse(t.photoErrorAt ?? 0) < 36e5 || !NUMBER.test(t.sr?.no ?? "")) continue;
    const list = (await due(t)).slice(0, 50);
    if (!list.length) continue;
    const r = await fetch(`${API}/storage/v1/object/sign/${BUCKET}`, { method: "POST", headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 900, paths: list.map((p) => `${t.id}/${p.id}.jpg`) }) });
    if (!r.ok) throw new Error("storage " + r.status);
    const links = await r.json();
    photos.push({ tripId: t.id, number: t.sr.no, files: list.map((p, i) => ({ id: p.id, name: p.name, size: p.size, again: !!p.onServer, url: links[i]?.signedURL ? `${API}/storage/v1${links[i].signedURL}` : null })) });
  }
  return { reports, photos, have };
}

Deno.serve(async (q) => {
  try {
    if (q.method !== "POST" || !(await allowed(q.headers.get("x-pc-token") ?? ""))) return reply({ error: "not allowed" }, 401);
    const b = (await q.json()) as Doc, at = new Date().toISOString();
    if (b.action === "jobs") {
      await save("settings", "workpc", { lastSeen: at, signedIn: b.signedIn !== false, create: b.create === true });
      return reply(await jobs());
    }
    if (b.action === "check") return reply({ ok: true });
    if (b.action === "erp") {
      const what = await erp(b.report ?? {}, at);
      return reply({ what }, what === "bad report" ? 400 : 200);
    }
    const [t] = await trips(String(b.tripId ?? ""));
    if (!t) return reply({ error: "no such trip" }, 404);
    if (b.action === "report") {
      if (b.error) { if (!t.sr?.no) await save("trips", t.id, { srError: text(b.error) }); return reply({ ok: true }); }
      if (!NUMBER.test(b.number ?? "") || !Number.isInteger(b.id)) return reply({ error: "bad number" }, 400);
      if (!t.srAsk) return reply({ error: "not asked for" }, 409);
      if (t.sr?.no) return reply({ ok: t.sr.no === b.number, number: t.sr.no }, t.sr.no === b.number ? 200 : 409);
      await save("trips", t.id, { sr: { no: b.number, id: b.id, at }, srError: null });
      return reply({ ok: true });
    }
    if (b.action === "photos") {
      const ok = new Set((Array.isArray(b.sent) ? b.sent : []).map(String));
      for (const p of await due(t)) if (ok.has(p.id)) await save("photos", p.id, { onServer: p.onServer ?? at, gone: null, readd: null });
      if (b.error) await save("trips", t.id, { photoError: text(b.error), photoErrorAt: at });
      else if (t.photoError && ok.size) await save("trips", t.id, { photoError: null });
      return reply({ ok: true });
    }
    if (b.action === "seen") {
      const ids = (v: unknown) => new Set((Array.isArray(v) ? v : []).map(String)), gone = ids(b.gone), back = ids(b.back);
      for (const p of await sql`select id from travel.docs where collection = 'photos' and deleted_at is null and data->>'tripId' = ${t.id} and data->>'onServer' is not null`) {
        if (gone.has(p.id)) await save("photos", p.id, { gone: at });
        else if (back.has(p.id)) await save("photos", p.id, { gone: null, readd: null });
      }
      return reply({ ok: true });
    }
    return reply({ error: "unknown" }, 400);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "failed" }, 500);
  }
});
