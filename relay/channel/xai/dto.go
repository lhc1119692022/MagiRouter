package xai

import "github.com/QuantumNous/new-api/relaykit/dto"

// ChatCompletionResponse represents the response from XAI chat completion API
type ChatCompletionResponse struct {
	Id                string                         `json:"id"`
	Object            string                         `json:"object"`
	Created           int64                          `json:"created"`
	Model             string                         `json:"model"`
	Choices           []dto.OpenAITextResponseChoice `json:"choices"`
	Usage             *dto.Usage                     `json:"usage"`
	SystemFingerprint string                         `json:"system_fingerprint"`
}

type ImageInput struct {
	URL  string `json:"url"`
	Type string `json:"type,omitempty"`
}

type ImageOutputOptions struct {
	UploadURLs []string `json:"upload_urls"`
}

type ImageRequest struct {
	Model          string              `json:"model"`
	Prompt         string              `json:"prompt" binding:"required"`
	N              *uint               `json:"n,omitempty"`
	AspectRatio    string              `json:"aspect_ratio,omitempty"`
	Resolution     string              `json:"resolution,omitempty"`
	Quality        string              `json:"quality,omitempty"`
	ResponseFormat string              `json:"response_format,omitempty"`
	User           string              `json:"user,omitempty"`
	Image          *ImageInput         `json:"image,omitempty"`
	Images         []ImageInput        `json:"images,omitempty"`
	Output         *ImageOutputOptions `json:"output,omitempty"`
}
