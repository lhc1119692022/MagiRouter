import type { PricingModel } from '@/features/pricing/types'
import { getConfiguredTaskCapabilities } from '@/lib/model-task-capabilities'
import {
  getConfiguredVideoConstraints,
  type VideoConstraintMode,
  type VideoConstraintRatio,
  type VideoModelConstraints,
} from '@/lib/video-model-constraints'

export type VideoModelFamily =
  | 'seedance-2.0'
  | 'seedance-2.0-fast'
  | 'seedance-2.0-mini'
  | 'seedance-2.5'
  | 'seedance-2.5-flash'
  | 'wan-3.0'
  | 'wan-3.0-prime'
  | 'magi-2'
  | 'muse'
  | 'generic'

export type VideoModelProtocol =
  | 'doubao'
  | 'wan3'
  | 'magi2'
  | 'muse'
  | 'generic'

export type VideoTaskMode = VideoConstraintMode

export type VideoResolutionOption =
  | '480p'
  | '720p'
  | '1080p'
  | '4k'
  | '480P'
  | '720P'
  | '1080P'

export type VideoAspectRatioOption = VideoConstraintRatio

export type VideoMediaRole =
  | 'first_frame'
  | 'last_frame'
  | 'reference_image'
  | 'reference_video'
  | 'reference_audio'

export interface VideoMediaItem {
  id: string
  role: VideoMediaRole
  url: string
  name?: string
}

export type WanShotType = 'single' | 'multi'

export interface VideoStudioParams {
  videoTask: VideoTaskMode
  resolution: VideoResolutionOption
  aspectRatio: VideoAspectRatioOption
  duration: number
  smartDuration: boolean
  nativeAudio: boolean
  cameraFixed: boolean
  watermark: boolean
  seed: string
  promptExtend: boolean
  shotType: WanShotType
  negativePrompt: string
}

export interface VideoMediaCaps {
  firstFrame: number
  lastFrame: number
  refImages: number
  refVideos: number
  refAudios: number
}

export interface VideoModelProfile {
  family: VideoModelFamily
  displayName: string
  protocol: VideoModelProtocol
  modes: VideoTaskMode[]
  defaultMode: VideoTaskMode
  resolutions: VideoResolutionOption[]
  defaultResolution: VideoResolutionOption
  ratios: VideoAspectRatioOption[]
  defaultRatio: VideoAspectRatioOption
  minDuration: number
  maxDuration: number
  defaultDuration: number
  supportsSmartDuration: boolean
  supportsAudio: boolean
  defaultAudio: boolean
  supportsCameraFixed: boolean
  defaultCameraFixed: boolean
  supportsWatermark: boolean
  defaultWatermark: boolean
  supportsSeed: boolean
  supportsPromptExtend: boolean
  defaultPromptExtend: boolean
  supportsShotType: boolean
  supportsNegativePrompt: boolean
  promptOptionalWithMedia: boolean
  mediaCaps: VideoMediaCaps
  mediaNote?: string
  isRestricted: boolean
  restrictionBadges: string[]
}

export interface VideoPresetSeed {
  videoTask?: VideoTaskMode
  resolution?: VideoResolutionOption
  aspectRatio?: VideoAspectRatioOption
  duration?: number
  nativeAudio?: boolean
  cameraFixed?: boolean
}

export interface VideoParamValidation {
  valid: boolean
  reason?: string
}

export type VideoAsyncTaskPhase = 'queued' | 'running' | 'completed' | 'failed'

export interface ParsedVideoTaskStatus {
  taskId: string
  rawStatus: string
  state: VideoAsyncTaskPhase
  progress?: number
  resultUrl?: string
  errorMessage?: string
}

export interface VideoAsyncTaskState {
  taskId: string
  rawStatus: string
  state: VideoAsyncTaskPhase
  progress?: number
  resultUrl?: string
  errorMessage?: string
  endpointPath: string
  pollCount: number
  lastUpdatedAt: number
}

export interface VideoDownloadResolution {
  url: string
  requiresAuth: boolean
}

export interface VideoPollingGuideSnippets {
  submitCurl: string
  pollCurl: string
  downloadCurl: string
  bashScript: string
  powershellScript: string
}

type BaseVideoProfile = Omit<
  VideoModelProfile,
  'isRestricted' | 'restrictionBadges'
>

const DOUBAO_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  'adaptive',
]

const WAN3_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  'adaptive',
]

const FIVE_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
]

const GENERIC_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
]

function createSeedanceBase(
  family: VideoModelFamily,
  displayName: string,
  resolutions: VideoResolutionOption[],
  maxDuration: number
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'doubao',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: '720p',
    ratios: [...DOUBAO_RATIOS],
    defaultRatio: '16:9',
    minDuration: 4,
    maxDuration,
    defaultDuration: 5,
    supportsSmartDuration: true,
    supportsAudio: true,
    defaultAudio: true,
    supportsCameraFixed: true,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 9,
      refVideos: 3,
      refAudios: 3,
    },
    mediaNote:
      '图生视频支持首帧/尾帧；多参考支持最多 9 张参考图、3 个参考视频和 3 段参考音频。',
  }
}

function createWan3Base(
  family: 'wan-3.0' | 'wan-3.0-prime',
  displayName: string
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'wan3',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions: ['480P', '720P', '1080P'],
    defaultResolution: '1080P',
    ratios: [...WAN3_RATIOS],
    defaultRatio: '16:9',
    minDuration: 2,
    maxDuration: 30,
    defaultDuration: 5,
    supportsSmartDuration: true,
    supportsAudio: true,
    defaultAudio: true,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    supportsPromptExtend: true,
    defaultPromptExtend: true,
    supportsShotType: true,
    supportsNegativePrompt: true,
    promptOptionalWithMedia: true,
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 10,
      refVideos: 5,
      refAudios: 5,
    },
    mediaNote:
      '图生视频支持首帧（必填）与可选尾帧；多参考支持最多 10 图 / 5 视频 / 5 音频，提供素材时提示词可留空。',
  }
}

const MAGI2_BASE: BaseVideoProfile = {
  family: 'magi-2',
  displayName: 'MAGI-2',
  protocol: 'magi2',
  modes: ['t2v', 'i2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  ratios: [...FIVE_RATIOS],
  defaultRatio: '16:9',
  minDuration: 4,
  maxDuration: 15,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: true,
  defaultAudio: true,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: true,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 0,
    refImages: 4,
    refVideos: 0,
    refAudios: 0,
  },
  mediaNote: '图生视频支持 1 张首帧图；多参考生成支持最多 4 张参考图。',
}

const MUSE_BASE: BaseVideoProfile = {
  family: 'muse',
  displayName: 'Muse Video',
  protocol: 'muse',
  modes: ['t2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['720p'],
  defaultResolution: '720p',
  ratios: [...FIVE_RATIOS],
  defaultRatio: '16:9',
  minDuration: 1,
  maxDuration: 60,
  defaultDuration: 1,
  supportsSmartDuration: false,
  supportsAudio: false,
  defaultAudio: false,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: false,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  mediaCaps: {
    firstFrame: 0,
    lastFrame: 0,
    refImages: 10,
    refVideos: 0,
    refAudios: 0,
  },
  mediaNote:
    '固定输出 720p；参考素材须为公网 HTTPS URL，最多 10 张参考图，不支持参考视频与音频。',
}

const GENERIC_BASE: BaseVideoProfile = {
  family: 'generic',
  displayName: '通用视频模型',
  protocol: 'generic',
  modes: ['t2v', 'i2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  ratios: [...GENERIC_RATIOS],
  defaultRatio: '16:9',
  minDuration: 4,
  maxDuration: 15,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: true,
  defaultAudio: true,
  supportsCameraFixed: true,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: false,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 1,
    refImages: 9,
    refVideos: 0,
    refAudios: 0,
  },
}

function normalizeModelIdentifier(rawName?: string): string {
  if (!rawName) return ''
  const trimmed = rawName.trim().toLowerCase()
  const slashIndex = trimmed.lastIndexOf('/')
  const bare = slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed
  return bare.replaceAll(/[\s_]+/g, '-').replaceAll(/-+/g, '-')
}

function matchBaseProfile(rawName?: string): BaseVideoProfile {
  const normalized = normalizeModelIdentifier(rawName)
  if (!normalized) return cloneBaseProfile(GENERIC_BASE)

  if (/seedance[-.]?2[-.]?5[-.]?flash/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.5-flash',
      'Seedance 2.5 Flash',
      ['480p', '720p', '1080p'],
      30
    )
  }
  if (/seedance[-.]?2[-.]?5(?:\b|-|$)/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.5',
      'Seedance 2.5',
      ['480p', '720p', '1080p'],
      30
    )
  }
  if (/seedance[-.]?2[-.]?0[-.]?fast/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0-fast',
      'Seedance 2.0 Fast',
      ['480p', '720p'],
      15
    )
  }
  if (/seedance[-.]?2[-.]?0[-.]?mini/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0-mini',
      'Seedance 2.0 Mini',
      ['480p', '720p'],
      15
    )
  }
  if (/seedance[-.]?2[-.]?0(?:\b|-|$)/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0',
      'Seedance 2.0',
      ['480p', '720p', '1080p', '4k'],
      15
    )
  }
  if (/wan[-.]?3(?:\.0|-0)?(?:[-.]?video)?[-.]?prime/.test(normalized)) {
    return createWan3Base('wan-3.0-prime', 'Wan 3.0 Prime')
  }
  if (/wan[-.]?3(?:\.0|-0)(?:[-.]?video)?(?:\b|-|$)/.test(normalized)) {
    return createWan3Base('wan-3.0', 'Wan 3.0')
  }
  if (/magi[-.]?2(?:\b|-|$)/.test(normalized)) {
    return cloneBaseProfile(MAGI2_BASE)
  }
  if (/^muse(?:$|-video|-v\d|-\d)/.test(normalized)) {
    return cloneBaseProfile(MUSE_BASE)
  }

  return cloneBaseProfile(GENERIC_BASE)
}

function cloneBaseProfile(base: BaseVideoProfile): BaseVideoProfile {
  return {
    ...base,
    modes: [...base.modes],
    resolutions: [...base.resolutions],
    ratios: [...base.ratios],
    mediaCaps: { ...base.mediaCaps },
  }
}

function formatResolutionForProtocol(
  resolution: string,
  protocol: VideoModelProtocol
): VideoResolutionOption | undefined {
  const lower = resolution.trim().toLowerCase()
  if (lower === '4k') return '4k'
  if (lower === '480p') return protocol === 'wan3' ? '480P' : '480p'
  if (lower === '720p') return protocol === 'wan3' ? '720P' : '720p'
  if (lower === '1080p') return protocol === 'wan3' ? '1080P' : '1080p'
  return undefined
}

function intersectResolutions(
  current: VideoResolutionOption[],
  allowed: string[],
  protocol: VideoModelProtocol
): VideoResolutionOption[] {
  const allowedLower = new Set(allowed.map((item) => item.trim().toLowerCase()))
  const matched = current.filter((item) => allowedLower.has(item.toLowerCase()))
  if (matched.length > 0) return matched
  const mapped: VideoResolutionOption[] = []
  for (const item of allowed) {
    const formatted = formatResolutionForProtocol(item, protocol)
    if (formatted && !mapped.includes(formatted)) mapped.push(formatted)
  }
  return mapped.length > 0 ? mapped : current
}

function getModeShortLabel(mode: VideoTaskMode): string {
  if (mode === 't2v') return '文生视频'
  if (mode === 'i2v') return '图生视频'
  return '多参考生成'
}

function buildRestrictionBadges(
  base: BaseVideoProfile,
  narrowed: BaseVideoProfile
): string[] {
  const badges: string[] = []

  const modesChanged =
    narrowed.modes.length < base.modes.length ||
    narrowed.modes.some((mode) => !base.modes.includes(mode))
  if (modesChanged) {
    badges.push(
      `仅${narrowed.modes.map((mode) => getModeShortLabel(mode)).join('/')}`
    )
  }

  const resChanged =
    narrowed.resolutions.length < base.resolutions.length ||
    narrowed.resolutions.some(
      (res) =>
        !base.resolutions.some(
          (baseRes) => baseRes.toLowerCase() === res.toLowerCase()
        )
    )
  if (resChanged) {
    badges.push(`仅支持 ${narrowed.resolutions.join('/')}`)
  }

  const ratiosChanged =
    narrowed.ratios.length !== base.ratios.length ||
    narrowed.ratios.some((ratio) => !base.ratios.includes(ratio))
  if (ratiosChanged) {
    badges.push(
      narrowed.ratios.length <= 3
        ? `画幅 ${narrowed.ratios.join('/')}`
        : `画幅限 ${narrowed.ratios.length} 档`
    )
  }

  if (
    narrowed.minDuration !== base.minDuration ||
    narrowed.maxDuration !== base.maxDuration
  ) {
    badges.push(
      narrowed.minDuration === narrowed.maxDuration
        ? `时长固定 ${narrowed.minDuration}s`
        : `时长 ${narrowed.minDuration}-${narrowed.maxDuration}s`
    )
  }

  if (base.supportsSmartDuration && !narrowed.supportsSmartDuration) {
    badges.push('不支持智能时长')
  }

  if (base.supportsAudio && !narrowed.supportsAudio) {
    badges.push('不支持音频生成')
  }

  if (base.supportsCameraFixed && !narrowed.supportsCameraFixed) {
    badges.push('不支持固定镜头')
  }

  if (narrowed.mediaCaps.refImages !== base.mediaCaps.refImages) {
    badges.push(
      narrowed.mediaCaps.refImages === 0
        ? '不支持参考图'
        : `参考图≤${narrowed.mediaCaps.refImages}`
    )
  }

  if (narrowed.mediaCaps.refVideos !== base.mediaCaps.refVideos) {
    badges.push(
      narrowed.mediaCaps.refVideos === 0
        ? '不支持参考视频'
        : `参考视频≤${narrowed.mediaCaps.refVideos}`
    )
  }

  if (narrowed.mediaCaps.refAudios !== base.mediaCaps.refAudios) {
    badges.push(
      narrowed.mediaCaps.refAudios === 0
        ? '不支持参考音频'
        : `参考音频≤${narrowed.mediaCaps.refAudios}`
    )
  }

  return badges
}

function hasAnyRefCapability(caps: VideoMediaCaps): boolean {
  return caps.refImages > 0 || caps.refVideos > 0 || caps.refAudios > 0
}

function applyConstraintsToProfile(
  profile: BaseVideoProfile,
  constraints: VideoModelConstraints
): void {
  if (constraints.modes?.length) {
    profile.modes = [...constraints.modes]
    if (
      constraints.modes.includes('i2v') &&
      profile.mediaCaps.firstFrame === 0
    ) {
      profile.mediaCaps.firstFrame = 1
    }
  }
  if (constraints.resolutions?.length) {
    const mapped: VideoResolutionOption[] = []
    for (const item of constraints.resolutions) {
      const formatted = formatResolutionForProtocol(item, profile.protocol)
      if (formatted && !mapped.includes(formatted)) {
        mapped.push(formatted)
      }
    }
    if (mapped.length > 0) {
      profile.resolutions = mapped
    }
  }
  if (constraints.ratios?.length) {
    profile.ratios = [...constraints.ratios]
  }
  if (constraints.minDuration !== undefined) {
    profile.minDuration = constraints.minDuration
  }
  if (constraints.maxDuration !== undefined) {
    profile.maxDuration = constraints.maxDuration
  }
  if (profile.minDuration > profile.maxDuration) {
    if (
      constraints.minDuration !== undefined &&
      constraints.maxDuration === undefined
    ) {
      profile.maxDuration = profile.minDuration
    } else {
      profile.minDuration = profile.maxDuration
    }
  }
  if (constraints.maxRefImages !== undefined) {
    profile.mediaCaps.refImages = constraints.maxRefImages
  }
  if (constraints.maxRefVideos !== undefined) {
    profile.mediaCaps.refVideos = constraints.maxRefVideos
  }
  if (constraints.maxRefAudios !== undefined) {
    profile.mediaCaps.refAudios = constraints.maxRefAudios
  }
  if (constraints.disableAudio) {
    profile.supportsAudio = false
    profile.defaultAudio = false
  }
  if (constraints.disableCameraFixed) {
    profile.supportsCameraFixed = false
    profile.defaultCameraFixed = false
  }
  if (constraints.disableSmartDuration) {
    profile.supportsSmartDuration = false
  }
}

export function resolveVideoModelProfile(
  model?: PricingModel | string
): VideoModelProfile {
  const modelName = typeof model === 'string' ? model : model?.model_name
  const pricingModel = typeof model === 'string' ? undefined : model
  const base = matchBaseProfile(modelName)
  const narrowed = cloneBaseProfile(base)

  const configuredConstraints = getConfiguredVideoConstraints(
    pricingModel?.tags
  )
  if (configuredConstraints) {
    applyConstraintsToProfile(narrowed, configuredConstraints)
  }

  const schema = pricingModel?.billing_usage_schema
  if (schema) {
    if (schema.resolution?.enum?.length) {
      narrowed.resolutions = intersectResolutions(
        narrowed.resolutions,
        schema.resolution.enum,
        narrowed.protocol
      )
    }
    const audioEnum = schema.generate_audio?.enum ?? schema.audio?.enum
    if (
      audioEnum &&
      audioEnum.length === 1 &&
      audioEnum[0].toLowerCase() === 'false'
    ) {
      narrowed.supportsAudio = false
      narrowed.defaultAudio = false
    }
    if (
      schema.video_input?.enum &&
      schema.video_input.enum.length === 1 &&
      schema.video_input.enum[0].toLowerCase() === 'false'
    ) {
      narrowed.mediaCaps.refVideos = 0
    }
  }

  const inputModalities = pricingModel?.input_modalities
  if (inputModalities && inputModalities.length > 0) {
    const modalitySet = new Set(inputModalities)
    if (
      !modalitySet.has('video') &&
      configuredConstraints?.maxRefVideos === undefined
    ) {
      narrowed.mediaCaps.refVideos = 0
    }
    if (
      !modalitySet.has('audio') &&
      configuredConstraints?.maxRefAudios === undefined
    ) {
      narrowed.mediaCaps.refAudios = 0
    }
    if (
      !modalitySet.has('image') &&
      configuredConstraints?.maxRefImages === undefined &&
      !configuredConstraints?.modes?.includes('i2v')
    ) {
      narrowed.mediaCaps.firstFrame = 0
      narrowed.mediaCaps.lastFrame = 0
      narrowed.mediaCaps.refImages = 0
      narrowed.modes = narrowed.modes.filter((mode) => mode !== 'i2v')
    }
    if (
      !configuredConstraints?.modes?.length &&
      modalitySet.has('text') &&
      !modalitySet.has('image') &&
      !modalitySet.has('video') &&
      !modalitySet.has('audio')
    ) {
      narrowed.modes = ['t2v']
    }
  }

  const configuredTasks = getConfiguredTaskCapabilities(pricingModel?.tags)
  if (configuredTasks) {
    const hasT2v = configuredTasks.includes('text-to-video')
    const hasI2v = configuredTasks.includes('image-to-video')
    if (hasT2v && !hasI2v) {
      narrowed.modes = narrowed.modes.filter((mode) => mode === 't2v')
    } else if (!hasT2v && hasI2v) {
      narrowed.modes = narrowed.modes.filter((mode) => mode !== 't2v')
    }
  } else if (pricingModel?.supported_endpoint_types?.length) {
    const endpoints = new Set(
      pricingModel.supported_endpoint_types.map((item) =>
        item.trim().toLowerCase()
      )
    )
    const hasUnified =
      endpoints.has('openai-video') ||
      endpoints.has('/v1/videos') ||
      endpoints.has('/v1/video/generations')
    if (!hasUnified) {
      const hasT2vOnly =
        endpoints.has('text-to-video') && !endpoints.has('image-to-video')
      const hasI2vOnly =
        endpoints.has('image-to-video') && !endpoints.has('text-to-video')
      if (hasT2vOnly) {
        narrowed.modes = narrowed.modes.filter((mode) => mode === 't2v')
      } else if (hasI2vOnly) {
        narrowed.modes = narrowed.modes.filter((mode) => mode !== 't2v')
      }
    }
  }

  if (!hasAnyRefCapability(narrowed.mediaCaps)) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'ref2v')
  }
  if (narrowed.mediaCaps.firstFrame === 0) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'i2v')
  }
  if (narrowed.modes.length === 0) {
    narrowed.modes = [base.defaultMode]
  }

  if (!narrowed.modes.includes(narrowed.defaultMode)) {
    narrowed.defaultMode = narrowed.modes[0]
  }
  if (!narrowed.resolutions.includes(narrowed.defaultResolution)) {
    narrowed.defaultResolution = narrowed.resolutions[0]
  }
  if (!narrowed.ratios.includes(narrowed.defaultRatio)) {
    narrowed.defaultRatio = narrowed.ratios[0]
  }
  narrowed.defaultDuration = Math.min(
    narrowed.maxDuration,
    Math.max(narrowed.minDuration, narrowed.defaultDuration)
  )
  if (
    narrowed.mediaCaps.firstFrame !== base.mediaCaps.firstFrame ||
    narrowed.mediaCaps.lastFrame !== base.mediaCaps.lastFrame ||
    narrowed.mediaCaps.refImages !== base.mediaCaps.refImages ||
    narrowed.mediaCaps.refVideos !== base.mediaCaps.refVideos ||
    narrowed.mediaCaps.refAudios !== base.mediaCaps.refAudios
  ) {
    narrowed.mediaNote = undefined
  }

  const restrictionBadges = buildRestrictionBadges(base, narrowed)
  return {
    ...narrowed,
    isRestricted: restrictionBadges.length > 0,
    restrictionBadges,
  }
}

export function resolveVideoEndpointPath(
  model?: PricingModel | string
): string {
  const pricingModel = typeof model === 'string' ? undefined : model
  const endpoints = new Set(
    (pricingModel?.supported_endpoint_types ?? []).map((item) =>
      item.trim().toLowerCase()
    )
  )
  if (endpoints.has('openai-video') || endpoints.has('/v1/videos')) {
    return '/v1/videos'
  }
  if (endpoints.has('/v1/video/generations')) {
    return '/v1/video/generations'
  }
  return '/v1/videos'
}

export function createDefaultVideoParams(
  profile: VideoModelProfile,
  preset?: VideoPresetSeed
): VideoStudioParams {
  const matchedMode =
    preset?.videoTask && profile.modes.includes(preset.videoTask)
      ? preset.videoTask
      : profile.defaultMode

  const matchedResolution = preset?.resolution
    ? (profile.resolutions.find(
        (res) => res.toLowerCase() === preset.resolution?.toLowerCase()
      ) ?? profile.defaultResolution)
    : profile.defaultResolution

  const matchedRatio =
    preset?.aspectRatio && profile.ratios.includes(preset.aspectRatio)
      ? preset.aspectRatio
      : profile.defaultRatio

  const wantsSmartDuration =
    preset?.duration === -1 && profile.supportsSmartDuration
  const clampedDuration =
    typeof preset?.duration === 'number' && preset.duration > 0
      ? Math.min(
          profile.maxDuration,
          Math.max(profile.minDuration, Math.round(preset.duration))
        )
      : profile.defaultDuration

  return {
    videoTask: matchedMode,
    resolution: matchedResolution,
    aspectRatio: matchedRatio,
    duration: clampedDuration,
    smartDuration: wantsSmartDuration,
    nativeAudio: profile.supportsAudio
      ? (preset?.nativeAudio ?? profile.defaultAudio)
      : false,
    cameraFixed: profile.supportsCameraFixed
      ? (preset?.cameraFixed ?? profile.defaultCameraFixed)
      : false,
    watermark: profile.supportsWatermark ? profile.defaultWatermark : false,
    seed: '',
    promptExtend: profile.supportsPromptExtend
      ? profile.defaultPromptExtend
      : false,
    shotType: 'single',
    negativePrompt: '',
  }
}

export function reconcileVideoParams(
  prev: VideoStudioParams,
  profile: VideoModelProfile
): VideoStudioParams {
  const resolution =
    profile.resolutions.find(
      (res) => res.toLowerCase() === prev.resolution.toLowerCase()
    ) ?? profile.defaultResolution
  const videoTask = profile.modes.includes(prev.videoTask)
    ? prev.videoTask
    : profile.defaultMode
  const aspectRatio = profile.ratios.includes(prev.aspectRatio)
    ? prev.aspectRatio
    : profile.defaultRatio
  const duration = Math.min(
    profile.maxDuration,
    Math.max(profile.minDuration, prev.duration)
  )
  return {
    ...prev,
    videoTask,
    resolution,
    aspectRatio,
    duration,
    smartDuration: profile.supportsSmartDuration ? prev.smartDuration : false,
    nativeAudio: profile.supportsAudio ? prev.nativeAudio : false,
    cameraFixed: profile.supportsCameraFixed ? prev.cameraFixed : false,
    watermark: profile.supportsWatermark ? prev.watermark : false,
    seed: profile.supportsSeed ? prev.seed : '',
    promptExtend: profile.supportsPromptExtend ? prev.promptExtend : false,
    negativePrompt: profile.supportsNegativePrompt ? prev.negativePrompt : '',
  }
}

function parseOptionalSeed(raw: string): number | undefined {
  const cleaned = raw.trim()
  if (!cleaned) return undefined
  if (!/^-?\d+$/.test(cleaned)) return undefined
  const parsed = Number.parseInt(cleaned, 10)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

export function getActiveVideoMedia(
  media: VideoMediaItem[],
  mode: VideoTaskMode,
  caps: VideoMediaCaps
): VideoMediaItem[] {
  if (mode === 't2v') return []
  if (mode === 'i2v') {
    const first = media
      .filter((item) => item.role === 'first_frame')
      .slice(0, caps.firstFrame)
    const last =
      first.length > 0
        ? media
            .filter((item) => item.role === 'last_frame')
            .slice(0, caps.lastFrame)
        : []
    return [...first, ...last]
  }
  const images = media
    .filter((item) => item.role === 'reference_image')
    .slice(0, caps.refImages)
  const videos = media
    .filter((item) => item.role === 'reference_video')
    .slice(0, caps.refVideos)
  const audios = media
    .filter((item) => item.role === 'reference_audio')
    .slice(0, caps.refAudios)
  return [...images, ...videos, ...audios]
}

export function buildVideoRequestPayload(input: {
  model: string
  prompt: string
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
}): Record<string, unknown> {
  const { model, prompt, profile, params, media } = input
  const cleanedPrompt = prompt.trim()
  const activeMedia = getActiveVideoMedia(
    media,
    params.videoTask,
    profile.mediaCaps
  )
  const effectiveDuration =
    profile.supportsSmartDuration && params.smartDuration ? -1 : params.duration
  const parsedSeed = profile.supportsSeed
    ? parseOptionalSeed(params.seed)
    : undefined

  if (profile.protocol === 'muse') {
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    return {
      model,
      prompt: cleanedPrompt,
      duration: params.duration,
      resolution: profile.resolutions[0] ?? '720p',
      size: params.aspectRatio,
      ...(refImages.length > 0 ? { reference_images: refImages } : {}),
    }
  }

  if (profile.protocol === 'doubao') {
    const contentItems = activeMedia.map((item) => {
      if (item.role === 'reference_video') {
        return {
          type: 'video_url',
          video_url: { url: item.url },
          role: 'reference_video',
        }
      }
      if (item.role === 'reference_audio') {
        return {
          type: 'audio_url',
          audio_url: { url: item.url },
          role: 'reference_audio',
        }
      }
      return {
        type: 'image_url',
        image_url: { url: item.url },
        role: item.role,
      }
    })
    const metadata: Record<string, unknown> = {
      resolution: params.resolution,
      ratio: params.aspectRatio,
    }
    if (profile.supportsAudio) {
      metadata.generate_audio = params.nativeAudio
    }
    if (profile.supportsCameraFixed) {
      metadata.camera_fixed = params.cameraFixed
    }
    if (profile.supportsWatermark) {
      metadata.watermark = params.watermark
    }
    if (parsedSeed !== undefined) {
      metadata.seed = parsedSeed
    }
    if (contentItems.length > 0) {
      metadata.content = contentItems
    }
    return {
      model,
      prompt: cleanedPrompt,
      seconds: effectiveDuration,
      metadata,
    }
  }

  if (profile.protocol === 'wan3') {
    const payload: Record<string, unknown> = {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
      resolution: params.resolution,
      ratio: params.aspectRatio,
      duration: effectiveDuration,
    }
    if (profile.supportsAudio) {
      payload.audio = params.nativeAudio
    }
    if (profile.supportsPromptExtend) {
      payload.prompt_extend = params.promptExtend
    }
    if (profile.supportsWatermark) {
      payload.watermark = params.watermark
    }
    if (profile.supportsShotType) {
      payload.shot_type = params.shotType
    }
    if (profile.supportsNegativePrompt && params.negativePrompt.trim()) {
      payload.negative_prompt = params.negativePrompt.trim()
    }
    if (parsedSeed !== undefined) {
      payload.seed = parsedSeed
    }
    if (activeMedia.length > 0) {
      payload.media = activeMedia.map((item) => ({
        type: item.role,
        url: item.url,
      }))
    }
    return payload
  }

  if (profile.protocol === 'magi2') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    return {
      model,
      prompt: cleanedPrompt,
      resolution: params.resolution,
      ratio: params.aspectRatio,
      duration: params.duration,
      ...(profile.supportsAudio ? { generate_audio: params.nativeAudio } : {}),
      ...(parsedSeed !== undefined ? { seed: parsedSeed } : {}),
      ...(firstFrame ? { image: firstFrame.url } : {}),
      ...(refImages.length > 0 ? { reference_images: refImages } : {}),
    }
  }

  const refUrls = activeMedia.map((item) => item.url)
  return {
    model,
    task: params.videoTask,
    prompt: cleanedPrompt,
    resolution: params.resolution,
    ratio: params.aspectRatio,
    duration: params.duration,
    ...(profile.supportsAudio ? { generate_audio: params.nativeAudio } : {}),
    ...(profile.supportsCameraFixed
      ? { camera_fixed: params.cameraFixed }
      : {}),
    ...(refUrls.length > 0 ? { references: refUrls } : {}),
  }
}

export function extractVideoMediaFromPayload(
  record: Record<string, unknown>,
  profile: VideoModelProfile
): VideoMediaItem[] {
  const items: VideoMediaItem[] = []
  const pushItem = (role: VideoMediaRole, url: unknown) => {
    if (typeof url !== 'string' || !url.trim()) return
    items.push({
      id: `media-json-${items.length + 1}`,
      role,
      url: url.trim(),
    })
  }

  if (profile.protocol === 'doubao') {
    const metadata =
      record.metadata && typeof record.metadata === 'object'
        ? (record.metadata as Record<string, unknown>)
        : undefined
    const content = Array.isArray(metadata?.content) ? metadata.content : []
    for (const entry of content) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const role =
        typeof item.role === 'string'
          ? (item.role as VideoMediaRole)
          : 'reference_image'
      const urlObj =
        (item.image_url as Record<string, unknown> | undefined) ??
        (item.video_url as Record<string, unknown> | undefined) ??
        (item.audio_url as Record<string, unknown> | undefined)
      pushItem(role, urlObj?.url)
    }
    return items
  }

  if (profile.protocol === 'wan3' && Array.isArray(record.media)) {
    for (const entry of record.media) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      if (typeof item.type === 'string') {
        pushItem(item.type as VideoMediaRole, item.url)
      }
    }
    return items
  }

  if (typeof record.image === 'string') {
    pushItem('first_frame', record.image)
  }
  if (Array.isArray(record.reference_images)) {
    for (const url of record.reference_images) {
      pushItem('reference_image', url)
    }
  }
  if (Array.isArray(record.references)) {
    const role: VideoMediaRole =
      record.task === 'i2v' ? 'first_frame' : 'reference_image'
    record.references.forEach((url, index) => {
      if (role === 'first_frame' && index === 1) {
        pushItem('last_frame', url)
      } else {
        pushItem(role, url)
      }
    })
  }
  return items
}

export function syncVideoParamsFromJson(
  record: Record<string, unknown>,
  profile: VideoModelProfile,
  prev: VideoStudioParams
): VideoStudioParams {
  const next = { ...prev }
  const metadata =
    record.metadata && typeof record.metadata === 'object'
      ? (record.metadata as Record<string, unknown>)
      : undefined

  const rawResolution =
    (typeof metadata?.resolution === 'string' && metadata.resolution) ||
    (typeof record.resolution === 'string' && record.resolution) ||
    undefined
  if (rawResolution) {
    const matchedRes = profile.resolutions.find(
      (res) => res.toLowerCase() === rawResolution.toLowerCase()
    )
    if (matchedRes) next.resolution = matchedRes
  }

  const rawRatio =
    (typeof metadata?.ratio === 'string' && metadata.ratio) ||
    (typeof record.ratio === 'string' && record.ratio) ||
    (typeof record.size === 'string' && record.size) ||
    undefined
  if (rawRatio && profile.ratios.includes(rawRatio as VideoAspectRatioOption)) {
    next.aspectRatio = rawRatio as VideoAspectRatioOption
  }

  let rawDuration: number | undefined
  if (typeof record.seconds === 'number') {
    rawDuration = record.seconds
  } else if (typeof record.duration === 'number') {
    rawDuration = record.duration
  }
  if (rawDuration !== undefined && Number.isFinite(rawDuration)) {
    if (rawDuration === -1 && profile.supportsSmartDuration) {
      next.smartDuration = true
    } else {
      next.smartDuration = false
      next.duration = Math.min(
        profile.maxDuration,
        Math.max(profile.minDuration, Math.round(rawDuration))
      )
    }
  }

  let rawAudio: boolean | undefined
  if (typeof metadata?.generate_audio === 'boolean') {
    rawAudio = metadata.generate_audio
  } else if (typeof record.generate_audio === 'boolean') {
    rawAudio = record.generate_audio
  } else if (typeof record.audio === 'boolean') {
    rawAudio = record.audio
  }
  if (rawAudio !== undefined && profile.supportsAudio) {
    next.nativeAudio = rawAudio
  }

  let rawCameraFixed: boolean | undefined
  if (typeof metadata?.camera_fixed === 'boolean') {
    rawCameraFixed = metadata.camera_fixed
  } else if (typeof record.camera_fixed === 'boolean') {
    rawCameraFixed = record.camera_fixed
  }
  if (rawCameraFixed !== undefined && profile.supportsCameraFixed) {
    next.cameraFixed = rawCameraFixed
  }

  let rawWatermark: boolean | undefined
  if (typeof metadata?.watermark === 'boolean') {
    rawWatermark = metadata.watermark
  } else if (typeof record.watermark === 'boolean') {
    rawWatermark = record.watermark
  }
  if (rawWatermark !== undefined && profile.supportsWatermark) {
    next.watermark = rawWatermark
  }

  let rawSeed: number | undefined
  if (typeof metadata?.seed === 'number') {
    rawSeed = metadata.seed
  } else if (typeof record.seed === 'number') {
    rawSeed = record.seed
  }
  if (rawSeed !== undefined && profile.supportsSeed) {
    next.seed = String(rawSeed)
  }

  if (
    typeof record.prompt_extend === 'boolean' &&
    profile.supportsPromptExtend
  ) {
    next.promptExtend = record.prompt_extend
  }
  if (
    (record.shot_type === 'single' || record.shot_type === 'multi') &&
    profile.supportsShotType
  ) {
    next.shotType = record.shot_type
  }
  if (
    typeof record.negative_prompt === 'string' &&
    profile.supportsNegativePrompt
  ) {
    next.negativePrompt = record.negative_prompt
  }

  if (
    (record.task === 't2v' ||
      record.task === 'i2v' ||
      record.task === 'ref2v') &&
    profile.modes.includes(record.task)
  ) {
    next.videoTask = record.task
  } else {
    const extracted = extractVideoMediaFromPayload(record, profile)
    if (extracted.some((item) => item.role === 'first_frame')) {
      if (profile.modes.includes('i2v')) next.videoTask = 'i2v'
    } else if (extracted.length > 0 && profile.modes.includes('ref2v')) {
      next.videoTask = 'ref2v'
    }
  }

  return reconcileVideoParams(next, profile)
}

export function validateVideoParams(input: {
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
  prompt: string
}): VideoParamValidation {
  const { profile, params, media, prompt } = input
  const activeMedia = getActiveVideoMedia(
    media,
    params.videoTask,
    profile.mediaCaps
  )

  if (params.videoTask === 'i2v') {
    const hasFirstFrame = activeMedia.some(
      (item) => item.role === 'first_frame'
    )
    if (!hasFirstFrame) {
      return {
        valid: false,
        reason: '图生视频模式请先添加首帧图片链接。',
      }
    }
  }

  if (params.videoTask === 'ref2v' && activeMedia.length === 0) {
    return {
      valid: false,
      reason: '多参考生成模式请至少添加 1 个参考素材。',
    }
  }

  if (profile.protocol === 'muse') {
    const nonHttps = activeMedia.find(
      (item) => !item.url.toLowerCase().startsWith('https://')
    )
    if (nonHttps) {
      return {
        valid: false,
        reason: 'Muse 参考图须使用公网 HTTPS 链接（以 https:// 开头）。',
      }
    }
  }

  if (
    !prompt.trim() &&
    !(profile.promptOptionalWithMedia && activeMedia.length > 0)
  ) {
    return {
      valid: false,
      reason: '请输入视频提示词。',
    }
  }

  if (profile.supportsSeed && params.seed.trim()) {
    const parsed = parseOptionalSeed(params.seed)
    if (parsed === undefined || parsed < -1 || parsed > 2147483647) {
      return {
        valid: false,
        reason: '随机种子须为 -1 到 2147483647 之间的整数。',
      }
    }
  }

  return { valid: true }
}

function extractFirstString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  return undefined
}

function parseProgressNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(100, Math.max(0, Math.round(raw)))
  }
  if (typeof raw === 'string') {
    const match = raw.match(/(\d+(?:\.\d+)?)/)
    if (match) {
      const value = Number.parseFloat(match[1])
      if (Number.isFinite(value)) {
        return Math.min(100, Math.max(0, Math.round(value)))
      }
    }
  }
  return undefined
}

export function parseVideoTaskStatusResponse(
  payload: unknown,
  fallbackTaskId = ''
): ParsedVideoTaskStatus {
  const root =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {}
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : undefined
  const output =
    root.output && typeof root.output === 'object'
      ? (root.output as Record<string, unknown>)
      : undefined
  const firstDataItem =
    Array.isArray(root.data) && root.data[0] && typeof root.data[0] === 'object'
      ? (root.data[0] as Record<string, unknown>)
      : undefined

  const taskId =
    extractFirstString(
      root.task_id,
      root.id,
      data?.task_id,
      data?.id,
      fallbackTaskId
    ) ?? ''

  const rawStatus =
    extractFirstString(root.status, data?.status, output?.task_status) ??
    'queued'
  const normalizedStatus = rawStatus.toLowerCase()

  const resultUrl = extractFirstString(
    root.result_url,
    root.video_url,
    root.url,
    data?.result_url,
    data?.video_url,
    data?.url,
    output?.video_url,
    output?.url,
    firstDataItem?.url
  )

  const progress = parseProgressNumber(root.progress ?? data?.progress)

  const errorObj =
    (root.error && typeof root.error === 'object'
      ? (root.error as Record<string, unknown>)
      : undefined) ??
    (data?.error && typeof data.error === 'object'
      ? (data.error as Record<string, unknown>)
      : undefined)

  const errorMessage = extractFirstString(
    errorObj?.message,
    root.fail_reason,
    data?.fail_reason,
    root.failure_reason,
    root.message
  )

  let state: VideoAsyncTaskPhase = 'running'
  if (
    ['completed', 'succeeded', 'success', 'done', 'finished'].includes(
      normalizedStatus
    )
  ) {
    state = 'completed'
  } else if (
    [
      'failed',
      'failure',
      'error',
      'cancelled',
      'canceled',
      'expired',
      'rejected',
    ].includes(normalizedStatus)
  ) {
    state = 'failed'
  } else if (
    ['queued', 'pending', 'submitted', 'not_start', 'created'].includes(
      normalizedStatus
    )
  ) {
    state = 'queued'
  }

  return {
    taskId,
    rawStatus,
    state,
    progress,
    resultUrl,
    errorMessage: state === 'failed' ? errorMessage : undefined,
  }
}

export function resolveVideoDownloadTarget(
  taskId: string,
  resultUrl: string | undefined,
  endpointPath: string
): VideoDownloadResolution {
  const normalizedBase = endpointPath.replace(/\/+$/, '') || '/v1/videos'
  const fallbackContentPath = `${normalizedBase}/${encodeURIComponent(taskId)}/content`

  if (!resultUrl) {
    return { url: fallbackContentPath, requiresAuth: true }
  }

  if (resultUrl.startsWith('/')) {
    return { url: resultUrl, requiresAuth: true }
  }

  try {
    const parsed = new URL(resultUrl)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    const isContentEndpoint =
      pathname.endsWith('/content') && pathname.includes('/v1/videos/')
    if (isContentEndpoint) {
      return { url: `${parsed.pathname}${parsed.search}`, requiresAuth: true }
    }
    if (
      typeof window !== 'undefined' &&
      parsed.origin === window.location.origin &&
      pathname.startsWith('/v1/')
    ) {
      return { url: `${parsed.pathname}${parsed.search}`, requiresAuth: true }
    }
  } catch {
    return { url: fallbackContentPath, requiresAuth: true }
  }

  return { url: resultUrl, requiresAuth: false }
}

export function buildVideoPollingGuideSnippets(input: {
  baseUrl: string
  endpointPath: string
  payloadJson: string
  taskId?: string
}): VideoPollingGuideSnippets {
  const baseUrl = input.baseUrl.replace(/\/+$/, '')
  const endpointPath = input.endpointPath.startsWith('/')
    ? input.endpointPath
    : `/${input.endpointPath}`
  const taskIdToken = input.taskId?.trim() || 'task_xxxxxxxxxxxxxxxxxxxxxxxx'
  const singleLinePayload = input.payloadJson.replaceAll(/\r?\n/g, '\n')

  const submitCurl = [
    `curl -X POST "${baseUrl}${endpointPath}" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '${singleLinePayload}'`,
  ].join('\n')

  const pollCurl = [
    `curl "${baseUrl}${endpointPath}/${taskIdToken}" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY"',
  ].join('\n')

  const downloadCurl = [
    `curl -L "${baseUrl}${endpointPath}/${taskIdToken}/content" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\',
    '  -o output.mp4',
  ].join('\n')

  const bashScript = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `BASE_URL="${baseUrl}"`,
    'API_KEY="$MAGIROUTER_API_KEY"',
    '',
    '# 第 1 步：创建视频任务（仅提交一次，拿到 task_id 后不要重复提交）',
    `CREATE_RES=$(curl -sS -X POST "$BASE_URL${endpointPath}" \\`,
    '  -H "Authorization: Bearer $API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '${singleLinePayload}')`,
    'TASK_ID=$(echo "$CREATE_RES" | jq -r ".task_id // .id")',
    'echo "任务已创建: $TASK_ID"',
    '',
    '# 第 2 步：每隔 5 秒轮询一次任务状态',
    'while true; do',
    `  STATUS_RES=$(curl -sS "$BASE_URL${endpointPath}/$TASK_ID" -H "Authorization: Bearer $API_KEY")`,
    '  STATUS=$(echo "$STATUS_RES" | jq -r ".status")',
    '  PROGRESS=$(echo "$STATUS_RES" | jq -r ".progress // 0")',
    '  echo "当前状态: $STATUS ($PROGRESS%)"',
    '  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "succeeded" ]; then',
    '    break',
    '  elif [ "$STATUS" = "failed" ] || [ "$STATUS" = "cancelled" ]; then',
    '    echo "生成失败: $STATUS_RES" >&2',
    '    exit 1',
    '  fi',
    '  sleep 5',
    'done',
    '',
    '# 第 3 步：携带 API Key 下载成品视频',
    `curl -L "$BASE_URL${endpointPath}/$TASK_ID/content" \\`,
    '  -H "Authorization: Bearer $API_KEY" \\',
    '  -o "${TASK_ID}.mp4"',
    'echo "已保存到 ${TASK_ID}.mp4"',
  ].join('\n')

  const powershellScript = [
    `$BaseUrl = "${baseUrl}"`,
    '$Headers = @{ Authorization = "Bearer $env:MAGIROUTER_API_KEY" }',
    "$Body = @'",
    singleLinePayload,
    "'@",
    '',
    '# 第 1 步：创建视频任务（拿到 task_id 后勿重复提交）',
    `$Created = Invoke-RestMethod -Method Post -Uri "$BaseUrl${endpointPath}" -Headers $Headers -ContentType "application/json" -Body $Body`,
    '$TaskId = if ($Created.task_id) { $Created.task_id } else { $Created.id }',
    'Write-Host "任务已创建: $TaskId"',
    '',
    '# 第 2 步：每隔 5 秒查询进度',
    'do {',
    '  Start-Sleep -Seconds 5',
    `  $Status = Invoke-RestMethod -Method Get -Uri "$BaseUrl${endpointPath}/$TaskId" -Headers $Headers`,
    '  Write-Host "当前状态: $($Status.status) ($($Status.progress)%)"',
    '  if ($Status.status -in @("failed", "cancelled")) { throw "任务失败: $($Status | ConvertTo-Json -Compress)" }',
    '} while ($Status.status -notin @("completed", "succeeded"))',
    '',
    '# 第 3 步：下载成品视频',
    `Invoke-WebRequest -Uri "$BaseUrl${endpointPath}/$TaskId/content" -Headers $Headers -OutFile "$TaskId.mp4"`,
    'Write-Host "已保存到 $TaskId.mp4"',
  ].join('\n')

  return {
    submitCurl,
    pollCurl,
    downloadCurl,
    bashScript,
    powershellScript,
  }
}
