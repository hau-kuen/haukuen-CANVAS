package model

type BugReport struct {
	ID              string `json:"id" gorm:"primaryKey"`
	UserID          string `json:"userId" gorm:"index"`
	UserDisplayName string `json:"userDisplayName" gorm:"size:191"`
	Contact         string `json:"contact" gorm:"size:191"`
	Category        string `json:"category" gorm:"size:64;index"`
	Title           string `json:"title" gorm:"size:255"`
	Description     string `json:"description" gorm:"type:text"`
	Diagnosis       string `json:"diagnosis" gorm:"type:text"`
	DiagnosticsJSON string `json:"diagnosticsJson" gorm:"type:text"`
	AppVersion      string `json:"appVersion" gorm:"size:64"`
	PageURL         string `json:"pageUrl" gorm:"size:512"`
	NotifyStatus    string `json:"notifyStatus" gorm:"size:255"`
	Status          string `json:"status" gorm:"size:32;index"`
	AdminReply      string `json:"adminReply" gorm:"type:text"`
	RepliedBy       string `json:"repliedBy" gorm:"size:191"`
	RepliedAt       string `json:"repliedAt" gorm:"size:64"`
	CreatedAt       string `json:"createdAt" gorm:"index"`
	UpdatedAt       string `json:"updatedAt" gorm:"size:64"`
}

type BugReportList struct {
	Items     []BugReport `json:"items"`
	Total     int         `json:"total"`
	OpenCount int         `json:"openCount"`
}

type BugReportServerErrorItem struct {
	ID         string `json:"id"`
	Endpoint   string `json:"endpoint"`
	Method     string `json:"method"`
	Model      string `json:"model"`
	Status     int    `json:"status"`
	DurationMs int64  `json:"durationMs"`
	Error      string `json:"error"`
	CreatedAt  string `json:"createdAt"`
}

type BugReportDiagnosticsResponse struct {
	ServerOK          bool                       `json:"serverOk"`
	DBOK              bool                       `json:"dbOk"`
	AppVersion        string                     `json:"appVersion"`
	RecentServerErrors []BugReportServerErrorItem `json:"recentServerErrors"`
	ReportEmail       string                     `json:"reportEmail"`
	Channels          struct {
		SMTP    bool `json:"smtp"`
		Webhook bool `json:"webhook"`
	} `json:"channels"`
}
