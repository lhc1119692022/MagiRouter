package common

import (
	"bytes"
	"fmt"
	"io"
	"mime/multipart"
	"net/textproto"
	"slices"
	"strings"

	"github.com/MoeForge/moego/ojson"
)

var multipartQuoteEscaper = strings.NewReplacer("\\", "\\\\", `"`, `\"`)

// StripTopLevelJSONFields removes every copy of the specified top-level fields
// from a JSON object payload while preserving all other fields and their order.
func StripTopLevelJSONFields(raw []byte, keys ...string) ([]byte, bool, error) {
	if len(raw) == 0 || len(keys) == 0 {
		return raw, false, nil
	}
	if !ojson.ValidBytes(raw) || !ojson.GetBytesNoCopy(raw, "@this").IsObject() {
		return raw, false, nil
	}
	found := false
	for _, key := range keys {
		if ojson.GetBytesNoCopy(raw, key).Exists() {
			found = true
			break
		}
	}
	if !found {
		return raw, false, nil
	}
	doc := ojson.NewDoc(raw)
	for _, key := range keys {
		if err := DeleteJSONMember(doc, key); err != nil {
			return nil, false, err
		}
	}
	return doc.Bytes(), true, nil
}

// RebuildMultipartBodyExcludingFields re-serializes a parsed multipart form
// without the omitted non-file fields, preserving all remaining form fields
// and uploaded file parts with their original headers and filenames.
func RebuildMultipartBodyExcludingFields(form *multipart.Form, omitFields ...string) ([]byte, string, error) {
	if form == nil {
		return nil, "", fmt.Errorf("no multipart form data found")
	}

	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)

	valueKeys := make([]string, 0, len(form.Value))
	for key := range form.Value {
		if slices.Contains(omitFields, key) {
			continue
		}
		valueKeys = append(valueKeys, key)
	}
	slices.Sort(valueKeys)
	for _, key := range valueKeys {
		for _, value := range form.Value[key] {
			if err := writer.WriteField(key, value); err != nil {
				return nil, "", err
			}
		}
	}

	fileKeys := make([]string, 0, len(form.File))
	for key := range form.File {
		fileKeys = append(fileKeys, key)
	}
	slices.Sort(fileKeys)
	for _, fieldName := range fileKeys {
		for _, fileHeader := range form.File[fieldName] {
			file, err := fileHeader.Open()
			if err != nil {
				return nil, "", fmt.Errorf("failed to open form file %s: %w", fieldName, err)
			}
			header := make(textproto.MIMEHeader, len(fileHeader.Header)+2)
			for hk, hv := range fileHeader.Header {
				header[hk] = slices.Clone(hv)
			}
			if header.Get("Content-Disposition") == "" {
				header.Set("Content-Disposition", fmt.Sprintf(
					`form-data; name="%s"; filename="%s"`,
					multipartQuoteEscaper.Replace(fieldName),
					multipartQuoteEscaper.Replace(fileHeader.Filename),
				))
			}
			if header.Get("Content-Type") == "" {
				header.Set("Content-Type", "application/octet-stream")
			}
			part, err := writer.CreatePart(header)
			if err != nil {
				_ = file.Close()
				return nil, "", fmt.Errorf("create form part failed for %s: %w", fieldName, err)
			}
			if _, err := io.Copy(part, file); err != nil {
				_ = file.Close()
				return nil, "", fmt.Errorf("copy form file failed for %s: %w", fieldName, err)
			}
			_ = file.Close()
		}
	}

	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return buf.Bytes(), writer.FormDataContentType(), nil
}
