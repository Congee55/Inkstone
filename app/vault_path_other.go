//go:build !windows

package main

import "os"

func openVaultSharedRead(path string) (*os.File, error) { return os.Open(path) }

func checkLocalVaultVolume(path string) error { return nil }
func rejectVaultReparse(path string) error    { return nil }

func atomicVaultRename(src, dst string, _ os.FileInfo) error { return os.Rename(src, dst) }
