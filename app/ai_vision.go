package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"
)

const aiImageBytes = 2 << 20
const aiImagePixels = 16 << 20
const aiImageCount = 2

var errAIImage = errors.New("只支持有效的 PNG 或 JPEG。每张最多 2 MiB，宽高各不超过 4096 像素。")

type aiVisionPart struct {
	Type     string       `json:"type"`
	Text     *string      `json:"text,omitempty"`
	ImageURL *aiVisionURL `json:"image_url,omitempty"`
}
type aiVisionURL struct {
	URL string `json:"url"`
}

func aiChatMessages(in aiRequest) (any, error) {
	if len(in.Images) == 0 {
		return in.Messages, nil
	}
	if in.Action != "chat" || len(in.Messages) == 0 || in.Messages[len(in.Messages)-1].Role != "user" || len(in.Images) > aiImageCount {
		return nil, errors.New("一轮对话最多发送两张图片，图片只能随本轮用户消息发送。")
	}
	type message struct {
		Role    string `json:"role"`
		Content any    `json:"content"`
	}
	result := make([]message, len(in.Messages))
	for i, m := range in.Messages {
		result[i] = message{m.Role, m.Content}
	}
	last := &result[len(result)-1]
	text := in.Messages[len(result)-1].Content
	parts := []aiVisionPart{{Type: "text", Text: &text}}
	for _, uri := range in.Images {
		header, payload, ok := strings.Cut(uri, ",")
		expected := ""
		switch header {
		case "data:image/png;base64":
			expected = "png"
		case "data:image/jpeg;base64":
			expected = "jpeg"
		}
		if !ok || expected == "" || len(payload) > base64.StdEncoding.EncodedLen(aiImageBytes) || strings.ContainsAny(payload, "\r\n") {
			return nil, errAIImage
		}
		raw, err := base64.StdEncoding.Strict().DecodeString(payload)
		if err != nil || len(raw) == 0 || len(raw) > aiImageBytes {
			return nil, errAIImage
		}
		cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
		if err != nil || format != expected || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 || cfg.Width*cfg.Height > aiImagePixels {
			return nil, errAIImage
		}
		if _, actual, err := image.Decode(bytes.NewReader(raw)); err != nil || actual != expected {
			return nil, errAIImage
		}
		parts = append(parts, aiVisionPart{Type: "image_url", ImageURL: &aiVisionURL{URL: uri}})
	}
	last.Content = parts
	return result, nil
}

var errAIImageEcho = errors.New("模型返回了原始图片数据，已阻止显示或执行。")

func containsAIImage(text string, images []string) bool {
	if strings.Contains(strings.ToLower(text), "data:image/") {
		return true
	}
	for _, uri := range images {
		_, payload, ok := strings.Cut(uri, ",")
		if ok && len(payload) > 0 && strings.Contains(text, payload) {
			return true
		}
	}
	return false
}
