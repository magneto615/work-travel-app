"""The go-between that runs on the work computer.

Every run asks the travel app what is new there, does exactly that, and stops:
  1. copy a trip's new photos into <photo folder>\\<report number>\\, and into the second folder if one is set
     then tell the app which of these photos were taken out of the second folder. They only return when asked for in the app
  2. read this person's own service reports in the ERP, so the app shows which trips are reported and finished
  3. only if "create" is switched on in this computer's settings: create a Draft service report, once confirmed
The ERP is READ ONLY unless that switch is on. The job only connects outward. It never lists, reads or sends server
files, and never changes, submits or deletes a report.

    python job.py setup --erp <address> --folder <photo folder> --employee <name in the reports list>   make this computer's key, print its hash
    python job.py login     sign in to the ERP (the person does this; only the session cookie is saved)
    python job.py check     show what works, change nothing
    python job.py preview   show what the report sync would send, send nothing
    python job.py create on|off   allow creating Draft reports that were confirmed in the app, or make the ERP read only again
    python job.py second <folder>   also keep the photos in this folder (for example on the Desktop); "off" stops that
    python job.py run       one run (the scheduled task does this)
"""
import argparse
import getpass
import hashlib
import json
import logging
import logging.handlers
import os
import re
import secrets
import subprocess
import sys
import time
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup

HOME = os.environ.get("WORKPC_HOME") or os.path.expanduser("~")
DIR = os.path.join(HOME, ".worktravel")
CONF, STATE, LOCK, LOG = (os.path.join(DIR, n) for n in ("config.json", "state.json", "lock", "job.log"))
SESSION = os.path.join(HOME, ".kinesys", "session.json")  # shared with the report helper
API = "https://bhdzzohjzexevzphoerx.supabase.co/functions/v1/work-pc"
NUMBER = re.compile(r"SR \d{2}-\d{3,5}")
NAME = re.compile(r"\d{4}-\d\d-\d\d \d{6}( [A-Za-z0-9_-]{1,8})?\.jpg")
TRIES = 5
log = logging.getLogger("job")


class SignedOut(Exception):
    pass


class Problem(Exception):
    """Something the person should read in the app."""


def private(path):
    if os.name != "nt":
        os.chmod(path, 0o700 if os.path.isdir(path) else 0o600)
        return
    rights = "(OI)(CI)(F)" if os.path.isdir(path) else "(F)"
    subprocess.run(["icacls", path, "/inheritance:r", "/grant:r", f"{os.environ['USERNAME']}:{rights}"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)


def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def store(path, value):
    new = path + ".new"
    with open(new, "w", encoding="utf-8") as f:
        json.dump(value, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(new, path)


# ---------------------------------------------------------------- the ERP: one page to read, one form to send

class Erp:
    def __init__(self, base, create=False):
        self.base, self.may_create = base, create
        saved = load(SESSION)
        if not saved or saved.get("base") != base:
            raise SignedOut()
        self.saved = saved
        self.s = requests.Session()
        self.s.trust_env = False
        for c in saved["cookies"]:
            self.s.cookies.set(c["name"], c["value"], domain=c["domain"], path=c["path"])

    def get(self, path):
        r = self.s.get(self.base + path, timeout=30, allow_redirects=False)
        if r.is_redirect:
            if "/login" in r.headers.get("Location", ""):
                raise SignedOut()
            raise Problem("Kinesys sent an unexpected answer.")
        r.raise_for_status()
        return r.text

    def alive(self):
        self.get("/expenses")
        cookies = [{"name": c.name, "value": c.value, "domain": c.domain, "path": c.path} for c in self.s.cookies]
        if cookies != self.saved["cookies"]:  # the ERP renewed the session
            self.saved["cookies"] = cookies
            store(SESSION, self.saved)
            private(SESSION)

    def create(self):
        """Create an empty Draft service report. Returns its id. This is the only thing here that writes to the ERP."""
        if self.may_create is not True:
            raise Problem("Kinesys is read only for now. Nothing was created.")
        page = self.get("/expenses/new")
        token = re.search(r'name="csrf_token"\s+value="([^"]+)"', page)
        if not token or not re.search(r'name="kind"', page) or not re.search(r'value="service"', page):
            raise Problem("The New report page in Kinesys has changed. Nothing was created.")
        r = self.s.post(self.base + "/expenses/new", data={"csrf_token": token[1], "kind": "service"}, timeout=60, allow_redirects=False)
        to = r.headers.get("Location", "")
        if "/login" in to:
            raise SignedOut()
        made = re.search(r"/expenses/(\d+)/?$", urlsplit(to).path)
        if not r.is_redirect or not made:
            raise RuntimeError("no new report in the answer (%s)" % r.status_code)
        return int(made[1])

    def number(self, rid):
        head = re.search(r"<h1[^>]*>(.*?)</h1>", self.get("/expenses/%d" % rid), re.S)
        m = head and NUMBER.search(re.sub(r"<[^>]+>|\s+", " ", head[1]))
        if not m:
            raise Problem("A Draft was created, but its number could not be read.")
        return m[0]


    # ---- reading reports
    def list(self):
        table = BeautifulSoup(self.get("/expenses?per_page=100000"), "html.parser")
        table = table.find("table", id="grid") or table.find("table")
        heads = [th.get_text(strip=True).lower() for th in table.find("thead").find_all("th")]
        out = []
        for tr in table.find("tbody").find_all("tr"):
            link = tr.find("a", href=re.compile(r"^/expenses/\d+$"))
            if link:
                row = {h: td.get_text(" ", strip=True) for h, td in zip(heads, tr.find_all("td")) if h}
                out.append({**row, "id": int(link["href"].rsplit("/", 1)[-1])})
        return out

    def report(self, rid):
        soup = BeautifulSoup(self.get("/expenses/%d" % rid), "html.parser")
        form, h1 = soup.find("form", id="xform"), soup.find("h1")
        chip = h1.find("span", class_="chip")
        out = {"id": rid, "number": (NUMBER.search(h1.get_text(" ")) or [""])[0], "status": chip.get_text(strip=True) if chip else "", "lines": []}
        for box in form.find("div", class_="row").find_all("div", recursive=False):
            label = box.find("label")
            name = {"date": "date", "sales order": "order", "customer": "customer", "customer contact": "contact"}.get(label.get_text(strip=True).lower() if label else "")
            if name:
                field = box.find(["select", "input"])
                out[name] = chosen(field) if field else box.get_text(" ", strip=True).replace(label.get_text(strip=True), "", 1).strip()
        notes = form.find("textarea", attrs={"name": "notes"})
        out["notes"] = plain(notes.get_text()) if notes else ""
        for key in form.find("table", id="xlines").find("tbody").find_all("input", attrs={"name": "line_key"}):
            tr, k = key.find_parent("tr"), key["value"]
            get = lambda f: (lambda el: chosen(el) if el else "")(tr.find(attrs={"name": "%s_%s" % (f, k)}))
            hours = sum(minutes(i.get("value", "")) for i in tr.find_all("input", attrs={"name": "sh_" + k}))
            line = {"date": get("d"), "group": get("stype"), "type": get("ptype"), "desc": get("desc"), "vendor": get("v"), "from": get("st"), "to": get("en"),
                    "amount": money(get("amt")), "hours": round(hours / 60, 2) or None}
            out["lines"].append({a: b for a, b in line.items() if b not in ("", None)})
        return out


def chosen(el):
    """What a box or list on the page shows."""
    if el.name != "select":
        return (el.get("value") or "").strip()
    pick = el.find("option", selected=True) or el.find("option")
    return pick.get_text(" ", strip=True) if pick and pick.get("value") else ""


def plain(html):
    soup = BeautifulSoup(re.sub(r"<(br|/p|/div|/li|/h\d)\b[^>]*>", "\n", html), "html.parser")
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t\xa0]+", " ", soup.get_text())).strip()[:20000]


def money(v):
    v = re.sub(r"[^\d.-]", "", v or "")
    return float(v) if re.fullmatch(r"-?\d+(\.\d+)?", v) else None


def minutes(v):
    m = re.fullmatch(r"(\d+):(\d\d)", v or "")
    return int(m[1]) * 60 + int(m[2]) if m else 0


# ---------------------------------------------------------------- the app

class App:
    def __init__(self, conf):
        self.url, self.key = conf["api"], conf["key"]

    def ask(self, action, **more):
        r = requests.post(self.url, json={"action": action, **more}, headers={"x-pc-token": self.key}, timeout=60, allow_redirects=False)
        r.raise_for_status()
        return r.json()


def do_report(app, erp, state, job):
    """At most one Draft for each confirmation: what was started is written down before the ERP is asked."""
    trip, was = job["tripId"], state["reports"].get(job["tripId"])
    if not was or ("id" not in was and was["askedAt"] != job["askedAt"]):
        state["reports"][trip] = was = {"askedAt": job["askedAt"]}
        store(STATE, state)
        try:
            was["id"] = erp.create()
        except (SignedOut, Problem, requests.ConnectTimeout):  # certain that nothing was created
            del state["reports"][trip]
            store(STATE, state)
            raise
        store(STATE, state)
        log.info("created report id %s", was["id"])
    elif "id" not in was:
        raise Problem("Kinesys did not answer, so the Draft may or may not exist. Look in Kinesys before you try again.")
    if "number" not in was:
        was["number"] = erp.number(was["id"])
        store(STATE, state)
    app.ask("report", tripId=trip, number=was["number"], id=was["id"])
    log.info("%s sent to the app", was["number"])


def put(folder, name, content):
    """Save one photo. False if a different file has that name: nothing is ever replaced."""
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name)
    if os.path.exists(path):
        with open(path, "rb") as old:
            return old.read() == content
    with open(path + ".part", "wb") as out:
        out.write(content)
        out.flush()
        os.fsync(out.fileno())
    os.rename(path + ".part", path)
    return True


def do_photos(app, conf, job):
    number, root, sent, error = job["number"], conf["folder"], [], None
    if not NUMBER.fullmatch(number):
        raise Problem("The report number does not look right.")
    if not os.path.isdir(root):
        raise ConnectionError("photo folder not reachable")
    second = conf.get("second")
    host = urlsplit(conf["api"]).netloc
    try:
        for f in job["files"]:
            if not NAME.fullmatch(f["name"]) or not f.get("url") or urlsplit(f["url"]).netloc != host or urlsplit(f["url"]).scheme != urlsplit(conf["api"]).scheme:
                error = "One photo could not be read from the app."
                continue
            r = requests.get(f["url"], timeout=120, allow_redirects=False)
            r.raise_for_status()
            if len(r.content) != f["size"] or r.content[:2] != b"\xff\xd8":
                error = "One photo did not arrive complete."
                continue
            roots = [second] if f.get("again") and second else [r2 for r2 in (root, second) if r2]
            if all([put(os.path.join(r2, number), f["name"], r.content) for r2 in roots]):
                sent.append(f["id"])
            else:
                error = "A different file named %s is already in the folder." % f["name"]
    finally:
        if sent:
            app.ask("photos", tripId=job["tripId"], sent=sent)
            log.info("%d photos copied to %s", len(sent), number)
    if error:
        raise Problem(error)


def do_seen(app, conf, job):
    """Which copied photos are no longer in the second folder. A renamed file still counts: it has the same size."""
    root, number = conf.get("second"), job["number"]
    if not root or not os.path.isdir(root) or not NUMBER.fullmatch(number):
        return
    folder = os.path.join(root, number)
    sizes = {e.stat().st_size for e in os.scandir(folder) if e.is_file()} if os.path.isdir(folder) else set()
    gone = [f["id"] for f in job["files"] if not f["gone"] and f["size"] not in sizes]
    back = [f["id"] for f in job["files"] if f["gone"] and f["size"] in sizes]
    if gone or back:
        app.ask("seen", tripId=job["tripId"], gone=gone, back=back)


def own_reports(erp, conf, seen):
    """This person's service reports since conf["since"]: those that changed since the last time, and every Draft."""
    for row in erp.list():
        num = NUMBER.search(row.get("report") or row.get("number", ""))
        if not num or row.get("employee", "").strip().lower() != conf["employee"].strip().lower() or iso(row.get("date", "")) < conf["since"]:
            continue
        mark = hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()[:16]
        if seen.get(str(row["id"])) == mark and "draft" not in row.get("status", "").lower():
            continue
        try:
            rep = erp.report(row["id"])
        except (AttributeError, KeyError, requests.HTTPError) as e:  # skip a page that cannot be read; tried again next time
            log.warning("%s could not be read: %s", num[0], type(e).__name__)
            continue
        yield mark, {**rep, "number": num[0], "date": iso(row["date"]), "total": money(row.get("total"))}


def iso(v):
    m = re.search(r"\d{4}-\d\d-\d\d", v)
    if m:
        return m[0]
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4}|\d\d)", v)
    return "%s-%02d-%02d" % (m[3] if len(m[3]) == 4 else "20" + m[3], int(m[1]), int(m[2])) if m else ""


def do_sync(app, erp, conf, state):
    seen = state.setdefault("sync", {})
    for mark, rep in own_reports(erp, conf, seen):
        try:
            app.ask("erp", report=rep)
        except requests.HTTPError as e:
            log.warning("%s was not taken by the app: %s", rep["number"], e.response.status_code)
            continue
        seen[str(rep["id"])] = mark
        store(STATE, state)


def one_run():
    conf, state = load(CONF), load(STATE) or {}
    state.setdefault("reports", {})
    state.setdefault("tries", {})
    app, erp = App(conf), None
    try:
        erp = Erp(conf["erp"], conf.get("create"))
        if time.time() - state.get("alive", 0) > 1200:
            erp.alive()
            state["alive"] = time.time()
            store(STATE, state)
    except SignedOut:
        erp = None
        state["alive"] = 0
    except (requests.RequestException, Problem) as e:
        log.warning("ERP: %s", type(e).__name__)
    jobs = app.ask("jobs", signedIn=erp is not None, create=conf.get("create") is True)
    for kind, job in [("report", j) for j in jobs["reports"]] + [("photos", j) for j in jobs["photos"]]:
        key = kind + " " + job["tripId"]
        try:
            if kind == "report":
                if not erp or conf.get("create") is not True:
                    continue  # stays asked for
                do_report(app, erp, state, job)
            else:
                do_photos(app, conf, job)
            state["tries"].pop(key, None)
        except SignedOut:
            state["alive"], erp = 0, None
        except Problem as e:
            log.warning("%s: %s", key, e)
            state["tries"].pop(key, None)
            app.ask(kind, tripId=job["tripId"], error=str(e))
        except Exception as e:  # no answer, or the drive is away: try again next time, then say so
            log.warning("%s: %s", key, type(e).__name__)
            n = state["tries"][key] = state["tries"].get(key, 0) + 1
            if n >= TRIES:
                state["tries"].pop(key)
                app.ask(kind, tripId=job["tripId"], error="Kinesys or its answer could not be reached. Look in Kinesys before you try again."
                        if kind == "report" else "The photo folder or the photos could not be reached.")
        store(STATE, state)
    for job in jobs.get("have", []):
        try:
            do_seen(app, conf, job)
        except (OSError, requests.RequestException) as e:
            log.warning("looking for photos: %s", type(e).__name__)
    if erp and conf.get("employee") and time.time() - state.get("synced", 0) > 1200:
        do_sync(app, erp, conf, state)
        state["synced"] = time.time()
        store(STATE, state)


def locked():
    f = open(LOCK, "a+")
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return f
    except OSError:
        return None


# ---------------------------------------------------------------- commands

def setup(a):
    os.makedirs(DIR, exist_ok=True)
    private(DIR)
    conf = load(CONF) or {"key": secrets.token_hex(32)}
    conf.update(erp=a.erp.rstrip("/"), folder=a.folder, api=a.api, employee=a.employee, since=a.since)
    conf.setdefault("create", False)
    store(CONF, conf)
    private(CONF)
    print("Saved. Hash of this computer's key (not secret):")
    print(hashlib.sha256(conf["key"].encode()).hexdigest())


def login():
    base = load(CONF)["erp"]
    s = requests.Session()
    s.trust_env = False
    page = s.get(base + "/login", timeout=15)
    token = re.search(r'name="csrf_token"\s+value="([^"]+)"', page.text)
    if not token:
        sys.exit("The sign-in page could not be read.")
    user = input("Kinesys user name: ").strip()
    s.post(base + "/login", data={"csrf_token": token[1], "username": user, "password": getpass.getpass("Kinesys password (hidden while you type): ")}, timeout=15)
    if s.get(base + "/expenses", timeout=15, allow_redirects=False).status_code != 200:
        sys.exit("That did not work. Check the name and password, then run this again. Nothing was saved.")
    os.makedirs(os.path.dirname(SESSION), exist_ok=True)
    store(SESSION, {"base": base, "user": user, "cookies": [{"name": c.name, "value": c.value, "domain": c.domain, "path": c.path} for c in s.cookies]})
    private(SESSION)
    print("Signed in. You can close this window.")


def check():
    conf = load(CONF)
    print("creating reports:", "on" if conf.get("create") is True else "off (ERP is read only)")
    print("photo folder:", "ok" if os.path.isdir(conf["folder"]) else "NOT REACHABLE")
    if conf.get("second"):
        print("second photo folder:", "ok" if os.path.isdir(conf["second"]) else "NOT REACHABLE")
    try:
        Erp(conf["erp"]).get("/expenses")
        print("ERP: signed in")
    except SignedOut:
        print("ERP: NOT SIGNED IN (run: python job.py login)")
    except requests.RequestException as e:
        print("ERP: NOT REACHABLE", type(e).__name__)
    r = requests.post(conf["api"], json={"action": "check"}, headers={"x-pc-token": conf["key"]}, timeout=30)
    print("app:", {200: "ok", 401: "key not accepted yet"}.get(r.status_code, r.status_code))


def preview():
    """Numbers and dates only, so nothing private ends up in a chat or a log."""
    conf = load(CONF)
    erp = Erp(conf["erp"])
    rows = erp.list()
    print(len(rows), "rows; columns:", ", ".join(k for k in rows[0] if k != "id") if rows else "")
    for _, x in own_reports(erp, conf, {}):
        days = sorted(l["date"] for l in x["lines"] if l.get("date"))
        print(x["number"], "|", x["status"], "|", x["date"], "|", days[0] if days else "-", "to", days[-1] if days else "-", "|", len(x["lines"]), "lines |",
              "customer ok" if x.get("customer") else "NO CUSTOMER", "|", "order ok" if x.get("order") else "no order", "|", "total ok" if x["total"] is not None else "NO TOTAL", "| notes", len(x["notes"]), "| types", ",".join(sorted({l.get("type", "?") for l in x["lines"]})))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    q = sub.add_parser("setup")
    q.add_argument("--erp", required=True)
    q.add_argument("--folder", required=True)
    q.add_argument("--api", default=API)
    q.add_argument("--employee", required=True)
    q.add_argument("--since", default="2026-01-01")
    sub.add_parser("create").add_argument("switch", choices=["on", "off"])
    sub.add_parser("second").add_argument("folder")
    for n in ("login", "check", "preview", "run"):
        sub.add_parser(n)
    a = p.parse_args()
    if a.cmd == "setup":
        return setup(a)
    if a.cmd == "create":
        store(CONF, {**load(CONF), "create": a.switch == "on"})
        private(CONF)
        return print("Creating reports is", a.switch)
    if a.cmd == "second":
        folder = None if a.folder == "off" else os.path.abspath(a.folder)
        if folder and not os.path.isdir(folder):
            sys.exit("That folder does not exist.")
        store(CONF, {**load(CONF), "second": folder})
        private(CONF)
        return print("Second photo folder:", folder or "off")
    if a.cmd != "run":
        return {"login": login, "check": check, "preview": preview}[a.cmd]()
    h = logging.handlers.RotatingFileHandler(LOG, maxBytes=200000, backupCount=1, encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
    log.addHandler(h)
    log.setLevel(logging.INFO)
    lock = locked()
    if not lock:
        return
    try:
        one_run()
    except Exception as e:
        log.warning("run: %s", type(e).__name__)
        sys.exit(1)


if __name__ == "__main__":
    main()
