package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"gorm.io/gorm"
)

const (
	canonicalSandAIVendorName = "SandAI"
	canonicalSandAIIconKey    = "SandAI"
)

func isLegacySandAIIconKey(icon string) bool {
	switch strings.ToLower(strings.TrimSpace(icon)) {
	case "sand.ai", "sand-ai", "sand ai", "sandai":
		return true
	default:
		return false
	}
}

func MigrateLegacyVendorMetadata() error {
	if DB == nil {
		return errors.New("database is not initialized")
	}

	changed := false
	optionChanged := false
	now := common.GetTimestamp()

	err := DB.Transaction(func(tx *gorm.DB) error {
		var matchedVendors []Vendor
		if err := tx.Where("LOWER(name) IN ?", []string{"sand.ai", "sandai"}).Order("id ASC").Find(&matchedVendors).Error; err != nil {
			return fmt.Errorf("query sandai vendors: %w", err)
		}

		var canonicalVendor *Vendor
		var legacyVendors []Vendor
		for idx := range matchedVendors {
			vendor := matchedVendors[idx]
			if strings.EqualFold(strings.TrimSpace(vendor.Name), canonicalSandAIVendorName) {
				if canonicalVendor == nil {
					canonicalCopy := vendor
					canonicalVendor = &canonicalCopy
				}
				continue
			}
			legacyVendors = append(legacyVendors, vendor)
		}

		if len(legacyVendors) > 0 {
			if canonicalVendor == nil {
				primary := legacyVendors[0]
				nextIcon := strings.TrimSpace(primary.Icon)
				if nextIcon == "" || isLegacySandAIIconKey(nextIcon) {
					nextIcon = canonicalSandAIIconKey
				}
				if err := tx.Model(&Vendor{}).Where("id = ?", primary.Id).Updates(map[string]any{
					"name":         canonicalSandAIVendorName,
					"icon":         nextIcon,
					"updated_time": now,
				}).Error; err != nil {
					return fmt.Errorf("rename legacy Sand.ai vendor %d: %w", primary.Id, err)
				}
				primary.Name = canonicalSandAIVendorName
				primary.Icon = nextIcon
				canonicalVendor = &primary
				legacyVendors = legacyVendors[1:]
				changed = true
			}

			for _, duplicate := range legacyVendors {
				if err := tx.Model(&Model{}).Where("vendor_id = ?", duplicate.Id).Updates(map[string]any{
					"vendor_id":    canonicalVendor.Id,
					"updated_time": now,
				}).Error; err != nil {
					return fmt.Errorf("reassign models from legacy Sand.ai vendor %d: %w", duplicate.Id, err)
				}
				if err := tx.Delete(&Vendor{}, duplicate.Id).Error; err != nil {
					return fmt.Errorf("delete duplicate legacy Sand.ai vendor %d: %w", duplicate.Id, err)
				}
				changed = true
			}
		}

		if canonicalVendor != nil {
			trimmedIcon := strings.TrimSpace(canonicalVendor.Icon)
			if trimmedIcon == "" || (isLegacySandAIIconKey(trimmedIcon) && trimmedIcon != canonicalSandAIIconKey) {
				if err := tx.Model(&Vendor{}).Where("id = ?", canonicalVendor.Id).Updates(map[string]any{
					"icon":         canonicalSandAIIconKey,
					"updated_time": now,
				}).Error; err != nil {
					return fmt.Errorf("normalize SandAI vendor icon %d: %w", canonicalVendor.Id, err)
				}
				changed = true
			}
		}

		legacyIconKeys := []string{"sand.ai", "sand-ai", "sand ai"}
		vendorIconRes := tx.Model(&Vendor{}).Where("LOWER(icon) IN ?", legacyIconKeys).Updates(map[string]any{
			"icon":         canonicalSandAIIconKey,
			"updated_time": now,
		})
		if vendorIconRes.Error != nil {
			return fmt.Errorf("normalize legacy Sand.ai vendor icons: %w", vendorIconRes.Error)
		}
		if vendorIconRes.RowsAffected > 0 {
			changed = true
		}

		modelIconRes := tx.Model(&Model{}).Where("LOWER(icon) IN ?", legacyIconKeys).Updates(map[string]any{
			"icon":         canonicalSandAIIconKey,
			"updated_time": now,
		})
		if modelIconRes.Error != nil {
			return fmt.Errorf("normalize legacy Sand.ai model icons: %w", modelIconRes.Error)
		}
		if modelIconRes.RowsAffected > 0 {
			changed = true
		}

		var filterOrderOption Option
		optErr := tx.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&filterOrderOption).Error
		if optErr != nil && !errors.Is(optErr, gorm.ErrRecordNotFound) {
			return fmt.Errorf("read %s: %w", console_setting.PricingFilterOrderOption, optErr)
		}
		if optErr == nil && strings.TrimSpace(filterOrderOption.Value) != "" {
			parsedOrder, parseErr := console_setting.ParsePricingFilterOrder(filterOrderOption.Value)
			if parseErr == nil && len(parsedOrder.Vendors) > 0 {
				rewrittenVendors := make([]string, 0, len(parsedOrder.Vendors))
				seenVendors := make(map[string]struct{}, len(parsedOrder.Vendors))
				orderUpdated := false
				for _, vendorName := range parsedOrder.Vendors {
					normalizedName := vendorName
					if strings.EqualFold(strings.TrimSpace(vendorName), "sand.ai") {
						normalizedName = canonicalSandAIVendorName
						orderUpdated = true
					}
					lowerKey := strings.ToLower(normalizedName)
					if _, exists := seenVendors[lowerKey]; exists {
						orderUpdated = true
						continue
					}
					seenVendors[lowerKey] = struct{}{}
					rewrittenVendors = append(rewrittenVendors, normalizedName)
				}
				if orderUpdated {
					parsedOrder.Vendors = rewrittenVendors
					encoded, marshalErr := common.Marshal(parsedOrder)
					if marshalErr != nil {
						return fmt.Errorf("encode %s: %w", console_setting.PricingFilterOrderOption, marshalErr)
					}
					if err := tx.Model(&Option{}).Where("key = ?", console_setting.PricingFilterOrderOption).Update("value", string(encoded)).Error; err != nil {
						return fmt.Errorf("update %s: %w", console_setting.PricingFilterOrderOption, err)
					}
					changed = true
					optionChanged = true
				}
			}
		}

		return nil
	})
	if err != nil {
		return err
	}
	if changed {
		InvalidatePricingCache()
	}
	if optionChanged {
		BumpSyncTopic(SyncTopicOptions)
	}
	return nil
}
