package xai

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

const (
	maxXAIImageN          = 10
	maxXAIInputImages     = 5
	maxXAIImageUploadSize = 32 << 20
)

var (
	validXAIImageAspectRatios = []string{
		"auto",
		"1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2",
		"9:19.5", "19.5:9", "9:20", "20:9", "1:2", "2:1",
		"21:9", "5:2",
	}
	validXAIImageResolutions     = []string{"1k", "1.5k", "2k"}
	validXAIImageQualities       = []string{"auto", "low", "medium"}
	validXAIImageResponseFormats = []string{"url", "b64_json"}
)

func invalidXAIImageRequest(message string) error {
	return types.NewErrorWithStatusCode(
		errors.New(message),
		types.ErrorCodeInvalidRequest,
		http.StatusBadRequest,
		types.ErrOptionWithSkipRetry(),
	)
}

func isPresentRawJSON(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) > 0 && !bytes.Equal(trimmed, []byte("null"))
}

func convertXAIImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (*ImageRequest, error) {
	if isPresentRawJSON(request.Extra["storage_options"]) {
		return nil, invalidXAIImageRequest("storage_options is not supported")
	}

	if rawDeferred, ok := request.Extra["deferred"]; ok && isPresentRawJSON(rawDeferred) {
		var deferred bool
		if err := common.Unmarshal(rawDeferred, &deferred); err != nil {
			return nil, invalidXAIImageRequest("deferred must be a boolean")
		}
		if deferred {
			return nil, invalidXAIImageRequest("deferred image generation is not supported")
		}
	}

	var imageN *uint
	if request.N != nil && *request.N != 0 {
		if *request.N > maxXAIImageN {
			return nil, invalidXAIImageRequest(fmt.Sprintf("n must be an integer between 1 and %d", maxXAIImageN))
		}
		nVal := *request.N
		imageN = &nVal
	}

	isMultipart := c != nil && c.Request != nil && strings.Contains(c.Request.Header.Get("Content-Type"), "multipart/form-data")
	var formValues map[string][]string
	var formFiles map[string][]*multipart.FileHeader
	if isMultipart {
		mf := c.Request.MultipartForm
		if mf == nil {
			parsed, err := common.ParseMultipartFormReusable(c)
			if err != nil {
				return nil, invalidXAIImageRequest(fmt.Sprintf("failed to parse multipart form: %v", err))
			}
			c.Request.MultipartForm = parsed
			mf = parsed
		}
		if mf != nil {
			formValues = mf.Value
			formFiles = mf.File
		}
	}

	firstFormValue := func(key string) string {
		if values := formValues[key]; len(values) > 0 {
			return strings.TrimSpace(values[0])
		}
		return ""
	}

	aspectRatio, err := extractOptionalStringField(request.Extra["aspect_ratio"], firstFormValue("aspect_ratio"), "aspect_ratio")
	if err != nil {
		return nil, err
	}
	if aspectRatio != "" && !slices.Contains(validXAIImageAspectRatios, aspectRatio) {
		return nil, invalidXAIImageRequest("aspect_ratio is not supported")
	}

	resolution, err := extractOptionalStringField(request.Extra["resolution"], firstFormValue("resolution"), "resolution")
	if err != nil {
		return nil, err
	}
	if resolution != "" {
		resolution = strings.ToLower(resolution)
		if !slices.Contains(validXAIImageResolutions, resolution) {
			return nil, invalidXAIImageRequest("resolution must be one of 1k, 1.5k, 2k")
		}
	}

	quality := strings.ToLower(strings.TrimSpace(request.Quality))
	if quality != "" && !slices.Contains(validXAIImageQualities, quality) {
		return nil, invalidXAIImageRequest("quality must be one of auto, low, medium")
	}

	responseFormat := strings.TrimSpace(request.ResponseFormat)
	if responseFormat == "" && isMultipart {
		responseFormat = firstFormValue("response_format")
	}
	if responseFormat != "" && !slices.Contains(validXAIImageResponseFormats, responseFormat) {
		return nil, invalidXAIImageRequest("response_format must be url or b64_json")
	}

	userValue, err := extractOptionalStringField(request.User, firstFormValue("user"), "user")
	if err != nil {
		return nil, err
	}

	var outputOptions *ImageOutputOptions
	if rawOutput, ok := request.Extra["output"]; ok && isPresentRawJSON(rawOutput) {
		var parsed ImageOutputOptions
		if err := common.Unmarshal(rawOutput, &parsed); err != nil {
			return nil, invalidXAIImageRequest("output must be an object with upload_urls")
		}
		if len(parsed.UploadURLs) == 0 {
			return nil, invalidXAIImageRequest("output.upload_urls must be a non-empty array")
		}
		for i := range parsed.UploadURLs {
			parsed.UploadURLs[i] = strings.TrimSpace(parsed.UploadURLs[i])
			if parsed.UploadURLs[i] == "" {
				return nil, invalidXAIImageRequest("output.upload_urls entries must be non-empty strings")
			}
		}
		outputOptions = &parsed
	}

	xaiReq := &ImageRequest{
		Model:          request.Model,
		Prompt:         request.Prompt,
		N:              imageN,
		AspectRatio:    aspectRatio,
		Resolution:     resolution,
		Quality:        quality,
		ResponseFormat: responseFormat,
		User:           userValue,
		Output:         outputOptions,
	}

	if info != nil && info.RelayMode == constant.RelayModeImagesEdits {
		if isMultipart {
			inputs, err := extractMultipartXAIImageInputs(formFiles, formValues)
			if err != nil {
				return nil, err
			}
			if len(inputs) == 0 {
				return nil, invalidXAIImageRequest("image or images is required for image edits")
			}
			if len(inputs) > maxXAIInputImages {
				return nil, invalidXAIImageRequest(fmt.Sprintf("at most %d input images are supported", maxXAIInputImages))
			}
			if len(inputs) == 1 {
				xaiReq.Image = &inputs[0]
			} else {
				xaiReq.Images = inputs
			}
		} else {
			hasImage := isPresentRawJSON(request.Image)
			hasImages := isPresentRawJSON(request.Images)
			if hasImage && hasImages {
				return nil, invalidXAIImageRequest("image and images are mutually exclusive")
			}
			if !hasImage && !hasImages {
				return nil, invalidXAIImageRequest("image or images is required for image edits")
			}
			if hasImage {
				inputs, isArray, err := parseXAIImageField(request.Image, "image")
				if err != nil {
					return nil, err
				}
				if len(inputs) == 0 {
					return nil, invalidXAIImageRequest("image is required")
				}
				if len(inputs) > maxXAIInputImages {
					return nil, invalidXAIImageRequest(fmt.Sprintf("at most %d input images are supported", maxXAIInputImages))
				}
				if isArray && len(inputs) > 1 {
					xaiReq.Images = inputs
				} else {
					xaiReq.Image = &inputs[0]
				}
			} else {
				inputs, err := parseXAIImageList(request.Images, "images")
				if err != nil {
					return nil, err
				}
				if len(inputs) == 0 {
					return nil, invalidXAIImageRequest("images must contain at least one image")
				}
				if len(inputs) > maxXAIInputImages {
					return nil, invalidXAIImageRequest(fmt.Sprintf("at most %d input images are supported", maxXAIInputImages))
				}
				xaiReq.Images = inputs
			}
		}
	}

	return xaiReq, nil
}

func extractOptionalStringField(raw json.RawMessage, fallback string, fieldName string) (string, error) {
	if isPresentRawJSON(raw) {
		var value string
		if err := common.Unmarshal(raw, &value); err != nil {
			return "", invalidXAIImageRequest(fieldName + " must be a string")
		}
		return strings.TrimSpace(value), nil
	}
	return strings.TrimSpace(fallback), nil
}

func parseXAIImageField(raw json.RawMessage, fieldName string) ([]ImageInput, bool, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, false, nil
	}
	if trimmed[0] == '[' {
		inputs, err := parseXAIImageList(trimmed, fieldName)
		return inputs, true, err
	}
	input, err := parseSingleXAIImageInput(trimmed, fieldName)
	if err != nil {
		return nil, false, err
	}
	return []ImageInput{input}, false, nil
}

func parseXAIImageList(raw json.RawMessage, fieldName string) ([]ImageInput, error) {
	var items []json.RawMessage
	if err := common.Unmarshal(raw, &items); err != nil {
		return nil, invalidXAIImageRequest(fieldName + " must be an array of images")
	}
	inputs := make([]ImageInput, 0, len(items))
	for i := range items {
		input, err := parseSingleXAIImageInput(items[i], fmt.Sprintf("%s[%d]", fieldName, i))
		if err != nil {
			return nil, err
		}
		inputs = append(inputs, input)
	}
	return inputs, nil
}

func parseSingleXAIImageInput(raw json.RawMessage, fieldName string) (ImageInput, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return ImageInput{}, invalidXAIImageRequest(fieldName + " must be a URL or {url}")
	}
	if trimmed[0] == '"' {
		var rawURL string
		if err := common.Unmarshal(trimmed, &rawURL); err != nil {
			return ImageInput{}, invalidXAIImageRequest(fieldName + " must be a URL string")
		}
		rawURL = strings.TrimSpace(rawURL)
		if rawURL == "" {
			return ImageInput{}, invalidXAIImageRequest(fieldName + " must be a non-empty URL")
		}
		return ImageInput{URL: rawURL, Type: "image_url"}, nil
	}

	var entry struct {
		URL      string          `json:"url"`
		ImageURL string          `json:"image_url"`
		Type     string          `json:"type"`
		FileID   json.RawMessage `json:"file_id"`
	}
	if err := common.Unmarshal(trimmed, &entry); err != nil {
		return ImageInput{}, invalidXAIImageRequest(fieldName + " must be a URL or {url}")
	}
	if isPresentRawJSON(entry.FileID) {
		return ImageInput{}, invalidXAIImageRequest(fieldName + " must be a URL; file_id is not supported")
	}
	resolvedURL := strings.TrimSpace(entry.URL)
	if resolvedURL == "" {
		resolvedURL = strings.TrimSpace(entry.ImageURL)
	}
	if resolvedURL == "" {
		return ImageInput{}, invalidXAIImageRequest(fieldName + " must include a non-empty url")
	}
	inputType := strings.TrimSpace(entry.Type)
	if inputType == "" {
		inputType = "image_url"
	}
	return ImageInput{URL: resolvedURL, Type: inputType}, nil
}

func extractMultipartXAIImageInputs(
	formFiles map[string][]*multipart.FileHeader,
	formValues map[string][]string,
) ([]ImageInput, error) {
	var fileHeaders []*multipart.FileHeader
	for _, key := range []string{"image", "image[]", "images", "images[]"} {
		fileHeaders = append(fileHeaders, formFiles[key]...)
	}
	if len(fileHeaders) == 0 {
		var matchedKeys []string
		for key := range formFiles {
			if strings.HasPrefix(key, "image[") || strings.HasPrefix(key, "images[") {
				matchedKeys = append(matchedKeys, key)
			}
		}
		slices.Sort(matchedKeys)
		for _, key := range matchedKeys {
			fileHeaders = append(fileHeaders, formFiles[key]...)
		}
	}

	inputs := make([]ImageInput, 0, len(fileHeaders))
	for i, header := range fileHeaders {
		file, err := header.Open()
		if err != nil {
			return nil, invalidXAIImageRequest(fmt.Sprintf("failed to open image file %d: %v", i, err))
		}
		data, readErr := io.ReadAll(io.LimitReader(file, maxXAIImageUploadSize+1))
		_ = file.Close()
		if readErr != nil {
			return nil, invalidXAIImageRequest(fmt.Sprintf("failed to read image file %d: %v", i, readErr))
		}
		if len(data) == 0 {
			return nil, invalidXAIImageRequest(fmt.Sprintf("image file %d is empty", i))
		}
		if len(data) > maxXAIImageUploadSize {
			return nil, invalidXAIImageRequest(fmt.Sprintf("image file %d exceeds maximum size", i))
		}
		mimeType := detectXAIImageMimeType(header.Filename, data)
		dataURI := "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data)
		inputs = append(inputs, ImageInput{URL: dataURI, Type: "image_url"})
	}

	if len(inputs) == 0 {
		for _, key := range []string{"image", "image[]", "images", "images[]"} {
			for _, value := range formValues[key] {
				cleaned := strings.TrimSpace(value)
				if cleaned != "" {
					inputs = append(inputs, ImageInput{URL: cleaned, Type: "image_url"})
				}
			}
		}
	}
	return inputs, nil
}

func detectXAIImageMimeType(filename string, data []byte) string {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	}
	detected := http.DetectContentType(data)
	if strings.HasPrefix(detected, "image/") {
		return detected
	}
	return "image/png"
}
