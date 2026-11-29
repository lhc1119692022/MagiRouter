package dto

type Notify struct {
	Type        string `json:"type"`
	Title       string `json:"title"`
	Content     string `json:"content"`
	HTMLContent string `json:"-"`
	Values      []any  `json:"values"`
}

const ContentValueParam = "{{value}}"

const (
	NotifyTypeQuotaExceed   = "quota_exceed"
	NotifyTypeChannelUpdate = "channel_update"
	NotifyTypeChannelDigest = "channel_digest"
	NotifyTypeChannelTest   = "channel_test"
)

func NewNotify(t string, title string, content string, values []any) Notify {
	return Notify{
		Type:    t,
		Title:   title,
		Content: content,
		Values:  values,
	}
}
