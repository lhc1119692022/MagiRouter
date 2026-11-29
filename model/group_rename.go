package model

import (
	"maps"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	groupSpecialUsableGroupOptionKey = "group_ratio_setting.group_special_usable_group"
	mediaRelayGroupDailyBonusKey     = "media_relay_setting.group_daily_bonus_mb"
	maxGroupNameRunes                = 64
	groupRenameBatchSize             = 500
)

type GroupRenameMapping struct {
	OldName string `json:"old_name"`
	NewName string `json:"new_name"`
}

type GroupRenameImpact struct {
	OldName          string   `json:"old_name"`
	NewName          string   `json:"new_name"`
	DryRun           bool     `json:"dry_run"`
	Channels         int      `json:"channels"`
	Users            int64    `json:"users"`
	Tokens           int64    `json:"tokens"`
	Subscriptions    int64    `json:"subscriptions"`
	ModelGroupPrices int      `json:"model_group_prices"`
	UpdatedOptions   []string `json:"updated_options"`
}

type GroupSettingsSaveImpact struct {
	DryRun                bool                `json:"dry_run"`
	Renames               []GroupRenameImpact `json:"renames"`
	TotalChannels         int                 `json:"total_channels"`
	TotalUsers            int64               `json:"total_users"`
	TotalTokens           int64               `json:"total_tokens"`
	TotalSubscriptions    int64               `json:"total_subscriptions"`
	TotalModelGroupPrices int                 `json:"total_model_group_prices"`
	UpdatedOptions        []string            `json:"updated_options"`
}

func isReservedGroupName(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	return lower == ratio_setting.DefaultGroupName || lower == "auto" || lower == "all"
}

func validateTargetGroupName(name string) error {
	if name == "" {
		return common.NewMessage("Group name cannot be empty")
	}
	if utf8.RuneCountInString(name) > maxGroupNameRunes {
		return common.NewMessage("Group name must be 64 characters or fewer")
	}
	if strings.Contains(name, ",") || strings.Contains(name, "::") {
		return common.NewMessage("Group name cannot contain commas or '::'")
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return common.NewMessage("Group name contains invalid control characters")
		}
	}
	return nil
}

func renameCommaSeparatedGroupsMap(raw string, renameMap map[string]string) (string, bool, []string) {
	parts := strings.Split(raw, ",")
	changed := false
	result := make([]string, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	matchedSet := make(map[string]struct{})
	for _, rawPart := range parts {
		part := strings.TrimSpace(rawPart)
		if part == "" {
			continue
		}
		if mapped, ok := renameMap[part]; ok {
			matchedSet[part] = struct{}{}
			part = mapped
			changed = true
		}
		if _, exists := seen[part]; exists {
			continue
		}
		seen[part] = struct{}{}
		result = append(result, part)
	}
	if !changed {
		return raw, false, nil
	}
	matched := make([]string, 0, len(matchedSet))
	for name := range matchedSet {
		matched = append(matched, name)
	}
	return strings.Join(result, ","), true, matched
}

func renameStringSliceMap(items []string, renameMap map[string]string) ([]string, bool, []string) {
	changed := false
	result := make([]string, 0, len(items))
	seen := make(map[string]struct{}, len(items))
	matchedSet := make(map[string]struct{})
	for _, raw := range items {
		item := strings.TrimSpace(raw)
		if item == "" {
			continue
		}
		if mapped, ok := renameMap[item]; ok {
			matchedSet[item] = struct{}{}
			item = mapped
			changed = true
		}
		if _, exists := seen[item]; exists {
			continue
		}
		seen[item] = struct{}{}
		result = append(result, item)
	}
	if !changed {
		return items, false, nil
	}
	matched := make([]string, 0, len(matchedSet))
	for name := range matchedSet {
		matched = append(matched, name)
	}
	return result, true, matched
}

func renameMapKeyMap[V any](source map[string]V, renameMap map[string]string) (map[string]V, bool, []string) {
	if len(source) == 0 || len(renameMap) == 0 {
		return source, false, nil
	}
	changed := false
	matchedSet := make(map[string]struct{})
	updated := make(map[string]V, len(source))
	for key, val := range source {
		if _, renamed := renameMap[key]; !renamed {
			updated[key] = val
		}
	}
	for key, val := range source {
		mapped, renamed := renameMap[key]
		if !renamed {
			continue
		}
		changed = true
		matchedSet[key] = struct{}{}
		if _, exists := updated[mapped]; !exists {
			updated[mapped] = val
		}
	}
	if !changed {
		return source, false, nil
	}
	matched := make([]string, 0, len(matchedSet))
	for name := range matchedSet {
		matched = append(matched, name)
	}
	return updated, true, matched
}

func renameNestedMapKeysMap[V any](source map[string]map[string]V, renameMap map[string]string, handleVisibilityPrefixes bool) (map[string]map[string]V, bool, []string) {
	if len(source) == 0 || len(renameMap) == 0 {
		return source, false, nil
	}
	changed := false
	matchedSet := make(map[string]struct{})
	updated := make(map[string]map[string]V, len(source))
	for outerKey, innerMap := range source {
		nextOuter := outerKey
		if mapped, ok := renameMap[outerKey]; ok {
			nextOuter = mapped
			matchedSet[outerKey] = struct{}{}
			changed = true
		}
		nextInner := make(map[string]V, len(innerMap))
		for innerKey, val := range innerMap {
			nextInnerKey := innerKey
			if handleVisibilityPrefixes {
				prefix := ""
				rawTarget := innerKey
				if stripped, found := strings.CutPrefix(innerKey, "+:"); found {
					prefix = "+:"
					rawTarget = stripped
				} else if stripped, found := strings.CutPrefix(innerKey, "-:"); found {
					prefix = "-:"
					rawTarget = stripped
				}
				trimmedTarget := strings.TrimSpace(rawTarget)
				if mapped, ok := renameMap[trimmedTarget]; ok {
					nextInnerKey = prefix + mapped
					matchedSet[trimmedTarget] = struct{}{}
					changed = true
				}
			} else if mapped, ok := renameMap[innerKey]; ok {
				nextInnerKey = mapped
				matchedSet[innerKey] = struct{}{}
				changed = true
			}
			if _, exists := nextInner[nextInnerKey]; !exists {
				nextInner[nextInnerKey] = val
			}
		}
		if existing, exists := updated[nextOuter]; exists {
			for innerKey, val := range nextInner {
				if _, dup := existing[innerKey]; !dup {
					existing[innerKey] = val
				}
			}
		} else {
			updated[nextOuter] = nextInner
		}
	}
	if !changed {
		return source, false, nil
	}
	matched := make([]string, 0, len(matchedSet))
	for name := range matchedSet {
		matched = append(matched, name)
	}
	return updated, true, matched
}

func loadOptionMapForGroupRename(tx *gorm.DB) (map[string]string, error) {
	keys := []string{
		GroupRatioOptionKey,
		GroupRatioSettingGroupRatioKey,
		"TopupGroupRatio",
		UserUsableGroupsOptionKey,
		UserManagementGroupsOptionKey,
		"GroupGroupRatio",
		groupSpecialUsableGroupOptionKey,
		"AutoGroups",
		setting.SmartRoutingConfigOptionKey,
		billing_setting.GroupBillingExprOption,
		"UserConcurrencyLimitGroup",
		operation_setting.CheckinAllowedGroupsOptionKey,
		operation_setting.CheckinTopUpUpgradeRulesOptionKey,
		mediaRelayGroupDailyBonusKey,
		console_setting.PricingFilterOrderOption,
		console_setting.ChannelStatusGroupOrderOption,
	}
	var rows []Option
	if tx.Migrator().HasTable(&Option{}) {
		if err := tx.Where(clause.IN{Column: clause.Column{Name: "key"}, Values: toAnySlice(keys)}).Find(&rows).Error; err != nil {
			return nil, err
		}
	}
	result := make(map[string]string, len(rows))
	for _, row := range rows {
		result[row.Key] = row.Value
	}
	return result, nil
}

func toAnySlice(items []string) []any {
	values := make([]any, len(items))
	for index, item := range items {
		values[index] = item
	}
	return values
}

func applyRenamesToIncomingReferenceOption(key, value string, renameMap map[string]string) (string, error) {
	if len(renameMap) == 0 || strings.TrimSpace(value) == "" {
		return value, nil
	}
	switch key {
	case "GroupGroupRatio":
		var nested map[string]map[string]float64
		if err := common.UnmarshalJsonStr(value, &nested); err != nil {
			return value, err
		}
		if next, changed, _ := renameNestedMapKeysMap(nested, renameMap, false); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return value, err
			}
			return string(encoded), nil
		}
	case groupSpecialUsableGroupOptionKey:
		var special map[string]map[string]string
		if err := common.UnmarshalJsonStr(value, &special); err != nil {
			return value, err
		}
		if next, changed, _ := renameNestedMapKeysMap(special, renameMap, true); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return value, err
			}
			return string(encoded), nil
		}
	case "AutoGroups":
		var parsed []string
		if err := common.UnmarshalJsonStr(value, &parsed); err != nil {
			return value, err
		}
		if next, changed, _ := renameStringSliceMap(parsed, renameMap); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return value, err
			}
			return string(encoded), nil
		}
	case setting.SmartRoutingConfigOptionKey:
		parsed, err := setting.ParseSmartRoutingConfigJSON(value)
		if err != nil {
			return value, err
		}
		nextExcluded, changedEx, _ := renameStringSliceMap(parsed.ExcludedGroups, renameMap)
		nextPinned, changedPin, _ := renameStringSliceMap(parsed.PinnedGroups, renameMap)
		nextDemoted, changedDem, _ := renameStringSliceMap(parsed.DemotedGroups, renameMap)
		if changedEx || changedPin || changedDem {
			parsed.ExcludedGroups = nextExcluded
			parsed.PinnedGroups = nextPinned
			parsed.DemotedGroups = nextDemoted
			encoded, marshalErr := common.Marshal(parsed)
			if marshalErr != nil {
				return value, marshalErr
			}
			return string(encoded), nil
		}
	}
	return value, nil
}

type groupRenameOptionPlan struct {
	updates          map[string]string
	existingGroups   map[string]struct{}
	modelPricesByOld map[string]int
	totalModelPrices int
	optionKeysByOld  map[string]map[string]struct{}
}

func computeGroupRenamesOptionUpdates(stored map[string]string, renameMap map[string]string) (groupRenameOptionPlan, error) {
	updates := make(map[string]string)
	existingGroups := make(map[string]struct{})
	modelPricesByOld := make(map[string]int, len(renameMap))
	optionKeysByOld := make(map[string]map[string]struct{}, len(renameMap))
	recordOptionTouch := func(optionKey string, matched []string) {
		for _, oldName := range matched {
			set := optionKeysByOld[oldName]
			if set == nil {
				set = make(map[string]struct{})
				optionKeysByOld[oldName] = set
			}
			set[optionKey] = struct{}{}
		}
	}

	groupRatio := ratio_setting.GetGroupRatioCopy()
	if raw, ok := stored[GroupRatioOptionKey]; ok && strings.TrimSpace(raw) != "" {
		parsed, err := ratio_setting.ParseGroupRatio(raw)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		groupRatio = parsed
	} else if raw, ok := stored[GroupRatioSettingGroupRatioKey]; ok && strings.TrimSpace(raw) != "" {
		parsed, err := ratio_setting.ParseGroupRatio(raw)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		groupRatio = parsed
	}
	for name := range groupRatio {
		existingGroups[name] = struct{}{}
	}
	if next, changed, matched := renameMapKeyMap(groupRatio, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[GroupRatioOptionKey] = string(encoded)
		recordOptionTouch(GroupRatioOptionKey, matched)
		if _, hasLegacy := stored[GroupRatioSettingGroupRatioKey]; hasLegacy {
			updates[GroupRatioSettingGroupRatioKey] = string(encoded)
			recordOptionTouch(GroupRatioSettingGroupRatioKey, matched)
		}
	}

	userMgmt := ratio_setting.GetUserManagementGroupsCopy()
	if raw, ok := stored[UserManagementGroupsOptionKey]; ok && strings.TrimSpace(raw) != "" {
		parsed, err := ratio_setting.ParseUserManagementGroups(raw)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		userMgmt = parsed
	}
	for name := range userMgmt {
		existingGroups[name] = struct{}{}
	}
	if next, changed, matched := renameMapKeyMap(userMgmt, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[UserManagementGroupsOptionKey] = string(encoded)
		recordOptionTouch(UserManagementGroupsOptionKey, matched)
	}

	usableGroups := setting.GetUserUsableGroupsCopy()
	if raw, ok := stored[UserUsableGroupsOptionKey]; ok && strings.TrimSpace(raw) != "" {
		var parsed map[string]string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		if parsed != nil {
			usableGroups = parsed
		}
	}
	for name := range usableGroups {
		existingGroups[name] = struct{}{}
	}
	if next, changed, matched := renameMapKeyMap(usableGroups, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[UserUsableGroupsOptionKey] = string(encoded)
		recordOptionTouch(UserUsableGroupsOptionKey, matched)
	}

	var topupRatio map[string]float64
	rawTopup := stored["TopupGroupRatio"]
	if strings.TrimSpace(rawTopup) == "" {
		rawTopup = common.TopupGroupRatio2JSONString()
	}
	if strings.TrimSpace(rawTopup) != "" {
		if err := common.UnmarshalJsonStr(rawTopup, &topupRatio); err != nil {
			return groupRenameOptionPlan{}, err
		}
	}
	if topupRatio != nil {
		for name := range topupRatio {
			existingGroups[name] = struct{}{}
		}
		if next, changed, matched := renameMapKeyMap(topupRatio, renameMap); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return groupRenameOptionPlan{}, err
			}
			updates["TopupGroupRatio"] = string(encoded)
			recordOptionTouch("TopupGroupRatio", matched)
		}
	}

	var groupGroupRatio map[string]map[string]float64
	rawGGR := stored["GroupGroupRatio"]
	if strings.TrimSpace(rawGGR) == "" {
		rawGGR = ratio_setting.GroupGroupRatio2JSONString()
	}
	if strings.TrimSpace(rawGGR) != "" {
		if err := common.UnmarshalJsonStr(rawGGR, &groupGroupRatio); err != nil {
			return groupRenameOptionPlan{}, err
		}
	}
	if len(groupGroupRatio) > 0 {
		if next, changed, matched := renameNestedMapKeysMap(groupGroupRatio, renameMap, false); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return groupRenameOptionPlan{}, err
			}
			updates["GroupGroupRatio"] = string(encoded)
			recordOptionTouch("GroupGroupRatio", matched)
		}
	}

	var specialUsable map[string]map[string]string
	if raw, ok := stored[groupSpecialUsableGroupOptionKey]; ok && strings.TrimSpace(raw) != "" {
		if err := common.UnmarshalJsonStr(raw, &specialUsable); err != nil {
			return groupRenameOptionPlan{}, err
		}
	} else {
		specialUsable = ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.ReadAll()
	}
	if len(specialUsable) > 0 {
		if next, changed, matched := renameNestedMapKeysMap(specialUsable, renameMap, true); changed {
			encoded, err := common.Marshal(next)
			if err != nil {
				return groupRenameOptionPlan{}, err
			}
			updates[groupSpecialUsableGroupOptionKey] = string(encoded)
			recordOptionTouch(groupSpecialUsableGroupOptionKey, matched)
		}
	}

	autoGroups := setting.GetAutoGroups()
	if raw, ok := stored["AutoGroups"]; ok && strings.TrimSpace(raw) != "" {
		var parsed []string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		autoGroups = parsed
	}
	if next, changed, matched := renameStringSliceMap(autoGroups, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates["AutoGroups"] = string(encoded)
		recordOptionTouch("AutoGroups", matched)
	}

	smartCfg := setting.GetSmartRoutingConfig()
	if raw, ok := stored[setting.SmartRoutingConfigOptionKey]; ok && strings.TrimSpace(raw) != "" {
		parsed, err := setting.ParseSmartRoutingConfigJSON(raw)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		smartCfg = parsed
	}
	nextExcluded, changedEx, matchedEx := renameStringSliceMap(smartCfg.ExcludedGroups, renameMap)
	nextPinned, changedPin, matchedPin := renameStringSliceMap(smartCfg.PinnedGroups, renameMap)
	nextDemoted, changedDem, matchedDem := renameStringSliceMap(smartCfg.DemotedGroups, renameMap)
	if changedEx || changedPin || changedDem {
		smartCfg.ExcludedGroups = nextExcluded
		smartCfg.PinnedGroups = nextPinned
		smartCfg.DemotedGroups = nextDemoted
		encoded, err := common.Marshal(smartCfg)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[setting.SmartRoutingConfigOptionKey] = string(encoded)
		recordOptionTouch(setting.SmartRoutingConfigOptionKey, matchedEx)
		recordOptionTouch(setting.SmartRoutingConfigOptionKey, matchedPin)
		recordOptionTouch(setting.SmartRoutingConfigOptionKey, matchedDem)
	}

	groupBillingExprs := billing_setting.GetGroupBillingExprCopy()
	if raw, ok := stored[billing_setting.GroupBillingExprOption]; ok && strings.TrimSpace(raw) != "" {
		var parsed map[string]string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		groupBillingExprs = parsed
	}
	modelGroupPriceCount := 0
	if len(groupBillingExprs) > 0 {
		nextExprs := make(map[string]string, len(groupBillingExprs))
		matchedExprOld := make(map[string]struct{})
		for key, expr := range groupBillingExprs {
			group, _, valid := billing_setting.SplitGroupBillingExprKey(key)
			if valid {
				if _, renamed := renameMap[group]; renamed {
					continue
				}
			}
			nextExprs[key] = expr
		}
		for key, expr := range groupBillingExprs {
			group, modelName, valid := billing_setting.SplitGroupBillingExprKey(key)
			if !valid {
				continue
			}
			mapped, renamed := renameMap[group]
			if !renamed {
				continue
			}
			targetKey := billing_setting.GroupBillingExprKey(mapped, modelName)
			if _, exists := nextExprs[targetKey]; !exists {
				nextExprs[targetKey] = expr
			}
			modelPricesByOld[group]++
			modelGroupPriceCount++
			matchedExprOld[group] = struct{}{}
		}
		if modelGroupPriceCount > 0 {
			encoded, err := common.Marshal(nextExprs)
			if err != nil {
				return groupRenameOptionPlan{}, err
			}
			updates[billing_setting.GroupBillingExprOption] = string(encoded)
			matchedList := make([]string, 0, len(matchedExprOld))
			for name := range matchedExprOld {
				matchedList = append(matchedList, name)
			}
			recordOptionTouch(billing_setting.GroupBillingExprOption, matchedList)
		}
	}

	concurrencyLimits := setting.GetUserConcurrencyLimitGroupCopy()
	if raw, ok := stored["UserConcurrencyLimitGroup"]; ok && strings.TrimSpace(raw) != "" {
		var parsed map[string]int
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		concurrencyLimits = parsed
	}
	if next, changed, matched := renameMapKeyMap(concurrencyLimits, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates["UserConcurrencyLimitGroup"] = string(encoded)
		recordOptionTouch("UserConcurrencyLimitGroup", matched)
	}

	checkinAllowed := operation_setting.GetCheckinSetting().NormalizedAllowedGroups()
	if raw, ok := stored[operation_setting.CheckinAllowedGroupsOptionKey]; ok && strings.TrimSpace(raw) != "" {
		var parsed []string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		checkinAllowed = parsed
	}
	if next, changed, matched := renameStringSliceMap(checkinAllowed, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[operation_setting.CheckinAllowedGroupsOptionKey] = string(encoded)
		recordOptionTouch(operation_setting.CheckinAllowedGroupsOptionKey, matched)
	}

	upgradeRules := operation_setting.GetCheckinSetting().NormalizedTopUpUpgradeRules()
	if raw, ok := stored[operation_setting.CheckinTopUpUpgradeRulesOptionKey]; ok && strings.TrimSpace(raw) != "" {
		var parsed []operation_setting.TopUpGroupUpgradeRule
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		upgradeRules = parsed
	}
	if len(upgradeRules) > 0 {
		rulesChanged := false
		matchedRules := make(map[string]struct{})
		nextRules := make([]operation_setting.TopUpGroupUpgradeRule, len(upgradeRules))
		copy(nextRules, upgradeRules)
		for idx := range nextRules {
			target := strings.TrimSpace(nextRules[idx].TargetGroup)
			if mapped, ok := renameMap[target]; ok {
				nextRules[idx].TargetGroup = mapped
				matchedRules[target] = struct{}{}
				rulesChanged = true
			}
		}
		if rulesChanged {
			encoded, err := common.Marshal(nextRules)
			if err != nil {
				return groupRenameOptionPlan{}, err
			}
			updates[operation_setting.CheckinTopUpUpgradeRulesOptionKey] = string(encoded)
			matchedList := make([]string, 0, len(matchedRules))
			for name := range matchedRules {
				matchedList = append(matchedList, name)
			}
			recordOptionTouch(operation_setting.CheckinTopUpUpgradeRulesOptionKey, matchedList)
		}
	}

	mediaBonus := operation_setting.GetMediaRelaySettingSnapshot().GroupDailyBonusMB
	if raw, ok := stored[mediaRelayGroupDailyBonusKey]; ok && strings.TrimSpace(raw) != "" {
		var parsed map[string]int
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		mediaBonus = parsed
	}
	if next, changed, matched := renameMapKeyMap(mediaBonus, renameMap); changed {
		encoded, err := common.Marshal(next)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[mediaRelayGroupDailyBonusKey] = string(encoded)
		recordOptionTouch(mediaRelayGroupDailyBonusKey, matched)
	}

	pricingFilterOrder := console_setting.GetPricingFilterOrder()
	if raw, ok := stored[console_setting.PricingFilterOrderOption]; ok && strings.TrimSpace(raw) != "" {
		var parsed console_setting.PricingFilterOrder
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		pricingFilterOrder = parsed
	}
	if nextGroups, changed, matched := renameStringSliceMap(pricingFilterOrder.Groups, renameMap); changed {
		pricingFilterOrder.Groups = nextGroups
		encoded, err := common.Marshal(pricingFilterOrder)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[console_setting.PricingFilterOrderOption] = string(encoded)
		recordOptionTouch(console_setting.PricingFilterOrderOption, matched)
	}

	statusGroupOrder := console_setting.GetChannelStatusGroupOrder()
	if raw, ok := stored[console_setting.ChannelStatusGroupOrderOption]; ok && strings.TrimSpace(raw) != "" {
		var parsed []string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return groupRenameOptionPlan{}, err
		}
		statusGroupOrder = parsed
	}
	if nextOrder, changed, matched := renameStringSliceMap(statusGroupOrder, renameMap); changed {
		encoded, err := common.Marshal(nextOrder)
		if err != nil {
			return groupRenameOptionPlan{}, err
		}
		updates[console_setting.ChannelStatusGroupOrderOption] = string(encoded)
		recordOptionTouch(console_setting.ChannelStatusGroupOrderOption, matched)
	}

	return groupRenameOptionPlan{
		updates:          updates,
		existingGroups:   existingGroups,
		modelPricesByOld: modelPricesByOld,
		totalModelPrices: modelGroupPriceCount,
		optionKeysByOld:  optionKeysByOld,
	}, nil
}

func validateAndBuildRenameMap(renames []GroupRenameMapping) ([]GroupRenameMapping, map[string]string, []string, error) {
	normalized := make([]GroupRenameMapping, 0, len(renames))
	renameMap := make(map[string]string, len(renames))
	targets := make(map[string]struct{}, len(renames))
	oldNames := make([]string, 0, len(renames))

	for _, item := range renames {
		oldName := strings.TrimSpace(item.OldName)
		newName := strings.TrimSpace(item.NewName)
		if oldName == "" || newName == "" {
			return nil, nil, nil, common.NewMessage("Group name cannot be empty")
		}
		if oldName == newName {
			return nil, nil, nil, common.NewMessage("New group name must be different from the current name")
		}
		if isReservedGroupName(oldName) || isReservedGroupName(newName) {
			return nil, nil, nil, common.NewMessage("Reserved group name cannot be renamed")
		}
		if err := validateTargetGroupName(newName); err != nil {
			return nil, nil, nil, err
		}
		if _, dup := renameMap[oldName]; dup {
			return nil, nil, nil, common.NewMessage("Duplicate rename source group: {{group}}", map[string]any{"group": oldName})
		}
		if _, dup := targets[newName]; dup {
			return nil, nil, nil, common.NewMessage("Duplicate rename target group: {{group}}", map[string]any{"group": newName})
		}
		renameMap[oldName] = newName
		targets[newName] = struct{}{}
		oldNames = append(oldNames, oldName)
		normalized = append(normalized, GroupRenameMapping{
			OldName: oldName,
			NewName: newName,
		})
	}
	return normalized, renameMap, oldNames, nil
}

func updateStringColumnByIDChunks(tx *gorm.DB, modelPtr any, column, value string, ids []int) error {
	for start := 0; start < len(ids); start += groupRenameBatchSize {
		end := min(start+groupRenameBatchSize, len(ids))
		if err := tx.Model(modelPtr).Where("id IN ?", ids[start:end]).Update(column, value).Error; err != nil {
			return err
		}
	}
	return nil
}

func validateRemovedBillingGroupsAfterRenamesTx(tx *gorm.DB, prevGroups, nextGroups map[string]struct{}, renameMap map[string]string) error {
	if tx == nil || !tx.Migrator().HasTable(&Ability{}) {
		return nil
	}
	removed := make([]any, 0)
	for oldGroup := range prevGroups {
		if oldGroup == "auto" || oldGroup == "all" {
			continue
		}
		effectiveName := oldGroup
		if mapped, ok := renameMap[oldGroup]; ok {
			effectiveName = mapped
		}
		if _, stillActive := nextGroups[effectiveName]; !stillActive {
			removed = append(removed, oldGroup)
		}
	}
	if len(removed) == 0 {
		return nil
	}
	groupCol := perfMetricGroupCol()
	var blocked []string
	err := tx.Table("abilities").
		Where("enabled = ?", true).
		Where(clause.IN{Column: clause.Column{Name: "group"}, Values: removed}).
		Distinct(groupCol).
		Pluck(groupCol, &blocked).Error
	if err != nil {
		return err
	}
	if len(blocked) == 0 {
		return nil
	}
	slices.Sort(blocked)
	return common.NewMessage(
		"Cannot remove billing groups still used by enabled channels: {{groups}}",
		map[string]any{"groups": strings.Join(blocked, ", ")},
	)
}

// UpdateGroupSettingsWithRenames atomically previews or applies batch group
// renames together with group option updates inside a single DB transaction.
func UpdateGroupSettingsWithRenames(options map[string]string, renames []GroupRenameMapping, dryRun bool) (GroupSettingsSaveImpact, error) {
	if len(renames) == 0 && !dryRun {
		if err := UpdateOptionsBulk(options); err != nil {
			return GroupSettingsSaveImpact{}, err
		}
		keys := make([]string, 0, len(options))
		for key := range options {
			keys = append(keys, key)
		}
		slices.Sort(keys)
		return GroupSettingsSaveImpact{
			DryRun:         false,
			Renames:        []GroupRenameImpact{},
			UpdatedOptions: keys,
		}, nil
	}

	for key, value := range options {
		if err := validateOptionValue(key, value); err != nil {
			return GroupSettingsSaveImpact{}, err
		}
	}

	normalizedRenames, renameMap, oldNames, err := validateAndBuildRenameMap(renames)
	if err != nil {
		return GroupSettingsSaveImpact{}, err
	}

	groupSettingsOptionMutex.Lock()
	defer groupSettingsOptionMutex.Unlock()
	modelPricingMutationMu.Lock()
	defer modelPricingMutationMu.Unlock()

	impact := GroupSettingsSaveImpact{
		DryRun:  dryRun,
		Renames: make([]GroupRenameImpact, len(normalizedRenames)),
	}
	renameIndexByOld := make(map[string]int, len(normalizedRenames))
	for idx, item := range normalizedRenames {
		renameIndexByOld[item.OldName] = idx
		impact.Renames[idx] = GroupRenameImpact{
			OldName:        item.OldName,
			NewName:        item.NewName,
			DryRun:         dryRun,
			UpdatedOptions: []string{},
		}
	}

	var persistedOptions map[string]string
	var affectedUserIDs []int
	var affectedTokenKeys []string
	var subscriptionsTouched bool
	var channelsTouched bool

	run := func(tx *gorm.DB) error {
		storedOptions, loadErr := loadOptionMapForGroupRename(tx)
		if loadErr != nil {
			return loadErr
		}

		var renamePlan groupRenameOptionPlan
		if len(renameMap) > 0 {
			plan, planErr := computeGroupRenamesOptionUpdates(storedOptions, renameMap)
			if planErr != nil {
				return planErr
			}
			for _, item := range normalizedRenames {
				if _, exists := plan.existingGroups[item.OldName]; !exists {
					return common.NewMessage("Group does not exist")
				}
				if _, targetExists := plan.existingGroups[item.NewName]; targetExists {
					if _, targetMoved := renameMap[item.NewName]; !targetMoved {
						return common.NewMessage("Target group name already exists")
					}
				}
			}
			renamePlan = plan
		} else {
			renamePlan = groupRenameOptionPlan{
				updates:          map[string]string{},
				existingGroups:   map[string]struct{}{},
				modelPricesByOld: map[string]int{},
				optionKeysByOld:  map[string]map[string]struct{}{},
			}
		}

		mergedOptions := maps.Clone(renamePlan.updates)
		if mergedOptions == nil {
			mergedOptions = make(map[string]string, len(options))
		}
		for key, rawVal := range options {
			val, remapErr := applyRenamesToIncomingReferenceOption(key, rawVal, renameMap)
			if remapErr != nil {
				return remapErr
			}
			mergedOptions[key] = val
		}
		if ratioRaw, ok := mergedOptions[GroupRatioOptionKey]; ok {
			if _, hasLegacy := storedOptions[GroupRatioSettingGroupRatioKey]; hasLegacy {
				mergedOptions[GroupRatioSettingGroupRatioKey] = ratioRaw
			}
		}

		if hasGroupSettingsOption(mergedOptions) {
			validationOverlay := make(map[string]string, 3)
			for _, key := range []string{GroupRatioOptionKey, GroupRatioSettingGroupRatioKey, UserManagementGroupsOptionKey} {
				if val, ok := mergedOptions[key]; ok {
					validationOverlay[key] = val
				} else if val, ok := storedOptions[key]; ok && strings.TrimSpace(val) != "" {
					validationOverlay[key] = val
				}
			}
			if err := validateGroupSettingsOptions(validationOverlay); err != nil {
				return err
			}
		}

		if hasGroupMembershipOption(mergedOptions) || len(renameMap) > 0 {
			prevGroups, nextGroups, groupErr := computeEffectiveBillingGroupSets(tx, mergedOptions)
			if groupErr != nil {
				return groupErr
			}
			if err := validateRemovedBillingGroupsAfterRenamesTx(tx, prevGroups, nextGroups, renameMap); err != nil {
				return err
			}
			syncedUpdates, syncErr := syncGroupDependentOptionsTx(tx, mergedOptions, nextGroups)
			if syncErr != nil {
				return syncErr
			}
			for key, val := range syncedUpdates {
				mergedOptions[key] = val
			}
		}

		impact.TotalModelGroupPrices = renamePlan.totalModelPrices
		for idx, item := range normalizedRenames {
			impact.Renames[idx].ModelGroupPrices = renamePlan.modelPricesByOld[item.OldName]
			keys := make([]string, 0, len(renamePlan.optionKeysByOld[item.OldName]))
			for optKey := range renamePlan.optionKeysByOld[item.OldName] {
				keys = append(keys, optKey)
			}
			slices.Sort(keys)
			impact.Renames[idx].UpdatedOptions = keys
		}

		optionKeys := make([]string, 0, len(mergedOptions))
		for key := range mergedOptions {
			optionKeys = append(optionKeys, key)
		}
		slices.Sort(optionKeys)
		impact.UpdatedOptions = optionKeys
		persistedOptions = mergedOptions

		var affectedChannels []*Channel
		userIDsByNewName := make(map[string][]int)
		directTokenIDsByNewName := make(map[string][]int)
		var autoGroupTokens []Token
		var updatedPlans []SubscriptionPlan
		subUpgradeByNewName := make(map[string][]int)
		subDowngradeByNewName := make(map[string][]int)
		subPrevByNewName := make(map[string][]int)

		if len(renameMap) > 0 {
			oldNameAny := toAnySlice(oldNames)

			if tx.Migrator().HasTable(&Channel{}) {
				var allChannels []*Channel
				if err := tx.Find(&allChannels).Error; err != nil {
					return err
				}
				for _, channel := range allChannels {
					if nextGroup, changed, matched := renameCommaSeparatedGroupsMap(channel.Group, renameMap); changed {
						channel.Group = nextGroup
						affectedChannels = append(affectedChannels, channel)
						for _, oldName := range matched {
							impact.Renames[renameIndexByOld[oldName]].Channels++
						}
					}
				}
			}
			impact.TotalChannels = len(affectedChannels)

			if tx.Migrator().HasTable(&User{}) {
				var matchedUsers []User
				if err := tx.Select("id", "group").
					Where(clause.IN{Column: clause.Column{Name: "group"}, Values: oldNameAny}).
					Find(&matchedUsers).Error; err != nil {
					return err
				}
				for _, user := range matchedUsers {
					newName, ok := renameMap[user.Group]
					if !ok {
						continue
					}
					affectedUserIDs = append(affectedUserIDs, user.Id)
					userIDsByNewName[newName] = append(userIDsByNewName[newName], user.Id)
					impact.Renames[renameIndexByOld[user.Group]].Users++
				}
				impact.TotalUsers = int64(len(affectedUserIDs))
			}

			tokenKeySet := make(map[string]struct{})
			tokenKeySetByOld := make(map[string]map[string]struct{}, len(renameMap))
			recordTokenTouch := func(oldName, tokenKey string) {
				tokenKeySet[tokenKey] = struct{}{}
				set := tokenKeySetByOld[oldName]
				if set == nil {
					set = make(map[string]struct{})
					tokenKeySetByOld[oldName] = set
				}
				set[tokenKey] = struct{}{}
			}

			if tx.Migrator().HasTable(&Token{}) {
				var directTokens []Token
				if err := tx.Select("id", "key", "group", "auto_groups").
					Where(clause.IN{Column: clause.Column{Name: "group"}, Values: oldNameAny}).
					Find(&directTokens).Error; err != nil {
					return err
				}
				for _, tok := range directTokens {
					newName, ok := renameMap[tok.Group]
					if !ok {
						continue
					}
					directTokenIDsByNewName[newName] = append(directTokenIDsByNewName[newName], tok.Id)
					recordTokenTouch(tok.Group, tok.Key)
				}

				likeClauses := make([]string, len(oldNames))
				likeArgs := make([]any, len(oldNames))
				for idx, oldName := range oldNames {
					likeClauses[idx] = "auto_groups LIKE ?"
					likeArgs[idx] = "%" + oldName + "%"
				}
				var candidates []Token
				if err := tx.Select("id", "key", "group", "auto_groups").
					Where("auto_groups <> '' AND ("+strings.Join(likeClauses, " OR ")+")", likeArgs...).
					Find(&candidates).Error; err != nil {
					return err
				}
				for _, tok := range candidates {
					parsed, parseErr := tok.GetAutoGroups()
					if parseErr != nil || len(parsed) == 0 {
						continue
					}
					if nextAuto, changed, matched := renameStringSliceMap(parsed, renameMap); changed {
						if setErr := tok.SetAutoGroups(nextAuto); setErr != nil {
							return setErr
						}
						autoGroupTokens = append(autoGroupTokens, tok)
						for _, oldName := range matched {
							recordTokenTouch(oldName, tok.Key)
						}
					}
				}
			}
			impact.TotalTokens = int64(len(tokenKeySet))
			for oldName, keys := range tokenKeySetByOld {
				impact.Renames[renameIndexByOld[oldName]].Tokens = int64(len(keys))
			}
			for key := range tokenKeySet {
				affectedTokenKeys = append(affectedTokenKeys, key)
			}

			var totalSubCount int64
			if tx.Migrator().HasTable(&SubscriptionPlan{}) {
				var plans []SubscriptionPlan
				if err := tx.Select("id", "upgrade_group", "downgrade_group").
					Where(
						tx.Where(clause.IN{Column: clause.Column{Name: "upgrade_group"}, Values: oldNameAny}).
							Or(clause.IN{Column: clause.Column{Name: "downgrade_group"}, Values: oldNameAny}),
					).
					Find(&plans).Error; err != nil {
					return err
				}
				for _, plan := range plans {
					matched := make(map[string]struct{})
					changed := false
					if mapped, ok := renameMap[plan.UpgradeGroup]; ok {
						matched[plan.UpgradeGroup] = struct{}{}
						plan.UpgradeGroup = mapped
						changed = true
					}
					if mapped, ok := renameMap[plan.DowngradeGroup]; ok {
						matched[plan.DowngradeGroup] = struct{}{}
						plan.DowngradeGroup = mapped
						changed = true
					}
					if changed {
						updatedPlans = append(updatedPlans, plan)
						totalSubCount++
						for oldName := range matched {
							impact.Renames[renameIndexByOld[oldName]].Subscriptions++
						}
					}
				}
			}

			if tx.Migrator().HasTable(&UserSubscription{}) {
				var userSubs []UserSubscription
				if err := tx.Select("id", "upgrade_group", "downgrade_group", "prev_user_group").
					Where(
						tx.Where(clause.IN{Column: clause.Column{Name: "upgrade_group"}, Values: oldNameAny}).
							Or(clause.IN{Column: clause.Column{Name: "downgrade_group"}, Values: oldNameAny}).
							Or(clause.IN{Column: clause.Column{Name: "prev_user_group"}, Values: oldNameAny}),
					).
					Find(&userSubs).Error; err != nil {
					return err
				}
				for _, sub := range userSubs {
					matched := make(map[string]struct{})
					changed := false
					if mapped, ok := renameMap[sub.UpgradeGroup]; ok {
						matched[sub.UpgradeGroup] = struct{}{}
						subUpgradeByNewName[mapped] = append(subUpgradeByNewName[mapped], sub.Id)
						changed = true
					}
					if mapped, ok := renameMap[sub.DowngradeGroup]; ok {
						matched[sub.DowngradeGroup] = struct{}{}
						subDowngradeByNewName[mapped] = append(subDowngradeByNewName[mapped], sub.Id)
						changed = true
					}
					if mapped, ok := renameMap[sub.PrevUserGroup]; ok {
						matched[sub.PrevUserGroup] = struct{}{}
						subPrevByNewName[mapped] = append(subPrevByNewName[mapped], sub.Id)
						changed = true
					}
					if changed {
						totalSubCount++
						for oldName := range matched {
							impact.Renames[renameIndexByOld[oldName]].Subscriptions++
						}
					}
				}
			}
			impact.TotalSubscriptions = totalSubCount
		}

		if dryRun {
			return nil
		}

		if len(renameMap) > 0 {
			oldNameAny := toAnySlice(oldNames)
			hasAbilities := tx.Migrator().HasTable(&Ability{})
			updatedChannelIDSet := make(map[int]struct{}, len(affectedChannels))
			for _, channel := range affectedChannels {
				if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Update("group", channel.Group).Error; err != nil {
					return err
				}
				if hasAbilities {
					if err := channel.UpdateAbilities(tx); err != nil {
						return err
					}
				}
				updatedChannelIDSet[channel.Id] = struct{}{}
				channelsTouched = true
			}
			if hasAbilities {
				var candidates []Ability
				if err := tx.Where(clause.IN{Column: clause.Column{Name: "group"}, Values: oldNameAny}).Find(&candidates).Error; err != nil {
					return err
				}
				residual := make([]Ability, 0, len(candidates))
				for _, ab := range candidates {
					if _, rebuilt := updatedChannelIDSet[ab.ChannelId]; !rebuilt {
						residual = append(residual, ab)
					}
				}
				if len(residual) > 0 {
					for _, ab := range residual {
						if err := tx.Where(
							clause.Eq{Column: clause.Column{Name: "group"}, Value: ab.Group},
						).Where("model = ? AND channel_id = ?", ab.Model, ab.ChannelId).Delete(&Ability{}).Error; err != nil {
							return err
						}
					}
					for idx := range residual {
						if mapped, ok := renameMap[residual[idx].Group]; ok {
							residual[idx].Group = mapped
						}
					}
					if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&residual).Error; err != nil {
						return err
					}
					channelsTouched = true
				}
			}

			for newName, ids := range userIDsByNewName {
				if err := updateStringColumnByIDChunks(tx, &User{}, "group", newName, ids); err != nil {
					return err
				}
			}

			for newName, ids := range directTokenIDsByNewName {
				if err := updateStringColumnByIDChunks(tx, &Token{}, "group", newName, ids); err != nil {
					return err
				}
			}
			for _, tok := range autoGroupTokens {
				if err := tx.Model(&Token{}).Where("id = ?", tok.Id).Update("auto_groups", tok.AutoGroups).Error; err != nil {
					return err
				}
			}

			for _, plan := range updatedPlans {
				if err := tx.Model(&SubscriptionPlan{}).Where("id = ?", plan.Id).Updates(map[string]any{
					"upgrade_group":   plan.UpgradeGroup,
					"downgrade_group": plan.DowngradeGroup,
				}).Error; err != nil {
					return err
				}
				subscriptionsTouched = true
			}
			for newName, ids := range subUpgradeByNewName {
				if err := updateStringColumnByIDChunks(tx, &UserSubscription{}, "upgrade_group", newName, ids); err != nil {
					return err
				}
				subscriptionsTouched = true
			}
			for newName, ids := range subDowngradeByNewName {
				if err := updateStringColumnByIDChunks(tx, &UserSubscription{}, "downgrade_group", newName, ids); err != nil {
					return err
				}
				subscriptionsTouched = true
			}
			for newName, ids := range subPrevByNewName {
				if err := updateStringColumnByIDChunks(tx, &UserSubscription{}, "prev_user_group", newName, ids); err != nil {
					return err
				}
				subscriptionsTouched = true
			}
		}

		for key, value := range persistedOptions {
			option := Option{Key: key}
			if err := tx.FirstOrCreate(&option, Option{Key: key}).Error; err != nil {
				return err
			}
			option.Value = value
			if err := tx.Save(&option).Error; err != nil {
				return err
			}
		}
		return nil
	}

	if dryRun {
		if err := run(DB); err != nil {
			return GroupSettingsSaveImpact{}, err
		}
		return impact, nil
	}

	if err := DB.Transaction(run); err != nil {
		return GroupSettingsSaveImpact{}, err
	}

	for key, value := range persistedOptions {
		_ = updateOptionMap(key, value)
	}
	BumpSyncTopic(SyncTopicOptions)
	if channelsTouched {
		BumpSyncTopic(SyncTopicChannels)
	}
	if subscriptionsTouched {
		BumpSyncTopic(SyncTopicSubscriptionPlans)
	}
	if len(renameMap) > 0 {
		InitChannelCache()
	}
	RefreshPricing()
	InvalidatePricingCache()
	ratio_setting.InvalidateExposedDataCache()
	for _, userID := range affectedUserIDs {
		_ = RefreshUserGroupCache(userID)
	}
	for _, tokenKey := range affectedTokenKeys {
		_ = invalidateTokenCacheForMutation(tokenKey)
	}
	return impact, nil
}

// RenameGroup atomically renames a group across database tables, options, and in-memory caches.
// When dryRun is true, no data is modified and only the impact summary is returned.
func RenameGroup(oldName, newName string, dryRun bool) (GroupRenameImpact, error) {
	batchImpact, err := UpdateGroupSettingsWithRenames(
		nil,
		[]GroupRenameMapping{{OldName: oldName, NewName: newName}},
		dryRun,
	)
	if err != nil {
		return GroupRenameImpact{}, err
	}
	if len(batchImpact.Renames) == 0 {
		return GroupRenameImpact{}, nil
	}
	return batchImpact.Renames[0], nil
}
