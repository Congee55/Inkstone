package main

import (
	"context"
	"encoding/json"
	"inkstone/syncadapters/client"
	"io"
	"os"
	"time"
)

func main() {
 if len(os.Args)==3&&os.Args[2]=="sync-pipe35"{session35(os.Args[1],os.Stdin,os.Stdout);return}
	// Host-channel mode is selected only by the native process launcher, never by a renderer request.
	if len(os.Args) == 3 && os.Args[2] == "device-pair-claim-v1" {
		var q client.Request
		if json.NewDecoder(io.LimitReader(os.Stdin, 256<<10)).Decode(&q) != nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		v, g := client.ClaimPairedDevice(ctx, os.Args[1], q)
		json.NewEncoder(os.Stdout).Encode(struct {
			Reply client.Reply
			Grant *client.DeviceEnrollment
		}{v, g})
		return
	}
	if len(os.Args) == 3 && (os.Args[2] == "device-consent-v1" || os.Args[2] == "device-renew-v1") {
		out := json.NewEncoder(os.Stdout)
		in := json.NewDecoder(io.LimitReader(os.Stdin, 192<<10))
		if os.Args[2] == "device-renew-v1" {
			var grant client.DeviceGrant
			if in.Decode(&grant) != nil {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
			defer cancel()
			v, next, revoked := client.RenewForDevice(ctx, grant)
			out.Encode(struct {
				Reply   client.Reply
				Grant   client.DeviceGrant
				Revoked bool
			}{v, next, revoked})
			return
		}
		var q client.Request
		if in.Decode(&q) != nil || !q.OfflineConsent {
			return
		}
		if q.Provider != "dropbox" && q.Provider != "onedrive" {
			return
		}
		v, grant := client.AuthorizeForDevice(context.Background(), q, func(url string) error { return out.Encode(map[string]string{"Browser": url}) })
		out.Encode(struct {
			Reply client.Reply
			Grant *client.DeviceGrant
		}{v, grant})
		return
	}
	if len(os.Args) != 2 {
		return
	}

	var q client.Request
	d := json.NewDecoder(io.LimitReader(os.Stdin, 20<<20))
	if d.Decode(&q) != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), client.OperationBudget(q.Op, q.Confirm))
	defer cancel()
	if q.Op == "authorize" {
		result := client.Authorize(ctx, q, func(target string) error {
			return json.NewEncoder(os.Stdout).Encode(map[string]string{"Browser": target})
		})
		json.NewEncoder(os.Stdout).Encode(result)
		return
	}
	if q.Provider == "saf" && q.ReadOnly {
		q.Tree = safReader{os.Stdin, os.Stdout}
	}
	json.NewEncoder(os.Stdout).Encode(client.Run(ctx, os.Args[1], q))
}
