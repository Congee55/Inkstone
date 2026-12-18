package main

import (
	"io"
	"reflect"
	"strings"
	"testing"
)

func TestInstallDownloadReportsActualBytesAndStaysBounded(t *testing.T) {
	var measured []int64
	counter := &agentDownloadCounter{source: io.LimitReader(strings.NewReader("unexpected extra data"), 5), notify: func(got int64) { measured = append(measured, got) }}
	chunk := make([]byte, 2)
	var result strings.Builder
	for {
		n, err := counter.Read(chunk)
		result.Write(chunk[:n])
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if result.String() != "unexp" || !reflect.DeepEqual(measured, []int64{2, 4, 5}) {
		t.Fatalf("received=%q measurements=%v", result.String(), measured)
	}
}
