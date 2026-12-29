// The go-between for the work computer, which asks here every few minutes. It connects outward only, so nothing on the
// company server is opened up. Its key can do four things: ask what was confirmed in the app, get those photos, and
// report a service report number or copied photos back. It cannot read anything else.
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
// Photos that were in the app when the person confirmed and are not on the server yet.
const due = async (t: Doc) => {
  const all = (await sql`select id, data from travel.docs where collection = 'photos' and deleted_at is null and data->>'tripId' = ${t.id} order by id`).map((r) => ({ ...r.data, id: r.id }) as Doc);
  return all.filter((p) => !p.onServer && p.addedAt <= t.photoAsk)
    .map((p) => ({ ...p, name: `${p.date} ${p.time}${all.some((o) => o.id !== p.id && o.date === p.date && o.time === p.time) ? " " + p.id.slice(-5) : ""}.jpg` }) as Doc);
};

async function jobs() {
  const reports: Doc[] = [], photos: Doc[] = [];
  for (const t of await trips()) {
    if (t.srAsk && !t.sr?.no && !t.srError) reports.push({ tripId: t.id, askedAt: t.srAsk });
    if (!t.photoAsk || t.photoError || !NUMBER.test(t.sr?.no ?? "")) continue;
    const list = (await due(t)).slice(0, 50);
    if (!list.length) continue;
    const r = await fetch(`${API}/storage/v1/object/sign/${BUCKET}`, { method: "POST", headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 900, paths: list.map((p) => `${t.id}/${p.id}.jpg`) }) });
    if (!r.ok) throw new Error("storage " + r.status);
    const links = await r.json();
    photos.push({ tripId: t.id, number: t.sr.no, files: list.map((p, i) => ({ id: p.id, name: p.name, size: p.size, url: links[i]?.signedURL ? `${API}/storage/v1${links[i].signedURL}` : null })) });
  }
  return { reports, photos };
}

Deno.serve(async (q) => {
  try {
    if (q.method !== "POST" || !(await allowed(q.headers.get("x-pc-token") ?? ""))) return reply({ error: "not allowed" }, 401);
    const b = (await q.json()) as Doc, at = new Date().toISOString();
    if (b.action === "jobs") {
      await save("settings", "workpc", { lastSeen: at, signedIn: b.signedIn !== false });
      return reply(await jobs());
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
      if (!t.photoAsk) return reply({ error: "not asked for" }, 409);
      const ok = new Set((Array.isArray(b.sent) ? b.sent : []).map(String));
      for (const p of await due(t)) if (ok.has(p.id)) await save("photos", p.id, { onServer: at });
      if (b.error) await save("trips", t.id, { photoError: text(b.error) });
      return reply({ ok: true });
    }
    return reply({ error: "unknown" }, 400);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "failed" }, 500);
  }
});
