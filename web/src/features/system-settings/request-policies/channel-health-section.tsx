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
import { Check } from 'lucide-react'
import { useMemo, useRef, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { parseHttpStatusCodeRules } from '@/lib/http-status-code-rules'
import { cn } from '@/lib/utils'

import {
  SettingsControlChildren,
  SettingsControlGroup,
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useSystemOptions } from '../hooks/use-system-options'
import { safeNumberFieldProps } from '../utils/numeric-field'
import type { HealthSettings } from './defaults'
import { useSavePolicy } from './use-save-policy'

const numericString = z.string().refine((value) => {
  const trimmed = value.trim()
  if (!trimmed) return true
  return !Number.isNaN(Number(trimmed)) && Number(trimmed) >= 0
}, 'Enter a non-negative number or leave empty')

const channelTestModes = [
  'scheduled_all',
  'auto_ban_only',
  'passive_recovery',
] as const
type ChannelTestMode = (typeof channelTestModes)[number]
const channelTestModelStrategies = ['fixed', 'random'] as const
type ChannelTestModelStrategy = (typeof channelTestModelStrategies)[number]
const MAX_CHANNEL_TEST_CONCURRENCY = 32
const MIN_CHANNEL_TEST_SAMPLE_PERCENT = 1
const MAX_CHANNEL_TEST_SAMPLE_PERCENT = 100
const MIN_CHANNEL_TEST_IDLE_MINUTES = 0
const MAX_CHANNEL_TEST_IDLE_MINUTES = 1440
const DEFAULT_CHANNEL_TEST_IDLE_MINUTES = 15
const MIN_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES = 0
const MAX_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES = 1440
const DEFAULT_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES = 120
const MIN_CHANNEL_NOTIFY_COOLDOWN_MINUTES = 0
const MAX_CHANNEL_NOTIFY_COOLDOWN_MINUTES = 1440
const DEFAULT_CHANNEL_NOTIFY_COOLDOWN_MINUTES = 1440
const MIN_CHANNEL_NOTIFY_GRACE_MINUTES = 0
const MAX_CHANNEL_NOTIFY_GRACE_MINUTES = 240
const DEFAULT_CHANNEL_NOTIFY_GRACE_MINUTES = 20
const MAX_PROMPT_INJECTION_EXCLUDE_GROUPS_LEN = 4000
const QUALITY_SUITES = [
  'short',
  'long',
  'agent',
  'group_routing',
  'config_health',
] as const

type QualitySuite = (typeof QUALITY_SUITES)[number]
type QualityFrequency = 'every_3_days'

type CandidateGroupOption = {
  name: string
  ratio: number | null
}

function parseExcludedGroupList(raw: string): string[] {
  if (!raw.trim()) return []
  const seen = new Set<string>()
  const groups: string[] = []
  for (const part of raw.split(/[,，\r\n;；]+/)) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    groups.push(trimmed)
  }
  return groups
}

function normalizeExcludedGroupList(raw: string): string {
  return parseExcludedGroupList(raw).join(',')
}

function parseQualitySuites(raw: string): QualitySuite[] {
  const selected = new Set(raw.split(',').map((value) => value.trim()))
  return QUALITY_SUITES.filter((value) => selected.has(value))
}

function normalizeQualityFrequency(_value?: string): QualityFrequency {
  return 'every_3_days'
}

function parseJsonRecord(raw?: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Ignore malformed option JSON
  }
  return {}
}

function formatGroupRatioTag(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return ''
  return `${Number(ratio.toFixed(4))}x`
}

const createChannelHealthSchema = (
  t: (key: string, options?: Record<string, unknown>) => string
) =>
  z
    .object({
      ChannelDisableThreshold: numericString,
      AutomaticDisableChannelEnabled: z.boolean(),
      AutomaticEnableChannelEnabled: z.boolean(),
      AutomaticDisableKeywords: z.string(),
      AutomaticDisableStatusCodes: z.string(),
      monitor_setting: z.object({
        auto_test_channel_enabled: z.boolean(),
        auto_test_channel_minutes: z.coerce
          .number()
          .int()
          .min(1, t('Interval must be at least 1 minute')),
        channel_test_concurrency: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(1, t('Channel test concurrency must be between 1 and 32'))
          .max(
            MAX_CHANNEL_TEST_CONCURRENCY,
            t('Channel test concurrency must be between 1 and 32')
          ),
        channel_test_mode: z.enum(channelTestModes),
        channel_test_model_strategy: z.enum(channelTestModelStrategies),
        channel_test_sample_percent: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(
            MIN_CHANNEL_TEST_SAMPLE_PERCENT,
            t('Channel sample rate must be between 1 and 100')
          )
          .max(
            MAX_CHANNEL_TEST_SAMPLE_PERCENT,
            t('Channel sample rate must be between 1 and 100')
          ),
        channel_test_exclude_models: z
          .string()
          .max(
            2000,
            t('Excluded model keywords cannot exceed 2000 characters')
          ),
        channel_test_idle_minutes: z.coerce
          .number()
          .int(t('Enter a non-negative integer'))
          .min(
            MIN_CHANNEL_TEST_IDLE_MINUTES,
            t('Idle cooldown must be between 0 and 1440 minutes')
          )
          .max(
            MAX_CHANNEL_TEST_IDLE_MINUTES,
            t('Idle cooldown must be between 0 and 1440 minutes')
          ),
        channel_test_passive_fallback_minutes: z.coerce
          .number()
          .int(t('Enter a non-negative integer'))
          .min(
            MIN_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES,
            t('Fallback probe interval must be between 0 and 1440 minutes')
          )
          .max(
            MAX_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES,
            t('Fallback probe interval must be between 0 and 1440 minutes')
          ),
        channel_notify_only_critical: z.boolean(),
        channel_notify_on_enable: z.boolean(),
        channel_notify_cooldown_minutes: z.coerce
          .number()
          .int(t('Enter a non-negative integer'))
          .min(
            MIN_CHANNEL_NOTIFY_COOLDOWN_MINUTES,
            t('Notification cooldown must be between 0 and 1440 minutes')
          )
          .max(
            MAX_CHANNEL_NOTIFY_COOLDOWN_MINUTES,
            t('Notification cooldown must be between 0 and 1440 minutes')
          ),
        channel_notify_grace_minutes: z.coerce
          .number()
          .int(t('Enter a non-negative integer'))
          .min(
            MIN_CHANNEL_NOTIFY_GRACE_MINUTES,
            t('Flapping grace window must be between 0 and 240 minutes')
          )
          .max(
            MAX_CHANNEL_NOTIFY_GRACE_MINUTES,
            t('Flapping grace window must be between 0 and 240 minutes')
          ),
        prompt_injection_exclude_groups: z
          .string()
          .max(
            MAX_PROMPT_INJECTION_EXCLUDE_GROUPS_LEN,
            t('Excluded injection groups cannot exceed 4000 characters')
          ),
        llm_probe_enabled: z.boolean(),
        llm_probe_interval_minutes: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(
            60,
            t('Availability interval must be between 60 and 10080 minutes')
          )
          .max(
            10080,
            t('Availability interval must be between 60 and 10080 minutes')
          ),
        llm_quality_enabled: z.boolean(),
        llm_quality_frequency: z.literal('every_3_days'),
        llm_quality_sample_percent: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(1, t('Quality sample rate must be between 1 and 100'))
          .max(100, t('Quality sample rate must be between 1 and 100')),
        llm_probe_alert_mail_enabled: z.boolean(),
        llm_probe_alert_failure_threshold: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(1, t('Unavailable model threshold must be between 1 and 100'))
          .max(100, t('Unavailable model threshold must be between 1 and 100')),
        llm_probe_alert_consecutive_failures: z.coerce
          .number()
          .int(t('Enter a positive integer'))
          .min(1, t('Consecutive failure threshold must be between 1 and 20'))
          .max(20, t('Consecutive failure threshold must be between 1 and 20')),
        llm_probe_alert_failure_cooldown_minutes: z.coerce
          .number()
          .int(t('Enter a non-negative integer'))
          .min(
            0,
            t('Failure alert cooldown must be between 0 and 10080 minutes')
          )
          .max(
            10080,
            t('Failure alert cooldown must be between 0 and 10080 minutes')
          ),
        llm_quality_report_email_enabled: z.boolean(),
        llm_quality_suites: z
          .string()
          .min(1, t('Select at least one quality test suite'))
          .max(128),
      }),
    })
    .superRefine((values, ctx) => {
      const disableParsed = parseHttpStatusCodeRules(
        values.AutomaticDisableStatusCodes
      )
      if (!disableParsed.ok) {
        ctx.addIssue({
          code: 'custom',
          path: ['AutomaticDisableStatusCodes'],
          message: t('Invalid status code rules: {{tokens}}', {
            tokens: disableParsed.invalidTokens.join(', '),
          }),
        })
      }
    })

type ChannelHealthSchema = ReturnType<typeof createChannelHealthSchema>
type ChannelHealthFormValues = z.output<ChannelHealthSchema>
type ChannelHealthFormInput = z.input<ChannelHealthSchema>

type ChannelHealthSectionProps = {
  defaultValues: HealthSettings
}

function normalizeLineEndings(value: string) {
  return value.replaceAll('\r\n', '\n')
}

type NormalizedChannelHealthValues = {
  ChannelDisableThreshold: string
  AutomaticDisableChannelEnabled: boolean
  AutomaticEnableChannelEnabled: boolean
  AutomaticDisableKeywords: string
  AutomaticDisableStatusCodes: string
  'monitor_setting.auto_test_channel_enabled': boolean
  'monitor_setting.auto_test_channel_minutes': number
  'monitor_setting.channel_test_concurrency': number
  'monitor_setting.channel_test_mode': ChannelTestMode
  'monitor_setting.channel_test_model_strategy': ChannelTestModelStrategy
  'monitor_setting.channel_test_sample_percent': number
  'monitor_setting.channel_test_exclude_models': string
  'monitor_setting.channel_test_idle_minutes': number
  'monitor_setting.channel_test_passive_fallback_minutes': number
  'monitor_setting.channel_notify_only_critical': boolean
  'monitor_setting.channel_notify_on_enable': boolean
  'monitor_setting.channel_notify_cooldown_minutes': number
  'monitor_setting.channel_notify_grace_minutes': number
  'monitor_setting.prompt_injection_exclude_groups': string
  'monitor_setting.llm_probe_enabled': boolean
  'monitor_setting.llm_probe_interval_minutes': number
  'monitor_setting.llm_quality_enabled': boolean
  'monitor_setting.llm_quality_frequency': QualityFrequency
  'monitor_setting.llm_quality_sample_percent': number
  'monitor_setting.llm_probe_alert_mail_enabled': boolean
  'monitor_setting.llm_probe_alert_failure_threshold': number
  'monitor_setting.llm_probe_alert_consecutive_failures': number
  'monitor_setting.llm_probe_alert_failure_cooldown_minutes': number
  'monitor_setting.llm_quality_report_email_enabled': boolean
  'monitor_setting.llm_quality_suites': string
}

function normalizeChannelTestMode(value?: string): ChannelTestMode {
  if (value === 'auto_ban_only' || value === 'passive_recovery') {
    return value
  }
  return 'scheduled_all'
}

function normalizeChannelTestModelStrategy(
  value?: string
): ChannelTestModelStrategy {
  return value === 'random' ? 'random' : 'fixed'
}

const buildFormDefaults = (
  defaults: ChannelHealthSectionProps['defaultValues']
): ChannelHealthFormInput => ({
  ChannelDisableThreshold: defaults.ChannelDisableThreshold ?? '',
  AutomaticDisableChannelEnabled: defaults.AutomaticDisableChannelEnabled,
  AutomaticEnableChannelEnabled: defaults.AutomaticEnableChannelEnabled,
  AutomaticDisableKeywords: normalizeLineEndings(
    defaults.AutomaticDisableKeywords ?? ''
  ),
  AutomaticDisableStatusCodes: defaults.AutomaticDisableStatusCodes ?? '',
  monitor_setting: {
    auto_test_channel_enabled:
      defaults['monitor_setting.auto_test_channel_enabled'],
    auto_test_channel_minutes:
      defaults['monitor_setting.auto_test_channel_minutes'],
    channel_test_concurrency:
      defaults['monitor_setting.channel_test_concurrency'],
    channel_test_mode: normalizeChannelTestMode(
      defaults['monitor_setting.channel_test_mode']
    ),
    channel_test_model_strategy: normalizeChannelTestModelStrategy(
      defaults['monitor_setting.channel_test_model_strategy']
    ),
    channel_test_sample_percent:
      defaults['monitor_setting.channel_test_sample_percent'] ?? 100,
    channel_test_exclude_models:
      defaults['monitor_setting.channel_test_exclude_models'] ?? '',
    channel_test_idle_minutes:
      defaults['monitor_setting.channel_test_idle_minutes'] ??
      DEFAULT_CHANNEL_TEST_IDLE_MINUTES,
    channel_test_passive_fallback_minutes:
      defaults['monitor_setting.channel_test_passive_fallback_minutes'] ??
      DEFAULT_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES,
    channel_notify_only_critical:
      defaults['monitor_setting.channel_notify_only_critical'] ?? true,
    channel_notify_on_enable:
      defaults['monitor_setting.channel_notify_on_enable'] ?? false,
    channel_notify_cooldown_minutes:
      defaults['monitor_setting.channel_notify_cooldown_minutes'] ??
      DEFAULT_CHANNEL_NOTIFY_COOLDOWN_MINUTES,
    channel_notify_grace_minutes:
      defaults['monitor_setting.channel_notify_grace_minutes'] ??
      DEFAULT_CHANNEL_NOTIFY_GRACE_MINUTES,
    prompt_injection_exclude_groups:
      defaults['monitor_setting.prompt_injection_exclude_groups'] ?? '',
    llm_probe_enabled: defaults['monitor_setting.llm_probe_enabled'] ?? true,
    llm_probe_interval_minutes:
      defaults['monitor_setting.llm_probe_interval_minutes'] ?? 60,
    llm_quality_enabled:
      defaults['monitor_setting.llm_quality_enabled'] ?? false,
    llm_quality_frequency: normalizeQualityFrequency(
      defaults['monitor_setting.llm_quality_frequency']
    ),
    llm_quality_sample_percent:
      defaults['monitor_setting.llm_quality_sample_percent'] ?? 10,
    llm_probe_alert_mail_enabled:
      defaults['monitor_setting.llm_probe_alert_mail_enabled'] ?? true,
    llm_probe_alert_failure_threshold:
      defaults['monitor_setting.llm_probe_alert_failure_threshold'] ?? 1,
    llm_probe_alert_consecutive_failures:
      defaults['monitor_setting.llm_probe_alert_consecutive_failures'] ?? 2,
    llm_probe_alert_failure_cooldown_minutes:
      defaults['monitor_setting.llm_probe_alert_failure_cooldown_minutes'] ??
      240,
    llm_quality_report_email_enabled:
      defaults['monitor_setting.llm_quality_report_email_enabled'] ?? false,
    llm_quality_suites:
      defaults['monitor_setting.llm_quality_suites'] ??
      'short,long,agent,group_routing,config_health',
  },
})

const normalizeDefaults = (
  defaults: ChannelHealthSectionProps['defaultValues']
): NormalizedChannelHealthValues => ({
  ChannelDisableThreshold: (defaults.ChannelDisableThreshold ?? '').trim(),
  AutomaticDisableChannelEnabled: defaults.AutomaticDisableChannelEnabled,
  AutomaticEnableChannelEnabled: defaults.AutomaticEnableChannelEnabled,
  AutomaticDisableKeywords: normalizeLineEndings(
    defaults.AutomaticDisableKeywords ?? ''
  ),
  AutomaticDisableStatusCodes: parseHttpStatusCodeRules(
    defaults.AutomaticDisableStatusCodes ?? ''
  ).normalized,
  'monitor_setting.auto_test_channel_enabled':
    defaults['monitor_setting.auto_test_channel_enabled'],
  'monitor_setting.auto_test_channel_minutes':
    defaults['monitor_setting.auto_test_channel_minutes'],
  'monitor_setting.channel_test_concurrency':
    defaults['monitor_setting.channel_test_concurrency'],
  'monitor_setting.channel_test_mode': normalizeChannelTestMode(
    defaults['monitor_setting.channel_test_mode']
  ),
  'monitor_setting.channel_test_model_strategy':
    normalizeChannelTestModelStrategy(
      defaults['monitor_setting.channel_test_model_strategy']
    ),
  'monitor_setting.channel_test_sample_percent':
    defaults['monitor_setting.channel_test_sample_percent'] ?? 100,
  'monitor_setting.channel_test_exclude_models': (
    defaults['monitor_setting.channel_test_exclude_models'] ?? ''
  ).trim(),
  'monitor_setting.channel_test_idle_minutes':
    defaults['monitor_setting.channel_test_idle_minutes'] ??
    DEFAULT_CHANNEL_TEST_IDLE_MINUTES,
  'monitor_setting.channel_test_passive_fallback_minutes':
    defaults['monitor_setting.channel_test_passive_fallback_minutes'] ??
    DEFAULT_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES,
  'monitor_setting.channel_notify_only_critical':
    defaults['monitor_setting.channel_notify_only_critical'] ?? true,
  'monitor_setting.channel_notify_on_enable':
    defaults['monitor_setting.channel_notify_on_enable'] ?? false,
  'monitor_setting.channel_notify_cooldown_minutes':
    defaults['monitor_setting.channel_notify_cooldown_minutes'] ??
    DEFAULT_CHANNEL_NOTIFY_COOLDOWN_MINUTES,
  'monitor_setting.channel_notify_grace_minutes':
    defaults['monitor_setting.channel_notify_grace_minutes'] ??
    DEFAULT_CHANNEL_NOTIFY_GRACE_MINUTES,
  'monitor_setting.prompt_injection_exclude_groups': normalizeExcludedGroupList(
    defaults['monitor_setting.prompt_injection_exclude_groups'] ?? ''
  ),
  'monitor_setting.llm_probe_enabled':
    defaults['monitor_setting.llm_probe_enabled'] ?? true,
  'monitor_setting.llm_probe_interval_minutes':
    defaults['monitor_setting.llm_probe_interval_minutes'] ?? 60,
  'monitor_setting.llm_quality_enabled':
    defaults['monitor_setting.llm_quality_enabled'] ?? false,
  'monitor_setting.llm_quality_frequency': normalizeQualityFrequency(
    defaults['monitor_setting.llm_quality_frequency']
  ),
  'monitor_setting.llm_quality_sample_percent':
    defaults['monitor_setting.llm_quality_sample_percent'] ?? 10,
  'monitor_setting.llm_probe_alert_mail_enabled':
    defaults['monitor_setting.llm_probe_alert_mail_enabled'] ?? true,
  'monitor_setting.llm_probe_alert_failure_threshold':
    defaults['monitor_setting.llm_probe_alert_failure_threshold'] ?? 1,
  'monitor_setting.llm_probe_alert_consecutive_failures':
    defaults['monitor_setting.llm_probe_alert_consecutive_failures'] ?? 2,
  'monitor_setting.llm_probe_alert_failure_cooldown_minutes':
    defaults['monitor_setting.llm_probe_alert_failure_cooldown_minutes'] ?? 240,
  'monitor_setting.llm_quality_report_email_enabled':
    defaults['monitor_setting.llm_quality_report_email_enabled'] ?? false,
  'monitor_setting.llm_quality_suites': parseQualitySuites(
    defaults['monitor_setting.llm_quality_suites'] ??
      'short,long,agent,group_routing,config_health'
  ).join(','),
})

const normalizeFormValues = (
  values: ChannelHealthFormValues
): NormalizedChannelHealthValues => ({
  ChannelDisableThreshold: values.ChannelDisableThreshold.trim(),
  AutomaticDisableChannelEnabled: values.AutomaticDisableChannelEnabled,
  AutomaticEnableChannelEnabled: values.AutomaticEnableChannelEnabled,
  AutomaticDisableKeywords: normalizeLineEndings(
    values.AutomaticDisableKeywords
  ),
  AutomaticDisableStatusCodes: parseHttpStatusCodeRules(
    values.AutomaticDisableStatusCodes
  ).normalized,
  'monitor_setting.auto_test_channel_enabled':
    values.monitor_setting.auto_test_channel_enabled,
  'monitor_setting.auto_test_channel_minutes':
    values.monitor_setting.auto_test_channel_minutes,
  'monitor_setting.channel_test_concurrency':
    values.monitor_setting.channel_test_concurrency,
  'monitor_setting.channel_test_mode': values.monitor_setting.channel_test_mode,
  'monitor_setting.channel_test_model_strategy':
    values.monitor_setting.channel_test_model_strategy,
  'monitor_setting.channel_test_sample_percent':
    values.monitor_setting.channel_test_sample_percent,
  'monitor_setting.channel_test_exclude_models':
    values.monitor_setting.channel_test_exclude_models.trim(),
  'monitor_setting.channel_test_idle_minutes':
    values.monitor_setting.channel_test_idle_minutes,
  'monitor_setting.channel_test_passive_fallback_minutes':
    values.monitor_setting.channel_test_passive_fallback_minutes,
  'monitor_setting.channel_notify_only_critical':
    values.monitor_setting.channel_notify_only_critical,
  'monitor_setting.channel_notify_on_enable':
    values.monitor_setting.channel_notify_on_enable,
  'monitor_setting.channel_notify_cooldown_minutes':
    values.monitor_setting.channel_notify_cooldown_minutes,
  'monitor_setting.channel_notify_grace_minutes':
    values.monitor_setting.channel_notify_grace_minutes,
  'monitor_setting.prompt_injection_exclude_groups': normalizeExcludedGroupList(
    values.monitor_setting.prompt_injection_exclude_groups
  ),
  'monitor_setting.llm_probe_enabled': values.monitor_setting.llm_probe_enabled,
  'monitor_setting.llm_probe_interval_minutes':
    values.monitor_setting.llm_probe_interval_minutes,
  'monitor_setting.llm_quality_enabled':
    values.monitor_setting.llm_quality_enabled,
  'monitor_setting.llm_quality_frequency':
    values.monitor_setting.llm_quality_frequency,
  'monitor_setting.llm_quality_sample_percent':
    values.monitor_setting.llm_quality_sample_percent,
  'monitor_setting.llm_probe_alert_mail_enabled':
    values.monitor_setting.llm_probe_alert_mail_enabled,
  'monitor_setting.llm_probe_alert_failure_threshold':
    values.monitor_setting.llm_probe_alert_failure_threshold,
  'monitor_setting.llm_probe_alert_consecutive_failures':
    values.monitor_setting.llm_probe_alert_consecutive_failures,
  'monitor_setting.llm_probe_alert_failure_cooldown_minutes':
    values.monitor_setting.llm_probe_alert_failure_cooldown_minutes,
  'monitor_setting.llm_quality_report_email_enabled':
    values.monitor_setting.llm_quality_report_email_enabled,
  'monitor_setting.llm_quality_suites': parseQualitySuites(
    values.monitor_setting.llm_quality_suites
  ).join(','),
})

export function ChannelHealthSection({
  defaultValues,
}: ChannelHealthSectionProps) {
  const { t } = useTranslation()
  const updateOption = useSavePolicy()
  const { data: systemOptionsResponse } = useSystemOptions()
  const channelHealthSchema = createChannelHealthSchema(t)
  const baselineRef = useRef<NormalizedChannelHealthValues>(
    normalizeDefaults(defaultValues)
  )

  const formDefaults = useMemo(
    () => buildFormDefaults(defaultValues),
    [defaultValues]
  )

  const form = useForm<
    ChannelHealthFormInput,
    unknown,
    ChannelHealthFormValues
  >({
    resolver: zodResolver(channelHealthSchema),
    defaultValues: formDefaults,
  })

  useResetForm(form, formDefaults)
  useEffect(() => {
    baselineRef.current = normalizeDefaults(defaultValues)
  }, [defaultValues])

  const autoDisableStatusCodes = form.watch('AutomaticDisableStatusCodes')
  const channelTestMode = form.watch('monitor_setting.channel_test_mode')
  const excludedInjectionGroupsRaw = form.watch(
    'monitor_setting.prompt_injection_exclude_groups'
  )

  const candidateGroups = useMemo<CandidateGroupOption[]>(() => {
    const options = systemOptionsResponse?.data
    if (!options || options.length === 0) return []
    const usableRaw = options.find(
      (opt) => opt.key === 'UserUsableGroups'
    )?.value
    const ratioRaw = options.find((opt) => opt.key === 'GroupRatio')?.value
    const usableMap = parseJsonRecord(usableRaw)
    const ratioMap = parseJsonRecord(ratioRaw)
    const names = new Set<string>([
      ...Object.keys(usableMap),
      ...Object.keys(ratioMap),
    ])
    const list: CandidateGroupOption[] = []
    for (const rawName of names) {
      const name = rawName.trim()
      if (!name) continue
      const ratioVal = ratioMap[rawName]
      let parsedRatio = Number.NaN
      if (typeof ratioVal === 'number') {
        parsedRatio = ratioVal
      } else if (typeof ratioVal === 'string' && ratioVal.trim() !== '') {
        parsedRatio = Number(ratioVal)
      }
      list.push({
        name,
        ratio: Number.isFinite(parsedRatio) ? parsedRatio : null,
      })
    }
    return list.sort((left, right) => {
      const leftRatio = left.ratio ?? Number.POSITIVE_INFINITY
      const rightRatio = right.ratio ?? Number.POSITIVE_INFINITY
      if (leftRatio !== rightRatio) return leftRatio - rightRatio
      return left.name.localeCompare(right.name)
    })
  }, [systemOptionsResponse?.data])

  const selectedExcludedGroups = useMemo(
    () => parseExcludedGroupList(excludedInjectionGroupsRaw ?? ''),
    [excludedInjectionGroupsRaw]
  )
  const selectedExcludedGroupSet = useMemo(
    () => new Set(selectedExcludedGroups),
    [selectedExcludedGroups]
  )
  const lowRatioGroupNames = useMemo(
    () =>
      candidateGroups
        .filter((group) => group.ratio !== null && group.ratio < 1)
        .map((group) => group.name),
    [candidateGroups]
  )

  const setExcludedGroups = (nextGroups: string[]) => {
    form.setValue(
      'monitor_setting.prompt_injection_exclude_groups',
      nextGroups.join(','),
      { shouldDirty: true, shouldValidate: true }
    )
  }

  const toggleExcludedGroup = (groupName: string) => {
    if (selectedExcludedGroupSet.has(groupName)) {
      setExcludedGroups(
        selectedExcludedGroups.filter((item) => item !== groupName)
      )
      return
    }
    setExcludedGroups([...selectedExcludedGroups, groupName])
  }

  const selectLowRatioGroups = () => {
    const merged = [...selectedExcludedGroups]
    for (const name of lowRatioGroupNames) {
      if (!selectedExcludedGroupSet.has(name)) {
        merged.push(name)
      }
    }
    setExcludedGroups(merged)
  }
  let channelTestModeDescription: string
  switch (channelTestMode) {
    case 'auto_ban_only':
      channelTestModeDescription = t(
        'Periodically checks only channels with auto-disable enabled, excluding manually disabled channels.'
      )
      break
    case 'passive_recovery':
      channelTestModeDescription = t(
        'Rechecks auto-disabled channels to restore them, and runs fallback probes on enabled channels that stay idle beyond the configured fallback window.'
      )
      break
    default:
      channelTestModeDescription = t(
        'Periodically checks all channels except manually disabled ones to detect failures and recover channels automatically.'
      )
  }
  const autoDisableParsed = useMemo(
    () => parseHttpStatusCodeRules(autoDisableStatusCodes),
    [autoDisableStatusCodes]
  )

  const onSubmit = async (values: ChannelHealthFormValues) => {
    const normalized = normalizeFormValues(values)
    const updates = (
      Object.keys(normalized) as Array<keyof NormalizedChannelHealthValues>
    ).filter((key) => normalized[key] !== baselineRef.current[key])

    if (updates.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    try {
      await updateOption.mutateAsync(
        Object.fromEntries(updates.map((key) => [key, String(normalized[key])]))
      )
      baselineRef.current = normalized
    } catch (error) {
      handleServerError(error)
    }
  }

  return (
    <SettingsSection title={t('Channel health')}>
      <div className='text-muted-foreground space-y-1 text-sm'>
        <p>{t('Source: global settings. Changes take effect after saving.')}</p>
        <p>
          {form.watch('AutomaticDisableChannelEnabled')
            ? t(
                'Channels must also enable Auto Ban before automatic disabling can take effect.'
              )
            : t(
                'With these settings, automatic disabling is off for all channels.'
              )}
        </p>
        {form.watch('AutomaticEnableChannelEnabled') &&
          !form.watch('monitor_setting.auto_test_channel_enabled') && (
            <p>
              {t(
                'Scheduled recovery is off. Bulk channel tests can still re-enable automatically disabled channels.'
              )}
            </p>
          )}
      </div>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={form.formState.isSubmitting}
          />

          <div className='flex min-w-0 flex-col gap-4'>
            <h4 className='text-sm font-medium'>
              {t('Channel health checks')}
            </h4>
            <SettingsFormGrid>
              <SettingsControlGroup>
                <FormField
                  control={form.control}
                  name='monitor_setting.auto_test_channel_enabled'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Scheduled channel tests')}</FormLabel>
                        <FormDescription>
                          {t(
                            'Run background checks using the selected test mode'
                          )}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                <SettingsControlChildren
                  role='group'
                  aria-label={t('Scheduled test options')}
                  className='grid gap-x-5 gap-y-4 lg:grid-cols-2'
                >
                  <FormField
                    control={form.control}
                    name='monitor_setting.channel_test_mode'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Channel test mode')}</FormLabel>
                        <Select
                          items={[
                            {
                              value: 'scheduled_all',
                              label: t('Actively check all channels'),
                            },
                            {
                              value: 'auto_ban_only',
                              label: t(
                                'Actively check auto-disable-enabled channels'
                              ),
                            },
                            {
                              value: 'passive_recovery',
                              label: t('Check channels awaiting recovery only'),
                            },
                          ]}
                          value={field.value}
                          onValueChange={field.onChange}
                        >
                          <FormControl>
                            <SelectTrigger className='w-full'>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              <SelectItem value='scheduled_all'>
                                {t('Actively check all channels')}
                              </SelectItem>
                              <SelectItem value='auto_ban_only'>
                                {t(
                                  'Actively check auto-disable-enabled channels'
                                )}
                              </SelectItem>
                              <SelectItem value='passive_recovery'>
                                {t('Check channels awaiting recovery only')}
                              </SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <FormDescription>
                          {channelTestModeDescription}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='monitor_setting.auto_test_channel_minutes'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Test interval (minutes)')}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={1}
                            step={1}
                            {...safeNumberFieldProps(field)}
                          />
                        </FormControl>
                        <FormDescription>
                          {channelTestMode === 'passive_recovery'
                            ? t(
                                'How frequently the system checks auto-disabled channels for recovery'
                              )
                            : t('Time between scheduled channel checks')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </SettingsControlChildren>
              </SettingsControlGroup>

              <FormField
                control={form.control}
                name='monitor_setting.channel_test_concurrency'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Channel test concurrency')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        max={MAX_CHANNEL_TEST_CONCURRENCY}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Maximum number of channels tested at the same time (1-32)'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_test_model_strategy'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Test model strategy')}</FormLabel>
                    <Select
                      items={[
                        {
                          value: 'fixed',
                          label: t('Fixed test model'),
                        },
                        {
                          value: 'random',
                          label: t('Random model from channel'),
                        },
                      ]}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          <SelectItem value='fixed'>
                            {t('Fixed test model')}
                          </SelectItem>
                          <SelectItem value='random'>
                            {t('Random model from channel')}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {t(
                        'Fixed uses the channel test model or first model; Random rotates across supported text models on each check.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_test_sample_percent'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Channel sample rate (%)')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={MIN_CHANNEL_TEST_SAMPLE_PERCENT}
                        max={MAX_CHANNEL_TEST_SAMPLE_PERCENT}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Percentage of eligible channels randomly sampled per scheduled cycle (1-100). Lower values reduce cost and spread out probes.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_test_exclude_models'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Excluded models for random test')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('Optional — leave empty by default')}
                        value={field.value}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Comma-separated keywords skipped in random mode. Image, video, audio, and realtime models are skipped automatically.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {channelTestMode === 'passive_recovery' ? (
                <FormField
                  control={form.control}
                  name='monitor_setting.channel_test_passive_fallback_minutes'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Idle fallback probe interval (minutes)')}
                      </FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min={MIN_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES}
                          max={MAX_CHANNEL_TEST_PASSIVE_FALLBACK_MINUTES}
                          step={1}
                          {...safeNumberFieldProps(field)}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Probe enabled channels that have had neither successful traffic nor a test within this window (0-1440). Set to 0 to only recheck auto-disabled channels.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : (
                <FormField
                  control={form.control}
                  name='monitor_setting.channel_test_idle_minutes'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Idle cooldown before probing (minutes)')}
                      </FormLabel>
                      <FormControl>
                        <Input
                          type='number'
                          min={MIN_CHANNEL_TEST_IDLE_MINUTES}
                          max={MAX_CHANNEL_TEST_IDLE_MINUTES}
                          step={1}
                          {...safeNumberFieldProps(field)}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Skip active probing while a channel has successful real user traffic within this window (0-1440). Set to 0 to always probe on schedule.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name='AutomaticEnableChannelEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Re-enable on success')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Successful scheduled or bulk checks can restore automatically disabled channels. Manually disabled channels stay disabled.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />
            </SettingsFormGrid>
          </div>

          <Separator />

          <div className='flex min-w-0 flex-col gap-4'>
            <h4 className='text-sm font-medium'>{t('Auto-disable rules')}</h4>
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='AutomaticDisableChannelEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Disable on failure')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Apply disable rules to upstream request errors and scheduled or bulk health checks'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='ChannelDisableThreshold'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Health check timeout threshold (seconds)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={0}
                        step={1}
                        value={field.value}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Scheduled or bulk health checks can disable a channel when this duration is exceeded, if both global and channel auto-disable are enabled.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='AutomaticDisableStatusCodes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Auto-disable status codes')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('e.g. 401, 403, 429, 500-599')}
                        value={field.value}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Accepts comma-separated status codes and inclusive ranges.'
                      )}{' '}
                      {autoDisableParsed.ok &&
                        autoDisableParsed.normalized &&
                        autoDisableParsed.normalized !== field.value.trim() && (
                          <span className='text-muted-foreground'>
                            {t('Normalized:')} {autoDisableParsed.normalized}
                          </span>
                        )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='AutomaticDisableKeywords'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Failure keywords')}</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={6}
                        placeholder={t('one keyword per line')}
                        {...field}
                        onChange={(event) => field.onChange(event.target.value)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'If an upstream error contains any of these keywords (case insensitive), the channel will be disabled automatically.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>
          </div>

          <Separator />

          <div className='flex min-w-0 flex-col gap-4'>
            <h4 className='text-sm font-medium'>
              {t('Channel notifications')}
            </h4>
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='monitor_setting.channel_notify_only_critical'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Critical channel alerts only')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Only alert on auth, quota, balance, or keyword failures, or when disabling a channel leaves a group and model with no other enabled channel.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_notify_on_enable'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>
                        {t('Notify on channel auto-recovery')}
                      </FormLabel>
                      <FormDescription>
                        {t(
                          'Send a notification when a channel without backup recovers and is re-enabled. Channels with active backups are summarized once daily at 14:00.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_notify_cooldown_minutes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Channel notification cooldown (minutes)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={MIN_CHANNEL_NOTIFY_COOLDOWN_MINUTES}
                        max={MAX_CHANNEL_NOTIFY_COOLDOWN_MINUTES}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Minimum interval between alerts for the same channel without backup (0-1440, default 1440 = 24h). Channels with active backups are summarized once daily at 14:00. Set to 0 to send once until recovery.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.channel_notify_grace_minutes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Transient outage grace window (minutes)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={MIN_CHANNEL_NOTIFY_GRACE_MINUTES}
                        max={MAX_CHANNEL_NOTIFY_GRACE_MINUTES}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Wait before emailing when a channel is auto-disabled (0-240). Channels that recover within this window stay silent; remaining outages are batched into periodic digest emails. Set to 0 for immediate alerts.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>
          </div>

          <Separator />

          <div className='flex min-w-0 flex-col gap-4'>
            <h4 className='text-sm font-medium'>
              {t('Automated model inspection')}
            </h4>
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_enabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Enable availability checks')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Run a short response check for enabled model routes. This checks availability only; quality analysis runs separately.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_interval_minutes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Availability interval (minutes)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={60}
                        max={10080}
                        step={60}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Run availability checks no more often than this interval (60-10080 minutes).'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_quality_enabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>
                        {t('Enable sampled quality reports')}
                      </FormLabel>
                      <FormDescription>
                        {t(
                          'Run deeper upstream checks on a sample once every 3 days at 14:00.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_quality_sample_percent'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Quality sample rate (%)')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        max={100}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Sample this percentage of enabled model routes for each quality report.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SettingsFormGrid>

            <h4 className='pt-2 text-sm font-medium'>
              {t('Model inspection email alerts')}
            </h4>
            <SettingsFormGrid>
              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_alert_mail_enabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>
                        {t('Email persistent availability failures')}
                      </FormLabel>
                      <FormDescription>
                        {t(
                          'Only email after the configured number of consecutive failed checks.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_alert_failure_threshold'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Unavailable model email threshold')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        max={100}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Send an email only when at least this many models are unavailable in every enabled group.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_alert_consecutive_failures'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Consecutive failed checks before email')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        max={20}
                        step={1}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Filter brief outages before sending an availability email.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_probe_alert_failure_cooldown_minutes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Availability email cooldown (minutes)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={0}
                        max={10080}
                        step={60}
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Minimum time between reminders for the same unavailable model. Set to 0 to send only once until recovery.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='monitor_setting.llm_quality_report_email_enabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>
                        {t('Email sampled quality reports')}
                      </FormLabel>
                      <FormDescription>
                        {t(
                          'Send one email every 3 days at 14:00 when sampled quality checks are enabled.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />
            </SettingsFormGrid>

            <FormField
              control={form.control}
              name='monitor_setting.llm_quality_suites'
              render={({ field }) => {
                const selectedSuites = parseQualitySuites(field.value)
                const selectedSuiteSet = new Set(selectedSuites)
                const suiteLabels: Record<QualitySuite, string> = {
                  short: t('Short-prompt quality and pool variation'),
                  long: t('Long-context and cache behavior'),
                  agent: t('Agent, tool, and protocol checks'),
                  group_routing: t('Group routing and session stability'),
                  config_health: t('Configuration and traffic analysis'),
                }
                const toggleSuite = (suite: QualitySuite) => {
                  const next = selectedSuiteSet.has(suite)
                    ? selectedSuites.filter((item) => item !== suite)
                    : [...selectedSuites, suite]
                  field.onChange(
                    QUALITY_SUITES.filter((item) => next.includes(item)).join(
                      ','
                    )
                  )
                }

                return (
                  <FormItem>
                    <FormLabel>{t('Quality test suites')}</FormLabel>
                    <FormDescription>
                      {t(
                        'Choose which deeper checks run in the 3-day sampled quality report.'
                      )}
                    </FormDescription>
                    <div className='flex flex-wrap gap-2 pt-1'>
                      {QUALITY_SUITES.map((suite) => {
                        const isSelected = selectedSuiteSet.has(suite)
                        return (
                          <button
                            key={suite}
                            type='button'
                            aria-pressed={isSelected}
                            onClick={() => toggleSuite(suite)}
                            className={cn(
                              'inline-flex items-center rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                              isSelected
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border bg-background text-foreground hover:bg-muted/60'
                            )}
                          >
                            {isSelected && <Check className='me-1 size-3.5' />}
                            {suiteLabels[suite]}
                          </button>
                        )
                      })}
                    </div>
                    <FormMessage />
                  </FormItem>
                )
              }}
            />

            <FormField
              control={form.control}
              name='monitor_setting.prompt_injection_exclude_groups'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Groups excluded from prompt injection alerts')}
                  </FormLabel>
                  <FormDescription>
                    {t(
                      'Selected groups skip upstream prompt-injection alerts (useful for low-ratio groups where upstream prompt injection is expected). Availability probing and stream-drop alerts are unaffected.'
                    )}
                  </FormDescription>
                  {candidateGroups.length > 0 && (
                    <div className='space-y-2.5 pt-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        {lowRatioGroupNames.length > 0 && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={selectLowRatioGroups}
                          >
                            {t('Select low-ratio groups (< 1x)')}
                          </Button>
                        )}
                        {selectedExcludedGroups.length > 0 && (
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            onClick={() => setExcludedGroups([])}
                          >
                            {t('Clear selection')}
                          </Button>
                        )}
                        {selectedExcludedGroups.length > 0 && (
                          <span className='text-muted-foreground text-xs'>
                            {t('{{count}} excluded', {
                              count: selectedExcludedGroups.length,
                            })}
                          </span>
                        )}
                      </div>
                      <div className='flex flex-wrap gap-2'>
                        {candidateGroups.map((group) => {
                          const isSelected = selectedExcludedGroupSet.has(
                            group.name
                          )
                          const ratioTag = formatGroupRatioTag(group.ratio)
                          const isLowRatio =
                            group.ratio !== null && group.ratio < 1
                          return (
                            <button
                              key={group.name}
                              type='button'
                              aria-pressed={isSelected}
                              onClick={() => toggleExcludedGroup(group.name)}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                                isSelected
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border bg-background text-foreground hover:bg-muted/60'
                              )}
                            >
                              {isSelected && (
                                <Check className='size-3.5 shrink-0' />
                              )}
                              <span>{group.name}</span>
                              {ratioTag && (
                                <span
                                  className={cn(
                                    'rounded px-1 py-0.5 text-[11px] leading-none',
                                    isLowRatio
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                      : 'bg-muted text-muted-foreground'
                                  )}
                                >
                                  {ratioTag}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                  <FormControl>
                    <Input
                      placeholder={t(
                        'Comma-separated group names or wildcards, e.g. GPT Plus, *Kiro*'
                      )}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
