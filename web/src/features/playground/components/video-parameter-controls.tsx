import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  Lock,
  Plus,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/utils'

import {
  getActiveVideoMedia,
  type VideoAspectRatioOption,
  type VideoMediaItem,
  type VideoMediaRole,
  type VideoModelProfile,
  type VideoStudioParams,
  type VideoTaskMode,
} from '../lib/video-model-params'

interface VideoParameterControlsProps {
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
  disabled?: boolean
  onChangeParams: (patch: Partial<VideoStudioParams>) => void
  onAddMedia: (role: VideoMediaRole, url: string) => void
  onRemoveMedia: (id: string) => void
  onMoveMedia: (id: string, direction: -1 | 1) => void
}

const MODE_LABELS: Record<VideoTaskMode, string> = {
  t2v: '文生视频',
  i2v: '图生视频',
  ref2v: '多参考生成',
}

const ROLE_LABELS: Record<VideoMediaRole, string> = {
  first_frame: '首帧',
  last_frame: '尾帧',
  reference_image: '参考图',
  reference_video: '参考视频',
  reference_audio: '参考音频',
}

function formatRatioLabel(ratio: VideoAspectRatioOption): string {
  return ratio === 'adaptive' ? '自适应' : ratio
}

function extractShortLabel(url: string): string {
  const cleaned = url.split('?')[0] || url
  const parts = cleaned.split('/').filter(Boolean)
  return parts.at(-1) || cleaned
}

export function VideoParameterControls(props: VideoParameterControlsProps) {
  const { profile, params, media, disabled } = props
  const [showMediaInput, setShowMediaInput] = useState(false)
  const [mediaUrlInput, setMediaUrlInput] = useState('')
  const [selectedRole, setSelectedRole] =
    useState<VideoMediaRole>('first_frame')

  const activeMedia = getActiveVideoMedia(
    media,
    params.videoTask,
    profile.mediaCaps
  )

  const countByRole = (role: VideoMediaRole) =>
    activeMedia.filter((item) => item.role === role).length

  const firstFrameCount = countByRole('first_frame')
  const lastFrameCount = countByRole('last_frame')
  const refImageCount = countByRole('reference_image')
  const refVideoCount = countByRole('reference_video')
  const refAudioCount = countByRole('reference_audio')

  const availableRoles: Array<{
    role: VideoMediaRole
    label: string
    count: number
    max: number
  }> =
    params.videoTask === 'i2v'
      ? [
          {
            role: 'first_frame',
            label: '首帧图',
            count: firstFrameCount,
            max: profile.mediaCaps.firstFrame,
          },
          ...(profile.mediaCaps.lastFrame > 0
            ? [
                {
                  role: 'last_frame' as const,
                  label: '尾帧图',
                  count: lastFrameCount,
                  max: profile.mediaCaps.lastFrame,
                },
              ]
            : []),
        ]
      : [
          {
            role: 'reference_image',
            label: '参考图',
            count: refImageCount,
            max: profile.mediaCaps.refImages,
          },
          {
            role: 'reference_video',
            label: '参考视频',
            count: refVideoCount,
            max: profile.mediaCaps.refVideos,
          },
          {
            role: 'reference_audio',
            label: '参考音频',
            count: refAudioCount,
            max: profile.mediaCaps.refAudios,
          },
        ]

  const totalAllowedInMode = availableRoles.reduce(
    (sum, item) => sum + item.max,
    0
  )
  const canAddAnyMedia = availableRoles.some(
    (item) =>
      item.max > 0 &&
      item.count < item.max &&
      !(item.role === 'last_frame' && firstFrameCount === 0)
  )

  useEffect(() => {
    if (params.videoTask === 'i2v') {
      if (firstFrameCount === 0) {
        setSelectedRole('first_frame')
      } else if (profile.mediaCaps.lastFrame > 0 && lastFrameCount === 0) {
        setSelectedRole('last_frame')
      } else {
        setSelectedRole('first_frame')
      }
      return
    }
    if (params.videoTask === 'ref2v') {
      const refRoleCaps: Array<{
        role: VideoMediaRole
        count: number
        max: number
      }> = [
        {
          role: 'reference_image',
          count: refImageCount,
          max: profile.mediaCaps.refImages,
        },
        {
          role: 'reference_video',
          count: refVideoCount,
          max: profile.mediaCaps.refVideos,
        },
        {
          role: 'reference_audio',
          count: refAudioCount,
          max: profile.mediaCaps.refAudios,
        },
      ]
      setSelectedRole((current) => {
        const currentValid = refRoleCaps.find(
          (item) =>
            item.role === current && item.max > 0 && item.count < item.max
        )
        if (currentValid) return current
        const fallback = refRoleCaps.find(
          (item) => item.max > 0 && item.count < item.max
        )
        return fallback ? fallback.role : current
      })
    }
  }, [
    firstFrameCount,
    lastFrameCount,
    params.videoTask,
    profile.mediaCaps.lastFrame,
    profile.mediaCaps.refImages,
    profile.mediaCaps.refVideos,
    profile.mediaCaps.refAudios,
    refImageCount,
    refVideoCount,
    refAudioCount,
  ])

  const handleCommitMedia = () => {
    const cleaned = mediaUrlInput.trim()
    if (!cleaned) return
    const roleInfo = availableRoles.find((item) => item.role === selectedRole)
    const targetRole =
      roleInfo && roleInfo.max > 0 && roleInfo.count < roleInfo.max
        ? roleInfo.role
        : availableRoles.find((item) => item.max > 0 && item.count < item.max)
            ?.role
    if (!targetRole) return
    if (targetRole === 'last_frame' && firstFrameCount === 0) {
      props.onAddMedia('first_frame', cleaned)
    } else {
      props.onAddMedia(targetRole, cleaned)
    }
    setMediaUrlInput('')
    setShowMediaInput(false)
  }

  const showMediaZone = params.videoTask !== 't2v' && totalAllowedInMode > 0
  const isDurationLocked =
    profile.minDuration === profile.maxDuration &&
    !profile.supportsSmartDuration
  const hasAnyToggle =
    profile.supportsAudio ||
    profile.supportsCameraFixed ||
    profile.supportsWatermark ||
    profile.supportsPromptExtend

  return (
    <>
      {profile.isRestricted && (
        <div
          className='pg-video-restriction-banner'
          data-testid='pg-video-restriction-banner'
        >
          <div className='pg-video-restriction-head'>
            <ShieldAlert size={13} aria-hidden='true' />
            <span>受限能力配置已生效（已自动隐藏或锁定不支持的选项）</span>
          </div>
          <div className='pg-video-restriction-badges'>
            {profile.restrictionBadges.map((badge) => (
              <span key={badge} className='pg-video-restriction-badge'>
                {badge}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className='pg-field'>
        <span className='pg-field-label'>生成方式</span>
        {profile.modes.length === 1 ? (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>{MODE_LABELS[profile.modes[0]]}（固定）</span>
          </div>
        ) : (
          <div className='pg-seg-row' role='group' aria-label='生成方式'>
            {profile.modes.map((modeKey) => (
              <button
                key={modeKey}
                type='button'
                disabled={disabled}
                onClick={() => props.onChangeParams({ videoTask: modeKey })}
                className={cn(
                  'pg-seg-btn',
                  params.videoTask === modeKey && 'is-active'
                )}
              >
                {MODE_LABELS[modeKey]}
              </button>
            ))}
          </div>
        )}
      </div>

      {showMediaZone && (
        <div className='pg-upload-zone'>
          <div className='pg-upload-top'>
            <span className='pg-upload-lead'>
              <ImageIcon size={14} />
              <span className='pg-upload-name'>
                {params.videoTask === 'i2v' ? '首尾帧素材' : '参考素材'}
              </span>
            </span>
            <span className='pg-upload-actions'>
              <span className='pg-char-count'>
                {activeMedia.length} / {totalAllowedInMode}
              </span>
              <button
                type='button'
                className='pg-icon-btn'
                disabled={disabled || !canAddAnyMedia}
                aria-label='添加参考素材'
                title='添加参考素材链接'
                onClick={() => setShowMediaInput((prev) => !prev)}
              >
                <Plus size={13} />
              </button>
            </span>
          </div>

          <div className='pg-video-media-caps'>
            {availableRoles.map((roleItem) => (
              <span
                key={roleItem.role}
                className={cn(
                  'pg-video-cap-pill',
                  roleItem.max === 0 && 'is-disabled'
                )}
              >
                {roleItem.label}{' '}
                {roleItem.max === 0
                  ? '不支持'
                  : `${roleItem.count}/${roleItem.max}`}
              </span>
            ))}
          </div>

          {profile.mediaNote && (
            <p className='pg-field-hint' style={{ margin: 0 }}>
              {profile.mediaNote}
            </p>
          )}

          {showMediaInput && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {availableRoles.filter((item) => item.max > 0).length > 1 && (
                <div className='pg-seg-row'>
                  {availableRoles
                    .filter((item) => item.max > 0)
                    .map((roleItem) => {
                      const roleBlocked =
                        roleItem.count >= roleItem.max ||
                        (roleItem.role === 'last_frame' &&
                          firstFrameCount === 0)
                      return (
                        <button
                          key={roleItem.role}
                          type='button'
                          disabled={disabled || roleBlocked}
                          onClick={() => setSelectedRole(roleItem.role)}
                          className={cn(
                            'pg-seg-btn',
                            selectedRole === roleItem.role && 'is-active'
                          )}
                        >
                          {roleItem.label}
                        </button>
                      )
                    })}
                </div>
              )}
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type='url'
                  className='pg-input'
                  style={{ height: '30px', fontSize: '11.5px' }}
                  placeholder='粘贴图片 / 视频链接后回车'
                  value={mediaUrlInput}
                  disabled={disabled}
                  onChange={(event) => setMediaUrlInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      handleCommitMedia()
                    }
                  }}
                />
                <button
                  type='button'
                  className='el-btn el-btn-xs el-btn-primary'
                  disabled={disabled || !mediaUrlInput.trim()}
                  onClick={handleCommitMedia}
                >
                  添加
                </button>
              </div>
            </div>
          )}

          {activeMedia.length > 0 && (
            <div className='pg-asset-chips'>
              {activeMedia.map((entry, entryIdx) => (
                <span key={entry.id} className='pg-asset-chip'>
                  <span className='pg-asset-idx'>
                    {ROLE_LABELS[entry.role]}
                  </span>
                  <span className='pg-asset-name' title={entry.url}>
                    {extractShortLabel(entry.url)}
                  </span>
                  <button
                    type='button'
                    className='pg-asset-move'
                    disabled={disabled || entryIdx === 0}
                    aria-label='上移'
                    onClick={() => props.onMoveMedia(entry.id, -1)}
                  >
                    <ArrowUp size={10} />
                  </button>
                  <button
                    type='button'
                    className='pg-asset-move'
                    disabled={disabled || entryIdx === activeMedia.length - 1}
                    aria-label='下移'
                    onClick={() => props.onMoveMedia(entry.id, 1)}
                  >
                    <ArrowDown size={10} />
                  </button>
                  <button
                    type='button'
                    className='pg-asset-chip-x'
                    disabled={disabled}
                    aria-label='删除'
                    onClick={() => props.onRemoveMedia(entry.id)}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className='pg-field'>
        <span className='pg-field-label'>分辨率</span>
        {profile.resolutions.length === 1 ? (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>{profile.resolutions[0]}（固定输出）</span>
          </div>
        ) : (
          <div className='pg-seg-row' role='group' aria-label='分辨率'>
            {profile.resolutions.map((item) => (
              <button
                key={item}
                type='button'
                disabled={disabled}
                onClick={() => props.onChangeParams({ resolution: item })}
                className={cn(
                  'pg-seg-btn',
                  params.resolution === item && 'is-active'
                )}
              >
                {item}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className='pg-field'>
        <span className='pg-field-label'>画幅比例</span>
        {profile.ratios.length === 1 ? (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>{formatRatioLabel(profile.ratios[0])}（固定）</span>
          </div>
        ) : (
          <div className='pg-seg-row' role='group' aria-label='画幅比例'>
            {profile.ratios.map((ratio) => (
              <button
                key={ratio}
                type='button'
                disabled={disabled}
                title={ratio}
                onClick={() => props.onChangeParams({ aspectRatio: ratio })}
                className={cn(
                  'pg-seg-btn',
                  params.aspectRatio === ratio && 'is-active'
                )}
              >
                {formatRatioLabel(ratio)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className='pg-field'>
        <div className='pg-field-head'>
          <span className='pg-field-label'>时长</span>
          <span className='pg-slider-val tabular-nums'>
            {params.smartDuration && profile.supportsSmartDuration
              ? '智能时长 (-1)'
              : `${params.duration}s`}
          </span>
        </div>
        {isDurationLocked ? (
          <div className='pg-video-locked-pill'>
            <Lock size={12} aria-hidden='true' />
            <span>固定 {profile.minDuration} 秒</span>
          </div>
        ) : (
          <>
            {profile.supportsSmartDuration && (
              <label className='pg-toggle-item cursor-pointer'>
                <span>智能时长（由模型自动决定）</span>
                <input
                  type='checkbox'
                  disabled={disabled}
                  checked={params.smartDuration}
                  onChange={(event) =>
                    props.onChangeParams({
                      smartDuration: event.target.checked,
                    })
                  }
                  className='size-4 accent-black dark:accent-white'
                />
              </label>
            )}
            {profile.minDuration < profile.maxDuration && (
              <input
                type='range'
                aria-label='视频时长'
                min={profile.minDuration}
                max={profile.maxDuration}
                step={1}
                disabled={
                  disabled ||
                  (profile.supportsSmartDuration && params.smartDuration)
                }
                value={params.duration}
                onChange={(event) =>
                  props.onChangeParams({
                    duration: Number(event.target.value),
                  })
                }
                className='w-full accent-black dark:accent-white'
              />
            )}
          </>
        )}
      </div>

      {hasAnyToggle && (
        <div className='pg-toggle-grid'>
          {profile.supportsAudio && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>生成原生音频</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.nativeAudio}
                onChange={(event) =>
                  props.onChangeParams({ nativeAudio: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsCameraFixed && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>固定镜头</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.cameraFixed}
                onChange={(event) =>
                  props.onChangeParams({ cameraFixed: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsWatermark && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>输出水印</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.watermark}
                onChange={(event) =>
                  props.onChangeParams({ watermark: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
          {profile.supportsPromptExtend && (
            <label className='pg-toggle-item cursor-pointer'>
              <span>智能改写提示词</span>
              <input
                type='checkbox'
                disabled={disabled}
                checked={params.promptExtend}
                onChange={(event) =>
                  props.onChangeParams({ promptExtend: event.target.checked })
                }
                className='size-4 accent-black dark:accent-white'
              />
            </label>
          )}
        </div>
      )}

      {profile.supportsShotType && (
        <div className='pg-field'>
          <span className='pg-field-label'>镜头类型</span>
          <div className='pg-seg-row' role='group' aria-label='镜头类型'>
            {(
              [
                ['single', '单镜头'],
                ['multi', '多镜头'],
              ] as const
            ).map(([shotKey, label]) => (
              <button
                key={shotKey}
                type='button'
                disabled={disabled}
                onClick={() => props.onChangeParams({ shotType: shotKey })}
                className={cn(
                  'pg-seg-btn',
                  params.shotType === shotKey && 'is-active'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {profile.supportsNegativePrompt && (
        <div className='pg-field'>
          <span className='pg-field-label'>反向提示词（可选）</span>
          <input
            type='text'
            className='pg-input'
            disabled={disabled}
            placeholder='不希望在画面中出现的元素，例如模糊、畸变…'
            value={params.negativePrompt}
            onChange={(event) =>
              props.onChangeParams({ negativePrompt: event.target.value })
            }
          />
        </div>
      )}

      {profile.supportsSeed && (
        <div className='pg-field'>
          <span className='pg-field-label'>随机种子（可选）</span>
          <input
            type='text'
            inputMode='numeric'
            className='pg-input'
            disabled={disabled}
            placeholder='留空随机，或输入整数（如 42）'
            value={params.seed}
            onChange={(event) =>
              props.onChangeParams({ seed: event.target.value })
            }
          />
        </div>
      )}
    </>
  )
}
