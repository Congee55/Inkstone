//go:build windows

package main

import (
	"errors"

	"golang.org/x/sys/windows/registry"
)

// The user's own Startup Apps entry. Never touch HKLM, StartupApproved,
// another program's entry or Windows' per-user enable/disable overrides.
const desktopRunKey = `Software\Microsoft\Windows\CurrentVersion\Run`
const desktopRunName = "InkstoneNote"

type desktopWindowsLogin struct{}

func desktopRunValue(k registry.Key) (string, error) {
	value, kind, err := k.GetStringValue(desktopRunName)
	if errors.Is(err, registry.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if kind != registry.SZ || value == "" {
		return "", errors.New("启动项格式异常，未作修改")
	}
	return value, nil
}

func (desktopWindowsLogin) read() (string, error) {
	k, err := registry.OpenKey(registry.CURRENT_USER, desktopRunKey, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	defer k.Close()
	return desktopRunValue(k)
}

func (desktopWindowsLogin) replace(previous, next string) error {
	var k registry.Key
	var err error
	if next == "" {
		k, err = registry.OpenKey(registry.CURRENT_USER, desktopRunKey, registry.QUERY_VALUE|registry.SET_VALUE)
	} else {
		k, _, err = registry.CreateKey(registry.CURRENT_USER, desktopRunKey, registry.QUERY_VALUE|registry.SET_VALUE)
	}
	if err != nil {
		return err
	}
	defer k.Close()
	actual, err := desktopRunValue(k)
	if err != nil {
		return err
	}
	if actual != previous {
		return errors.New("启动项已被其他程序更改，请重新打开设置")
	}
	if next == "" {
		return k.DeleteValue(desktopRunName)
	}
	return k.SetStringValue(desktopRunName, next)
}
