package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMigrateLegacyVendorMetadataRenamesSandAIAndNormalizesReferences(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	legacyVendor := Vendor{Name: "Sand.ai", Icon: "Sand.ai", Status: 1}
	require.NoError(t, db.Create(&legacyVendor).Error)
	linkedModel := Model{ModelName: "magi-2-1080p", VendorID: legacyVendor.Id, Icon: "Sand.ai", Status: 1}
	require.NoError(t, db.Create(&linkedModel).Error)
	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["OpenAI","Sand.ai","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var migratedVendor Vendor
	require.NoError(t, db.First(&migratedVendor, legacyVendor.Id).Error)
	assert.Equal(t, "SandAI", migratedVendor.Name)
	assert.Equal(t, "SandAI", migratedVendor.Icon)

	var migratedModel Model
	require.NoError(t, db.First(&migratedModel, linkedModel.Id).Error)
	assert.Equal(t, legacyVendor.Id, migratedModel.VendorID)
	assert.Equal(t, "SandAI", migratedModel.Icon)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"OpenAI", "SandAI", "Meta"}, parsed.Vendors)

	require.NoError(t, MigrateLegacyVendorMetadata())
}

func TestMigrateLegacyVendorMetadataMergesDuplicateLegacySandAIVendor(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	canonicalVendor := Vendor{Name: "SandAI", Icon: "", Status: 1}
	require.NoError(t, db.Create(&canonicalVendor).Error)
	legacyVendor := Vendor{Name: "Sand.ai", Icon: "SandAI", Status: 1}
	require.NoError(t, db.Create(&legacyVendor).Error)
	linkedModel := Model{ModelName: "magi-2-1080p-按秒", VendorID: legacyVendor.Id, Status: 1}
	require.NoError(t, db.Create(&linkedModel).Error)
	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["SandAI","Sand.ai","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var activeVendors []Vendor
	require.NoError(t, db.Find(&activeVendors).Error)
	require.Len(t, activeVendors, 1)
	assert.Equal(t, canonicalVendor.Id, activeVendors[0].Id)
	assert.Equal(t, "SandAI", activeVendors[0].Name)
	assert.Equal(t, "SandAI", activeVendors[0].Icon)

	var migratedModel Model
	require.NoError(t, db.First(&migratedModel, linkedModel.Id).Error)
	assert.Equal(t, canonicalVendor.Id, migratedModel.VendorID)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"SandAI", "Meta"}, parsed.Vendors)
}
