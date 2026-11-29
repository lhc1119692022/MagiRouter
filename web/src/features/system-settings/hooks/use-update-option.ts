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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  renameGroup,
  updateGroupSettings,
  updatePasskeyDomains,
  updateSystemOption,
} from '../api'
import type {
  RenameGroupRequest,
  UpdateGroupSettingsRequest,
  UpdateOptionRequest,
  UpdatePasskeyDomainsRequest,
} from '../types'

// Configuration keys that require status refresh
const STATUS_RELATED_KEYS = new Set([
  'SystemName',
  'Logo',
  'Footer',
  'HeaderNavModules',
  'SidebarModulesAdmin',
  'Notice',
  'NoticeImages',
  'LogConsumeEnabled',
  'log_setting.user_export_enabled',
  'log_setting.max_range_days',
  'QuotaPerUnit',
  'USDExchangeRate',
  'DisplayInCurrencyEnabled',
  'DisplayTokenStatEnabled',
  'general_setting.quota_display_type',
  'general_setting.custom_currency_symbol',
  'general_setting.custom_currency_exchange_rate',
  'general_setting.docs_link',
  'DataExportEnabled',
  'DataExportDefaultTime',
  'oidc.display_name',
  'ServerAddress',
  'passkey.enabled',
  'passkey.rp_id',
  'passkey.legacy_rp_ids',
  'passkey.origins',
  'QuotaRemindEnabled',
  'QuotaRemindThreshold',
])

export function useUpdateOption() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (request: UpdateOptionRequest) =>
      requireServerSuccess(await updateSystemOption(request)),
    onSuccess: (data, variables) => {
      if (data.success) {
        // Always refresh system-options
        queryClient.invalidateQueries({ queryKey: ['system-options'] })
        if (variables.key === 'console_setting.creation_presets') {
          void queryClient.invalidateQueries({ queryKey: ['creation-presets'] })
        }
        if (variables.key === 'console_setting.official_model_prices') {
          void queryClient.invalidateQueries({ queryKey: ['pricing'] })
        }
        if (variables.key === 'console_setting.pricing_filter_order') {
          void queryClient.invalidateQueries({ queryKey: ['pricing'] })
        }
        if (variables.key === 'console_setting.docs_config') {
          void queryClient.invalidateQueries({ queryKey: ['docs-config'] })
        }
        if (variables.key === 'Notice' || variables.key === 'NoticeImages') {
          void queryClient.invalidateQueries({ queryKey: ['notice'] })
        }

        // If updating frontend-display-related config, also refresh status
        if (variables.key.startsWith('console_setting.uptime_kuma_')) {
          void queryClient.invalidateQueries({ queryKey: ['uptime-status'] })
        }
        if (
          variables.key.startsWith('console_setting.') ||
          variables.key.startsWith('checkin_setting.') ||
          variables.key.startsWith('legal.') ||
          STATUS_RELATED_KEYS.has(variables.key)
        ) {
          queryClient.invalidateQueries({ queryKey: ['status'] })
          try {
            window.localStorage.removeItem('status')
          } catch {
            /* empty */
          }
        }

        toast.success(i18next.t('Setting updated successfully'))
      } else {
        handleServerError(data, i18next.t('Failed to update setting'))
      }
    },
    onError: (error: Error) => {
      handleServerError(error, i18next.t('Failed to update setting'))
    },
  })
}

export function useUpdatePasskeyDomains() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (request: UpdatePasskeyDomainsRequest) => {
      const result = await updatePasskeyDomains(request)
      if (
        result.code === 'PASSKEY_RP_ID_REMOVAL_CONFIRMATION_REQUIRED' &&
        result.data
      ) {
        return result
      }
      return requireServerSuccess(result)
    },
    onSuccess: (result, request) => {
      if (request.preview || !result.success) return
      queryClient.invalidateQueries({ queryKey: ['system-options'] })
      queryClient.invalidateQueries({ queryKey: ['status'] })
      try {
        window.localStorage.removeItem('status')
      } catch {
        /* Storage may be disabled. */
      }
      toast.success(i18next.t('Setting updated successfully'))
    },
    onError: (error: Error) =>
      handleServerError(error, i18next.t('Failed to update setting')),
  })
}

export function useUpdateGroupSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (request: UpdateGroupSettingsRequest) =>
      requireServerSuccess(await updateGroupSettings(request)),
    onSuccess: (data) => {
      if (data.success) {
        void queryClient.invalidateQueries({ queryKey: ['system-options'] })
        void queryClient.invalidateQueries({ queryKey: ['groups'] })
        void queryClient.invalidateQueries({ queryKey: ['billing-groups'] })
        void queryClient.invalidateQueries({ queryKey: ['user-groups'] })
        void queryClient.invalidateQueries({ queryKey: ['pricing'] })
        void queryClient.invalidateQueries({
          queryKey: ['model-pricing-config'],
        })
        void queryClient.invalidateQueries({
          queryKey: ['model-pricing-preview'],
        })
        void queryClient.invalidateQueries({ queryKey: ['models'] })
        void queryClient.invalidateQueries({ queryKey: ['status'] })
        try {
          window.localStorage.removeItem('status')
        } catch {
          /* empty */
        }
        toast.success(i18next.t('Setting updated successfully'))
      } else {
        handleServerError(data, i18next.t('Failed to update setting'))
      }
    },
    onError: (error: Error) => {
      handleServerError(error, i18next.t('Failed to update setting'))
    },
  })
}

export function useRenameGroup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (request: RenameGroupRequest) =>
      requireServerSuccess(await renameGroup(request)),
    onSuccess: (data, variables) => {
      if (!data.success || variables.dry_run) {
        return
      }
      void queryClient.invalidateQueries({ queryKey: ['system-options'] })
      void queryClient.invalidateQueries({ queryKey: ['groups'] })
      void queryClient.invalidateQueries({ queryKey: ['billing-groups'] })
      void queryClient.invalidateQueries({ queryKey: ['user-groups'] })
      void queryClient.invalidateQueries({ queryKey: ['pricing'] })
      void queryClient.invalidateQueries({ queryKey: ['model-pricing-config'] })
      void queryClient.invalidateQueries({
        queryKey: ['model-pricing-preview'],
      })
      void queryClient.invalidateQueries({ queryKey: ['models'] })
      void queryClient.invalidateQueries({ queryKey: ['channels'] })
      void queryClient.invalidateQueries({ queryKey: ['users'] })
      void queryClient.invalidateQueries({ queryKey: ['tokens'] })
      void queryClient.invalidateQueries({ queryKey: ['status'] })
      try {
        window.localStorage.removeItem('status')
      } catch {
        /* empty */
      }
    },
  })
}
