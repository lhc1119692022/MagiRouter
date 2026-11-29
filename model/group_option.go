package model

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	GroupRatioOptionKey            = "GroupRatio"
	GroupRatioSettingGroupRatioKey = "group_ratio_setting.group_ratio"
	UserUsableGroupsOptionKey      = "UserUsableGroups"
	UserManagementGroupsOptionKey  = "group_ratio_setting.user_management_groups"
)

var groupSettingsOptionMutex sync.Mutex

func IsGroupSettingsOption(key string) bool {
	switch key {
	case GroupRatioOptionKey, GroupRatioSettingGroupRatioKey, UserManagementGroupsOptionKey:
		return true
	default:
		return false
	}
}

func hasGroupSettingsOption(values map[string]string) bool {
	for key := range values {
		if IsGroupSettingsOption(key) {
			return true
		}
	}
	return false
}

func hasGroupMembershipOption(values map[string]string) bool {
	for key := range values {
		if IsGroupSettingsOption(key) || key == UserUsableGroupsOptionKey {
			return true
		}
	}
	return false
}

func buildBillingGroupSet(ratios map[string]float64, usable map[string]string, userMgmt map[string]string) map[string]struct{} {
	result := make(map[string]struct{}, len(ratios)+len(usable))
	for group := range ratios {
		trimmed := strings.TrimSpace(group)
		if trimmed == "" {
			continue
		}
		if _, excluded := userMgmt[trimmed]; excluded {
			continue
		}
		result[trimmed] = struct{}{}
	}
	for group := range usable {
		trimmed := strings.TrimSpace(group)
		if trimmed == "" {
			continue
		}
		if _, excluded := userMgmt[trimmed]; excluded {
			continue
		}
		result[trimmed] = struct{}{}
	}
	return result
}

// ActiveBillingGroupSet returns all configured non-user-management billing groups.
func ActiveBillingGroupSet() map[string]struct{} {
	return buildBillingGroupSet(
		ratio_setting.GetGroupRatioCopy(),
		setting.GetUserUsableGroupsCopy(),
		ratio_setting.GetUserManagementGroupsCopy(),
	)
}

// VisibleModelSquareGroups returns all groups currently exposed to at least one
// user in the model square (global usable groups plus positively granted special groups).
func VisibleModelSquareGroups() map[string]struct{} {
	visible := make(map[string]struct{})
	for group := range setting.GetUserUsableGroupsCopy() {
		trimmed := strings.TrimSpace(group)
		if trimmed == "" || ratio_setting.IsUserManagementGroup(trimmed) {
			continue
		}
		visible[trimmed] = struct{}{}
	}
	for _, entries := range ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.ReadAll() {
		for rawKey := range entries {
			if strings.HasPrefix(rawKey, "-:") {
				continue
			}
			target := strings.TrimSpace(strings.TrimPrefix(rawKey, "+:"))
			if target == "" || ratio_setting.IsUserManagementGroup(target) {
				continue
			}
			visible[target] = struct{}{}
		}
	}
	return visible
}

func readOptionValueFromTx(tx *gorm.DB, key string) (string, bool, error) {
	if tx == nil || !tx.Migrator().HasTable(&Option{}) {
		return "", false, nil
	}
	var option Option
	err := tx.Where(clause.Eq{Column: clause.Column{Name: "key"}, Value: key}).First(&option).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return option.Value, true, nil
}

func computeEffectiveBillingGroupSets(tx *gorm.DB, incoming map[string]string) (map[string]struct{}, map[string]struct{}, error) {
	prevRatios := ratio_setting.GetGroupRatioCopy()
	if raw, ok, err := readOptionValueFromTx(tx, GroupRatioOptionKey); err != nil {
		return nil, nil, err
	} else if ok && strings.TrimSpace(raw) != "" {
		parsed, parseErr := ratio_setting.ParseGroupRatio(raw)
		if parseErr != nil {
			return nil, nil, parseErr
		}
		prevRatios = parsed
	} else if raw, ok, err := readOptionValueFromTx(tx, GroupRatioSettingGroupRatioKey); err != nil {
		return nil, nil, err
	} else if ok && strings.TrimSpace(raw) != "" {
		parsed, parseErr := ratio_setting.ParseGroupRatio(raw)
		if parseErr != nil {
			return nil, nil, parseErr
		}
		prevRatios = parsed
	}

	prevUsable := setting.GetUserUsableGroupsCopy()
	if raw, ok, err := readOptionValueFromTx(tx, UserUsableGroupsOptionKey); err != nil {
		return nil, nil, err
	} else if ok && strings.TrimSpace(raw) != "" {
		var parsed map[string]string
		if parseErr := common.UnmarshalJsonStr(raw, &parsed); parseErr != nil {
			return nil, nil, parseErr
		}
		if parsed != nil {
			prevUsable = parsed
		}
	}

	prevUserMgmt := ratio_setting.GetUserManagementGroupsCopy()
	if raw, ok, err := readOptionValueFromTx(tx, UserManagementGroupsOptionKey); err != nil {
		return nil, nil, err
	} else if ok && strings.TrimSpace(raw) != "" {
		parsed, parseErr := ratio_setting.ParseUserManagementGroups(raw)
		if parseErr != nil {
			return nil, nil, parseErr
		}
		prevUserMgmt = parsed
	}

	nextRatios := prevRatios
	if raw, ok := incoming[GroupRatioOptionKey]; ok {
		parsed, err := ratio_setting.ParseGroupRatio(raw)
		if err != nil {
			return nil, nil, err
		}
		nextRatios = parsed
	} else if raw, ok := incoming[GroupRatioSettingGroupRatioKey]; ok {
		parsed, err := ratio_setting.ParseGroupRatio(raw)
		if err != nil {
			return nil, nil, err
		}
		nextRatios = parsed
	}

	nextUsable := prevUsable
	if raw, ok := incoming[UserUsableGroupsOptionKey]; ok {
		var parsed map[string]string
		if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
			return nil, nil, err
		}
		if parsed == nil {
			parsed = map[string]string{}
		}
		nextUsable = parsed
	}

	nextUserMgmt := prevUserMgmt
	if raw, ok := incoming[UserManagementGroupsOptionKey]; ok {
		parsed, err := ratio_setting.ParseUserManagementGroups(raw)
		if err != nil {
			return nil, nil, err
		}
		nextUserMgmt = parsed
	}

	return buildBillingGroupSet(prevRatios, prevUsable, prevUserMgmt),
		buildBillingGroupSet(nextRatios, nextUsable, nextUserMgmt),
		nil
}

func validateRemovedBillingGroupsUnusedTx(tx *gorm.DB, prevGroups, nextGroups map[string]struct{}) error {
	if tx == nil || !tx.Migrator().HasTable(&Ability{}) {
		return nil
	}
	removed := make([]any, 0)
	for group := range prevGroups {
		if group == "auto" || group == "all" {
			continue
		}
		if _, stillActive := nextGroups[group]; !stillActive {
			removed = append(removed, group)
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

func pruneStringSliceByAllowed(items []string, allowed map[string]struct{}) ([]string, bool) {
	if len(items) == 0 {
		return items, false
	}
	filtered := make([]string, 0, len(items))
	changed := false
	for _, rawItem := range items {
		item := strings.TrimSpace(rawItem)
		if item == "" {
			changed = true
			continue
		}
		if _, ok := allowed[item]; !ok {
			changed = true
			continue
		}
		filtered = append(filtered, item)
	}
	if !changed {
		return items, false
	}
	return filtered, true
}

func syncGroupDependentOptionsTx(tx *gorm.DB, incoming map[string]string, validBillingGroups map[string]struct{}) (map[string]string, error) {
	if tx == nil || len(validBillingGroups) == 0 || !tx.Migrator().HasTable(&Option{}) {
		return nil, nil
	}
	synced := make(map[string]string)

	readEffective := func(key string) (string, bool, error) {
		if raw, ok := incoming[key]; ok {
			return raw, true, nil
		}
		return readOptionValueFromTx(tx, key)
	}

	if raw, ok, err := readEffective(console_setting.PricingFilterOrderOption); err != nil {
		return nil, err
	} else if ok && strings.TrimSpace(raw) != "" && strings.TrimSpace(raw) != "{}" {
		if parsed, parseErr := console_setting.ParsePricingFilterOrder(raw); parseErr == nil {
			if nextGroups, changed := pruneStringSliceByAllowed(parsed.Groups, validBillingGroups); changed {
				parsed.Groups = nextGroups
				encoded, marshalErr := common.Marshal(parsed)
				if marshalErr != nil {
					return nil, marshalErr
				}
				synced[console_setting.PricingFilterOrderOption] = string(encoded)
			}
		}
	}

	if raw, ok, err := readEffective(console_setting.ChannelStatusGroupOrderOption); err != nil {
		return nil, err
	} else if ok && strings.TrimSpace(raw) != "" && strings.TrimSpace(raw) != "[]" {
		if parsed, parseErr := console_setting.ParseChannelStatusGroupOrder(raw); parseErr == nil {
			if nextGroups, changed := pruneStringSliceByAllowed(parsed, validBillingGroups); changed {
				serialized, _, marshalErr := console_setting.MarshalChannelStatusGroupOrder(nextGroups)
				if marshalErr != nil {
					return nil, marshalErr
				}
				synced[console_setting.ChannelStatusGroupOrderOption] = serialized
			}
		}
	}

	if raw, ok, err := readEffective(billing_setting.GroupBillingExprOption); err != nil {
		return nil, err
	} else if ok && strings.TrimSpace(raw) != "" && strings.TrimSpace(raw) != "{}" {
		var exprs map[string]string
		if parseErr := common.UnmarshalJsonStr(raw, &exprs); parseErr == nil && len(exprs) > 0 {
			nextExprs := make(map[string]string, len(exprs))
			changed := false
			for exprKey, exprVal := range exprs {
				group, _, valid := billing_setting.SplitGroupBillingExprKey(exprKey)
				if valid {
					if _, exists := validBillingGroups[group]; !exists {
						changed = true
						continue
					}
				}
				nextExprs[exprKey] = exprVal
			}
			if changed {
				encoded, marshalErr := common.Marshal(nextExprs)
				if marshalErr != nil {
					return nil, marshalErr
				}
				synced[billing_setting.GroupBillingExprOption] = string(encoded)
			}
		}
	}

	return synced, nil
}

func validateGroupSettingsOptions(values map[string]string) error {
	if !hasGroupSettingsOption(values) {
		return nil
	}

	var userManagementGroups map[string]string
	if raw, ok := values[UserManagementGroupsOptionKey]; ok {
		parsed, err := ratio_setting.ParseUserManagementGroups(raw)
		if err != nil {
			return err
		}
		userManagementGroups = parsed
	} else {
		userManagementGroups = ratio_setting.GetUserManagementGroupsCopy()
	}

	ratioKeys := make([]string, 0, 2)
	for _, key := range []string{GroupRatioOptionKey, GroupRatioSettingGroupRatioKey} {
		if _, ok := values[key]; ok {
			ratioKeys = append(ratioKeys, key)
		}
	}
	if len(ratioKeys) == 0 {
		return ratio_setting.ValidateGroupSettings(ratio_setting.GetGroupRatioCopy(), userManagementGroups)
	}
	for _, key := range ratioKeys {
		parsed, err := ratio_setting.ParseGroupRatio(values[key])
		if err != nil {
			return err
		}
		if err := ratio_setting.ValidateGroupSettings(parsed, userManagementGroups); err != nil {
			return err
		}
	}
	return nil
}

// EnsureDefaultGroupOptions repairs persisted group options when the default
// group has been deleted or no billing group remains. It runs on startup
// before InitOptionMap so previously emptied databases recover automatically.
func EnsureDefaultGroupOptions() error {
	if DB == nil {
		return errors.New("database is not initialized")
	}

	restored := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		readOption := func(key string) (string, bool, error) {
			var option Option
			err := tx.Where(&Option{Key: key}).First(&option).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return "", false, nil
			}
			if err != nil {
				return "", false, fmt.Errorf("read option %s: %w", key, err)
			}
			return option.Value, true, nil
		}

		groupRatioRaw, hasGroupRatio, err := readOption(GroupRatioOptionKey)
		if err != nil {
			return err
		}
		settingGroupRatioRaw, hasSettingGroupRatio, err := readOption(GroupRatioSettingGroupRatioKey)
		if err != nil {
			return err
		}
		umgRaw, hasUMG, err := readOption(UserManagementGroupsOptionKey)
		if err != nil {
			return err
		}
		if !hasGroupRatio && !hasSettingGroupRatio && !hasUMG {
			return nil
		}

		userManagementGroups := map[string]string{}
		if hasUMG && strings.TrimSpace(umgRaw) != "" {
			parsed, parseErr := ratio_setting.ParseUserManagementGroups(umgRaw)
			if parseErr != nil {
				common.SysError(common.LogText("failed to ensure default group options: %s", parseErr.Error()))
				return nil
			}
			userManagementGroups = parsed
		}

		type ratioTarget struct {
			key    string
			ratios map[string]float64
			dirty  bool
		}
		targets := make([]ratioTarget, 0, 2)
		for _, item := range []struct {
			key     string
			raw     string
			present bool
		}{
			{key: GroupRatioOptionKey, raw: groupRatioRaw, present: hasGroupRatio},
			{key: GroupRatioSettingGroupRatioKey, raw: settingGroupRatioRaw, present: hasSettingGroupRatio},
		} {
			if !item.present {
				continue
			}
			parsed := map[string]float64{}
			if strings.TrimSpace(item.raw) != "" {
				var parseErr error
				parsed, parseErr = ratio_setting.ParseGroupRatio(item.raw)
				if parseErr != nil {
					common.SysError(common.LogText("failed to ensure default group options: %s", parseErr.Error()))
					return nil
				}
			}
			targets = append(targets, ratioTarget{key: item.key, ratios: parsed})
		}
		if len(targets) == 0 {
			targets = append(targets, ratioTarget{
				key:    GroupRatioOptionKey,
				ratios: ratio_setting.DefaultGroupRatioCopy(),
			})
		}

		needsRepair := false
		for _, target := range targets {
			if ratio_setting.ValidateGroupSettings(target.ratios, userManagementGroups) != nil {
				needsRepair = true
				break
			}
		}
		if !needsRepair {
			return nil
		}

		usableRaw, hasUsable, err := readOption(UserUsableGroupsOptionKey)
		if err != nil {
			return err
		}
		userUsableGroups := setting.DefaultUserUsableGroupsCopy()
		if hasUsable {
			userUsableGroups = map[string]string{}
			if strings.TrimSpace(usableRaw) != "" {
				if parseErr := common.UnmarshalJsonStr(usableRaw, &userUsableGroups); parseErr != nil {
					common.SysError(common.LogText("failed to ensure default group options: %s", parseErr.Error()))
					return nil
				}
				if userUsableGroups == nil {
					userUsableGroups = map[string]string{}
				}
			}
		}

		defaultDesc := strings.TrimSpace(userManagementGroups[ratio_setting.DefaultGroupName])
		if defaultDesc == "" {
			defaultDesc = strings.TrimSpace(userUsableGroups[ratio_setting.DefaultGroupName])
		}
		if defaultDesc == "" {
			defaultDesc = setting.DefaultGroupDescription
		}

		umgDirty := false
		if _, inUMG := userManagementGroups[ratio_setting.DefaultGroupName]; inUMG {
			delete(userManagementGroups, ratio_setting.DefaultGroupName)
			umgDirty = true
		}

		for idx := range targets {
			if ratio_setting.ValidateGroupSettings(targets[idx].ratios, userManagementGroups) != nil {
				targets[idx].ratios[ratio_setting.DefaultGroupName] = 1
				targets[idx].dirty = true
			}
		}

		usableDirty := false
		if _, ok := userUsableGroups[ratio_setting.DefaultGroupName]; !ok {
			userUsableGroups[ratio_setting.DefaultGroupName] = defaultDesc
			usableDirty = true
		}

		saveOption := func(key string, value any) error {
			encoded, marshalErr := common.Marshal(value)
			if marshalErr != nil {
				return fmt.Errorf("marshal option %s: %w", key, marshalErr)
			}
			option := Option{Key: key}
			if err := tx.FirstOrCreate(&option, Option{Key: key}).Error; err != nil {
				return fmt.Errorf("create option %s: %w", key, err)
			}
			option.Value = string(encoded)
			if err := tx.Save(&option).Error; err != nil {
				return fmt.Errorf("save option %s: %w", key, err)
			}
			return nil
		}

		if umgDirty {
			if err := saveOption(UserManagementGroupsOptionKey, userManagementGroups); err != nil {
				return err
			}
		}
		for _, target := range targets {
			if !target.dirty {
				continue
			}
			if err := saveOption(target.key, target.ratios); err != nil {
				return err
			}
		}
		if usableDirty {
			if err := saveOption(UserUsableGroupsOptionKey, userUsableGroups); err != nil {
				return err
			}
		}

		restored = true
		return nil
	})
	if err != nil {
		return err
	}
	if restored {
		common.SysLog(common.LogText("restored missing default group in options"))
	}
	return nil
}
