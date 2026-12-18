package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAIChatVision219(t *testing.T) {
	var raw bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 2, 3))
	if err := png.Encode(&raw, img); err != nil {
		t.Fatal(err)
	}
	uri := "data:image/png;base64," + base64.StdEncoding.EncodeToString(raw.Bytes())
	raw.Reset()
	if err := jpeg.Encode(&raw, img, nil); err != nil {
		t.Fatal(err)
	}
	jpegURI := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(raw.Bytes())
	request := func(in aiRequest, check func(*http.Request) (int, string)) aiResult {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			status, body := check(r)
			w.WriteHeader(status)
			_, _ = w.Write([]byte(body))
		}))
		defer srv.Close()
		in.Endpoint = srv.URL
		return runAI(in)
	}
	in := aiRequest{Action: "chat", Model: "fixture", Messages: []aiMessage{{"system", "Rules"}, {"user", "Earlier"}, {"assistant", "Reply"}, {"user", "描述图片"}}}
	for _, images := range [][]string{nil, {uri, jpegURI}} {
		in.Images = images
		out := request(in, func(r *http.Request) (int, string) {
			if r.Method != "POST" || r.URL.Path != "/v1/chat/completions" {
				t.Error("route mismatch")
			}
			var got struct {
				Messages []struct {
					Role    string
					Content json.RawMessage
				}
			}
			if json.NewDecoder(r.Body).Decode(&got) != nil || len(got.Messages) != 4 {
				t.Error("bad payload")
				return 500, ""
			}
			if string(got.Messages[1].Content) != `"Earlier"` || got.Messages[3].Role != "user" {
				t.Error("bad ordering")
			}
			if images == nil {
				if string(got.Messages[3].Content) != `"描述图片"` {
					t.Error("text contract changed")
				}
			} else {
				var parts []aiVisionPart
				if json.Unmarshal(got.Messages[3].Content, &parts) != nil || len(parts) != 3 || parts[0].Type != "text" || parts[0].Text == nil || *parts[0].Text != "描述图片" || parts[1].Type != "image_url" || parts[1].ImageURL == nil || parts[1].ImageURL.URL != uri || parts[2].ImageURL == nil || parts[2].ImageURL.URL != jpegURI {
					t.Error("missing or malformed vision parts")
				}
			}
			return 200, `{"choices":[{"message":{"content":"结果"},"finish_reason":"stop"}]}`
		})
		if !out.OK || out.Text != "结果" {
			t.Fatalf("bad result: %+v", out)
		}
	}
	in.Images = []string{uri}
	out := request(in, func(*http.Request) (int, string) { return 422, uri })
	if out.OK || !strings.Contains(out.Error, "服务未接受图片") || strings.Contains(out.Error, uri) {
		t.Fatal("service refusal was not clear/privacy-safe")
	}
	out = request(in, func(*http.Request) (int, string) { return 200, `{"choices":[{"message":{"content":"` + uri + `"}}]}` })
	if out.OK || out.Text != "" || strings.Contains(out.Error, uri) {
		t.Fatal("image echo leaked")
	}
	for _, bad := range []aiRequest{
		{Action: "test", Model: "fixture", Images: []string{uri}},
		{Action: "models", Images: []string{uri}},
		{Action: "chat", Model: "fixture", Images: []string{uri, uri, uri}, Messages: in.Messages},
		{Action: "chat", Model: "fixture", Images: []string{"https://fixture.invalid/a.png"}, Messages: in.Messages},
		{Action: "chat", Model: "fixture", Images: []string{strings.Replace(uri, "image/png", "image/jpeg", 1)}, Messages: in.Messages},
		{Action: "chat", Model: "fixture", Images: []string{uri[:len(uri)-12]}, Messages: in.Messages},
		{Action: "chat", Model: "fixture", Images: []string{uri}, Messages: in.Messages[:3]},
		{Action: "chat", Model: "fixture", Messages: []aiMessage{{"user", uri}}},
	} {
		out := request(bad, func(*http.Request) (int, string) { t.Error("invalid request reached provider"); return 500, "" })
		if out.OK || out.Error == "" || strings.Contains(out.Error, uri) {
			t.Fatal("failed to reject invalid image")
		}
	}
}
