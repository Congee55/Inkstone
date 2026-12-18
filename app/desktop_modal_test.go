package main

import (
	"errors"
	"testing"
)

func TestDesktopModalDeferredOnce(t *testing.T) {
	var gate desktopModals
	var ui func()
	var invoked int
	dispatch := func(f func()) { ui = f }
	refused := func() (any, error) { t.Fatal("nested call entered"); return nil, nil }
	first, err := gate.submit(true, dispatch, func() (any, error) {
		invoked++
		if _, err := gate.submit(true, dispatch, refused); err == nil {
			t.Fatal("nested picker not blocked")
		}
		read, err := gate.submit(false, nil, func() (any, error) { return "busy", nil })
		if err != nil || read.Value != "busy" {
			t.Fatal("status read stalled while picker was open")
		}
		return "合成测试目录", nil
	})
	if err != nil || ui == nil || invoked != 0 || first.Ticket == "" || first.Value != nil {
		t.Fatalf("synchronous picker or bad ticket: %+v %v", first, err)
	}
	if r, err := gate.take(first.Ticket); err != nil || r.Ticket != first.Ticket || r.Value != nil {
		t.Fatal("pending picker disclosed a result")
	}
	for _, ticket := range []string{"", first.Ticket + "wrong"} {
		if _, err := gate.take(ticket); err == nil {
			t.Fatal("accepted wrong ticket")
		}
	}
	ui()
	if invoked != 1 {
		t.Fatal("dispatch did not run exactly once")
	}
	got, err := gate.take(first.Ticket)
	if err != nil || got.Ticket != "" || got.Value != "合成测试目录" {
		t.Fatalf("missing result %+v %v", got, err)
	}
	if _, err = gate.take(first.Ticket); err == nil {
		t.Fatal("replayed consumed ticket")
	}
}
func TestDesktopModalErrorsCancelAndNonModal(t *testing.T) {
	var gate desktopModals
	var ui func()
	dispatch := func(f func()) { ui = f }
	want := errors.New("合成故障")
	bad, err := gate.submit(true, dispatch, func() (any, error) { return nil, want })
	if err != nil {
		t.Fatal(err)
	}
	ui()
	canceled, err := gate.submit(true, dispatch, func() (any, error) { return nil, nil })
	if err != nil || canceled.Ticket == bad.Ticket {
		t.Fatal("ticket reused or jammed")
	}
	ui()
	if r, err := gate.take(canceled.Ticket); err != nil || r.Value != nil || r.Ticket != "" {
		t.Fatal("cancel must return null, not an error")
	}
	if _, err := gate.take(bad.Ticket); !errors.Is(err, want) {
		t.Fatal("failure not routed to original ticket")
	}
	r, err := gate.submit(false, nil, func() (any, error) { return 123, nil })
	if err != nil || r.Value != 123 || r.Ticket != "" {
		t.Fatal("non-modal RPC should stay synchronous")
	}
}
