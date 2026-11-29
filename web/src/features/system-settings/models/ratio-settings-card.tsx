/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  buildPricingChanges,
  useModelPricing,
  useSaveModelPricing,
  type ModelPricingConfig,
} from '@/features/model-pricing/api'
import { pricingOptions } from '@/features/model-pricing/pricing'
import { useMediaQuery } from '@/hooks'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { updateGroupSettings as updateGroupSettingsApi } from '../api'
import { SettingsPageTitleStatusPortal } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import {
  useUpdateGroupSettings,
  useUpdateOption,
} from '../hooks/use-update-option'
import type { GroupRenameMapping, GroupSettingsSaveImpact } from '../types'
import { isObjectRecord } from '../utils/json-validators'
import { positiveIntegerSchema } from '../utils/numeric-field'
import {
  applyRenamesToReferenceFields,
  extractGroupNamesFromValues,
} from './group-pricing-rows'
import { GroupRatioForm } from './group-ratio-form'
import { ModelRatioForm } from './model-ratio-form'
import { ToolPriceSettings } from './tool-price-settings'
import { UpstreamRatioSync } from './upstream-ratio-sync'
import {
  formatJsonForTextarea,
  type JsonValidationError,
  normalizeJsonString,
  validateJsonString,
} from './utils'

type Translate = (key: string, options?: Record<string, unknown>) => string

function formatJsonValidationError(
  t: Translate,
  error?: JsonValidationError,
  fallback = 'Invalid JSON'
) {
  if (!error) return t(fallback)

  if (error.type === 'required') return t('Value is required')
  if (error.type === 'structure') {
    return t(
      fallback === 'Invalid JSON' ? 'JSON structure is invalid' : fallback
    )
  }

  let locationMessage: string
  if (error.line && error.column) {
    locationMessage = t(
      'JSON is invalid at line {{line}}, column {{column}}.',
      {
        line: error.line,
        column: error.column,
      }
    )
  } else if (error.position !== undefined) {
    locationMessage = t('JSON is invalid at position {{position}}.', {
      position: error.position,
    })
  } else {
    locationMessage = t('JSON is invalid. Please check the syntax.')
  }

  const parts = [locationMessage]

  if (error.missingCommaLine) {
    parts.push(
      t('Check line {{line}} for a missing comma.', {
        line: error.missingCommaLine,
      })
    )
  }

  return parts.join(' ')
}

function createJsonStringField(
  t: Translate,
  options?: Parameters<typeof validateJsonString>[1]
) {
  return z.string().superRefine((value, ctx) => {
    const result = validateJsonString(value, options)
    if (!result.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: formatJsonValidationError(t, result.error, result.message),
      })
    }
  })
}

const createModelSchema = (t: Translate) =>
  z.object({
    ModelPrice: createJsonStringField(t),
    ModelRatio: createJsonStringField(t),
    CacheRatio: createJsonStringField(t),
    CreateCacheRatio: createJsonStringField(t),
    CompletionRatio: createJsonStringField(t),
    ImageRatio: createJsonStringField(t),
    AudioRatio: createJsonStringField(t),
    AudioCompletionRatio: createJsonStringField(t),
    ExposeRatioEnabled: z.boolean(),
    BillingMode: createJsonStringField(t),
    BillingExpr: createJsonStringField(t),
    PluginBillingExpr: createJsonStringField(t),
    GroupBillingExpr: createJsonStringField(t).optional(),
  })

const createGroupSchema = (t: Translate) =>
  z
    .object({
      GroupRatio: createJsonStringField(t),
      TopupGroupRatio: createJsonStringField(t),
      UserUsableGroups: createJsonStringField(t),
      GroupGroupRatio: createJsonStringField(t),
      AutoGroups: createJsonStringField(t, {
        predicate: (parsed) =>
          Array.isArray(parsed) &&
          parsed.every((item) => typeof item === 'string'),
        predicateMessage: 'Expected a JSON array of group identifiers',
      }),
      MaxTokenAutoGroups: positiveIntegerSchema(t('Enter a positive integer')),
      DefaultUseAutoGroup: z.boolean(),
      SmartRoutingConfig: createJsonStringField(t).optional(),
      GroupSpecialUsableGroup: createJsonStringField(t),
      UserManagementGroups: createJsonStringField(t, {
        predicate: (parsed) => {
          if (!isObjectRecord(parsed)) return false
          return Object.entries(parsed).every(([rawName, description]) => {
            const trimmedName = rawName.trim()
            return (
              trimmedName !== '' &&
              trimmedName !== 'auto' &&
              trimmedName !== 'all' &&
              typeof description === 'string'
            )
          })
        },
        predicateMessage:
          'Expected a JSON object mapping non-reserved group names to description strings',
      }),
    })
    .superRefine((values, ctx) => {
      const rawGroupRatio = values.GroupRatio.trim()
      const rawUserManagementGroups = values.UserManagementGroups.trim()
      let groupRatioMap: Record<string, unknown> = {}
      let userManagementMap: Record<string, unknown> = {}
      try {
        if (rawGroupRatio !== '') {
          const parsed: unknown = JSON.parse(rawGroupRatio)
          if (!isObjectRecord(parsed)) return
          groupRatioMap = parsed
        }
        if (rawUserManagementGroups !== '') {
          const parsed: unknown = JSON.parse(rawUserManagementGroups)
          if (!isObjectRecord(parsed)) return
          userManagementMap = parsed
        }
      } catch {
        return
      }

      const hasDefault =
        Object.hasOwn(groupRatioMap, 'default') ||
        Object.hasOwn(userManagementMap, 'default')
      if (!hasDefault) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GroupRatio'],
          message: t('The default group cannot be deleted'),
        })
        return
      }

      const billingGroupCount = Object.keys(groupRatioMap).filter((name) => {
        const trimmed = name.trim()
        return (
          trimmed !== '' &&
          trimmed !== 'auto' &&
          !Object.hasOwn(userManagementMap, name)
        )
      }).length
      if (billingGroupCount === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GroupRatio'],
          message: t('At least one billing group must be kept'),
        })
      }
    })

type ModelFormValues = z.infer<ReturnType<typeof createModelSchema>>
type GroupFormValues = z.infer<ReturnType<typeof createGroupSchema>>
type RatioTabId =
  | 'models'
  | 'unset-models'
  | 'groups'
  | 'tool-prices'
  | 'upstream-sync'

type RatioSettingsCardProps = {
  modelDefaults: ModelFormValues
  groupDefaults: GroupFormValues
  toolPricesDefault: string
  titleKey?: string
  visibleTabs?: RatioTabId[]
}

export function RatioSettingsCard({
  modelDefaults: initialModelDefaults,
  groupDefaults,
  toolPricesDefault,
  titleKey = 'Pricing Ratios',
  visibleTabs = ['models', 'groups', 'tool-prices', 'upstream-sync'],
}: RatioSettingsCardProps) {
  const { t } = useTranslation()
  const isMobile = useMediaQuery('(max-width: 639px)')
  const updateOption = useUpdateOption()
  const updateGroupSettings = useUpdateGroupSettings()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [saveRevision, setSaveRevision] = useState(0)

  const pricingQuery = useModelPricing()
  const savePricing = useSaveModelPricing()
  const [pricingBaseline, setPricingBaseline] =
    useState<ModelPricingConfig | null>(null)
  const modelDefaults = useMemo(
    () =>
      pricingBaseline
        ? {
            ...initialModelDefaults,
            ...pricingBaseline.options,
            BillingMode:
              pricingBaseline.options['billing_setting.billing_mode'] ??
              initialModelDefaults.BillingMode,
            BillingExpr:
              pricingBaseline.options['billing_setting.billing_expr'] ??
              initialModelDefaults.BillingExpr,
            PluginBillingExpr:
              pricingBaseline.options['billing_setting.plugin_billing_expr'] ??
              initialModelDefaults.PluginBillingExpr,
            GroupBillingExpr:
              pricingBaseline.options['billing_setting.group_billing_expr'] ??
              initialModelDefaults.GroupBillingExpr ??
              '{}',
          }
        : initialModelDefaults,
    [initialModelDefaults, pricingBaseline]
  )
  const resetMutation = useMutation({
    mutationFn: async () => {
      if (!pricingBaseline) return
      await savePricing.mutateAsync(
        pricingBaseline.entries.map((entry) => ({
          model_name: entry.model_name,
          expected_version: entry.version,
          pricing: {},
          reset: true,
        }))
      )
      const refreshed = await pricingQuery.refetch()
      setPricingBaseline(refreshed.data ?? null)
    },
    onSuccess: () => {
      toast.success(t('Model prices reset successfully'))
      setConfirmOpen(false)
    },
    onError: (error) => handleServerError(error),
  })

  const modelNormalizedDefaults = useRef({
    ModelPrice: normalizeJsonString(modelDefaults.ModelPrice),
    ModelRatio: normalizeJsonString(modelDefaults.ModelRatio),
    CacheRatio: normalizeJsonString(modelDefaults.CacheRatio),
    CreateCacheRatio: normalizeJsonString(modelDefaults.CreateCacheRatio),
    CompletionRatio: normalizeJsonString(modelDefaults.CompletionRatio),
    ImageRatio: normalizeJsonString(modelDefaults.ImageRatio),
    AudioRatio: normalizeJsonString(modelDefaults.AudioRatio),
    AudioCompletionRatio: normalizeJsonString(
      modelDefaults.AudioCompletionRatio
    ),
    ExposeRatioEnabled: modelDefaults.ExposeRatioEnabled,
    BillingMode: normalizeJsonString(modelDefaults.BillingMode),
    BillingExpr: normalizeJsonString(modelDefaults.BillingExpr),
    PluginBillingExpr: normalizeJsonString(modelDefaults.PluginBillingExpr),
    GroupBillingExpr: normalizeJsonString(
      modelDefaults.GroupBillingExpr ?? '{}'
    ),
  })
  const [savedModelValues, setSavedModelValues] = useState(
    modelNormalizedDefaults.current
  )

  const groupNormalizedDefaults = useRef({
    GroupRatio: normalizeJsonString(groupDefaults.GroupRatio),
    TopupGroupRatio: normalizeJsonString(groupDefaults.TopupGroupRatio),
    UserUsableGroups: normalizeJsonString(groupDefaults.UserUsableGroups),
    GroupGroupRatio: normalizeJsonString(groupDefaults.GroupGroupRatio),
    AutoGroups: normalizeJsonString(groupDefaults.AutoGroups),
    MaxTokenAutoGroups: groupDefaults.MaxTokenAutoGroups,
    DefaultUseAutoGroup: groupDefaults.DefaultUseAutoGroup,
    SmartRoutingConfig: normalizeJsonString(
      groupDefaults.SmartRoutingConfig ?? ''
    ),
    GroupSpecialUsableGroup: normalizeJsonString(
      groupDefaults.GroupSpecialUsableGroup
    ),
    UserManagementGroups: normalizeJsonString(
      groupDefaults.UserManagementGroups
    ),
  })
  const modelSchema = useMemo(() => createModelSchema(t), [t])
  const groupSchema = useMemo(() => createGroupSchema(t), [t])

  const modelForm = useForm<ModelFormValues>({
    resolver: zodResolver(modelSchema),
    mode: 'onChange',
    defaultValues: {
      ...modelDefaults,
      ModelPrice: formatJsonForTextarea(modelDefaults.ModelPrice),
      ModelRatio: formatJsonForTextarea(modelDefaults.ModelRatio),
      CacheRatio: formatJsonForTextarea(modelDefaults.CacheRatio),
      CreateCacheRatio: formatJsonForTextarea(modelDefaults.CreateCacheRatio),
      CompletionRatio: formatJsonForTextarea(modelDefaults.CompletionRatio),
      ImageRatio: formatJsonForTextarea(modelDefaults.ImageRatio),
      AudioRatio: formatJsonForTextarea(modelDefaults.AudioRatio),
      AudioCompletionRatio: formatJsonForTextarea(
        modelDefaults.AudioCompletionRatio
      ),
      BillingMode: formatJsonForTextarea(modelDefaults.BillingMode),
      BillingExpr: formatJsonForTextarea(modelDefaults.BillingExpr),
      PluginBillingExpr: formatJsonForTextarea(modelDefaults.PluginBillingExpr),
      GroupBillingExpr: formatJsonForTextarea(
        modelDefaults.GroupBillingExpr ?? '{}'
      ),
    },
  })

  const groupForm = useForm<GroupFormValues>({
    resolver: zodResolver(groupSchema),
    mode: 'onChange',
    defaultValues: {
      ...groupDefaults,
      GroupRatio: formatJsonForTextarea(groupDefaults.GroupRatio),
      TopupGroupRatio: formatJsonForTextarea(groupDefaults.TopupGroupRatio),
      UserUsableGroups: formatJsonForTextarea(groupDefaults.UserUsableGroups),
      GroupGroupRatio: formatJsonForTextarea(groupDefaults.GroupGroupRatio),
      AutoGroups: formatJsonForTextarea(groupDefaults.AutoGroups),
      SmartRoutingConfig: formatJsonForTextarea(
        groupDefaults.SmartRoutingConfig ?? ''
      ),
      GroupSpecialUsableGroup: formatJsonForTextarea(
        groupDefaults.GroupSpecialUsableGroup
      ),
      UserManagementGroups: formatJsonForTextarea(
        groupDefaults.UserManagementGroups
      ),
    },
  })

  useEffect(() => {
    if (!pricingQuery.data) return
    if (
      pricingBaseline !== pricingQuery.data &&
      (!pricingBaseline || !modelForm.formState.isDirty)
    ) {
      setPricingBaseline(pricingQuery.data)
    }
  }, [pricingBaseline, pricingQuery.data, modelForm.formState.isDirty])

  const [savedGroupNames, setSavedGroupNames] = useState<ReadonlySet<string>>(
    () => extractGroupNamesFromValues(groupDefaults)
  )

  useEffect(() => {
    setSavedGroupNames(extractGroupNamesFromValues(groupDefaults))
    setSaveRevision((current) => current + 1)
  }, [groupDefaults])

  useEffect(() => {
    modelNormalizedDefaults.current = {
      ModelPrice: normalizeJsonString(modelDefaults.ModelPrice),
      ModelRatio: normalizeJsonString(modelDefaults.ModelRatio),
      CacheRatio: normalizeJsonString(modelDefaults.CacheRatio),
      CreateCacheRatio: normalizeJsonString(modelDefaults.CreateCacheRatio),
      CompletionRatio: normalizeJsonString(modelDefaults.CompletionRatio),
      ImageRatio: normalizeJsonString(modelDefaults.ImageRatio),
      AudioRatio: normalizeJsonString(modelDefaults.AudioRatio),
      AudioCompletionRatio: normalizeJsonString(
        modelDefaults.AudioCompletionRatio
      ),
      ExposeRatioEnabled: modelDefaults.ExposeRatioEnabled,
      BillingMode: normalizeJsonString(modelDefaults.BillingMode),
      BillingExpr: normalizeJsonString(modelDefaults.BillingExpr),
      PluginBillingExpr: normalizeJsonString(modelDefaults.PluginBillingExpr),
      GroupBillingExpr: normalizeJsonString(
        modelDefaults.GroupBillingExpr ?? '{}'
      ),
    }
    setSavedModelValues(modelNormalizedDefaults.current)

    modelForm.reset({
      ...modelDefaults,
      ModelPrice: formatJsonForTextarea(modelDefaults.ModelPrice),
      ModelRatio: formatJsonForTextarea(modelDefaults.ModelRatio),
      CacheRatio: formatJsonForTextarea(modelDefaults.CacheRatio),
      CreateCacheRatio: formatJsonForTextarea(modelDefaults.CreateCacheRatio),
      CompletionRatio: formatJsonForTextarea(modelDefaults.CompletionRatio),
      ImageRatio: formatJsonForTextarea(modelDefaults.ImageRatio),
      AudioRatio: formatJsonForTextarea(modelDefaults.AudioRatio),
      AudioCompletionRatio: formatJsonForTextarea(
        modelDefaults.AudioCompletionRatio
      ),
      BillingMode: formatJsonForTextarea(modelDefaults.BillingMode),
      BillingExpr: formatJsonForTextarea(modelDefaults.BillingExpr),
      PluginBillingExpr: formatJsonForTextarea(modelDefaults.PluginBillingExpr),
      GroupBillingExpr: formatJsonForTextarea(
        modelDefaults.GroupBillingExpr ?? '{}'
      ),
    })
  }, [modelDefaults, modelForm])

  useEffect(() => {
    groupNormalizedDefaults.current = {
      GroupRatio: normalizeJsonString(groupDefaults.GroupRatio),
      TopupGroupRatio: normalizeJsonString(groupDefaults.TopupGroupRatio),
      UserUsableGroups: normalizeJsonString(groupDefaults.UserUsableGroups),
      GroupGroupRatio: normalizeJsonString(groupDefaults.GroupGroupRatio),
      AutoGroups: normalizeJsonString(groupDefaults.AutoGroups),
      MaxTokenAutoGroups: groupDefaults.MaxTokenAutoGroups,
      DefaultUseAutoGroup: groupDefaults.DefaultUseAutoGroup,
      SmartRoutingConfig: normalizeJsonString(
        groupDefaults.SmartRoutingConfig ?? ''
      ),
      GroupSpecialUsableGroup: normalizeJsonString(
        groupDefaults.GroupSpecialUsableGroup
      ),
      UserManagementGroups: normalizeJsonString(
        groupDefaults.UserManagementGroups
      ),
    }

    groupForm.reset({
      ...groupDefaults,
      GroupRatio: formatJsonForTextarea(groupDefaults.GroupRatio),
      TopupGroupRatio: formatJsonForTextarea(groupDefaults.TopupGroupRatio),
      UserUsableGroups: formatJsonForTextarea(groupDefaults.UserUsableGroups),
      GroupGroupRatio: formatJsonForTextarea(groupDefaults.GroupGroupRatio),
      AutoGroups: formatJsonForTextarea(groupDefaults.AutoGroups),
      SmartRoutingConfig: formatJsonForTextarea(
        groupDefaults.SmartRoutingConfig ?? ''
      ),
      GroupSpecialUsableGroup: formatJsonForTextarea(
        groupDefaults.GroupSpecialUsableGroup
      ),
      UserManagementGroups: formatJsonForTextarea(
        groupDefaults.UserManagementGroups
      ),
    })
  }, [groupDefaults, groupForm])

  const saveModelRatios = useCallback(
    async (values: ModelFormValues) => {
      const normalized = {
        ModelPrice: normalizeJsonString(values.ModelPrice),
        ModelRatio: normalizeJsonString(values.ModelRatio),
        CacheRatio: normalizeJsonString(values.CacheRatio),
        CreateCacheRatio: normalizeJsonString(values.CreateCacheRatio),
        CompletionRatio: normalizeJsonString(values.CompletionRatio),
        ImageRatio: normalizeJsonString(values.ImageRatio),
        AudioRatio: normalizeJsonString(values.AudioRatio),
        AudioCompletionRatio: normalizeJsonString(values.AudioCompletionRatio),
        ExposeRatioEnabled: values.ExposeRatioEnabled,
        BillingMode: normalizeJsonString(values.BillingMode),
        BillingExpr: normalizeJsonString(values.BillingExpr),
        PluginBillingExpr: normalizeJsonString(values.PluginBillingExpr),
        GroupBillingExpr: normalizeJsonString(values.GroupBillingExpr ?? '{}'),
      }

      if (!pricingBaseline) return
      try {
        const changes = buildPricingChanges(
          pricingBaseline,
          pricingOptions(modelNormalizedDefaults.current),
          pricingOptions(normalized)
        )
        const visibilityChanged =
          normalized.ExposeRatioEnabled !==
          modelNormalizedDefaults.current.ExposeRatioEnabled
        if (!changes.length && !visibilityChanged) {
          toast.info(t('No model price changes to save'))
          return
        }
        await savePricing.mutateAsync(changes)
        if (visibilityChanged) {
          await updateOption.mutateAsync({
            key: 'ExposeRatioEnabled',
            value: normalized.ExposeRatioEnabled,
          })
        }
        const refreshed = await pricingQuery.refetch()
        setPricingBaseline(refreshed.data ?? null)
        modelNormalizedDefaults.current = normalized
        setSavedModelValues(normalized)
        toast.success(t('Model pricing saved'))
      } catch (error) {
        handleServerError(error)
      }
    },
    [t, updateOption, pricingBaseline, savePricing, pricingQuery]
  )

  const normalizeGroupValues = useCallback((values: GroupFormValues) => {
    return {
      GroupRatio: normalizeJsonString(values.GroupRatio),
      TopupGroupRatio: normalizeJsonString(values.TopupGroupRatio),
      UserUsableGroups: normalizeJsonString(values.UserUsableGroups),
      GroupGroupRatio: normalizeJsonString(values.GroupGroupRatio),
      AutoGroups: normalizeJsonString(values.AutoGroups),
      MaxTokenAutoGroups: values.MaxTokenAutoGroups,
      DefaultUseAutoGroup: values.DefaultUseAutoGroup,
      SmartRoutingConfig: normalizeJsonString(values.SmartRoutingConfig ?? ''),
      GroupSpecialUsableGroup: normalizeJsonString(
        values.GroupSpecialUsableGroup
      ),
      UserManagementGroups: normalizeJsonString(values.UserManagementGroups),
    }
  }, [])

  const buildGroupSettingsDiff = useCallback(
    (values: GroupFormValues) => {
      const normalized = normalizeGroupValues(values)
      const apiKeyMap: Record<string, string> = {
        GroupSpecialUsableGroup:
          'group_ratio_setting.group_special_usable_group',
        UserManagementGroups: 'group_ratio_setting.user_management_groups',
      }
      const updates = (
        Object.keys(normalized) as Array<keyof typeof normalized>
      ).filter(
        (key) => normalized[key] !== groupNormalizedDefaults.current[key]
      )
      const options: Record<string, string | boolean | number> = {}
      for (const key of updates) {
        const apiKey = apiKeyMap[key] || key
        options[apiKey] = normalized[key]
      }
      return { normalized, options }
    },
    [normalizeGroupValues]
  )

  const previewGroupRatios = useCallback(
    async (
      values: GroupFormValues,
      renames: GroupRenameMapping[]
    ): Promise<GroupSettingsSaveImpact> => {
      const { options } = buildGroupSettingsDiff(values)
      const response = requireServerSuccess(
        await updateGroupSettingsApi({
          options,
          renames,
          dry_run: true,
        })
      )
      if (!response.data) {
        throw new Error(response.message || t('Failed to update setting'))
      }
      return response.data
    },
    [buildGroupSettingsDiff, t]
  )

  const saveGroupRatios = useCallback(
    async (values: GroupFormValues, renames: GroupRenameMapping[] = []) => {
      const { options } = buildGroupSettingsDiff(values)
      if (Object.keys(options).length === 0 && renames.length === 0) {
        return
      }

      const payload =
        renames.length > 0 ? { options, renames, dry_run: false } : { options }
      const response = await updateGroupSettings.mutateAsync(payload)

      const committedValues =
        renames.length > 0
          ? applyRenamesToReferenceFields(values, renames)
          : values
      const committedNormalized = normalizeGroupValues(committedValues)
      groupNormalizedDefaults.current = committedNormalized
      setSavedGroupNames(extractGroupNamesFromValues(committedNormalized))
      setSaveRevision((current) => current + 1)
      groupForm.reset(committedValues)

      if (renames.length > 0) {
        const refreshed = await pricingQuery.refetch()
        if (refreshed.data) {
          setPricingBaseline(refreshed.data)
        }
        const impact = response.data
        if (renames.length === 1) {
          const single = impact?.renames[0]
          toast.success(
            t(
              'Group renamed from {{oldName}} to {{newName}} ({{channels}} channels, {{prices}} model prices synced)',
              {
                oldName: single?.old_name ?? renames[0].old_name,
                newName: single?.new_name ?? renames[0].new_name,
                channels: single?.channels ?? impact?.total_channels ?? 0,
                prices:
                  single?.model_group_prices ??
                  impact?.total_model_group_prices ??
                  0,
              }
            )
          )
        } else {
          toast.success(
            t(
              'Saved group settings and synced {{count}} renamed groups ({{channels}} channels, {{prices}} model prices synced)',
              {
                count: renames.length,
                channels: impact?.total_channels ?? 0,
                prices: impact?.total_model_group_prices ?? 0,
              }
            )
          )
        }
      }
    },
    [
      buildGroupSettingsDiff,
      updateGroupSettings,
      normalizeGroupValues,
      groupForm,
      pricingQuery,
      t,
    ]
  )

  const handleResetRatios = useCallback(() => {
    setConfirmOpen(true)
  }, [])

  const { mutate: resetMutate } = resetMutation
  const handleConfirmReset = useCallback(() => {
    resetMutate()
  }, [resetMutate])

  const tabLabels: Record<RatioTabId, string> = {
    models: 'Model prices',
    'unset-models': 'Unset price models',
    groups: 'Group ratios',
    'tool-prices': 'Tool prices',
    'upstream-sync': 'Upstream price sync',
  }
  const tabsGridClass =
    {
      1: 'grid-cols-1',
      2: 'grid-cols-2',
      3: 'grid-cols-3',
      4: 'grid-cols-4',
      5: 'grid-cols-5',
    }[visibleTabs.length] ?? 'grid-cols-4'
  const defaultTab = visibleTabs[0] ?? 'models'

  const renderTabContent = (tab: RatioTabId) => {
    if (tab === 'models' || tab === 'unset-models') {
      if (pricingQuery.isError) {
        return (
          <ErrorState
            description={pricingQuery.error.message}
            onRetry={() => void pricingQuery.refetch()}
          />
        )
      }
      if (!pricingBaseline) return <LoadingState />
      return (
        <>
          {savePricing.isError && (
            <Button
              variant='outline'
              size='sm'
              onClick={async () => {
                const refreshed = await pricingQuery.refetch()
                if (refreshed.data) setPricingBaseline(refreshed.data)
                savePricing.reset()
              }}
            >
              {t('Reload pricing')}
            </Button>
          )}
          <ModelRatioForm
            form={modelForm}
            savedValues={savedModelValues}
            onSave={saveModelRatios}
            onReset={handleResetRatios}
            isSaving={updateOption.isPending || savePricing.isPending}
            isResetting={resetMutation.isPending}
            variant={tab === 'unset-models' ? 'unset' : 'default'}
          />
        </>
      )
    }
    if (tab === 'groups') {
      return (
        <GroupRatioForm
          form={groupForm}
          onSave={saveGroupRatios}
          onPreviewSave={previewGroupRatios}
          isSaving={updateGroupSettings.isPending}
          savedGroupNames={savedGroupNames}
          saveRevision={saveRevision}
        />
      )
    }
    if (tab === 'tool-prices') {
      return <ToolPriceSettings defaultValue={toolPricesDefault} />
    }
    return <UpstreamRatioSync />
  }

  const renderTabSwitcher = () => (
    <TabsList
      className={
        isMobile
          ? 'flex w-full justify-start overflow-x-auto'
          : `grid w-fit max-w-full ${tabsGridClass}`
      }
    >
      {visibleTabs.map((tab) => (
        <TabsTrigger
          key={tab}
          value={tab}
          className={isMobile ? 'flex-none px-3' : undefined}
        >
          {t(tabLabels[tab])}
        </TabsTrigger>
      ))}
    </TabsList>
  )

  return (
    <>
      {visibleTabs.length === 1 ? (
        <SettingsSection
          title={t(titleKey)}
          className={
            defaultTab === 'models' || defaultTab === 'unset-models'
              ? 'min-h-0 flex-1'
              : undefined
          }
        >
          {renderTabContent(defaultTab)}
        </SettingsSection>
      ) : (
        <Tabs defaultValue={defaultTab} className='h-full min-h-0 gap-6'>
          {/* The phone title row is too narrow for the tabs. */}
          {isMobile ? (
            renderTabSwitcher()
          ) : (
            <SettingsPageTitleStatusPortal>
              {renderTabSwitcher()}
            </SettingsPageTitleStatusPortal>
          )}

          <SettingsSection title={t(titleKey)} className='min-h-0 flex-1'>
            {visibleTabs.map((tab) => (
              <TabsContent
                key={tab}
                value={tab}
                className={
                  tab === 'models' || tab === 'unset-models'
                    ? 'flex min-h-0 flex-col data-hidden:hidden'
                    : 'min-h-0'
                }
              >
                {renderTabContent(tab)}
              </TabsContent>
            ))}
          </SettingsSection>
        </Tabs>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Reset all model prices?')}
        desc={t(
          'This will clear custom pricing ratios and revert to upstream defaults.'
        )}
        destructive
        isLoading={resetMutation.isPending}
        handleConfirm={handleConfirmReset}
        confirmText={t('Reset')}
      />
    </>
  )
}
