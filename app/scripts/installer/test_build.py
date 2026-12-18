"""Regression tests for the actual build; this is not Windows GUI automation."""
from pathlib import Path
import re
import hashlib
import unittest
from build import (HERE, ROOT, MUTEXES, PAYLOAD, project_inputs, restore_uninstaller,
                   setup_filename, unpack, verify_image)


class SetupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.version, cls.data = project_inputs(ROOT)
        cls.image = (ROOT / "dist" / setup_filename(cls.version)).read_bytes()
        cls.stub, cls.blocks = unpack(cls.image)
        cls.source = (HERE / "setup.nsi").read_text("utf-8")
        cls.guard_source = (HERE / "path-preflight.nsh").read_text("utf-8")
        cls.wizard_source = (HERE / "wizard.nsh").read_text("utf-8")

    def test_app_setup_and_uninstaller(self):
        verify_image(self.image, self.version, self.data)

    def test_changed_payload_fails(self):
        for name in PAYLOAD:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "incorrect embedded"):
                verify_image(self.image, self.version, {**self.data, name: b"changed"})

    def test_wrong_version_fails(self):
        with self.assertRaisesRegex(ValueError, "installer version"):
            verify_image(self.image, "91.92.93", self.data)

    def test_installer_crc_and_trailer(self):
        edited = bytearray(self.image)
        edited[len(edited)//2] ^= 1
        with self.assertRaisesRegex(ValueError, "CRC"):
            unpack(edited)
        for invalid in (self.image + b"changed", self.image[:-4]):
            with self.assertRaises(ValueError):
                unpack(invalid)

    def test_uninstaller_crc_and_icon(self):
        uninstaller = restore_uninstaller(self.stub, *self.blocks[-2:])
        with self.assertRaisesRegex(ValueError, "CRC"):
            unpack(uninstaller[:-4] + bytes(4), True)
        with self.assertRaises(ValueError):
            restore_uninstaller(self.stub, self.blocks[-2][:-4], self.blocks[-1])

    def test_native_window_and_receipts(self):
        helper = self.blocks[2]
        for word in ("--inkstone-wizard", "PerMonitorV2", "Microsoft.Windows.Common-Controls",
                     "CreateWindowExW", "SetScrollInfo", "WaitForMultipleObjects",
                     "BeginPaint", "EndPaint", "StretchDIBits", "SaveDC", "RestoreDC",
                     "Inkstone.Installation.Host", "最小化", "关闭", "浏览(&B)…", "取消(&C)",
                     "安装砚记", "卸载砚记", "重新检测", "确认卸载", "保留现有砚记桌面快捷方式"):
            self.assertIn(word.encode("utf-8"), helper)
        self.assertNotIn(b"CreateCoreWebView2Environment", helper)
        uninstaller = restore_uninstaller(self.stub,*self.blocks[-2:])
        _, remove = unpack(uninstaller, True)
        items = [*(self.data[n] for n in PAYLOAD), uninstaller]
        proof = ",".join(hashlib.sha256(part).hexdigest() for part in items)
        self.assertIn(proof.encode("utf-16le"), self.blocks[0])
        self.assertNotIn(proof.encode("utf-16le"), remove[0])
        self.assertEqual(helper,remove[2])
        for script in (self.blocks[0],remove[0]):
            for word in ("CreateFileMappingW","CreateProcessW","WaitForMultipleObjects",
                         "PayloadSHA256","--inkstone-wizard","INK-W01"):
                self.assertIn(word.encode("utf-16le"),script)

    def test_final_approval_and_rollback_order(self):
        self.assertNotIn("MUI_UNPAGE_CONFIRM",self.source)
        self.assertNotIn("nsDialogs",self.source)
        self.assertIn("StrCmp $WResponse 1 0 broken",self.wizard_source)
        self.assertIn("StrCmp $AppOwned 1 0 rollback",self.source)
        self.assertLess(self.source.index("Call VerifyInstalledFiles"),
                        self.source.index("!insertmacro Files DeletePrevious"))
        self.assertIn("!insertmacro Register \"$OldVersion\" \"$OldSize\" \"$OldProof\"",self.source)
        self.assertIn("SetErrorLevel 1603",self.source)
        self.assertIn("RemoveDirectoryW",self.source)

    def test_registry_mutex_and_path_contract(self):
        for mutex in MUTEXES:
            self.assertIn(mutex, (ROOT / "main_windows.go").read_text("utf-8"))
            self.assertIn(mutex, self.source)
        for key in ("InstallMarker", "InstallLocation", "DisplayVersion", "UninstallString",
                    "QuietUninstallString", "EstimatedSize", "NoModify", "NoRepair"):
            self.assertRegex(self.source, rf'WriteReg\w+ HKCU .*?"{key}" ')
        self.assertIn(r'!define APPDIR "$LOCALAPPDATA\Programs\Inkstone"', self.source)
        self.assertIn('RequestExecutionLevel user', self.source)
        self.assertIn('CRCCheck force', self.source)
        self.assertIn('FileExists', self.source)
        self.assertIn('!insertmacro Files RestoreFile', self.source)
        self.assertIn('!insertmacro ProgramFiles RemovePayload', self.source)
        self.assertLess(self.source.index('Call un.CheckRegistrationGone'),
                        self.source.index(r'Delete "$INSTDIR\.inkstone-program"'))
        self.assertEqual(tuple(re.findall(r'(?m)^\s*File "(.+)"$', self.source)), PAYLOAD)
        self.assertNotRegex(self.source, r'(?im)^\s*(?:RMDir\s+/r|WriteReg\w+\s+HKLM|'
                                         r'DeleteReg\w+\s+HKLM|ExecWait|NSISdl::|inetc::|nsExec::)')
        self.assertEqual(re.findall(r"(?m)^\s*ExecWait (.+)$", self.guard_source),
                         [r"""'"$PLUGINSDIR\InkstonePathCheck.exe"' $CheckCode"""]*2)
        self.assertIn('StrCmp $INSTDIR $OldLocation 0 wrong_location', self.guard_source)
        self.assertIn('.inkstone-program', self.source)
        self.assertIn("SetEnvironmentVariableW",
                      self.guard_source)
        self.assertIn('Function ${Prefix}BeginWizard', self.wizard_source)
        self.assertIn('--inkstone-wizard', self.wizard_source)
        self.assertIn('WaitForMultipleObjects', self.wizard_source)
        self.assertIn('Call un.CheckTarget', self.wizard_source)
        self.assertIn('Call VerifyInstalledFiles', self.source)
        self.assertIn('Call CheckTarget', self.wizard_source)
        self.assertNotIn(r"$LOCALAPPDATA\InkstoneNote", self.source)
        for line in self.source.splitlines():
            if re.match(r'^\s*Delete\s+', line):
                self.assertNotRegex(line, r"[*?]")
            if re.match(r"^\s*DeleteRegKey", line):
                self.assertIn("/ifempty HKCU", line)


if __name__ == "__main__":
    unittest.main(verbosity=2)

