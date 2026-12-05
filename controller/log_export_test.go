package controller

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// callLogHandler runs a log handler as the given user and returns the JSON
// lines of the response.
func callLogHandler(t *testing.T, handler gin.HandlerFunc, userId int, role int, query string) []map[string]any {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log?"+query, nil)
	ctx.Set("id", userId)
	ctx.Set("role", role)
	handler(ctx)
	var lines []map[string]any
	for line := range strings.SplitSeq(strings.TrimSpace(recorder.Body.String()), "\n") {
		var value map[string]any
		require.NoError(t, common.UnmarshalJsonStr(line, &value))
		lines = append(lines, value)
	}
	return lines
}

func exportedRequestIds(lines []map[string]any) []any {
	ids := make([]any, 0, len(lines))
	for _, line := range lines[:len(lines)-1] {
		ids = append(ids, line["request_id"])
	}
	return ids
}

// seedExportLogs stores logs of two users: three in the last hour and one
// from 400 days ago.
func seedExportLogs(t *testing.T, mainDB *gorm.DB, logDB *gorm.DB, now int64) {
	t.Helper()
	require.NoError(t, mainDB.Create(&model.Channel{Id: 9, Name: "primary"}).Error)
	logs := []model.Log{
		{UserId: 1, Username: "alice", CreatedAt: now - 3600, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 10, RequestId: "a-1", Other: `{"admin_info":{"use_channel":["9"]}}`},
		{UserId: 2, Username: "bob", CreatedAt: now - 1800, Type: model.LogTypeConsume, ModelName: "gpt-b", ChannelId: 9, Quota: 20, RequestId: "b-1"},
		{UserId: 1, Username: "alice", CreatedAt: now - 60, Type: model.LogTypeError, ModelName: "gpt-a", RequestId: "a-2"},
		{UserId: 1, Username: "alice", CreatedAt: now - 400*24*3600, Type: model.LogTypeConsume, ModelName: "gpt-a", RequestId: "a-old"},
	}
	for i := range logs {
		require.NoError(t, logDB.Create(&logs[i]).Error)
	}
}

func useLogExportDatabases(t *testing.T, mainDB *gorm.DB, logDB *gorm.DB, mainType common.DatabaseType, logType common.DatabaseType) {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis, previousMemory := common.RedisEnabled, common.MemoryCacheEnabled
	model.DB, model.LOG_DB = mainDB, logDB
	common.SetDatabaseTypes(mainType, logType)
	common.RedisEnabled, common.MemoryCacheEnabled = false, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMain, previousLog)
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemory
	})
}

func TestLogExportDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousMaster := common.IsMasterNode
	common.IsMasterNode = true
	t.Cleanup(func() { common.IsMasterNode = previousMaster })
	for _, tc := range []struct {
		kind, env string
		typ       common.DatabaseType
	}{
		{"sqlite", "", common.DatabaseTypeSQLite},
		{"mysql", "AUDIT_MYSQL_DSN", common.DatabaseTypeMySQL},
		{"postgres", "AUDIT_POSTGRES_DSN", common.DatabaseTypePostgreSQL},
		{"clickhouse", "AUDIT_CLICKHOUSE_DSN", common.DatabaseTypeClickHouse},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			dsn := os.Getenv(tc.env)
			if tc.env != "" && dsn == "" {
				t.Skip(tc.env + " is not configured")
			}
			db, isolatedDSN := newAuditTestDatabase(t, tc.kind, dsn)
			mainDB, mainType := db, tc.typ
			if tc.kind == "clickhouse" {
				mainDB, _ = newAuditTestDatabase(t, "sqlite", "")
				mainType = common.DatabaseTypeSQLite
			}
			useLogExportDatabases(t, mainDB, db, mainType, tc.typ)
			require.NoError(t, mainDB.AutoMigrate(&model.Channel{}))
			if tc.kind == "clickhouse" {
				t.Setenv("LOG_SQL_DSN", isolatedDSN)
				require.NoError(t, model.InitLogDB())
			} else {
				require.NoError(t, db.AutoMigrate(&model.Log{}))
			}
			versionSQL := "SELECT version()"
			if tc.kind == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, model.LOG_DB.Raw(versionSQL).Scan(&version).Error)
			t.Logf("log database: %s %s", tc.kind, version)
			now := time.Now().Unix()
			seedExportLogs(t, mainDB, model.LOG_DB, now)
			query := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-2*24*3600, now+3600)

			listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, query)[0]
			require.Equal(t, true, listed["success"])
			assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])
			listed = callLogHandler(t, GetAllLogs, 3, common.RoleAdminUser, query+"&username=alice")[0]
			require.Equal(t, true, listed["success"])
			assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])

			own := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, query)
			require.Len(t, own, 3)
			assert.Equal(t, []any{"a-2", "a-1"}, exportedRequestIds(own))
			assert.Equal(t, map[string]any{"success": true, "message": "", "data": map[string]any{"count": float64(2)}}, own[2])
			assert.Equal(t, float64(1), own[0]["id"], "user exports carry list positions, not row ids")
			assert.Empty(t, own[1]["channel_name"])
			assert.NotContains(t, own[1]["other"], "admin_info")

			all := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, query+"&model_name=gpt-%25")
			require.Len(t, all, 4)
			assert.Equal(t, []any{"a-2", "b-1", "a-1"}, exportedRequestIds(all))
			assert.Equal(t, "primary", all[2]["channel_name"])
			assert.Contains(t, all[2]["other"], "admin_info")
			assert.Equal(t, true, all[3]["success"])
		})
	}
}

func TestLogExportRules(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, _ := newAuditTestDatabase(t, "sqlite", "")
	useLogExportDatabases(t, db, db, common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Log{}, &model.QuotaData{}))
	now := time.Now().Unix()
	seedExportLogs(t, db, db, now)
	logSetting := operation_setting.GetLogSetting()
	previousSetting := *logSetting
	t.Cleanup(func() { *logSetting = previousSetting })
	recent := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-2*24*3600, now)
	tooLong := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-366*24*3600, now)

	t.Run("time range", func(t *testing.T) {
		rejected := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, tooLong)
		require.Len(t, rejected, 1)
		assert.Equal(t, false, rejected[0]["success"])
		assert.Equal(t, "The time range cannot exceed {{days}} days", rejected[0]["message_key"])
		assert.Equal(t, map[string]any{"days": float64(365)}, rejected[0]["message_params"])

		assert.Equal(t, false, callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tooLong)[0]["success"])
		assert.Equal(t, false, callLogHandler(t, GetLogsSelfStat, 1, common.RoleCommonUser, tooLong)[0]["success"])
		assert.Equal(t, true, callLogHandler(t, GetUserLogs, 3, common.RoleAdminUser, tooLong)[0]["success"], "administrators search their own logs without a limit")

		// The dashboard follows the same range instead of its old one-month limit.
		fortyDays := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-40*24*3600, now)
		for _, handler := range []gin.HandlerFunc{GetUserQuotaDates, GetUserFlowQuotaDates} {
			assert.Equal(t, "The time range cannot exceed {{days}} days", callLogHandler(t, handler, 1, common.RoleCommonUser, tooLong)[0]["message_key"])
			assert.Equal(t, true, callLogHandler(t, handler, 1, common.RoleCommonUser, fortyDays)[0]["success"])
		}

		// Without a start, a user's search reaches back the whole range.
		listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, "")[0]
		assert.Equal(t, true, listed["success"])
		assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])

		logSetting.MaxRangeDays = 400
		assert.Equal(t, true, callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tooLong)[0]["success"])
		logSetting.MaxRangeDays = previousSetting.MaxRangeDays
	})

	t.Run("user export switch", func(t *testing.T) {
		logSetting.UserExportEnabled = false
		t.Cleanup(func() { logSetting.UserExportEnabled = previousSetting.UserExportEnabled })
		disabled := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent)
		require.Len(t, disabled, 1)
		assert.Equal(t, "Log export is disabled", disabled[0]["message_key"])
		assert.Equal(t, true, callLogHandler(t, ExportUserLogs, 3, common.RoleAdminUser, recent)[0]["success"], "administrators export their own logs even when users cannot")
	})

	t.Run("one export per user", func(t *testing.T) {
		release, ok, err := service.AcquireLogExportLock(1)
		require.NoError(t, err)
		require.True(t, ok)
		busy := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent)
		require.Len(t, busy, 1)
		assert.Equal(t, "Another log export is running. Try again after it finishes.", busy[0]["message_key"])
		other := callLogHandler(t, ExportUserLogs, 2, common.RoleCommonUser, recent)
		assert.Equal(t, true, other[len(other)-1]["success"], "other users are not blocked")
		release()
		assert.Len(t, callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent), 3)
	})
}

func TestExcludeAdminsLogQueries(t *testing.T) {
	gin.SetMode(gin.TestMode)
	mainDB, _ := newAuditTestDatabase(t, "sqlite", "")
	logDB, _ := newAuditTestDatabase(t, "sqlite", "")
	useLogExportDatabases(t, mainDB, logDB, common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, mainDB.AutoMigrate(&model.User{}, &model.Channel{}, &model.Midjourney{}, &model.Task{}))
	require.NoError(t, logDB.AutoMigrate(&model.Log{}))

	now := time.Now().Unix()
	users := []model.User{
		{Id: 1, Username: "alice", Password: "password123", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ex-alice"},
		{Id: 2, Username: "ops_admin", Password: "password123", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ex-admin"},
		{Id: 3, Username: "root_user", Password: "password123", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ex-root"},
		{Id: 4, Username: "retired_admin", Password: "password123", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ex-retired"},
	}
	for i := range users {
		require.NoError(t, mainDB.Create(&users[i]).Error)
	}
	require.NoError(t, mainDB.Delete(&users[3]).Error)
	require.NoError(t, mainDB.Create(&model.Channel{Id: 9, Name: "primary"}).Error)

	logs := []model.Log{
		{UserId: 1, Username: "alice", CreatedAt: now - 30, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 100, PromptTokens: 10, CompletionTokens: 5, RequestId: "user-1"},
		{UserId: 2, Username: "ops_admin", CreatedAt: now - 25, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 500, PromptTokens: 100, CompletionTokens: 50, RequestId: "admin-1"},
		{UserId: 3, Username: "root_user", CreatedAt: now - 20, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 900, PromptTokens: 200, CompletionTokens: 100, RequestId: "root-1"},
		{UserId: 4, Username: "retired_admin", CreatedAt: now - 15, Type: model.LogTypeError, ModelName: "gpt-a", ChannelId: 9, RequestId: "retired-admin-1"},
		{UserId: 0, Username: "ops_admin", CreatedAt: now - 10, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 50, PromptTokens: 5, CompletionTokens: 5, RequestId: "legacy-admin-1"},
		{UserId: 0, Username: "guest_legacy", CreatedAt: now - 5, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 20, PromptTokens: 4, CompletionTokens: 2, RequestId: "legacy-user-1"},
	}
	for i := range logs {
		require.NoError(t, logDB.Create(&logs[i]).Error)
	}

	query := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-3600, now+3600)

	allList := callLogHandler(t, GetAllLogs, 3, common.RoleRootUser, query)[0]
	require.Equal(t, true, allList["success"])
	assert.EqualValues(t, 6, allList["data"].(map[string]any)["total"])

	usersOnlyList := callLogHandler(t, GetAllLogs, 3, common.RoleRootUser, query+"&exclude_admins=true")[0]
	require.Equal(t, true, usersOnlyList["success"])
	usersOnlyData := usersOnlyList["data"].(map[string]any)
	assert.EqualValues(t, 2, usersOnlyData["total"])
	items := usersOnlyData["items"].([]any)
	require.Len(t, items, 2)
	assert.Equal(t, "legacy-user-1", items[0].(map[string]any)["request_id"])
	assert.Equal(t, "user-1", items[1].(map[string]any)["request_id"])

	allStat := callLogHandler(t, GetLogsStat, 3, common.RoleRootUser, query)[0]
	require.Equal(t, true, allStat["success"])
	assert.EqualValues(t, 1570, allStat["data"].(map[string]any)["quota"])
	assert.EqualValues(t, 5, allStat["data"].(map[string]any)["rpm"])
	assert.EqualValues(t, 481, allStat["data"].(map[string]any)["tpm"])

	usersOnlyStat := callLogHandler(t, GetLogsStat, 3, common.RoleRootUser, query+"&exclude_admins=true")[0]
	require.Equal(t, true, usersOnlyStat["success"])
	assert.EqualValues(t, 120, usersOnlyStat["data"].(map[string]any)["quota"])
	assert.EqualValues(t, 2, usersOnlyStat["data"].(map[string]any)["rpm"])
	assert.EqualValues(t, 21, usersOnlyStat["data"].(map[string]any)["tpm"])

	usersOnlyExport := callLogHandler(t, ExportAllLogs, 3, common.RoleRootUser, query+"&exclude_admins=true")
	require.Len(t, usersOnlyExport, 3)
	assert.Equal(t, []any{"legacy-user-1", "user-1"}, exportedRequestIds(usersOnlyExport))
	assert.Equal(t, true, usersOnlyExport[2]["success"])

	require.NoError(t, mainDB.Create(&model.Midjourney{UserId: 1, MjId: "mj-user", SubmitTime: now * 1000}).Error)
	require.NoError(t, mainDB.Create(&model.Midjourney{UserId: 2, MjId: "mj-admin", SubmitTime: now * 1000}).Error)
	require.NoError(t, mainDB.Create(&model.Midjourney{UserId: 4, MjId: "mj-retired-admin", SubmitTime: now * 1000}).Error)

	mjAll := callLogHandler(t, GetAllMidjourney, 3, common.RoleRootUser, "")[0]
	require.Equal(t, true, mjAll["success"])
	assert.EqualValues(t, 3, mjAll["data"].(map[string]any)["total"])

	mjUsersOnly := callLogHandler(t, GetAllMidjourney, 3, common.RoleRootUser, "exclude_admins=true")[0]
	require.Equal(t, true, mjUsersOnly["success"])
	mjData := mjUsersOnly["data"].(map[string]any)
	assert.EqualValues(t, 1, mjData["total"])
	require.Len(t, mjData["items"].([]any), 1)
	assert.Equal(t, "mj-user", mjData["items"].([]any)[0].(map[string]any)["mj_id"])

	require.NoError(t, mainDB.Create(&model.Task{UserId: 1, TaskID: "task-user", SubmitTime: now}).Error)
	require.NoError(t, mainDB.Create(&model.Task{UserId: 3, TaskID: "task-root", SubmitTime: now}).Error)
	require.NoError(t, mainDB.Create(&model.Task{UserId: 4, TaskID: "task-retired-admin", SubmitTime: now}).Error)

	taskAll := callLogHandler(t, GetAllTask, 3, common.RoleRootUser, "")[0]
	require.Equal(t, true, taskAll["success"])
	assert.EqualValues(t, 3, taskAll["data"].(map[string]any)["total"])

	taskUsersOnly := callLogHandler(t, GetAllTask, 3, common.RoleRootUser, "exclude_admins=true")[0]
	require.Equal(t, true, taskUsersOnly["success"])
	taskData := taskUsersOnly["data"].(map[string]any)
	assert.EqualValues(t, 1, taskData["total"])
	require.Len(t, taskData["items"].([]any), 1)
	assert.Equal(t, "task-user", taskData["items"].([]any)[0].(map[string]any)["task_id"])

	for _, handler := range []gin.HandlerFunc{GetAllLogs, GetLogsStat, ExportAllLogs, GetAllMidjourney, GetAllTask} {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log?exclude_admins=maybe", nil)
		ctx.Set("id", 3)
		ctx.Set("role", common.RoleRootUser)
		handler(ctx)
		assert.Equal(t, http.StatusBadRequest, recorder.Code)
	}
}

func TestAcquireLogExportLock(t *testing.T) {
	for _, useRedis := range []bool{false, true} {
		t.Run(fmt.Sprintf("redis=%v", useRedis), func(t *testing.T) {
			previousRedis, previousClient := common.RedisEnabled, common.RDB
			common.RedisEnabled = useRedis
			if useRedis {
				server := miniredis.RunT(t)
				common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
				require.NoError(t, common.RDB.Ping(context.Background()).Err())
			}
			t.Cleanup(func() { common.RedisEnabled, common.RDB = previousRedis, previousClient })

			release, ok, err := service.AcquireLogExportLock(1)
			require.NoError(t, err)
			require.True(t, ok)
			_, ok, err = service.AcquireLogExportLock(1)
			require.NoError(t, err)
			assert.False(t, ok, "a second export of the same user must wait")
			releaseOther, ok, err := service.AcquireLogExportLock(2)
			require.NoError(t, err)
			assert.True(t, ok)
			releaseOther()
			release()
			releaseAgain, ok, err := service.AcquireLogExportLock(1)
			require.NoError(t, err)
			assert.True(t, ok, "a finished export frees the user")
			releaseAgain()
		})
	}
}
