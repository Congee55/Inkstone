// SPDX-License-Identifier: GPL-3.0-only
package client

import "time"

// Destination operations verify the entire previously committed history. They
// get a bounded longer deadline only after an explicit confirmation. Each
// HTTP/SFTP connection retains its own timeout. No uncertain request is replayed.
func OperationBudget(op string, confirmed bool) time.Duration {
	if confirmed {
		switch op {
		case "backup", "replicate", "rotate", "migration-copy", "migration-switch":
			return 30 * time.Minute
		}
	}
	return 120 * time.Second
}
