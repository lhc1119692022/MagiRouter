import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  VIDEO_CONSTRAINT_MODES,
  VIDEO_CONSTRAINT_RATIOS,
  VIDEO_CONSTRAINT_RESOLUTIONS,
  hasVideoConstraints,
  normalizeVideoConstraints,
  type VideoConstraintMode,
  type VideoConstraintRatio,
  type VideoConstraintResolution,
  type VideoModelConstraints,
} from '@/lib/video-model-constraints'

const MODE_LABELS: Record<VideoConstraintMode, string> = {
  t2v: '文生视频',
  i2v: '图生视频',
  ref2v: '多参考生成',
}

function parseOptionalNonNegativeInt(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return undefined
  return Math.min(20, parsed)
}

function parseOptionalDuration(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed) || parsed < 1) return undefined
  return Math.min(300, parsed)
}

export function ModelVideoConstraintsField(props: {
  value?: VideoModelConstraints | null
  onChange: (constraints: VideoModelConstraints | null) => void
}) {
  const id = useId()
  const active = hasVideoConstraints(props.value)
  const [expanded, setExpanded] = useState(active)

  useEffect(() => {
    if (active) setExpanded(true)
  }, [active])

  const current = props.value ?? {}

  const updateConstraints = (patch: Partial<VideoModelConstraints>) => {
    const merged: VideoModelConstraints = {
      ...current,
      ...patch,
    }
    props.onChange(normalizeVideoConstraints(merged) ?? null)
  }

  const toggleMode = (mode: VideoConstraintMode, checked: boolean) => {
    const next = VIDEO_CONSTRAINT_MODES.filter((item) =>
      item === mode ? checked : current.modes?.includes(item)
    )
    updateConstraints({ modes: next.length > 0 ? next : undefined })
  }

  const toggleResolution = (
    resolution: VideoConstraintResolution,
    checked: boolean
  ) => {
    const next = VIDEO_CONSTRAINT_RESOLUTIONS.filter((item) =>
      item === resolution ? checked : current.resolutions?.includes(item)
    )
    updateConstraints({ resolutions: next.length > 0 ? next : undefined })
  }

  const toggleRatio = (ratio: VideoConstraintRatio, checked: boolean) => {
    const next = VIDEO_CONSTRAINT_RATIOS.filter((item) =>
      item === ratio ? checked : current.ratios?.includes(item)
    )
    updateConstraints({ ratios: next.length > 0 ? next : undefined })
  }

  return (
    <div className='rounded-lg border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <button
          type='button'
          className='flex items-center gap-1.5 text-left text-sm font-medium'
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <ChevronDown className='size-4' />
          ) : (
            <ChevronRight className='size-4' />
          )}
          <span>视频参数能力限制</span>
          {active ? (
            <span className='bg-muted text-foreground rounded-full px-2 py-0.5 text-xs font-normal'>
              已启用限制
            </span>
          ) : (
            <span className='text-muted-foreground text-xs font-normal'>
              （可选，适用于上游受限 / 分档计费模型）
            </span>
          )}
        </button>
        {active && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-7 px-2 text-xs'
            onClick={() => props.onChange(null)}
          >
            清除限制
          </Button>
        )}
      </div>

      {expanded && (
        <div className='mt-3 space-y-4 border-t pt-3'>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            未勾选的维度保持模型默认全能力；仅需勾选或填写上游明确限定的项，Playground
            参数面板会自动隐藏或锁定不支持的选项，避免用户选错参数报错。
          </p>

          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-muted-foreground text-xs'>快捷模板：</span>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-7 px-2.5 text-xs'
              onClick={() =>
                props.onChange({
                  modes: ['t2v'],
                  resolutions: ['720p'],
                  maxRefImages: 0,
                  maxRefVideos: 0,
                  maxRefAudios: 0,
                })
              }
            >
              仅文生 720p
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-7 px-2.5 text-xs'
              onClick={() =>
                props.onChange({
                  minDuration: 5,
                  maxDuration: 5,
                  disableAudio: true,
                  disableSmartDuration: true,
                })
              }
            >
              固定 5s 无音频
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 px-2.5 text-xs'
              disabled={!active}
              onClick={() => props.onChange(null)}
            >
              恢复默认
            </Button>
          </div>

          <div className='space-y-1.5'>
            <div className='text-xs font-medium'>允许的生成方式</div>
            <div className='flex flex-wrap gap-2'>
              {VIDEO_CONSTRAINT_MODES.map((mode) => (
                <Label
                  key={mode}
                  htmlFor={`${id}-mode-${mode}`}
                  className='bg-background has-[[data-checked]]:bg-muted cursor-pointer gap-2 rounded-full border px-3 py-1.5 text-xs'
                >
                  <Checkbox
                    id={`${id}-mode-${mode}`}
                    checked={current.modes?.includes(mode) ?? false}
                    onCheckedChange={(checked) =>
                      toggleMode(mode, checked === true)
                    }
                  />
                  {MODE_LABELS[mode]}
                </Label>
              ))}
            </div>
          </div>

          <div className='space-y-1.5'>
            <div className='text-xs font-medium'>允许的分辨率</div>
            <div className='flex flex-wrap gap-2'>
              {VIDEO_CONSTRAINT_RESOLUTIONS.map((resolution) => (
                <Label
                  key={resolution}
                  htmlFor={`${id}-res-${resolution}`}
                  className='bg-background has-[[data-checked]]:bg-muted cursor-pointer gap-2 rounded-full border px-3 py-1.5 text-xs'
                >
                  <Checkbox
                    id={`${id}-res-${resolution}`}
                    checked={current.resolutions?.includes(resolution) ?? false}
                    onCheckedChange={(checked) =>
                      toggleResolution(resolution, checked === true)
                    }
                  />
                  {resolution}
                </Label>
              ))}
            </div>
          </div>

          <div className='space-y-1.5'>
            <div className='text-xs font-medium'>允许的画幅比例</div>
            <div className='flex flex-wrap gap-2'>
              {VIDEO_CONSTRAINT_RATIOS.map((ratio) => (
                <Label
                  key={ratio}
                  htmlFor={`${id}-ratio-${ratio}`}
                  className='bg-background has-[[data-checked]]:bg-muted cursor-pointer gap-2 rounded-full border px-3 py-1.5 text-xs'
                >
                  <Checkbox
                    id={`${id}-ratio-${ratio}`}
                    checked={current.ratios?.includes(ratio) ?? false}
                    onCheckedChange={(checked) =>
                      toggleRatio(ratio, checked === true)
                    }
                  />
                  {ratio === 'adaptive' ? '自适应 (adaptive)' : ratio}
                </Label>
              ))}
            </div>
          </div>

          <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-min-duration`} className='text-xs'>
                最小时长（秒，留空不限）
              </Label>
              <Input
                id={`${id}-min-duration`}
                type='number'
                min={1}
                max={300}
                placeholder='例如 5'
                value={current.minDuration ?? ''}
                onChange={(event) =>
                  updateConstraints({
                    minDuration: parseOptionalDuration(event.target.value),
                  })
                }
              />
            </div>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-max-duration`} className='text-xs'>
                最大时长（秒，留空不限）
              </Label>
              <Input
                id={`${id}-max-duration`}
                type='number'
                min={1}
                max={300}
                placeholder='例如 10'
                value={current.maxDuration ?? ''}
                onChange={(event) =>
                  updateConstraints({
                    maxDuration: parseOptionalDuration(event.target.value),
                  })
                }
              />
            </div>
          </div>

          <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-max-ref-images`} className='text-xs'>
                参考图上限（0 为禁用）
              </Label>
              <Input
                id={`${id}-max-ref-images`}
                type='number'
                min={0}
                max={20}
                placeholder='留空按默认'
                value={current.maxRefImages ?? ''}
                onChange={(event) =>
                  updateConstraints({
                    maxRefImages: parseOptionalNonNegativeInt(
                      event.target.value
                    ),
                  })
                }
              />
            </div>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-max-ref-videos`} className='text-xs'>
                参考视频上限（0 为禁用）
              </Label>
              <Input
                id={`${id}-max-ref-videos`}
                type='number'
                min={0}
                max={20}
                placeholder='留空按默认'
                value={current.maxRefVideos ?? ''}
                onChange={(event) =>
                  updateConstraints({
                    maxRefVideos: parseOptionalNonNegativeInt(
                      event.target.value
                    ),
                  })
                }
              />
            </div>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-max-ref-audios`} className='text-xs'>
                参考音频上限（0 为禁用）
              </Label>
              <Input
                id={`${id}-max-ref-audios`}
                type='number'
                min={0}
                max={20}
                placeholder='留空按默认'
                value={current.maxRefAudios ?? ''}
                onChange={(event) =>
                  updateConstraints({
                    maxRefAudios: parseOptionalNonNegativeInt(
                      event.target.value
                    ),
                  })
                }
              />
            </div>
          </div>

          <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
            <div className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
              <Label
                htmlFor={`${id}-disable-audio`}
                className='cursor-pointer text-xs'
              >
                禁止生成原生音频
              </Label>
              <Switch
                id={`${id}-disable-audio`}
                checked={Boolean(current.disableAudio)}
                onCheckedChange={(checked) =>
                  updateConstraints({ disableAudio: checked || undefined })
                }
              />
            </div>
            <div className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
              <Label
                htmlFor={`${id}-disable-camera-fixed`}
                className='cursor-pointer text-xs'
              >
                禁止固定镜头参数
              </Label>
              <Switch
                id={`${id}-disable-camera-fixed`}
                checked={Boolean(current.disableCameraFixed)}
                onCheckedChange={(checked) =>
                  updateConstraints({
                    disableCameraFixed: checked || undefined,
                  })
                }
              />
            </div>
            <div className='flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
              <Label
                htmlFor={`${id}-disable-smart-duration`}
                className='cursor-pointer text-xs'
              >
                禁止智能时长 (-1)
              </Label>
              <Switch
                id={`${id}-disable-smart-duration`}
                checked={Boolean(current.disableSmartDuration)}
                onCheckedChange={(checked) =>
                  updateConstraints({
                    disableSmartDuration: checked || undefined,
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
