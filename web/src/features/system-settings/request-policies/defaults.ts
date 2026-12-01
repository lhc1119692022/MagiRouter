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
import type { ChannelAffinitySettings } from '../general/channel-affinity/types'

export type RetrySettings = {
  RetryTimes: number
  AutomaticRetryStatusCodes: string
}
export type HealthSettings = {
  ChannelDisableThreshold: string
  AutomaticDisableChannelEnabled: boolean
  AutomaticEnableChannelEnabled: boolean
  AutomaticDisableKeywords: string
  AutomaticDisableStatusCodes: string
  'monitor_setting.auto_test_channel_enabled': boolean
  'monitor_setting.auto_test_channel_minutes': number
  'monitor_setting.channel_test_concurrency': number
  'monitor_setting.channel_test_mode':
    | 'scheduled_all'
    | 'auto_ban_only'
    | 'passive_recovery'
  'monitor_setting.channel_test_model_strategy': 'fixed' | 'random'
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
  'monitor_setting.llm_quality_frequency': 'every_3_days'
  'monitor_setting.llm_quality_sample_percent': number
  'monitor_setting.llm_probe_alert_mail_enabled': boolean
  'monitor_setting.llm_probe_alert_failure_threshold': number
  'monitor_setting.llm_probe_alert_consecutive_failures': number
  'monitor_setting.llm_probe_alert_failure_cooldown_minutes': number
  'monitor_setting.llm_quality_report_email_enabled': boolean
  'monitor_setting.llm_quality_suites': string
}
export type RequestPolicySettings = RetrySettings &
  HealthSettings &
  Pick<ChannelAffinitySettings, keyof ChannelAffinitySettings>

export const defaultRequestPolicySettings: RequestPolicySettings = {
  RetryTimes: 0,
  AutomaticRetryStatusCodes:
    '100-199,300-399,401-407,409-499,500-503,505-523,525-599',
  ChannelDisableThreshold: '',
  AutomaticDisableChannelEnabled: false,
  AutomaticEnableChannelEnabled: false,
  AutomaticDisableKeywords: '',
  AutomaticDisableStatusCodes: '401',
  'monitor_setting.auto_test_channel_enabled': false,
  'monitor_setting.auto_test_channel_minutes': 10,
  'monitor_setting.channel_test_concurrency': 1,
  'monitor_setting.channel_test_mode': 'scheduled_all',
  'monitor_setting.channel_test_model_strategy': 'fixed',
  'monitor_setting.channel_test_sample_percent': 100,
  'monitor_setting.channel_test_exclude_models': '',
  'monitor_setting.channel_test_idle_minutes': 15,
  'monitor_setting.channel_test_passive_fallback_minutes': 120,
  'monitor_setting.channel_notify_only_critical': true,
  'monitor_setting.channel_notify_on_enable': false,
  'monitor_setting.channel_notify_cooldown_minutes': 1440,
  'monitor_setting.channel_notify_grace_minutes': 20,
  'monitor_setting.prompt_injection_exclude_groups': '',
  'monitor_setting.llm_probe_enabled': true,
  'monitor_setting.llm_probe_interval_minutes': 60,
  'monitor_setting.llm_quality_enabled': false,
  'monitor_setting.llm_quality_frequency': 'every_3_days',
  'monitor_setting.llm_quality_sample_percent': 10,
  'monitor_setting.llm_probe_alert_mail_enabled': true,
  'monitor_setting.llm_probe_alert_failure_threshold': 1,
  'monitor_setting.llm_probe_alert_consecutive_failures': 2,
  'monitor_setting.llm_probe_alert_failure_cooldown_minutes': 240,
  'monitor_setting.llm_quality_report_email_enabled': false,
  'monitor_setting.llm_quality_suites':
    'short,long,agent,group_routing,config_health',
  'channel_affinity_setting.enabled': false,
  'channel_affinity_setting.session_mode': '',
  'channel_affinity_setting.switch_on_success': true,
  'channel_affinity_setting.keep_on_channel_disabled': false,
  'channel_affinity_setting.max_entries': 100000,
  'channel_affinity_setting.default_ttl_seconds': 3600,
  'channel_affinity_setting.rules': '[]',
}
