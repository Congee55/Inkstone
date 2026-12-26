//go:build windows

// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// A transient child owns the native registration, so lost callbacks, app crashes,
// timeout or a closed parent pipe cannot create a long-lived registration. Windows
// automatically deregisters every service when its registering process exits.
const DiscoveryHelperArg = "--inkstone-mdns-presence"

func beginPresence(spec presenceSpec) (func(), bool) {
	if _, _, _, e := spec.interfaceAndPort(); e != nil {
		return nil, false
	}
	exe, e := os.Executable()
	if e != nil {
		return nil, false
	}
	ctx, cancel := context.WithDeadline(context.Background(), time.Unix(spec.Until, 0))
	cmd := exec.CommandContext(ctx, exe, DiscoveryHelperArg)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	in, e := cmd.StdinPipe()
	if e != nil {
		cancel()
		return nil, false
	}
	out, e := cmd.StdoutPipe()
	if e != nil {
		in.Close()
		cancel()
		return nil, false
	}
	if e = cmd.Start(); e != nil {
		in.Close()
		out.Close()
		cancel()
		return nil, false
	}
	ready := make(chan bool, 1)
	done := make(chan struct{})
	go func() {
		b := make([]byte, 6)
		_, e := io.ReadFull(out, b)
		ready <- e == nil && string(b) == "READY\n"
		cmd.Wait()
		close(done)
		cancel()
	}()
	var once sync.Once
	stop := func() {
		once.Do(func() {
			in.Close()
			go func() {
				select {
				case <-done:
				case <-time.After(1500 * time.Millisecond):
					cancel()
				}
			}()
		})
	}
	if e = json.NewEncoder(in).Encode(spec); e != nil {
		stop()
		return nil, false
	}
	select {
	case ok := <-ready:
		if ok {
			return stop, true
		}
	case <-ctx.Done():
	case <-time.After(3200 * time.Millisecond):
	}
	stop()
	return nil, false
}

type serviceRegistration struct {
	Version, Index                    uint32
	Instance, Callback, Context, Cred uintptr
	Unicast                           int32
}

// RunDiscoveryHelper is only used as a short-lived child. No settings, vault,
// network storage, log files or GUI are opened by this execution mode.
func RunDiscoveryHelper() {
	rd := bufio.NewReaderSize(os.Stdin, 512)
	line, e := rd.ReadSlice('\n')
	if e != nil || len(line) > 300 {
		return
	}
	var spec presenceSpec
	if json.Unmarshal(line, &spec) != nil {
		return
	}
	ip, idx, port, e := spec.interfaceAndPort()
	if e != nil {
		return
	}
	dll := windows.NewLazySystemDLL("dnsapi.dll")
	makeI, freeI, reg, dereg := dll.NewProc("DnsServiceConstructInstance"), dll.NewProc("DnsServiceFreeInstance"), dll.NewProc("DnsServiceRegister"), dll.NewProc("DnsServiceDeRegister")
	for _, p := range []*windows.LazyProc{makeI, freeI, reg, dereg} {
		if p.Find() != nil {
			return
		}
	}
	name, _ := windows.UTF16PtrFromString(spec.Label + "." + DiscoveryType + ".local")
	host, _ := windows.UTF16PtrFromString(spec.Label + ".local")
	b := [4]byte{ip[0], ip[1], ip[2], ip[3]}
	instance, _, _ := makeI.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(host)), uintptr(unsafe.Pointer(&b[0])), 0, uintptr(port), 0, 0, 0, 0, 0)
	runtime.KeepAlive(name)
	runtime.KeepAlive(host)
	runtime.KeepAlive(b)
	if instance == 0 {
		return
	}
	// The input and potential callback buffers stay valid for the entire lifetime of this
	// dedicated child. Incomplete async requests are cleaned by the OS on process exit.
	status := make(chan uint32, 4)
	cb := windows.NewCallback(func(code, event, copy uintptr) uintptr {
		if copy != 0 && copy != instance {
			freeI.Call(copy)
		}
		select {
		case status <- uint32(code):
		default:
		}
		return 0
	})
	req := &serviceRegistration{Version: 1, Index: uint32(idx), Instance: instance, Callback: cb}
	var pin runtime.Pinner
	pin.Pin(req)
	defer func() { runtime.KeepAlive(req); pin.Unpin() }()
	value, _, _ := reg.Call(uintptr(unsafe.Pointer(req)), 0)
	if value != uintptr(windows.DNS_REQUEST_PENDING) {
		freeI.Call(instance)
		return
	}
	closed := make(chan struct{})
	go func() { rd.ReadByte(); close(closed) }()
	deadline := time.NewTimer(time.Until(time.Unix(spec.Until, 0)))
	defer deadline.Stop()
	select {
	case code := <-status:
		if code != 0 {
			return
		}
	case <-closed:
		return
	case <-deadline.C:
		return
	}
	if _, e = fmt.Fprint(os.Stdout, "READY\n"); e != nil {
		return
	}
	select {
	case <-closed:
	case <-deadline.C:
	}
	value, _, _ = dereg.Call(uintptr(unsafe.Pointer(req)), 0)
	if value == uintptr(windows.DNS_REQUEST_PENDING) {
		select {
		case <-status:
			freeI.Call(instance)
		case <-time.After(900 * time.Millisecond):
		}
	}
}
