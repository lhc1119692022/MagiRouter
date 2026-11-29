package console_setting

import "testing"

func TestParseHomeShowcaseValidAndInvalid(t *testing.T) {
	valid := `{
		"text": {
			"title": "Unified Language Models",
			"description": "Fast routing across flagship models.",
			"media_url": "https://cdn.example.com/hero-text.mp4",
			"media_type": "video",
			"poster_url": "/media/hero-text.webp",
			"models": ["gpt-6.2-sol", "claude-opus-5.5", "gpt-6.2-sol"],
			"explore_label": "探索全部"
		},
		"carousel": {
			"enabled": true,
			"interval_seconds": 8
		}
	}`
	parsed, err := ParseHomeShowcase(valid)
	if err != nil {
		t.Fatalf("expected valid showcase config, got error: %v", err)
	}
	if parsed.Text == nil {
		t.Fatalf("expected text tab item")
	}
	if len(parsed.Text.Models) != 2 {
		t.Fatalf("expected deduplicated 2 models, got %v", parsed.Text.Models)
	}
	if parsed.Carousel == nil || !parsed.Carousel.Enabled || parsed.Carousel.IntervalSeconds != 8 {
		t.Fatalf("expected carousel enabled=true interval=8, got %+v", parsed.Carousel)
	}

	disabledOnly, err := ParseHomeShowcase(`{"carousel":{"enabled":false}}`)
	if err != nil {
		t.Fatalf("expected carousel-only config to parse, got error: %v", err)
	}
	if disabledOnly.IsEmpty() {
		t.Fatalf("expected carousel-only config not to be empty")
	}
	if disabledOnly.Carousel == nil || disabledOnly.Carousel.Enabled || disabledOnly.Carousel.IntervalSeconds != DefaultHomeShowcaseCarouselSeconds {
		t.Fatalf("expected carousel disabled with default interval, got %+v", disabledOnly.Carousel)
	}

	for name, bad := range map[string]string{
		"unknown tab":        `{"other":{"title":"bad"}}`,
		"javascript url":     `{"text":{"media_url":"javascript:alert(1)"}}`,
		"protocol-rel":       `{"text":{"media_url":"//evil.example/a.png"}}`,
		"bad mediaType":      `{"text":{"media_type":"flash"}}`,
		"too many":           `{"text":{"models":["a","b","c","d","e","f","g","h","i"]}}`,
		"carousel null":      `{"carousel":null}`,
		"carousel low":       `{"carousel":{"enabled":true,"interval_seconds":1}}`,
		"carousel high":      `{"carousel":{"enabled":true,"interval_seconds":61}}`,
		"carousel float":     `{"carousel":{"enabled":true,"interval_seconds":4.5}}`,
		"carousel bad bool":  `{"carousel":{"enabled":"yes"}}`,
		"carousel extra key": `{"carousel":{"enabled":true,"unknown":1}}`,
	} {
		if _, err := ParseHomeShowcase(bad); err == nil {
			t.Fatalf("expected error for %s", name)
		}
	}
}
