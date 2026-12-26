//go:build !windows

// SPDX-License-Identifier: GPL-3.0-only
package client

func beginPresence(p presenceSpec) (func(), bool) { return nil, false }
