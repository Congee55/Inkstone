package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"strings"
)

const (
	notWritable            = 18019
	noSpace                = 18020
	wrongPayload           = 18021
	unreadablePayload      = 18022
	post              mode = "post"
)

// SHA-256, in payload order, from the actual released NSIS streams. v0.2.6's
// hotfix changed only the generated uninstaller. Do not infer file ownership
// from a recognizable name, a directory receipt or a version string alone.
var legacyProofs = map[string][]string{
	"0.2.6": {
		"750fdcd4b9f81ecd5f53705a737c133fd87e064f12caa9f980f13c0f8b9d530d,f4599d44c4fba2779ce145f526d1c4f5a4b240a78bb0a5089bd26c01ada3438c,b9ce797d35396661810969083a7cd1377d8b8573f6b0cebb6d0cc24c46be06bd,4c6db937d3c5d942a9796b22d3ffe827e302b51e0785560300061d4c8dca4f5c,6c68e5f5bfa4177dd384bbd630fc6c5df88edd7d25e0dd2d3471a8a5686fa584",
		"750fdcd4b9f81ecd5f53705a737c133fd87e064f12caa9f980f13c0f8b9d530d,f4599d44c4fba2779ce145f526d1c4f5a4b240a78bb0a5089bd26c01ada3438c,b9ce797d35396661810969083a7cd1377d8b8573f6b0cebb6d0cc24c46be06bd,4c6db937d3c5d942a9796b22d3ffe827e302b51e0785560300061d4c8dca4f5c,67abcd674a0afcaee4058c8111c8c18e99fa0ecefdd6f0c96127898364b2300d",
	},
	"0.2.7": {"f79b20304a41a3d447d99cac41839d221858598e677b64dc2ffd08bb0aee59b1,f5727157432217c2f6bb77e80c2afe4aaa9c6858ebe08b8654fdf1c0c14118f8,172c0f998ed005e30ea450c32f7a441181ef7905280549ce60bb94812a50d205,4c6db937d3c5d942a9796b22d3ffe827e302b51e0785560300061d4c8dca4f5c,bc4f71fdb0466efb512f322dd8b562b62a1cd70a81972468f9b2ba3293b0a386"},
	"0.2.8": {"f1077af79b114c9efbc1cc27ea8b88a3224f1cee5188d42a4ac6172c0330f56b,ea2328e6acd84da46f061fc4e5914f83b0324172dc705b5b5790f97aa502b2a1,c6baff8a46dd1603f3b0d7501766bbd3970ac2a6577cfe6e62719cee2e024ba0,4c6db937d3c5d942a9796b22d3ffe827e302b51e0785560300061d4c8dca4f5c,5d651343803cf029aa421dcd736f07decd2ca2f50386357f4ed692134257b914"},
}

func streamSHA(r io.Reader) (string, error) {
	h := sha256.New()
	if _, err := io.Copy(h, r); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Missing components are recoverable during repair/removal; validation
// immediately after installation requires every file to be present.
func verifyPayload(version, proof string, all bool, read func(name string) (string, error)) int {
	allowed := legacyProofs[version]
	if proof != "" {
		allowed = []string{proof}
	}
	if len(allowed) == 0 {
		return wrongPayload
	}
	candidates := make([][]string, 0, len(allowed))
	for _, p := range allowed {
		parts := strings.Split(p, ",")
		if len(parts) != len(payload) {
			return wrongPayload
		}
		for _, part := range parts {
			if len(part) != sha256.Size*2 {
				return wrongPayload
			}
			if _, err := hex.DecodeString(part); err != nil {
				return wrongPayload
			}
		}
		candidates = append(candidates, parts)
	}
	for i, name := range payload {
		sum, err := read(name)
		if errors.Is(err, fs.ErrNotExist) && !all {
			continue
		}
		if err != nil {
			return unreadablePayload
		}
		left := candidates[:0]
		for _, c := range candidates {
			if c[i] == sum {
				left = append(left, c)
			}
		}
		candidates = left
		if len(candidates) == 0 {
			return wrongPayload
		}
	}
	return ok
}
