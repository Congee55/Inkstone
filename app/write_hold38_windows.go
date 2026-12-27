//go:build windows

package main

import u "inkstone/syncadapters/client"

func needsWriteHold38(q u.Request, r u.Reply) bool {
	if q.Op != "commit" || q.Provider != "webdav" || q.ReadOnly || q.BackupID != "" || q.ReviewID != "" || q.Pair != nil || q.Target != nil || q.Rollback != nil || !resumeLocalRE.MatchString(q.Local) || r.Error == "" || r.ErrorKind == "stale-position" {
		return false
	}
	switch r.WritePhase38 {
	case "confirm", "checkpoint", "manifest":
		return true
	}
	return false
}
