package console_setting

import (
	"net/url"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

const (
	HomeShowcaseOption                 = "console_setting.home_showcase"
	DefaultHomeShowcaseCarouselSeconds = 5
	MinHomeShowcaseCarouselSeconds     = 2
	MaxHomeShowcaseCarouselSeconds     = 60
)

type HomeShowcaseCarousel struct {
	Enabled         bool `json:"enabled"`
	IntervalSeconds int  `json:"interval_seconds"`
}

type HomeShowcaseItem struct {
	Eyebrow      string   `json:"eyebrow,omitempty"`
	Title        string   `json:"title,omitempty"`
	Description  string   `json:"description,omitempty"`
	MediaURL     string   `json:"media_url,omitempty"`
	MediaType    string   `json:"media_type,omitempty"`
	PosterURL    string   `json:"poster_url,omitempty"`
	Models       []string `json:"models,omitempty"`
	ExploreLabel string   `json:"explore_label,omitempty"`
}

type HomeShowcaseConfig struct {
	Text     *HomeShowcaseItem     `json:"text,omitempty"`
	Image    *HomeShowcaseItem     `json:"image,omitempty"`
	Video    *HomeShowcaseItem     `json:"video,omitempty"`
	Audio    *HomeShowcaseItem     `json:"audio,omitempty"`
	Carousel *HomeShowcaseCarousel `json:"carousel,omitempty"`
}

func (cfg HomeShowcaseConfig) IsEmpty() bool {
	return cfg.Text == nil &&
		cfg.Image == nil &&
		cfg.Video == nil &&
		cfg.Audio == nil &&
		cfg.Carousel == nil
}

var allowedHomeShowcaseTabs = map[string]struct{}{
	"text":  {},
	"image": {},
	"video": {},
	"audio": {},
}

var homeShowcaseCache struct {
	sync.Mutex
	raw   string
	items HomeShowcaseConfig
}

func isValidHomeShowcaseURL(raw string) bool {
	if raw == "" {
		return true
	}
	if len(raw) > 2048 || strings.Contains(raw, "\\") || strings.IndexFunc(raw, unicode.IsSpace) >= 0 || strings.IndexFunc(raw, unicode.IsControl) >= 0 {
		return false
	}
	if strings.HasPrefix(raw, "/") {
		return !strings.HasPrefix(raw, "//")
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || parsed.Hostname() == "" {
		return false
	}
	return parsed.Scheme == "https" || parsed.Scheme == "http"
}

func ParseHomeShowcase(raw string) (HomeShowcaseConfig, error) {
	invalid := common.NewMessage("Invalid home showcase configuration.")
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "{}" {
		return HomeShowcaseConfig{}, nil
	}
	if len(raw) > 64*1024 {
		return HomeShowcaseConfig{}, invalid
	}
	var entries map[string]common.RawMessage
	if common.UnmarshalJsonStr(raw, &entries) != nil || entries == nil {
		return HomeShowcaseConfig{}, invalid
	}
	var result HomeShowcaseConfig
	for key, rawEntry := range entries {
		if key == "carousel" {
			if common.GetJsonType(rawEntry) != "object" {
				return HomeShowcaseConfig{}, invalid
			}
			var carouselFields map[string]common.RawMessage
			if common.Unmarshal(rawEntry, &carouselFields) != nil || carouselFields == nil {
				return HomeShowcaseConfig{}, invalid
			}
			carousel := HomeShowcaseCarousel{
				Enabled:         true,
				IntervalSeconds: DefaultHomeShowcaseCarouselSeconds,
			}
			for fieldKey, fieldVal := range carouselFields {
				switch fieldKey {
				case "enabled":
					var enabled bool
					if common.Unmarshal(fieldVal, &enabled) != nil {
						return HomeShowcaseConfig{}, invalid
					}
					carousel.Enabled = enabled
				case "interval_seconds":
					var seconds int
					if common.Unmarshal(fieldVal, &seconds) != nil {
						return HomeShowcaseConfig{}, invalid
					}
					if seconds < MinHomeShowcaseCarouselSeconds || seconds > MaxHomeShowcaseCarouselSeconds {
						return HomeShowcaseConfig{}, invalid
					}
					carousel.IntervalSeconds = seconds
				default:
					return HomeShowcaseConfig{}, invalid
				}
			}
			result.Carousel = &carousel
			continue
		}
		if _, ok := allowedHomeShowcaseTabs[key]; !ok {
			return HomeShowcaseConfig{}, invalid
		}
		if common.GetJsonType(rawEntry) != "object" {
			return HomeShowcaseConfig{}, invalid
		}
		var item HomeShowcaseItem
		if common.Unmarshal(rawEntry, &item) != nil {
			return HomeShowcaseConfig{}, invalid
		}
		item.Eyebrow = strings.TrimSpace(item.Eyebrow)
		item.Title = strings.TrimSpace(item.Title)
		item.Description = strings.TrimSpace(item.Description)
		item.MediaURL = strings.TrimSpace(item.MediaURL)
		item.MediaType = strings.TrimSpace(item.MediaType)
		item.PosterURL = strings.TrimSpace(item.PosterURL)
		item.ExploreLabel = strings.TrimSpace(item.ExploreLabel)
		if utf8.RuneCountInString(item.Eyebrow) > 80 ||
			utf8.RuneCountInString(item.Title) > 120 ||
			utf8.RuneCountInString(item.Description) > 400 ||
			utf8.RuneCountInString(item.ExploreLabel) > 40 {
			return HomeShowcaseConfig{}, invalid
		}
		if item.MediaType != "" && item.MediaType != "auto" && item.MediaType != "image" && item.MediaType != "video" {
			return HomeShowcaseConfig{}, invalid
		}
		if !isValidHomeShowcaseURL(item.MediaURL) || !isValidHomeShowcaseURL(item.PosterURL) {
			return HomeShowcaseConfig{}, invalid
		}
		if len(item.Models) > 8 {
			return HomeShowcaseConfig{}, invalid
		}
		cleanModels := make([]string, 0, len(item.Models))
		seen := make(map[string]struct{}, len(item.Models))
		for _, modelName := range item.Models {
			trimmedModel := strings.TrimSpace(modelName)
			if trimmedModel == "" {
				continue
			}
			if utf8.RuneCountInString(trimmedModel) > 256 || strings.IndexFunc(trimmedModel, unicode.IsControl) >= 0 {
				return HomeShowcaseConfig{}, invalid
			}
			if _, exists := seen[trimmedModel]; exists {
				continue
			}
			seen[trimmedModel] = struct{}{}
			cleanModels = append(cleanModels, trimmedModel)
		}
		item.Models = cleanModels
		itemCopy := item
		switch key {
		case "text":
			result.Text = &itemCopy
		case "image":
			result.Image = &itemCopy
		case "video":
			result.Video = &itemCopy
		case "audio":
			result.Audio = &itemCopy
		}
	}
	return result, nil
}

func GetHomeShowcase() HomeShowcaseConfig {
	common.OptionMapRWMutex.RLock()
	raw := GetConsoleSetting().HomeShowcase
	common.OptionMapRWMutex.RUnlock()
	homeShowcaseCache.Lock()
	defer homeShowcaseCache.Unlock()
	if raw != homeShowcaseCache.raw {
		parsed, err := ParseHomeShowcase(raw)
		if err != nil {
			parsed = HomeShowcaseConfig{}
		}
		homeShowcaseCache.items = parsed
		homeShowcaseCache.raw = raw
	}
	return homeShowcaseCache.items
}
