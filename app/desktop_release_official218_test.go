package main

import (
	"bytes"
	feed "inkstone/shell/updatefeed"
	"os"
	"testing"
)

func TestOfficial218LegacyProfile(t *testing.T) {
	codec := func(value, _ []byte) ([]byte, error) { return bytes.Clone(value), nil }
	for _, github := range []bool{false, true} {
		old := releaseService{root: t.TempDir(), open: codec, seal: codec}
		p := releasePrefs{GitHub: github, Automatic: true,
			Source: feed.Source{URL: "https://example.com/inkstone-stable.json", Key: "PUAXw+hDiVqStwp00bfsnMmCzPLsSWjMDNVfEq9GYA0="}}
		if github {
			p.Source.URL = feed.GitHubURL
			p.GitHubToken = "github_pat_TEST_ONLY_NEVER_REAL_218"
			p.Preview = true
		}
		if err := old.persist(p); err != nil {
			t.Fatal(err)
		}
		before, err := os.ReadFile(old.file())
		if err != nil {
			t.Fatal(err)
		}
		now := releaseService{root: old.root, officialOnly: true, open: codec, seal: codec}
		q, err := now.read()
		if err != nil || !q.GitHub || q.Automatic != github || q.GitHubToken != p.GitHubToken || q.Preview || q.Source != (feed.Source{}) {
			t.Fatalf("migration: %#v %v", q, err)
		}
		now.prefs = q
		if err = now.automatic(false); err != nil {
			t.Fatal(err)
		}
		after, err := os.ReadFile(old.file())
		if err != nil || !bytes.Equal(before, after) {
			t.Fatal("legacy profile rewritten")
		}
		if q, err = now.read(); err != nil || q.Automatic || q.GitHubToken != p.GitHubToken {
			t.Fatal("opt-out not persisted")
		}
	}
}

func TestOfficialAutomaticDefaultAndOptOut219(t *testing.T) {
	codec := func(value, _ []byte) ([]byte, error) { return bytes.Clone(value), nil }
	now := releaseService{root: t.TempDir(), officialOnly: true, open: codec, seal: codec}
	fresh, err := now.read()
	if err != nil || !fresh.Automatic || !fresh.GitHub || fresh.Source != (feed.Source{}) {
		t.Fatalf("fresh defaults: %#v %v", fresh, err)
	}
	old := releaseService{root: now.root, open: codec, seal: codec}
	if err = old.persist(releasePrefs{GitHub: true}); err != nil {
		t.Fatal(err)
	}
	legacy, err := now.read()
	if err != nil || legacy.Automatic || !legacy.GitHub {
		t.Fatalf("legacy opt-out changed: %#v %v", legacy, err)
	}
	now.prefs = fresh
	if err := now.automatic(false); err != nil {
		t.Fatal(err)
	}
	saved, err := now.read()
	if err != nil || saved.Automatic || !saved.GitHub {
		t.Fatalf("current opt-out changed: %#v %v", saved, err)
	}
}
