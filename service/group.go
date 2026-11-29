package service

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

const (
	TokenGroupInvalidReasonDeleted = "group_deleted"
	TokenGroupInvalidReasonEmpty   = "group_empty"
)

// EvaluateSingleGroupInvalidReason returns the protective-disable reason when a
// single-group API key references a deleted group or an empty group with no
// channels assigned. Empty string means valid or not a single-group key.
func EvaluateSingleGroupInvalidReason(group string, usedChannelGroups map[string]struct{}, hasChannelTable bool) string {
	trimmed := strings.TrimSpace(group)
	if trimmed == "" || trimmed == "auto" || ratio_setting.IsUserManagementGroup(trimmed) {
		return ""
	}
	if !ratio_setting.ContainsGroupRatio(trimmed) {
		return TokenGroupInvalidReasonDeleted
	}
	if hasChannelTable {
		if _, used := usedChannelGroups[trimmed]; !used {
			return TokenGroupInvalidReasonEmpty
		}
	}
	return ""
}

// GetSingleGroupInvalidReasonFromDB checks a single-group token against live
// group settings and the channels table.
func GetSingleGroupInvalidReasonFromDB(group string) (string, error) {
	trimmed := strings.TrimSpace(group)
	if trimmed == "" || trimmed == "auto" || ratio_setting.IsUserManagementGroup(trimmed) {
		return "", nil
	}
	if !ratio_setting.ContainsGroupRatio(trimmed) {
		return TokenGroupInvalidReasonDeleted, nil
	}
	usedGroups, hasChannelTable, err := model.GetChannelUsedGroupSetFromDB()
	if err != nil {
		return "", err
	}
	return EvaluateSingleGroupInvalidReason(trimmed, usedGroups, hasChannelTable), nil
}

func GetUserUsableGroups(userGroup string) map[string]string {
	groupsCopy := setting.GetUserUsableGroupsCopy()
	if userGroup != "" {
		specialSettings, b := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
		if b {
			// 处理特殊可用分组
			for specialGroup, desc := range specialSettings {
				if after, ok := strings.CutPrefix(specialGroup, "-:"); ok {
					// 移除分组
					groupToRemove := after
					delete(groupsCopy, groupToRemove)
				} else if after, ok := strings.CutPrefix(specialGroup, "+:"); ok {
					// 添加分组
					groupToAdd := after
					groupsCopy[groupToAdd] = desc
				} else {
					// 直接添加分组
					groupsCopy[specialGroup] = desc
				}
			}
		}
		// 如果userGroup不在UserUsableGroups中，返回UserUsableGroups + userGroup。
		// 描述是英文源文本，由 web 控制台翻译；管理员配置的描述原样显示。
		if !ratio_setting.IsUserManagementGroup(userGroup) {
			if _, ok := groupsCopy[userGroup]; !ok {
				groupsCopy[userGroup] = "User group"
			}
		}
	}
	for groupName := range groupsCopy {
		if ratio_setting.IsUserManagementGroup(groupName) {
			delete(groupsCopy, groupName)
		}
	}
	return groupsCopy
}

func GroupInUserUsableGroups(userGroup, groupName string) bool {
	_, ok := GetUserUsableGroups(userGroup)[groupName]
	return ok
}

func IsUserSelectableGroup(userGroup, groupName string) bool {
	if groupName == "" || groupName == "auto" || ratio_setting.IsUserManagementGroup(groupName) {
		return false
	}
	return GroupInUserUsableGroups(userGroup, groupName) && ratio_setting.ContainsGroupRatio(groupName)
}

// GetUserAutoGroup 根据用户分组获取自动分组设置
func GetUserAutoGroup(userGroup string) []string {
	autoGroups := make([]string, 0)
	seen := make(map[string]struct{})
	for _, group := range setting.GetAutoGroups() {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		autoGroups = append(autoGroups, group)
	}
	return autoGroups
}

// FilterUserTokenAutoGroups applies current permissions before the current
// per-token limit. It intentionally does not fall back to the global Auto list.
func FilterUserTokenAutoGroups(userGroup string, groups []string) []string {
	maxCount := setting.GetMaxTokenAutoGroups()
	filtered := make([]string, 0, min(len(groups), maxCount))
	seen := make(map[string]struct{})
	for _, group := range groups {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		filtered = append(filtered, group)
		if len(filtered) == maxCount {
			break
		}
	}
	return filtered
}

// GetRequestAutoGroups resolves the ordered Auto groups for the current token.
// The absence of the context value means that the token inherits the complete
// global Auto list; a present (even empty) value is an explicit token snapshot.
func GetRequestAutoGroups(c *gin.Context, userGroup string) []string {
	if policy := GetRequestRoutePolicy(c); policy != "" {
		return GetSmartRoutingEligibleGroups(userGroup)
	}
	value, ok := common.GetContextKey(c, constant.ContextKeyTokenAutoGroups)
	if !ok {
		return GetUserAutoGroup(userGroup)
	}
	groups, ok := value.([]string)
	if !ok {
		return []string{}
	}
	return FilterUserTokenAutoGroups(userGroup, groups)
}

func GetRequestRoutePolicy(c *gin.Context) string {
	if c == nil {
		return ""
	}
	policy := common.GetContextKeyString(c, constant.ContextKeyTokenRoutePolicy)
	if !model.IsBuiltinTokenRoutePolicy(policy) {
		return ""
	}
	return policy
}

// GetRequestAutoGroupsForModel resolves the ordered candidate groups for one model.
// Built-in smart routing policies dynamically rank eligible groups by live metrics;
// custom or legacy auto tokens keep their explicit group order.
func GetRequestAutoGroupsForModel(c *gin.Context, userGroup string, modelName string) []string {
	if policy := GetRequestRoutePolicy(c); policy != "" {
		return ResolveSmartRoutingGroups(userGroup, modelName, policy)
	}
	return GetRequestAutoGroups(c, userGroup)
}

// GetGroupsEnabledModels 按 groups 顺序获取各分组启用的模型并去重
func GetGroupsEnabledModels(groups []string) []string {
	seen := make(map[string]struct{})
	models := make([]string, 0)
	for _, group := range groups {
		for _, modelName := range model.GetGroupEnabledModels(group) {
			if _, ok := seen[modelName]; !ok {
				seen[modelName] = struct{}{}
				models = append(models, modelName)
			}
		}
	}
	return models
}

// GetUserGroupRatio 获取用户使用某个分组的倍率
// userGroup 用户分组
// group 需要获取倍率的分组
func GetUserGroupRatio(userGroup, group string) float64 {
	ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
	if ok {
		return ratio
	}
	return ratio_setting.GetGroupRatio(group)
}
