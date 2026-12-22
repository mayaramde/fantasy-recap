"""The one-off championship pop-up (site/template.html): opens once per device in Week 16 only, goes before
"Who are you?", and carries Maya's approved copy word for word. The finale module runs in node with a stub dialog."""
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

SRC = (Path(__file__).resolve().parent.parent / "site" / "template.html").read_text()
_M = SRC.index("  const FINALE = {")
MODULE = SRC[_M:SRC.index("\n  })();\n", _M) + 8]
CSS = SRC[SRC.index("  /* The championship pop-up (one-off"):SRC.index("  /* the split win-probability bar")]

STUBS = r"""
const handlers = {}, parts = {}, attrs = {}, log = [];
const part = (k) => (parts[k] = parts[k] || { hidden: false, scrollTop: 50, textContent: '', innerHTML: '', added: 0, insertAdjacentHTML() { this.added += 1; } });
const dlg = {
  open: false, innerHTML: '', shown: 0,
  showModal: S.noModal ? undefined : function () { this.open = true; this.shown += 1; },
  close() { this.open = false; handlers.close(); },
  focus() { log.push('focus'); },
  blur() {},
  setAttribute(k, v) { attrs[k] = v; },
  addEventListener(k, f) { handlers[k] = f; },
  getBoundingClientRect: () => ({ left: 10, right: 100, top: 10, bottom: 100 }),
  querySelector: part,
  querySelectorAll: () => [part('one'), part('two')],
};
const store = S.store || {};
const localStorage = {
  getItem(k) { if (S.blocked) throw new Error('blocked'); return k in store ? store[k] : null; },
  setItem(k, v) { if (S.blocked) throw new Error('blocked'); store[k] = v; },
};
const document = { querySelector: () => (dlg.open || S.otherDialog ? {} : null) };
const $ = () => dlg, esc = (s) => String(s), noMotion = () => !!S.reduced, HEADSHOT_URL = (id) => `/${id}.png`;
const LIVE = S.live === undefined ? { week: 16, games: [{ key: '2-6' }] } : S.live;
const TEAMS = { 2: { manager: 'Amie', team_name: 'JSN Derulo' }, 6: { manager: 'Kyra', team_name: '(Foot)Balls Deep' } };
const viewingAs = { greet() { log.push('greet'); } };
const route = () => { log.push('route'); finale.show(); viewingAs.greet(); };
const press = (fin) => handlers.click({ target: { closest: () => ({ dataset: { fin } }) } });
"""


@unittest.skipUnless(shutil.which("node"), "node not installed")
class FinaleBehavior(unittest.TestCase):
    def run_js(self, body, **setup):
        js = f"const S = {json.dumps(setup)};\n{STUBS}\n{MODULE}\n{body}"
        out = subprocess.run(["node", "-e", js], capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def shown(self, **setup):
        return self.run_js("finale.show(); process.stdout.write(JSON.stringify([dlg.shown, dlg.innerHTML !== '']));", **setup)

    def test_opens_in_week_16_with_the_final_on_the_board(self):
        self.assertEqual(self.shown(), [1, True])

    def test_renders_nothing_otherwise(self):
        for setup in ({"live": None}, {"live": {"week": 15, "games": [{"key": "2-6"}]}},
                      {"live": {"week": 17, "games": [{"key": "2-6"}]}}, {"live": {"week": 16, "games": [{"key": "1-5"}]}},
                      {"live": {"week": 16}}, {"noModal": True}, {"store": {"ffg-finale-2026": "1"}}, {"otherDialog": True}):
            with self.subTest(setup):
                self.assertEqual(self.shown(**setup), [0, False])

    def test_once_per_device_and_once_per_load_when_storage_is_blocked(self):
        body = "finale.show(); dlg.close(); finale.show(); process.stdout.write(JSON.stringify([dlg.shown, store]));"
        self.assertEqual(self.run_js(body), [1, {"ffg-finale-2026": "1"}])
        self.assertEqual(self.run_js(body, blocked=True), [1, {}])

    def test_every_way_out_asks_who_she_is(self):
        outside = "handlers.click({ target: dlg, clientX: 1, clientY: 1 });"
        for leave in ("press('close');", outside, f"press('next'); {outside}", "press('next'); press('close');"):
            with self.subTest(leave):
                got = self.run_js(f"finale.show(); {leave} process.stdout.write(JSON.stringify([dlg.open, log.filter((x) => x === 'greet').length]));")
                self.assertEqual(got, [False, 1])

    def test_a_refresh_that_landed_behind_it_is_drawn_on_close(self):
        got = self.run_js("finale.show(); finale.redrawOnClose(); log.length = 0; press('close'); process.stdout.write(JSON.stringify([log, dlg.shown]));")
        self.assertEqual(got, [["route", "greet"], 1])

    def test_a_tap_on_the_dialogs_own_edge_keeps_it_open(self):
        self.assertTrue(self.run_js("finale.show(); handlers.click({ target: dlg, clientX: 50, clientY: 50 }); process.stdout.write(JSON.stringify(dlg.open));"))

    def test_step_two(self):
        body = ("finale.show(); log.length = 0; press('next'); process.stdout.write(JSON.stringify("
                "[parts.one.hidden, parts.two.hidden, parts.two.scrollTop, attrs['aria-labelledby'], log, (part('.fin-conf').innerHTML.match(/<i /g) || []).length]));")
        self.assertEqual(self.run_js(body), [True, False, 0, "finale-h2", ["focus"], 34])
        self.assertEqual(self.run_js(body, reduced=True)[-1], 0)

    def test_nine_flowers_and_the_label(self):
        body = ("finale.show(); const said = []; for (let i = 0; i < 11; i += 1) { press('flower'); said.push(part('.fin-hint').textContent); }"
                "process.stdout.write(JSON.stringify([part('[data-flowers]').added, said]));")
        n, said = self.run_js(body)
        self.assertEqual(n, 9)
        self.assertEqual(said, ["Too kind", "One more?"] + ["Getting pricey"] * 6 + ["It's a garden"] * 3)

    def test_copy_is_word_for_word(self):
        html = self.run_js("finale.show(); process.stdout.write(JSON.stringify(dlg.innerHTML));")
        text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "\n", html))
        for line in ("Here lies", "MAYA'S", "TITLE RUN", "Week 1 to Week 15", "Survived by her bench", "Leave a flower",
                     "A statement from management", "It is with a heavy heart that your web designer writes this.",
                     "She has been brutally drop-kicked out of title contention, on the website she built, and then had to build the winners a pop-up about it.",
                     "Thank you for entertaining my neurodivergent passions and leaning all the way into this website. The ESPN app was right there. You chose this.",
                     "Marty the cat is fine. Marty has not been told.", "Fine. Who made the final?", "The championship",
                     "Amie No. 2 seed, 8-6", "Kyra No. 1 seed, 11-3", "Congrats, JSN Derulo and (Foot)Balls Deep.",
                     "You deserve it. One of those names is about to be league champion, and the rest of us will have to say it out loud with respect.",
                     "Weeks 16 and 17, combined points. Nobody gets to celebrate early.",
                     "As for the rest of us: see you in March for the madness.", "Let them fight"):
            self.assertIn(line, text)
        self.assertNotIn("—", html)
        for pid in ("4430878", "4429795"):
            self.assertIn(f'src="/{pid}.png"', html)


class FinaleWiring(unittest.TestCase):
    def test_goes_before_who_are_you_and_never_on_top(self):
        self.assertRegex(SRC, r"finale\.show\(\);\s*viewingAs\.greet\(\);")
        self.assertIn("function greet() { if (!finale.isOpen() && ", SRC)
        self.assertIn('<dialog id="finale-dialog"', SRC[:SRC.index('<main id="main"')])

    def test_live_refresh_leaves_it_alone(self):
        picking = re.search(r"const picking = .*;", SRC).group(0)
        self.assertIn("getElementById('finale-dialog')", picking)
        self.assertIn("if (liveView && finale.isOpen()) finale.redrawOnClose();", SRC)

    def test_does_not_read_the_projected_bracket(self):
        self.assertNotIn("SEASON", MODULE)

    def test_css_is_scoped_and_only_the_two_tints_are_not_tokens(self):
        rules = re.sub(r"/\*.*?\*/", "", CSS, flags=re.S)
        for line in rules.splitlines():
            if line.startswith("  .") or line.startswith("    ."):
                self.fail(f"unscoped rule: {line}")
        self.assertEqual(set(re.findall(r"#[0-9a-f]{6}\b", rules + MODULE)), {"#a9b8ff", "#8ea0ff"})
        self.assertIn("#finale-dialog[open] { display: flex", CSS)  # display on a closed dialog would show it

    def test_all_motion_is_opt_in(self):
        before = CSS[:CSS.index("@media (prefers-reduced-motion: no-preference)")]
        self.assertNotIn("animation", before)


if __name__ == "__main__":
    unittest.main()
