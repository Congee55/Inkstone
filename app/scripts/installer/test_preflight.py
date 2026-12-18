"""Execute the emitted CheckTarget routing with mocked Win32/child results.

The Go validator's filesystem policy is tested separately. This NSIS test
runs the preprocessed instructions, not a Windows installer/GUI.
"""
from dataclasses import dataclass, field
from pathlib import Path
import os
import re
import subprocess
import tempfile
import unittest

from build import HERE, program, setup_filename

LOCAL = "C:\\Users\\QA 用户\\AppData\\Local"
OLD = LOCAL + "\\Programs\\Inkstone"
CUSTOM = "D:\\软件\\砚记测试"
OWNER = "InkstoneNote.Setup.9cfb8816"
TOKENS = re.compile(r'''\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\s;]+))''')
VARIABLE = re.compile(r"\$([A-Za-z_][A-Za-z_0-9]*|\d+)")
ENV_KEYS = ("INKSTONE_SETUP_PATH", "INKSTONE_SETUP_MODE")


@dataclass
class Input:
    destination: str = OLD
    raw_choice: str = OLD
    status: int = 2
    entries: dict = field(default_factory=dict)
    child_code: int | None = 0
    env_failing: str = ""


def preprocess():
    with tempfile.TemporaryDirectory(prefix="inkstone-setup-test-") as t:
        stage = Path(t)
        opts = "/" if os.name == "nt" else "-"
        (stage / "build.nsh").write_text(
            f'!define VERSION "0.2.7"\n!define SIZE_KB "1"\n!define PAYLOAD_PROOF "test"\n!define SETUP_FILE "{setup_filename("0.2.7")}"\n',
            encoding="ascii")
        for name in ("setup.nsi", "path-preflight.nsh", "wizard.nsh"):
            src = (HERE / name).read_text("utf-8")
            # Real compilation enters the un.* namespace and defines the
            # selector. User-mode -PPO does not, so supply it in this fixture.
            if name == "path-preflight.nsh":
                for macro in ("Registration", "Preflight"):
                    token = f'!insertmacro {macro} "un."'
                    assert src.count(token) == 1
                    src = src.replace(token, f'!define __UNINSTALL__\n{token}\n!undef __UNINSTALL__')
            (stage / name).write_text(src, encoding="utf-8")
        return subprocess.check_output([
            program("MAKENSIS", "makensis"), opts+"NOCONFIG", opts+"PPO", opts+"INPUTCHARSET",
            "UTF8", "setup.nsi"], cwd=stage).decode("utf-8-sig")


class VM:
    def __init__(self, source, inp):
        self.inp = inp
        self.functions = {}
        names = ("ReadRegistration", "CheckTarget", "ClearPathInput")
        for fn, body in re.findall(r"(?mi)^Function ([\w.]+)\s*$([\s\S]*?)^FunctionEnd\s*$", source):
            if fn.removeprefix("un.") not in names:
                continue
            labels, ops = {}, []
            for line in body.splitlines():
                line = line.strip()
                if not line or line.startswith(("!", ";")):
                    continue
                if line.endswith(":"):
                    labels[line[:-1].casefold()] = len(ops)
                else:
                    ops.append([next(g for g in m.groups() if g is not None)
                                for m in TOKENS.finditer(line.split(";", 1)[0])])
            # The compiler supplies a Return at FunctionEnd.
            ops.append(["Return"])
            self.functions[fn.casefold()] = ops, labels
        self.regs = {"LOCALAPPDATA": LOCAL, "INSTDIR": inp.destination,
                     "PathChoice": inp.raw_choice, "PLUGINSDIR": "C:\\Temp\\Setup QA"}
        self.environment, self.child_calls = {}, []
        self.stack, self.calls = [], []
        self.error = False

    def value(self, value):
        return VARIABLE.sub(lambda m: self.regs.get(m.group(1), ""), value)

    def put(self, key, val):
        self.regs[key[1:]] = str(val)

    def call(self, code):
        if code.startswith("advapi32::RegOpenKeyExW("):
            self.put("$0", self.inp.status)
            self.put("$1", 555 if self.inp.status == 0 else 0)
        elif code == "advapi32::RegCloseKey(p r1)i":
            assert self.value("$1") == "555"
        elif m := re.fullmatch(r'kernel32::SetEnvironmentVariableW\(w"([^"]+)",(?:w r([01])|(p0))\)i(?:\.r2)?', code):
            key, reg, clearing = m.groups()
            assert key in ENV_KEYS
            if clearing:
                self.environment.pop(key, None)
            elif self.inp.env_failing == key:
                self.put("$2", 0)
            else:
                self.environment[key] = self.value("$" + reg)
                self.put("$2", 1)
        else:
            raise AssertionError(code)

    def run(self, name):
        fn, pc = name.casefold(), 0
        number = lambda x: int(x or "0", 16 if "0x" in x else 10)
        for _ in range(5000):
            ops, labels = self.functions[fn]
            op, *a = ops[pc]
            op = op.casefold()
            nxt = pc + 1

            def jump(label=""):
                if label in ("", "0"):
                    return pc + 1
                return pc + int(label) if label[0] in "+-" else labels[label.casefold()]

            if op in ("setshellvarcontext", "setregview"):
                assert a[0] in ("current", "64")
            elif op == "clearerrors":
                self.error = False
            elif op == "iferrors":
                nxt = jump((a+[""])[0 if self.error else 1])
            elif op == "strcpy":
                src = self.value(a[1])
                start = number(self.value(a[3])) if len(a) == 4 else 0
                count = number(self.value(a[2])) if len(a) >= 3 else 0
                src = src[start:]
                self.put(a[0], src[:count] if count else src)
            elif op == "intop":
                x, y = number(self.value(a[1])), number(self.value(a[3]))
                self.put(a[0], {"&": lambda: x&y, "+": lambda: x+y}[a[2]]())
            elif op in ("strcmp", "strcmps", "intcmp"):
                x, y = map(self.value, a[:2])
                if op == "strcmp":
                    x, y = x.casefold(), y.casefold()
                if op == "intcmp":
                    x, y = number(x), number(y)
                    select = 0 if x == y else 1 if x < y else 2
                else:
                    select = 0 if x == y else 1
                nxt = jump((a[2:]+[""]*3)[select])
            elif op == "goto":
                nxt = jump(a[0])
            elif op == "push":
                self.stack.append(self.value(a[0]))
            elif op == "pop":
                self.put(a[0], self.stack.pop())
            elif op == "exch":
                if a:
                    self.stack[-1], self.regs[a[0][1:]] = self.value(a[0]), self.stack[-1]
                else:
                    self.stack[-1], self.stack[-2] = self.stack[-2], self.stack[-1]
            elif op == "call":
                self.calls.append((fn, nxt))
                if a[0].startswith(":"):
                    nxt = jump(a[0][1:])
                else:
                    fn, nxt = a[0].casefold(), 0
            elif op in ("readregstr", "readregdword"):
                assert a[1] == "HKCU"
                self.put(a[0], self.inp.entries.get(a[3], ""))
            elif op == "system::call":
                self.call(self.value(a[0]))
            elif op == "execwait":
                assert self.value(a[0]) == '"C:\\Temp\\Setup QA\\InkstonePathCheck.exe"'
                self.child_calls.append(tuple(self.environment[k] for k in ENV_KEYS))
                if self.inp.child_code is not None:
                    self.put(a[1], self.inp.child_code)
                else:
                    self.error = True
            elif op == "return":
                if not self.calls:
                    assert not self.stack and not self.environment
                    return number(self.regs["CheckCode"]), self.child_calls
                fn, nxt = self.calls.pop()
            else:
                raise AssertionError((fn, op, a))
            pc = nxt
        raise AssertionError("preflight did not terminate")


def registered(path, version):
    return {"InstallMarker": OWNER, "InstallLocation": path, "DisplayVersion": version}


class PreflightTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = preprocess()

    def check(self, inp, rc, calls, un=False):
        got = VM(self.source, inp).run("un.CheckTarget" if un else "CheckTarget")
        self.assertEqual(got, (rc, calls))

    def test_first_install_receives_exact_custom_unicode(self):
        self.check(Input(destination=CUSTOM, raw_choice=CUSTOM), 0, [(CUSTOM, "first")])
        self.check(Input(), 0, [(OLD, "first")])
        self.check(Input(destination=CUSTOM, raw_choice=CUSTOM, child_code=18013), 18013, [(CUSTOM, "first")])
        self.check(Input(destination=CUSTOM, raw_choice="D:\\App\\bad:name"), 18003,
                   [("D:\\App\\bad:name", "first")])

    def test_registered_repair_only_at_old_location(self):
        for path, version, mode in ((OLD,"0.2.6","legacy-fixed"), (OLD,"0.2.7","owned"), (CUSTOM,"0.2.7","owned"),
                                    (CUSTOM,"0.2.6","owned")):
            with self.subTest(path=path, version=version):
                self.check(Input(destination=path, raw_choice=path, status=0, entries=registered(path,version)),
                           0, [(path,mode)])
        self.check(Input(destination=CUSTOM, raw_choice=CUSTOM, status=0, entries=registered(OLD,"0.2.7")), 18003, [])
        self.check(Input(status=0, entries=registered(OLD,"0.3.0")), 1638, [])
        self.check(Input(status=0, entries={"InstallMarker":"foreign"}), 18004, [])
        self.check(Input(status=5), 18005, [])

    def test_uninstall_requires_exact_registration_and_own_receipt_check(self):
        self.check(Input(destination=CUSTOM, raw_choice=CUSTOM, status=0, entries=registered(CUSTOM,"0.2.7")),
                   0, [(CUSTOM,"uninstall")], un=True)
        self.check(Input(destination=CUSTOM, raw_choice=CUSTOM, status=0, entries=registered(CUSTOM,"0.2.7"),child_code=18015),
                   18015, [(CUSTOM,"uninstall")], un=True)
        self.check(Input(status=0, entries=registered(CUSTOM,"0.2.7")), 18003, [], un=True)
        self.check(Input(), 18004, [], un=True)

    def test_path_helper_failure_closes_and_clears_handoff(self):
        self.check(Input(child_code=None), 18008, [(OLD, "first")])
        for missing in ENV_KEYS:
            self.check(Input(env_failing=missing), 18008, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)

