package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupModelMetaDeliveryModeTestDB(t *testing.T) {
	t.Helper()
	initCol()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Model{}, &Vendor{}, &Option{}, &Channel{}, &Ability{}))

	oldDB := DB
	DB = db
	t.Cleanup(func() {
		DB = oldDB
	})
}

func TestNormalizeImageDeliveryMode(t *testing.T) {
	cases := []struct {
		input   string
		want    string
		wantErr bool
	}{
		{input: "", want: ImageDeliveryModeAuto},
		{input: "   ", want: ImageDeliveryModeAuto},
		{input: "auto", want: ImageDeliveryModeAuto},
		{input: " AUTO ", want: ImageDeliveryModeAuto},
		{input: "stream", want: ImageDeliveryModeStream},
		{input: "Stream", want: ImageDeliveryModeStream},
		{input: "sync", want: ImageDeliveryModeSync},
		{input: "SYNC", want: ImageDeliveryModeSync},
		{input: "async", want: ImageDeliveryModeAsync},
		{input: " Async ", want: ImageDeliveryModeAsync},
		{input: "sse", wantErr: true},
		{input: "polling", wantErr: true},
	}

	for _, tc := range cases {
		got, err := NormalizeImageDeliveryMode(tc.input)
		if tc.wantErr {
			require.Error(t, err, tc.input)
			assert.Equal(t, "invalid image delivery mode", err.Error())
			continue
		}
		require.NoError(t, err, tc.input)
		assert.Equal(t, tc.want, got, tc.input)
	}
}

func TestValidateMetadataValuesImageDeliveryMode(t *testing.T) {
	require.NoError(t, ValidateMetadataValues(MetadataValues{
		Status:            1,
		NameRule:          NameRuleExact,
		ImageDeliveryMode: "async",
	}))
	require.NoError(t, ValidateMetadataValues(MetadataValues{
		Status:            1,
		NameRule:          NameRuleExact,
		ImageDeliveryMode: "auto",
	}))
	err := ValidateMetadataValues(MetadataValues{
		Status:            1,
		NameRule:          NameRuleExact,
		ImageDeliveryMode: "invalid",
	})
	require.Error(t, err)
	assert.Equal(t, "invalid image delivery mode", err.Error())
}

func TestModelImageDeliveryModePersistenceAndSync(t *testing.T) {
	setupModelMetaDeliveryModeTestDB(t)

	t.Run("insert normalizes auto and persists valid mode", func(t *testing.T) {
		mAuto := &Model{
			ModelName:         "img-auto-model",
			Status:            1,
			SyncOfficial:      1,
			ImageDeliveryMode: "AUTO",
		}
		require.NoError(t, mAuto.Insert())
		assert.Equal(t, ImageDeliveryModeAuto, mAuto.ImageDeliveryMode)

		mStream := &Model{
			ModelName:         "img-stream-model",
			Status:            1,
			SyncOfficial:      1,
			ImageDeliveryMode: "Stream",
		}
		require.NoError(t, mStream.Insert())
		var stored Model
		require.NoError(t, DB.First(&stored, mStream.Id).Error)
		assert.Equal(t, ImageDeliveryModeStream, stored.ImageDeliveryMode)

		mBad := &Model{
			ModelName:         "img-bad-model",
			Status:            1,
			ImageDeliveryMode: "bad-mode",
		}
		require.Error(t, mBad.Insert())
	})

	t.Run("update persists and resets image_delivery_mode", func(t *testing.T) {
		m := &Model{
			ModelName:         "img-update-model",
			Status:            1,
			SyncOfficial:      1,
			ImageDeliveryMode: "sync",
		}
		require.NoError(t, m.Insert())

		m.ImageDeliveryMode = "async"
		require.NoError(t, m.Update())
		var stored Model
		require.NoError(t, DB.First(&stored, m.Id).Error)
		assert.Equal(t, ImageDeliveryModeAsync, stored.ImageDeliveryMode)

		m.ImageDeliveryMode = "auto"
		require.NoError(t, m.Update())
		require.NoError(t, DB.First(&stored, m.Id).Error)
		assert.Equal(t, ImageDeliveryModeAuto, stored.ImageDeliveryMode)
	})

	t.Run("batch update updates existing, creates new, and skips when nil", func(t *testing.T) {
		existing := &Model{
			ModelName:         "img-batch-existing",
			Status:            1,
			SyncOfficial:      1,
			ImageDeliveryMode: "sync",
		}
		require.NoError(t, existing.Insert())

		// Nil ImageDeliveryMode preserves existing value.
		status := 1
		res, err := BatchUpdateModels(ModelBatchUpdateRequest{
			ModelIDs: []int{existing.Id},
			Status:   &status,
		})
		require.NoError(t, err)
		assert.Equal(t, 1, res.UpdatedCount)
		var stored Model
		require.NoError(t, DB.First(&stored, existing.Id).Error)
		assert.Equal(t, ImageDeliveryModeSync, stored.ImageDeliveryMode)

		// Setting ImageDeliveryMode updates existing ID and creates new ChannelModel.
		asyncMode := "ASYNC"
		res, err = BatchUpdateModels(ModelBatchUpdateRequest{
			ModelIDs:          []int{existing.Id},
			ChannelModels:     []string{"img-batch-created"},
			ImageDeliveryMode: &asyncMode,
		})
		require.NoError(t, err)
		assert.Equal(t, 1, res.UpdatedCount)
		assert.Equal(t, 1, res.CreatedCount)

		require.NoError(t, DB.First(&stored, existing.Id).Error)
		assert.Equal(t, ImageDeliveryModeAsync, stored.ImageDeliveryMode)

		var created Model
		require.NoError(t, DB.Where("model_name = ?", "img-batch-created").First(&created).Error)
		assert.Equal(t, ImageDeliveryModeAsync, created.ImageDeliveryMode)

		// Updating existing model via ChannelModels resets to auto.
		autoMode := "auto"
		res, err = BatchUpdateModels(ModelBatchUpdateRequest{
			ChannelModels:     []string{"img-batch-created"},
			ImageDeliveryMode: &autoMode,
		})
		require.NoError(t, err)
		assert.Equal(t, 1, res.UpdatedCount)
		require.NoError(t, DB.Where("model_name = ?", "img-batch-created").First(&created).Error)
		assert.Equal(t, ImageDeliveryModeAuto, created.ImageDeliveryMode)

		// Invalid mode fails cleanly.
		badMode := "bogus"
		_, err = BatchUpdateModels(ModelBatchUpdateRequest{
			ModelIDs:          []int{existing.Id},
			ImageDeliveryMode: &badMode,
		})
		require.Error(t, err)
		assert.Equal(t, "invalid image delivery mode", err.Error())
	})

	t.Run("official metadata sync preserves local image_delivery_mode", func(t *testing.T) {
		local := &Model{
			ModelName:         "img-sync-preserve",
			Description:       "old desc",
			Status:            1,
			SyncOfficial:      1,
			ImageDeliveryMode: ImageDeliveryModeAsync,
		}
		require.NoError(t, local.Insert())

		locals, vendors, err := GetMetadataSyncState(DB)
		require.NoError(t, err)
		version := MetadataRecordVersion(locals[local.ModelName], nil, FindMetadataVendor(vendors, ""))

		_, err = ApplyMetadataSync([]MetadataSyncUpdate{
			{
				MetadataSyncSelection: MetadataSyncSelection{
					ModelName:     local.ModelName,
					RecordVersion: version,
					Fields:        []string{"description"},
				},
				Values: MetadataValues{
					Description: "synced official desc",
					Status:      1,
					NameRule:    NameRuleExact,
				},
			},
		}, nil)
		require.NoError(t, err)

		var reloaded Model
		require.NoError(t, DB.First(&reloaded, local.Id).Error)
		assert.Equal(t, "synced official desc", reloaded.Description)
		assert.Equal(t, ImageDeliveryModeAsync, reloaded.ImageDeliveryMode)
	})
}
