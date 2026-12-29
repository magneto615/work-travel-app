"""python test_job.py: runs job.py against a pretend ERP and a pretend app on this computer only."""
import hashlib, json, os, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
T = tempfile.mkdtemp(); os.environ["WORKPC_HOME"] = T; FOLDER = os.path.join(T, "Photos"); os.mkdir(FOLDER)
PIC = b"\xff\xd8" + b"x" * 5000
E = {"made": 0, "signed": True, "mode": "", "posts": []}; A = {"jobs": {"reports": [], "photos": []}, "got": [], "signed": None}

ROWS = [(4, "SR 26-004", "Pat Lee", "2026-02-01", "Closed"), (7, "SR 26-007", "Pat Lee", "2026-03-06", "Closed"), (8, "SR 26-008", "Pat Lee", "2026-12-01", "Draft"), (9, "SR 26-009", "Someone Else", "2026-04-01", "Closed"), (6, "SR 25-090", "Pat Lee", "2025-12-30", "Closed"), (5, "ER 26-001", "Pat Lee", "2026-05-01", "Closed")]
def listing(): return ("<table id=grid><thead><tr><th>Report</th><th>Employee</th><th>Date</th><th>Status</th><th>Total</th></tr></thead><tbody>" + "".join('<tr><td><a href="/expenses/%d">%s</a></td><td>%s</td><td>%s</td><td>%s</td><td>$1,200.50</td></tr>' % (i, n, e, d, s) for i, n, e, d, s in ROWS) + "</tbody></table>").encode()
REP = b"""<h1>SR 26-007 <span class="chip">Closed</span></h1><form id="xform"><div class="row"><div><label>Date</label><input name="report_date" value="2026-03-06" disabled></div><div><label>Sales order</label><select disabled><option value=""></option><option value="4" selected>SPQ 26-001</option></select></div><div><label>Customer</label><a href="/contacts/1">Acme &amp; Co - Troy, MI</a></div><div><label>Customer contact</label><select><option value="9" selected>Sam Roe</option></select></div></div>
<table id="xlines"><tbody><tr><td><input type=hidden name="line_key" value="1"><select name="stype_1"><option value="service" selected>Service</option></select><select name="ptype_1"><option value="1" selected>Time</option></select><input name="d_1" value="2026-03-03"><input name="desc_1" value="Day 1 - Service"><input name="st_1" value="08:00"><input name="en_1" value="17:30"><input name="sh_1" value="8:00"><input name="sh_1" value="1:30"></td></tr>
<tr><td><input type=hidden name="line_key" value="2"><input name="d_2" value="2026-03-05"><input name="desc_2" value="Hotel"><input name="v_2" value="Inn"><input name="amt_2" value="1,120.50"></td></tr></tbody></table><textarea name="notes">&lt;p&gt;March 3&lt;/p&gt;&lt;p&gt;Installed &amp;amp; tested&lt;/p&gt;</textarea></form>"""
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, code, body=b"", **h):
        self.send_response(code); [self.send_header(k, v) for k, v in h.items()]; self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path.startswith("/pic"): return self.out(200, PIC if "bad" not in self.path else PIC[:9])
        if not E["signed"]: return self.out(302, Location="/login?next=/")
        if self.path == "/expenses/new": return self.out(200, b'<form><input name="csrf_token" value="tok"><select name="kind"><option value="service">' if E["mode"] != "changed" else b"other")
        if self.path in ("/expenses/7", "/expenses/8"): E["read"] = E.get("read", 0) + 1; return self.out(200, REP)
        if self.path == "/expenses/4" and not E["posts"]: return self.out(200, b"<h1>broken</h1>")
        if self.path.startswith("/expenses/"): return self.out(200, b"<h1>\n SR 27-0%02d <span>Draft</span></h1>" % int(self.path.split("/")[-1]) if E["mode"] != "nonumber" else b"<h1>?</h1>")
        self.out(200, listing())
    def do_POST(self):
        b = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/api":
            if hashlib.sha256(self.headers["x-pc-token"].encode()).hexdigest() != A["hash"]: return self.out(401, b"{}")
            b = json.loads(b)
            if b["action"] == "check": return self.out(200, b"{}")
            if b["action"] == "jobs": A["signed"] = b["signedIn"]; return self.out(200, json.dumps(A["jobs"]).encode())
            if A.get("down"): return self.out(500, b"{}")
            A["got"].append(b); return self.out(200, b'{"ok":true}')
        E["posts"].append((self.path, b.decode())); E["made"] += 1
        if E["mode"] == "drop": self.connection.close(); return
        self.out(302, Location="/expenses/%d" % E["made"])

srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
B = "http://127.0.0.1:%d" % srv.server_port
job = lambda *a: subprocess.run([sys.executable, "-W", "ignore", os.path.join(HERE, "job.py"), *a], capture_output=True, text=True)
bad = 0
def ok(c, m, x=""):
    global bad; bad += not c; print("ok  " if c else "FAIL", m, "" if c else x)
def run(reports=(), photos=()):
    A["jobs"] = {"reports": list(reports), "photos": list(photos)}; A["got"] = []; r = job("run"); return A["got"]
r = job("setup", "--erp", B, "--folder", FOLDER, "--employee", "Pat Lee", "--api", B + "/api"); A["hash"] = r.stdout.split()[-1]
ok(json.load(open(T + "/.worktravel/config.json"))["key"] not in r.stdout, "setup never prints the key")
os.mkdir(T + "/.kinesys"); R = lambda t, at="1": {"tripId": t, "askedAt": at}
def conf(**k): c = json.load(open(T + "/.worktravel/config.json")); c.update(k); json.dump(c, open(T + "/.worktravel/config.json", "w"))
def state(**k): s = json.load(open(T + "/.worktravel/state.json")); s.update(k); json.dump(s, open(T + "/.worktravel/state.json", "w"))
got = run([R("a")]); ok(not got and A["signed"] is False and E["made"] == 0, "signed out: waits and says so", got)
json.dump({"base": B, "user": "u", "cookies": [{"name": "s", "value": "v", "domain": "127.0.0.1", "path": "/"}]}, open(T + "/.kinesys/session.json", "w"))
ok("signed in" in job("check").stdout and "app: ok" in job("check").stdout, "check")
got = run([R("a")]); reps = [g["report"] for g in got]; one7 = reps[0] if reps else {}
ok(not E["posts"] and E["made"] == 0, "READ ONLY: a confirmation in the app creates nothing", E["posts"])
ok([x["number"] for x in reps] == ["SR 26-007", "SR 26-008"], "own service reports of 2026 only, an unreadable one is skipped", reps)
ok(one7.get("customer") == "Acme & Co - Troy, MI" and one7["order"] == "SPQ 26-001" and one7["contact"] == "Sam Roe" and one7["status"] == "Closed" and one7["total"] == 1200.5 and one7["notes"] == "March 3\nInstalled & tested", "header read", one7)
ok(one7["lines"] == [{"date": "2026-03-03", "group": "Service", "type": "Time", "desc": "Day 1 - Service", "from": "08:00", "to": "17:30", "hours": 9.5}, {"date": "2026-03-05", "desc": "Hotel", "vendor": "Inn", "amount": 1120.5}], "lines read", one7.get("lines"))
state(synced=0); got = run(); ok([g["report"]["number"] for g in got] == ["SR 26-008"], "next time only Drafts again", got)
ROWS[1] = ROWS[1][:4] + ("Confirmed",); state(synced=0); ok(len(run()) == 2, "a changed report is read again"); ok(run() == [], "not more than every 20 minutes")
p = job("preview").stdout; ok("SR 26-007" in p and "Acme" not in p and "Inn" not in p and "Installed" not in p, "preview names no customer", p)
sys.path.insert(0, HERE); import job as J
try: J.Erp(B).create(); ok(False, "create refuses by itself")
except J.Problem: ok(not E["posts"], "create refuses by itself")
ok("read only" in job("check").stdout, "check says read only"); job("create", "on"); ok(json.load(open(T + "/.worktravel/config.json"))["create"] is True and "reports: on" in job("check").stdout, "switch on")
got = run([R("a")]); ok(got == [{"action": "report", "tripId": "a", "number": "SR 27-001", "id": 1}], "creates one Draft", got)
ok(E["posts"] == [("/expenses/new", "csrf_token=tok&kind=service")], "sends only the New report form", E["posts"])
got = run([R("a")]); ok(E["made"] == 1 and got[0]["number"] == "SR 27-001", "asked again: same Draft")
A["down"] = 1; run([R("b")]); A["down"] = 0; got = run([R("b")]); ok(E["made"] == 2 and got[0]["id"] == 2, "app away after creating: no second Draft", E["made"])
E["mode"] = "drop"; got = run([R("c")]); ok(not got and E["made"] == 3, "answer lost"); E["mode"] = ""
got = run([R("c")]); ok(E["made"] == 3 and "may or may not" in got[0]["error"], "answer lost: asks to look, creates nothing", got)
got = run([R("c", "2")]); ok(E["made"] == 4 and got[0].get("id") == 4, "after Try again: creates", got)
E["mode"] = "changed"; got = run([R("d")]); ok(E["made"] == 4 and "changed" in got[0]["error"], "changed page: nothing created", got)
E["mode"] = "nonumber"; got = run([R("d", "2")]); ok(E["made"] == 5 and "could not be read" in got[0]["error"], "number unreadable", got); E["mode"] = ""
got = run([R("d", "3")]); ok(E["made"] == 5 and got[0]["id"] == 5, "number read later, same Draft", got)
P = lambda n, files, t="a": {"tripId": t, "number": n, "files": files}; F = lambda i, name, **k: {"id": i, "name": name, "size": len(PIC), "url": B + "/pic", **k}
one, two = "2027-01-12 093000.jpg", "2027-01-12 093000 ab12c.jpg"
got = run([], [P("SR 27-001", [F("1", one), F("2", two)])]); ok(got == [{"action": "photos", "tripId": "a", "sent": ["1", "2"]}] and sorted(os.listdir(FOLDER + "/SR 27-001")) == sorted([one, two]) and open(FOLDER + "/SR 27-001/" + one, "rb").read() == PIC, "photos copied", got)
got = run([], [P("SR 27-001", [F("1", one)])]); ok(got[0]["sent"] == ["1"], "copied earlier counts as copied")
open(FOLDER + "/SR 27-001/" + one, "wb").write(b"mine"); got = run([], [P("SR 27-001", [F("1", one)])]); ok("different file" in got[0]["error"] and open(FOLDER + "/SR 27-001/" + one, "rb").read() == b"mine", "never replaces a file", got)
got = run([], [P("../x", [F("1", one)])]); ok("error" in got[0] and sorted(os.listdir(T)) == [".kinesys", ".worktravel", "Photos"], "bad folder name refused", got)
got = run([], [P("SR 27-002", [F("1", "../../a.jpg"), F("2", one, url="http://example.com/pic"), F("3", one, url=B + "/pic?bad")])]); ok("error" in got[0] and not os.path.exists(FOLDER + "/SR 27-002"), "bad name, other site, cut-off file refused", got)
D2 = T + "/Desk"; ok(job("second", D2).returncode != 0, "second folder must exist"); os.mkdir(D2); job("second", D2)
got = run([], [P("SR 27-003", [F("1", one), F("2", two)])]); ok(got[0]["sent"] == ["1", "2"] and all(sorted(os.listdir(r + "/SR 27-003")) == sorted([one, two]) for r in (FOLDER, D2)), "copied to both folders", got)
os.remove(D2 + "/SR 27-003/" + one); got = run([], [P("SR 27-003", [F("1", one)])]); ok(got[0]["sent"] == ["1"] and os.path.exists(D2 + "/SR 27-003/" + one), "missing in one folder only: filled in", got)
open(D2 + "/SR 27-003/" + one, "wb").write(b"mine"); got = run([], [P("SR 27-003", [F("1", one)])]); ok("different file" in got[0]["error"] and open(D2 + "/SR 27-003/" + one, "rb").read() == b"mine", "never replaces a file there either", got)
H1 = lambda *f, n="SR 27-003": {"tripId": "a", "number": n, "files": [{"id": i, "size": s, "gone": g} for i, s, g in f]}
def seen(*h): A["jobs"] = {"reports": [], "photos": [], "have": list(h)}; A["got"] = []; job("run"); return A["got"]
ok(seen(H1(("2", len(PIC), False))) == [], "photo still there: nothing said"); os.rename(D2 + "/SR 27-003/" + two, D2 + "/SR 27-003/pump.jpg"); ok(seen(H1(("2", len(PIC), False))) == [], "renamed: still there")
os.remove(D2 + "/SR 27-003/pump.jpg"); got = seen(H1(("2", len(PIC), False), ("5", 77, True))); ok(got == [{"action": "seen", "tripId": "a", "gone": ["2"], "back": []}], "removed: said once", got); ok(seen(H1(("2", len(PIC), True))) == [], "known as removed: quiet")
ok(sorted(os.listdir(D2 + "/SR 27-003")) == [one], "a removed photo does not come back by itself"); os.remove(FOLDER + "/SR 27-003/" + two)
got = run([], [P("SR 27-003", [F("2", two, again=True)])]); ok(got[0]["sent"] == ["2"] and os.path.exists(D2 + "/SR 27-003/" + two) and not os.path.exists(FOLDER + "/SR 27-003/" + two), "put back: second folder only", got)
got = seen(H1(("2", len(PIC), True))); ok(got and got[0]["back"] == ["2"], "back again: said", got)
ok(seen(H1(("2", 9, False), n="SR 27-009"))[0]["gone"] == ["2"], "whole report folder removed"); os.rename(D2, D2 + "x"); ok(seen(H1(("2", len(PIC), False))) == [], "folder away: nothing is marked"); os.rename(D2 + "x", D2)
job("second", "off"); os.rename(FOLDER, FOLDER + "2"); n = [len(run([], [P("SR 27-001", [F("9", two)])])) for _ in range(5)]; ok(n == [0, 0, 0, 0, 1], "drive away: tries five times, then says so", n)
ok("tok" not in open(T + "/.worktravel/job.log").read() and "http" not in open(T + "/.worktravel/job.log").read(), "log holds no keys or links")
print("bad", bad); sys.exit(bool(bad))
