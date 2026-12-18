//go:build !windows

package main

func checkLocalVaultVolume(path string) error { return nil }
func rejectVaultReparse(path string) error    { return nil }
