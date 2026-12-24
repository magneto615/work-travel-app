// Called only by the database (travel.call_hook), never by the app. It sends waiting phone notifications,
// or starts Claude's check of the app. All secrets come from the database or the function's own settings.
import postgres from "npm:postgres@3.4.7";
import { generateVAPIDKeys, sendNotification } from "npm:web-push-neo@0.1.2";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false, idle_timeout: 20 });
const APP = "https://magneto615.github.io/work-travel-app/";
const key = async (name: string) => (await sql`select value from travel.server_keys where name = ${name}`)[0]?.value as string | undefined;

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function pushKeys() {
  if (!(await key("push_public"))) {
    const k = await generateVAPIDKeys();
    // One statement, so two first runs at once cannot leave a mismatched pair.
    await sql`insert into travel.server_keys (name, value) select * from (values ('push_public', ${k.publicKey}), ('push_private', ${k.privateKey})) v(name, value)
      where not exists (select 1 from travel.server_keys where name = 'push_public') on conflict do nothing`;
  }
  return { subject: APP, publicKey: (await key("push_public"))!, privateKey: (await key("push_private"))! };
}

async function push() {
  const vapidDetails = await pushKeys();
  const devices = await sql`select endpoint, keys from travel.push_devices`;
  if (!devices.length) return { devices: 0 };
  const due = await sql`update travel.notices set claimed_at = now(), tries = tries + 1
    where sent_at is null and due <= now() and due > now() - interval '1 day' and tries < 5 and (claimed_at is null or claimed_at < now() - interval '2 minutes')
    returning id, title, body, go`;
  const problems: string[] = [];
  let sent = 0;
  for (const n of due) {
    let ok = false;
    for (const d of devices) {
      try {
        await sendNotification({ endpoint: d.endpoint, keys: d.keys }, JSON.stringify({ title: n.title, body: n.body, go: n.go }),
          { vapidDetails, TTL: 43200, urgency: "high", signal: AbortSignal.timeout(8000) });
        ok = true;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await sql`delete from travel.push_devices where endpoint = ${d.endpoint}`;
        problems.push(String(status ?? (e as Error).name));
      }
    }
    if (ok) { sent++; await sql`update travel.notices set sent_at = now() where id = ${n.id}`; }
  }
  return { devices: devices.length, due: due.length, sent, problems };
}

async function check(answer = false) {
  const url = Deno.env.get("CLAUDE_CHECK_URL"), token = Deno.env.get("CLAUDE_CHECK_TOKEN");
  if (answer && !token) return { state: "hourly" };
  let state = "not_set_up", status = 0;
  if (url && token && /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[\w-]+\/fire$/.test(url)) {
    try {
      const r = await fetch(url, {
        method: "POST", signal: AbortSignal.timeout(15000),
        headers: { Authorization: "Bearer " + token, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
        body: JSON.stringify({ text: (answer ? "A trip was marked as booked in the phone app." : "Check now was tapped in the phone app.") + " Run the same check." }),
      });
      status = r.status;
      state = r.ok ? "started" : r.status === 429 ? "busy" : "failed";
    } catch { state = "failed"; }
  }
  await sql`select travel.save('settings', 'claude', ${sql.json(answer && state === "started" ? { askState: state, askedAt: new Date().toISOString() } : answer ? {} : { askState: state })})`;
  return { state, status };
}

Deno.serve(async (req) => {
  const secret = await key("hook_secret");
  if (req.method !== "POST" || !secret || !same(req.headers.get("x-hook-secret") ?? "", secret)) return new Response("Not found", { status: 404 });
  const { what } = await req.json().catch(() => ({ what: "" }));
  const out = what === "push" ? await push() : what === "check" ? await check() : what === "answer" ? await check(true) : what === "keys" ? { ready: !!(await pushKeys()).publicKey } : { unknown: true };
  return Response.json(out);
});
