"""Compile and audit the x64 offline setup. No code from a vault is packaged."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PAYLOAD = ("Inkstone.exe", "index.html", "使用说明.txt", "THIRD-PARTY-NOTICES.txt")
MARKER = b"\xef\xbe\xad\xdeNullsoftInst"
MUTEXES = (r"Local\InkstoneNote.1.9cfb8816", r"Local\InkstoneNote.Setup.9cfb8816")


def setup_filename(version):
    return f"Inkstone-{version}-Setup-x64.exe"


def require(condition, what):
    if not condition:
        raise ValueError(what)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def exe_header(data, name, require_manifest=True):
    require(len(data) >= 64 and data[:2] == b"MZ", name + ": not a PE")
    offset = struct.unpack_from("<I", data, 0x3C)[0]
    require(offset + 94 < len(data) and data[offset:offset + 6] == b"PE\0\0\x64\x86",
            name + ": not amd64")
    require(struct.unpack_from("<H", data, offset + 24)[0] == 0x20B and
            struct.unpack_from("<H", data, offset + 24 + 68)[0] == 2,
            name + ": not a Windows GUI PE32+")
    if require_manifest:
        require(b"asInvoker" in data and b"requireAdministrator" not in data,
                name + ": expected per-user manifest")


def project_inputs(root):
    dist = root / "dist"
    version = json.loads((root / "package.json").read_text("utf-8"))["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "invalid project version")
    lock = json.loads((root / "package-lock.json").read_text("utf-8"))
    require(version == lock["version"] == lock["packages"][""]["version"], "stale lock file")
    data = {name: (dist / name).read_bytes() for name in PAYLOAD[:2]}
    data[PAYLOAD[2]] = (root / PAYLOAD[2]).read_text("utf-8-sig").replace("\n", "\r\n").encode("utf-8-sig")
    # Preserve the installed ownership/proof scheme, and don't claim an
    # arbitrary older LICENSE file already present in the destination.
    # The standalone EXE still carries the complete license in an existing,
    # owned notice file. ZIPs also include it separately as LICENSE.
    project_license = (root / "LICENSE").read_bytes()
    require(b"GNU GENERAL PUBLIC LICENSE" in project_license, "project license missing")
    data[PAYLOAD[3]] = b"Inkstone project license: GPL-3.0-only\n\n" + project_license + b"\n\nThird-party licenses remain separate:\n\n" + (root / PAYLOAD[3]).read_bytes()
    require(all(data.values()), "missing installer content")
    app, page = data[PAYLOAD[0]], data[PAYLOAD[1]]
    exe_header(app, PAYLOAD[0])
    manifest = (root / "shell/app.manifest").read_bytes()
    require(manifest in app and f'version="{version}.0"'.encode() in manifest,
            "rebuild the Windows manifest and executable")
    require(page in app and version.encode() in page, "renderer and executable do not match")
    require(version.encode() in data[PAYLOAD[2]], "update 使用说明.txt before release")
    return version, data


def program(key, default):
    path = shutil.which(os.environ.get(key, default))
    if not path:
        raise FileNotFoundError(f"Install {default} and add it to PATH or set {key}.")
    return str(Path(path).resolve())


def unpack(image, uninstaller=False):
    """Parse our NSIS 3.11 non-solid Deflate streams, including the uninstall data.
    A 7-Zip listing alone doesn't necessarily expose the generated uninstaller.
    """
    pos = image.find(MARKER) - 4
    require(pos >= 512 and pos + 28 < len(image), "invalid NSIS header")
    flags, magic, header_len, total = struct.unpack_from("<I16sII", image, pos)
    require(magic == MARKER and flags == (9 if uninstaller else 8), "unexpected NSIS mode/CRC flags")
    require(pos + total == len(image), "unexpected data outside the NSIS payload")
    require(zlib.crc32(image[512:-4]) == struct.unpack_from("<I", image, len(image)-4)[0],
            "NSIS CRC mismatch")
    blocks, i = [], pos + 28
    while i < len(image) - 4:
        size, = struct.unpack_from("<I", image, i)
        length = size & 0x7FFFFFFF
        i += 4
        require(0 < length <= len(image) - i - 4, "bad NSIS stream length")
        block = image[i:i+length]
        if size >> 31:
            inflater = zlib.decompressobj(-15)
            block = inflater.decompress(block, 128 << 20)
            require(inflater.eof and not inflater.unused_data, "damaged/oversize Deflate stream")
        blocks.append(block)
        i += length
    require(blocks and len(blocks[0]) == header_len and i == len(image)-4, "bad script length")
    return image[:pos], blocks


def restore_uninstaller(stub, patch, packed):
    # WriteUninstaller stores icon replacements followed by its own NSIS data.
    result = bytearray(stub)
    i = 0
    while i + 4 <= len(patch):
        size, = struct.unpack_from("<I", patch, i)
        i += 4
        if not size:
            require(i == len(patch), "unexpected icon patch trailer")
            return bytes(result) + packed
        require(i+4+size <= len(patch), "incomplete icon patch")
        offset, = struct.unpack_from("<I", patch, i)
        i += 4
        require(offset+size <= len(stub), "invalid icon patch address")
        result[offset:offset+size] = patch[i:i+size]
        i += size
    raise ValueError("missing icon patch terminator")


def verify_image(image, version, data, expected_guard=None):
    head, blocks = unpack(image)
    exe_header(head, "Setup.exe")
    require(version.encode("utf-16le") in head, "installer version does not match")
    require("砚记 · Windows 安装向导".encode("utf-16le") in head, "installer metadata does not match")
    require(len(blocks) == 9, "unexpected number of setup streams")
    system, native_guard = blocks[1:3]
    exe_header(native_guard, "InkstonePathCheck.exe")
    require(b"--inkstone-wizard" in native_guard and b"PerMonitorV2" in native_guard and
            b"Microsoft.Windows.Common-Controls" in native_guard, "missing native wizard manifest or UI")
    require(b"INKSTONE_SETUP_PATH" in native_guard and b"INKSTONE_SETUP_MODE" in native_guard,
            "wrong path-validation helper")
    if expected_guard is not None:
        require(native_guard == expected_guard, "path helper payload does not match its build")
    for i, name in enumerate(PAYLOAD, 3):
        require(data[name] == blocks[i], f"incorrect embedded {name}")
    uninstaller = restore_uninstaller(head, blocks[-2], blocks[-1])
    uhead, ub = unpack(uninstaller, True)
    exe_header(uhead, "Uninstall.exe")
    require(len(ub) == 3 and ub[1] == system and ub[2] == native_guard,
            "uninstaller must include the identical path validator and System.dll")
    for header in (blocks[0], ub[0]):
        for word in (*MUTEXES, "InstallLocation", "UninstallString", "InstallMarker",
                     "InkstonePathCheck.exe", "INKSTONE_SETUP_PATH", ".inkstone-program", *PAYLOAD):
            require(word.encode("utf-16le") in header, f"missing setup contract: {word}")
    require("--inkstone-login".encode("utf-16le") in ub[0], "missing startup cleanup guard")
    for label in ("/CHECK", "INK-P00", "INK-P%02d", "RegOpenKeyExW", "PayloadSHA256", "--inkstone-wizard"):
        require(label.encode("utf-16le") in blocks[0], "missing diagnostic: " + label)
    proof = ",".join(digest(x) for x in [*(data[n] for n in PAYLOAD), uninstaller])
    require(proof.encode("utf-16le") in blocks[0], "invalid per-file install receipt")
    require("--inkstone-wizard".encode("utf-16le") in ub[0], "missing removal wizard")
    return uninstaller, {"System.dll": system, "InkstonePathCheck.exe": native_guard}


def verify_file(path, version, data, seven, guard=None):
    image = path.read_bytes()
    uninstaller, bundled = verify_image(image, version, data, guard)
    with tempfile.TemporaryDirectory(prefix="inkstone-audit-") as td:
        # Independent extraction: 7-Zip need not interpret every NSIS opcode.
        subprocess.run([seven, "x", "-y", "-o" + td, str(path)], check=True, stdout=subprocess.PIPE)
        files = [p for p in Path(td).rglob("*") if p.is_file()]
        expected = {**data, **bundled}
        require({p.name for p in files} == set(expected) and len(files) == len(expected),
                "unexpected 7-Zip content; use the full 7-Zip 25.01 build")
        for file in files:
            require(file.read_bytes() == expected[file.name], "7-Zip mismatch: " + file.name)
    print("PASS per-user amd64 installer / uninstaller, both CRCs, payload parity, 7-Zip extraction")
    print(digest(data["Inkstone.exe"]), "Inkstone.exe")
    print(digest(bundled["InkstonePathCheck.exe"]), "InkstonePathCheck.exe (both, temporary)")
    print(digest(uninstaller), "Uninstall.exe (reconstructed)")
    print(digest(image), path.name, len(image))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify existing setup without rebuilding")
    args = parser.parse_args()
    version, data = project_inputs(ROOT)
    dist = ROOT / "dist"
    output = dist / setup_filename(version)
    seven = program("SEVENZIP", "7z")
    if args.check:
        verify_file(output, version, data, seven)
        return
    compiler = program("MAKENSIS", "makensis")
    opt = "/" if os.name == "nt" else "-"
    ver = subprocess.check_output([compiler, opt+"VERSION"]).decode(errors="replace").strip()
    require(re.match(r"^v?3\.11(?:\D|$)", ver), "use NSIS 3.11 with amd64-unicode support")
    print("NSIS", ver, flush=True)
    with tempfile.TemporaryDirectory(dir=dist, prefix=".setup-build-") as td:
        stage = Path(td)
        for name, raw in data.items():
            (stage / name).write_bytes(raw)
        for name in ("setup.nsi", "path-preflight.nsh", "wizard.nsh"):
            shutil.copyfile(HERE / name, stage / name)
        shutil.copyfile(ROOT / "shell/app.ico", stage / "app.ico")
        helper = stage / "InkstonePathCheck.exe"
        env = {**os.environ, "GOOS": "windows", "GOARCH": "amd64", "CGO_ENABLED": "0"}
        # Same resource builder as the main application. Generate the .syso
        # for this target only; never leave helper resources in the checkout.
        manifest = (ROOT / "shell/app.manifest").read_text("utf-8")
        manifest = (manifest.replace("Inkstone.Note", "Inkstone.Setup")
                    .replace("砚记 · 本地笔记", "砚记 · 安装与卸载")
                    .replace(">System</dpiAwareness>", ">PerMonitorV2,PerMonitor</dpiAwareness>")
                    .replace("</assembly>", '<dependency><dependentAssembly><assemblyIdentity type="win32" '
                        'name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" '
                        'publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency></assembly>'))
        (stage / "wizard.manifest").write_text(manifest, encoding="utf-8")
        (stage / "wizard.json").write_text(json.dumps({
            "RT_GROUP_ICON":{"#2":{"0000":"app.ico"}},
            "RT_MANIFEST":{"#1":{"0000":"wizard.manifest"}}
        }),encoding="utf-8")
        native = {k:v for k,v in os.environ.items() if k not in ("GOOS","GOARCH","CGO_ENABLED")}
        subprocess.run(["go", "-C", str(ROOT/"scripts/tools/go-winres"), "run", "-mod=readonly", "github.com/tc-hib/go-winres", "make",
                        "--in", str(stage/"wizard.json"), "--arch","amd64",
                        "--out", str(stage/"wizard")], cwd=ROOT, env=native, check=True)
        syso = stage/"wizard_windows_amd64.syso"
        require(syso.is_file(), "missing native wizard resources")
        # A private module copy keeps the package path stable for -trimpath
        # without modifying sources, even during concurrent builds.
        pkg = stage / "scripts" / "installer" / "pathguard"
        pkg.mkdir(parents=True)
        (stage/"go.mod").write_text("module inkstone\n\ngo 1.27.5\n\nrequire golang.org/x/sys v0.51.0\n", encoding="utf-8")
        shutil.copyfile(ROOT/"go.sum",stage/"go.sum")
        for source in (HERE/"pathguard").glob("*.go"):
            if not source.name.endswith("_test.go"):
                shutil.copyfile(source,pkg/source.name)
        shutil.copyfile(syso,pkg/syso.name)
        env["GOWORK"] = "off"
        required_kb = (sum(map(len, data.values()))+1023)//1024 + 8192
        subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-mod=readonly",
                        f"-ldflags=-H=windowsgui -s -w -X main.minimumKB={required_kb}", "-o", str(helper),
                        "./scripts/installer/pathguard"], cwd=stage, env=env, check=True)
        guard = helper.read_bytes()
        size = (sum(len(v) for v in data.values()) + len(guard) + 1023)//1024 + 384
        # A receipt for the generated uninstaller cannot live in that same
        # uninstaller. The proof is consumed solely by the install section;
        # the audit below verifies that the second pass DID NOT change it.
        def compile_setup(uninstall_sha):
            proof = ",".join([*(digest(data[n]) for n in PAYLOAD), uninstall_sha])
            (stage / "build.nsh").write_text(
                f'!define VERSION "{version}"\n!define SIZE_KB "{size}"\n'
                f'!define PAYLOAD_PROOF "{proof}"\n'
                f'!define SETUP_FILE "{output.name}"\n', encoding="ascii")
            subprocess.run([compiler, opt+"NOCONFIG", opt+"V2", opt+"WX", opt+"INPUTCHARSET",
                            "UTF8", "setup.nsi"], cwd=stage, check=True)
        compile_setup("0"*64)
        stub, blocks = unpack((stage/output.name).read_bytes())
        compile_setup(digest(restore_uninstaller(stub,*blocks[-2:])))
        verify_file(stage / output.name, version, data, seven, guard)
        os.replace(stage / output.name, output)


if __name__ == "__main__":
    main()

