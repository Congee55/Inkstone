//go:build !windows && !linux && !darwin

package syncadapters

import (
	core "inkstone/synccore"
	"os"
)

func lockFile(*os.File) error { return core.ErrUnsupported }
