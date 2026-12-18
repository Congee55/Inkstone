package main

import (
	"fmt"
	"io/fs"
	"strings"
	"testing"
)

type file struct {
	attr   uint32
	data   string
	err    error
	alias  string
	locked bool
}

type fixture struct {
	files map[string]file
	vol   map[string]string
}

func (f fixture) get(path string) (file, bool) {
	v, ok := f.files[strings.ToLower(path)]
	return v, ok
}
func (f fixture) add(path string, v file) {
	f.files[strings.ToLower(path)] = v
}
func (f fixture) mkdir(path string) {
	for _, p := range prefixes(path) {
		f.add(p, file{attr: attrDir})
	}
}
func (f fixture) attrs(path string) (uint32, error) {
	v, ok := f.get(path)
	if !ok {
		return 0, fs.ErrNotExist
	}
	return v.attr, v.err
}
func (f fixture) longName(path string) (string, error) {
	v, ok := f.get(path)
	if !ok {
		return "", fs.ErrNotExist
	}
	if v.alias != "" {
		return v.alias, nil
	}
	return path, v.err
}
func (f fixture) volume(drive string) string {
	return f.vol[strings.ToUpper(drive)]
}
func (f fixture) empty(path string) (bool, error) {
	v, ok := f.get(path)
	if !ok {
		return false, fs.ErrNotExist
	}
	if v.locked {
		return false, fs.ErrPermission
	}
	for fpath := range f.files {
		if !same(fpath, path) && belowOrEqual(fpath, path) {
			return false, nil
		}
	}
	return true, nil
}
func (f fixture) receiptMatches(path string) (bool, error) {
	m, ok := f.get(path)
	if !ok {
		return false, fs.ErrNotExist
	}
	return m.data == receipt, m.err
}
func fake() fixture {
	f := fixture{files: make(map[string]file), vol: map[string]string{"C:\\": "disk-1", "D:\\": "disk-2", "E:\\": "disk-1"}}
	f.mkdir("C:\\Users\\砚记 QA\\AppData\\Local")
	f.mkdir("D:\\Programs")
	return f
}
func account() context {
	return context{
		local:        "C:\\Users\\砚记 QA\\AppData\\Local",
		profile:      "C:\\Users\\砚记 QA",
		profilesRoot: "C:\\Users",
		protected: []string{
			"C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\ProgramData",
			"C:\\Users\\Public", "C:\\Users\\砚记 QA\\AppData\\Roaming", "D:\\Profiles\\Other",
		},
		exact:  []string{"C:\\Users\\砚记 QA\\Documents", "C:\\Users\\砚记 QA\\Downloads"},
		vaults: []string{"D:\\私人笔记"},
	}
}

func TestCandidateNames(t *testing.T) {
	c := account()
	tables := []struct {
		path string
		want int
	}{
		{defaultDir(c), ok},
		{"D:\\Programs\\Inkstone 自定义", ok},
		{"D:\\Apps\\名@称", ok},
		{"D:\\Apps\\砚", ok},
		{"D:\\Apps\\" + strings.Repeat("砚", 193), badSyntax},
		{"C:\\", badSyntax},
		{"D:", badSyntax},
		{"D:/Apps/Inkstone", badSyntax},
		{"D:Apps\\Inkstone", badSyntax},
		{"\\Apps\\Inkstone", badSyntax},
		{"\\\\Server\\Share\\Inkstone", badSyntax},
		{"\\\\?\\D:\\Apps\\Inkstone", badSyntax},
		{"D:\\A\\..\\Inkstone", badSyntax},
		{"D:\\A\\\\Inkstone", badSyntax},
		{"D:\\A\\Inkstone\\", badSyntax},
		{"D:\\A\\Inkstone.", badSyntax},
		{"D:\\A\\Inkstone ", badSyntax},
		{"D:\\A\\Inkstone:ads", badSyntax},
		{"D:\\A\\Ink\"stone", badSyntax},
		{"D:\\A\\Ink\x00stone", badSyntax},
		{"D:\\A\\R\u202EV", badSyntax},
		{"D:\\NUL.txt\\Inkstone", badSyntax},
		{"D:\\APP\\COM¹", badSyntax},
		{"D:\\APP\\LPT4.backup", badSyntax},
		{"D:\\APP\\COM12", ok},
		{"Z:\\Apps\\Inkstone", notFixed},
	}
	for _, tc := range tables {
		t.Run(tc.path, func(t *testing.T) {
			if got := inspect(fake(), c, tc.path, first); got != tc.want {
				t.Fatalf("got %d, want %d", got, tc.want)
			}
		})
	}
}

func TestProtectedLocations(t *testing.T) {
	c := account()
	tables := []struct {
		path string
		want int
	}{
		{"C:\\Windows\\App\\Inkstone", protectedPath},
		{"E:\\Windows\\App\\Inkstone", protectedPath},
		{"C:\\Program Files (x86)\\App\\Inkstone", protectedPath},
		{"C:\\ProgramData\\Inkstone", protectedPath},
		{"C:\\Users", protectedPath},
		{"C:\\Users\\砚记 QA", protectedPath},
		{"C:\\Users\\Other\\App\\Inkstone", protectedPath},
		{"E:\\Users\\Other\\App\\Inkstone", protectedPath},
		{"D:\\Profiles\\Other\\Inkstone", protectedPath},
		{"C:\\Users\\砚记 QA\\Apps\\Inkstone", ok},
		{"C:\\Users\\砚记 QA\\Documents", protectedPath},
		{"C:\\Users\\砚记 QA\\Downloads", protectedPath},
		{c.local, protectedPath},
		{programRoot(c), protectedPath},
		{c.local + "\\Wrong\\Inkstone", protectedPath},
		{stateHome(c) + "\\Inside", protectedPath},
		{"E:" + stateHome(c)[2:] + "\\Inside", protectedPath},
		{"D:\\PRIVATE\\Other", ok},
		{"D:\\SYSTEM VOLUME INFORMATION\\Inkstone", protectedPath},
		{"D:\\$Recycle.Bin\\Inkstone", protectedPath},
		{"D:\\私人笔记", vaultPath},
		{"D:\\私人笔记\\Attachments\\Inkstone", vaultPath},
		{"D:\\私人笔记副本\\Inkstone", ok},
		{"D:\\NormalFolder", ok},
	}
	for _, tc := range tables {
		t.Run(tc.path, func(t *testing.T) {
			if got := inspect(fake(), c, tc.path, first); got != tc.want {
				t.Fatalf("got %d, want %d", got, tc.want)
			}
		})
	}
	c.vaultUncertain = true
	if a, b := inspect(fake(), c, "D:\\Programs\\Inkstone", first), inspect(fake(), c, defaultDir(c), first); a != vaultUnknown || b != ok {
		t.Fatalf("unreadable vault config = %d/%d", a, b)
	}
	c.vaultUncertain, c.profilesUncertain = false, true
	if a, b := inspect(fake(), c, "D:\\Programs\\Inkstone", first), inspect(fake(), c, defaultDir(c), first); a != profileUnknown || b != ok {
		t.Fatalf("unreadable profile list = %d/%d", a, b)
	}
}

func TestRejectEachAncestorAndRealVaultMarker(t *testing.T) {
	c := account()
	path := "D:\\Programs\\Apps\\Inkstone"
	for _, ancestor := range prefixes(path) {
		t.Run(ancestor+" reparse or file", func(t *testing.T) {
			f := fake()
			f.mkdir(path)
			for _, test := range []struct {
				attr uint32
				code int
			}{
				{attrDir | attrReparse, reparse}, {attrReparse, reparse}, {0x20, wrongType},
			} {
				f.add(ancestor, file{attr: test.attr})
				if got := inspect(f, c, path, first); got != test.code {
					t.Fatalf("attr=%#x: %d expected %d", test.attr, got, test.code)
				}
			}
		})
		t.Run(ancestor+" vault marker", func(t *testing.T) {
			for _, sign := range vaultIndicators {
				f := fake()
				f.mkdir(path)
				f.add(ancestor+"\\"+sign, file{})
				if got := inspect(f, c, path, first); got != vaultPath {
					t.Fatalf("marker %s: got %d", sign, got)
				}
			}
		})
	}
	f := fake()
	f.mkdir(path)
	f.add("D:\\Programs\\Apps", file{attr: attrDir, alias: "D:\\Programs\\Full app name"})
	if a := inspect(f, c, path, first); a != aliasPath {
		t.Fatalf("short alias: %d", a)
	}
}

func TestEmptyDirectoryAndRegistrationReceipt(t *testing.T) {
	c := account()
	path := "D:\\Programs\\Inkstone"
	for name, init := range map[string]struct {
		fixture              func(fixture)
		first, owned, remove int
	}{
		"empty":       {func(f fixture) {}, ok, ok, receiptMissing},
		"unreadable":  {func(f fixture) { f.add(path, file{attr: attrDir, locked: true}) }, pathIO, pathIO, receiptMissing},
		"foreign":     {func(f fixture) { f.add(path+"\\index.html", file{}) }, nonempty, receiptMissing, receiptMissing},
		"old staging": {func(f fixture) { f.add(path+"\\.inkstone-setup", file{attr: attrDir | attrReparse}) }, pendingStage, pendingStage, pendingStage},
		"valid receipt": {func(f fixture) {
			f.add(path+"\\"+receiptName, file{data: receipt})
			f.add(path+"\\foreign.txt", file{})
		}, nonempty, ok, ok},
		"forged receipt":  {func(f fixture) { f.add(path+"\\"+receiptName, file{data: receipt + "#not-existing"}) }, nonempty, receiptMissing, receiptMissing},
		"reparse receipt": {func(f fixture) { f.add(path+"\\"+receiptName, file{attr: attrReparse, data: receipt}) }, nonempty, reparse, reparse},
		"reparse payload": {func(f fixture) {
			f.add(path+"\\"+receiptName, file{data: receipt})
			f.add(path+"\\index.html", file{attr: attrReparse})
		}, nonempty, reparse, reparse},
		"same-named directory": {func(f fixture) { f.add(path+"\\"+receiptName, file{data: receipt}); f.mkdir(path + "\\Inkstone.exe") }, nonempty, wrongType, wrongType},
	} {
		t.Run(name, func(t *testing.T) {
			f := fake()
			f.mkdir(path)
			init.fixture(f)
			for m, want := range map[mode]int{first: init.first, owned: init.owned, remove: init.remove} {
				if got := inspect(f, c, path, m); got != want {
					t.Errorf("%s: got %d, want %d", m, got, want)
				}
			}
		})
	}
	f := fake()
	f.mkdir(defaultDir(c))
	f.add(defaultDir(c)+"\\Inkstone.exe", file{})
	for _, tc := range []struct {
		path string
		mode mode
		want int
	}{
		{defaultDir(c), legacy, ok},
		{defaultDir(c), owned, receiptMissing},
		{defaultDir(c), remove, receiptMissing},
		{path, legacy, badDestination},
	} {
		t.Run(fmt.Sprintf("%s-%s", tc.path, tc.mode), func(t *testing.T) {
			if got := inspect(f, c, tc.path, tc.mode); got != tc.want {
				t.Fatalf("got %d, want %d", got, tc.want)
			}
		})
	}
}
