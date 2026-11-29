import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Clock,
  Download,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { JsonCodeEditor } from '@/components/json-code-editor'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  supportsStudioTask,
  type CreationPreset,
} from '@/features/creation/presets'
import { resolveApiKeyValue } from '@/features/keys/api'
import { resolveBaseUrl } from '@/features/magirouter-home/lib/snippets'
import type { PricingModel } from '@/features/pricing/types'
import { useStatus } from '@/hooks/use-status'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { cn } from '@/lib/utils'

import {
  isLayerDecompositionOutput,
  type GeneratedImageItem,
  type LayerBoundingBox,
  type LayerTextRecognition,
  type LayerTextStyle,
} from '../lib/image-layers'
import {
  buildImageRequestPayload,
  createDefaultImageParams,
  extractPromptFromImagePayload,
  extractReferencesFromPayload,
  formatPixelDisplay,
  getActiveImageSize,
  getGeminiImageEndpointPath,
  parseEditedJsonPayload,
  resolveImageModelProfile,
  syncImageParamsFromJson,
  usesGeminiNativeImageEndpoint,
  validateImagePixelSize,
  type ImageStudioParams,
} from '../lib/image-model-params'
import {
  extractImageReferenceCountFromPayload,
  resolveImageRoute,
  type ImageRouteResolution,
} from '../lib/image-routing'
import { ImageLayerInspector } from './image-layer-inspector'
import { ImageParameterControls } from './image-parameter-controls'
import {
  ImageReferenceSlots,
  type ImageReferenceItem,
} from './image-reference-slots'
import { SavePresetAction } from './save-preset-action'

export type MultimodalMode = 'video' | 'image' | 'audio'

interface MultimodalStudioProps {
  sessionKey: string
  canSavePresets?: boolean
  mode: MultimodalMode
  currentModel?: PricingModel
  draft: string
  onDraftChange: (value: string) => void
  billing?: ReactNode
  keyGuide: ReactNode
  needsKeySelection?: boolean
  onOpenKeyPicker?: () => void
  priceQuote?: ReactNode
  statusNotice?: ReactNode
  preset?: CreationPreset
  billingKeyId: number | null
  onRunningChange: (running: boolean) => void
}

interface MediaOption {
  id: string
  vendor: string
}

interface SessionRunRecord {
  id: string
  mode: MultimodalMode
  model: string
  status: 'done' | 'queued' | 'error'
  summary: string
  timeLabel: string
}

const AUDIO_WAVE_HEIGHTS = [
  28, 42, 65, 50, 82, 92, 60, 44, 76, 88, 56, 36, 68, 95, 74, 48, 62, 86, 54,
  38, 72, 90, 66, 44, 78, 84, 52, 34, 60, 74, 46, 30,
]

function getModeTitleKey(mode: MultimodalMode): string {
  if (mode === 'image') return 'Image generation'
  if (mode === 'video') return 'Video Generation'
  return 'Audio Generation'
}

function getEndpointPath(mode: MultimodalMode, imageEndpoint?: string): string {
  if (mode === 'video') return '/v1/video/generations'
  if (mode === 'image') return imageEndpoint ?? '/v1/images/generations'
  return '/v1/audio/speech'
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safe / 60)
  const remainder = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function formatElapsedDuration(elapsedMs: number): string {
  const safeMs = Math.max(0, elapsedMs)
  if (safeMs < 60_000) {
    return `${(safeMs / 1000).toFixed(1)}s`
  }
  const totalSeconds = Math.floor(safeMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

function computeStageProgressPercent(options: {
  elapsedMs: number
  mode: MultimodalMode
  layerDecomposition: boolean
  sizeTier: string
  partialPreviewCount: number
  expectedPartialImages: number
}): number {
  if (options.partialPreviewCount > 0) {
    const denominator = Math.max(
      options.partialPreviewCount + 1,
      options.expectedPartialImages + 1
    )
    return Math.min(
      94,
      Math.round(18 + (options.partialPreviewCount / denominator) * 76)
    )
  }
  const elapsedSec = Math.max(0, options.elapsedMs / 1000)
  let tauSeconds = 14
  if (options.mode === 'video') {
    tauSeconds = 28
  } else if (
    options.layerDecomposition ||
    options.sizeTier === '4K' ||
    options.sizeTier === '3K'
  ) {
    tauSeconds = 22
  }
  const curved = 1 - Math.exp(-elapsedSec / tauSeconds)
  return Math.min(92, Math.max(8, Math.round(8 + curved * 84)))
}

function getStageProgressPhaseKey(options: {
  elapsedMs: number
  mode: MultimodalMode
  layerDecomposition: boolean
}): string {
  const elapsedSec = options.elapsedMs / 1000
  if (options.mode === 'video') {
    if (elapsedSec < 3) return 'Submitting video generation request…'
    if (elapsedSec < 12) return 'Synthesizing video frames and motion…'
    return 'Encoding video output, please wait…'
  }
  if (options.layerDecomposition) {
    if (elapsedSec < 3) return 'Uploading image and analyzing layout…'
    if (elapsedSec < 12) {
      return 'Segmenting subject, background, and text layers…'
    }
    return 'Exporting transparent RGBA layers…'
  }
  if (elapsedSec < 2.5) return 'Request sent to model gateway…'
  if (elapsedSec < 8) return 'Composing layout and rendering image…'
  if (elapsedSec < 20) return 'Refining lighting, texture, and pixel details…'
  return 'Rendering high-resolution output, please wait…'
}

function extractShortLabel(url: string): string {
  const cleaned = url.split('?')[0] || url
  const parts = cleaned.split('/').filter(Boolean)
  return parts.at(-1) || cleaned
}

function getStageStatusLabel(
  status: 'idle' | 'running' | 'done' | 'error'
): string {
  if (status === 'running') return '生成中…'
  if (status === 'done') return '已完成'
  if (status === 'error') return '调用失败'
  return '就绪'
}

function getPromptPlaceholder(
  mode: MultimodalMode,
  layerDecomposition?: boolean
): string {
  if (mode === 'video') return '描述画面主体、动作、镜头运动与声音…'
  if (mode === 'image' && layerDecomposition) {
    return '可选：指定需要拆分的图层元素，留空将自动识别主体、背景与文字…'
  }
  if (mode === 'image') return '描述画面主体、光影、材质与构图…'
  return '输入要合成为拟真语音的文本内容…'
}

function getImageIntentLabelKey(
  intent: ImageRouteResolution['intent']
): string {
  if (intent === 'layer-decomposition') return 'Layer decomposition'
  if (intent === 'reference-generation') return 'Reference generation'
  if (intent === 'image-edit') return 'Image edit'
  return 'Text to Image'
}

function parseBoxQuad(
  raw: unknown
): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined
  const nums = raw.map((val) => Number(val))
  if (nums.some((val) => !Number.isFinite(val))) return undefined
  return [nums[0], nums[1], nums[2], nums[3]]
}

function parseBoundingBox(raw: unknown): LayerBoundingBox | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const absolute = parseBoxQuad(record.absolute)
  const normalized = parseBoxQuad(record.normalized)
  if (!absolute && !normalized) return undefined
  return { absolute, normalized }
}

function parseTextRecognition(raw: unknown): LayerTextRecognition | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (!text) return undefined
  const styles: LayerTextStyle[] = []
  if (Array.isArray(record.lines)) {
    for (const line of record.lines) {
      if (!line || typeof line !== 'object') continue
      const runs = (line as Record<string, unknown>).runs
      if (!Array.isArray(runs)) continue
      for (const run of runs) {
        if (!run || typeof run !== 'object') continue
        const rawStyle = (run as Record<string, unknown>).style
        if (!rawStyle || typeof rawStyle !== 'object') continue
        const styleRecord = rawStyle as Record<string, unknown>
        styles.push({
          similarFontFamily:
            typeof styleRecord.similar_font_family === 'string'
              ? styleRecord.similar_font_family
              : undefined,
          foregroundColor:
            typeof styleRecord.foreground_color === 'string'
              ? styleRecord.foreground_color
              : undefined,
          bold: styleRecord.bold === true,
          italic: styleRecord.italic === true,
          underline: styleRecord.underline === true,
          strikethrough: styleRecord.strikethrough === true,
          shadow: styleRecord.shadow === true,
          translucent: styleRecord.translucent === true,
        })
      }
    }
  }
  return { text, styles }
}

function extractGeneratedImagesFromPayload(
  payload: unknown,
  fallbackFormat: string
): GeneratedImageItem[] {
  if (!payload || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>
  const items: unknown[] = Array.isArray(record.data) ? record.data : []
  const results: GeneratedImageItem[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const itemFormat =
      typeof entry.output_format === 'string' && entry.output_format
        ? entry.output_format
        : fallbackFormat
    let url = ''
    if (typeof entry.url === 'string' && entry.url) {
      url = entry.url
    } else if (typeof entry.b64_json === 'string' && entry.b64_json) {
      const normalizedFormat = itemFormat.toLowerCase()
      let mimeSubtype = normalizedFormat
      if (normalizedFormat === 'svg') {
        mimeSubtype = 'svg+xml'
      } else if (normalizedFormat === 'jpg') {
        mimeSubtype = 'jpeg'
      }
      url = `data:image/${mimeSubtype};base64,${entry.b64_json}`
    }
    if (!url) continue
    const zIndex =
      typeof entry.z_index === 'number' && Number.isFinite(entry.z_index)
        ? entry.z_index
        : undefined
    const name =
      typeof entry.name === 'string' && entry.name.trim()
        ? entry.name.trim()
        : undefined
    const description =
      typeof entry.description === 'string' && entry.description.trim()
        ? entry.description.trim()
        : undefined
    const background =
      typeof entry.background === 'string' && entry.background.trim()
        ? entry.background.trim()
        : undefined
    let label: string | undefined = name
    if (!label && zIndex !== undefined) {
      label = zIndex === 0 ? 'Base' : `Layer #${zIndex}`
    }
    results.push({
      id: `${label ?? 'img'}-${url.slice(0, 64)}-${results.length + 1}`,
      url,
      label,
      size: typeof entry.size === 'string' ? entry.size : undefined,
      zIndex,
      name,
      description,
      background,
      boundingBox: parseBoundingBox(entry.bounding_box),
      textRecognition: parseTextRecognition(entry.text_recognition),
    })
  }
  if (results.length > 0) return results

  if (Array.isArray(record.candidates)) {
    const finalImages: GeneratedImageItem[] = []
    const thoughtImages: GeneratedImageItem[] = []
    for (const candidate of record.candidates) {
      if (!candidate || typeof candidate !== 'object') continue
      const content = (candidate as Record<string, unknown>).content as
        | Record<string, unknown>
        | undefined
      const parts = Array.isArray(content?.parts) ? content.parts : []
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue
        const entry = part as Record<string, unknown>
        const inlineData = (entry.inlineData ?? entry.inline_data) as
          | Record<string, unknown>
          | undefined
        if (
          !inlineData ||
          typeof inlineData !== 'object' ||
          typeof inlineData.data !== 'string' ||
          !inlineData.data.trim()
        ) {
          continue
        }
        const rawMime = inlineData.mimeType ?? inlineData.mime_type
        const mimeType =
          typeof rawMime === 'string' && rawMime.trim()
            ? rawMime.trim()
            : `image/${fallbackFormat.toLowerCase() === 'jpg' ? 'jpeg' : fallbackFormat.toLowerCase()}`
        const url = `data:${mimeType};base64,${inlineData.data.trim()}`
        const target = entry.thought === true ? thoughtImages : finalImages
        target.push({
          id: `gemini-img-${url.slice(0, 64)}-${target.length + 1}`,
          url,
        })
      }
    }
    return finalImages.length > 0 ? finalImages : thoughtImages
  }

  return results
}

function parseSseGeneratedImages(
  rawText: string,
  fallbackFormat: string
): GeneratedImageItem[] {
  const completedResults: GeneratedImageItem[] = []
  const partialResults: GeneratedImageItem[] = []
  const otherResults: GeneratedImageItem[] = []
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const dataStr = trimmed.slice(5).trim()
    if (!dataStr || dataStr === '[DONE]') continue
    try {
      const parsed: unknown = JSON.parse(dataStr)
      const batch = extractGeneratedImagesFromPayload(parsed, fallbackFormat)
      if (batch.length > 0) {
        otherResults.push(...batch)
        continue
      }
      if (parsed && typeof parsed === 'object') {
        const single = extractGeneratedImagesFromPayload(
          { data: [parsed] },
          fallbackFormat
        )
        const eventType = (parsed as Record<string, unknown>).type
        if (
          eventType === 'image_generation.completed' ||
          eventType === 'image_edit.completed'
        ) {
          completedResults.push(...single)
        } else if (
          eventType === 'image_generation.partial_image' ||
          eventType === 'image_edit.partial_image'
        ) {
          partialResults.push(...single)
        } else {
          otherResults.push(...single)
        }
      }
    } catch {
      // ignore non-JSON SSE keepalive lines
    }
  }
  if (completedResults.length > 0) return completedResults
  if (otherResults.length > 0) return otherResults
  return partialResults
}

function getVideoTaskLabel(task: 't2v' | 'i2v' | 'ref2v' | 'edit'): string {
  if (task === 'i2v') return '图生视频'
  if (task === 'ref2v') return '多参考生成'
  if (task === 'edit') return '视频编辑'
  return '文生视频'
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    if (
      record.error &&
      typeof record.error === 'object' &&
      'message' in record.error &&
      typeof (record.error as Record<string, unknown>).message === 'string'
    ) {
      return (record.error as Record<string, unknown>).message as string
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message
    }
  }
  return fallback
}

function StageArtwork(props: { mode: 'video' | 'image' }) {
  if (props.mode === 'video') {
    return (
      <svg
        className='create-stage-art'
        viewBox='0 0 560 300'
        preserveAspectRatio='xMidYMid slice'
        aria-hidden='true'
      >
        <circle
          cx='410'
          cy='80'
          r='150'
          fill='none'
          stroke='rgba(255,255,255,0.12)'
          strokeWidth='1'
        />
        <circle
          cx='410'
          cy='80'
          r='96'
          fill='none'
          stroke='rgba(255,255,255,0.1)'
          strokeWidth='1'
        />
        <rect
          x='84'
          y='96'
          width='392'
          height='108'
          rx='12'
          fill='rgba(12,10,9,0.22)'
          stroke='rgba(255,255,255,0.18)'
          strokeWidth='1'
        />
        {[96, 188, 280, 372].map((frameX) => (
          <rect
            key={frameX}
            x={frameX}
            y='116'
            width='82'
            height='68'
            rx='8'
            fill='rgba(255,255,255,0.05)'
            stroke='rgba(255,255,255,0.26)'
            strokeWidth='1'
          />
        ))}
        {Array.from({ length: 16 }, (_, slot) => 96 + slot * 24).map((dotX) => (
          <g key={dotX}>
            <rect
              x={dotX}
              y='103'
              width='10'
              height='6'
              rx='2'
              fill='rgba(255,255,255,0.28)'
            />
            <rect
              x={dotX}
              y='191'
              width='10'
              height='6'
              rx='2'
              fill='rgba(255,255,255,0.28)'
            />
          </g>
        ))}
      </svg>
    )
  }
  return (
    <svg
      className='create-stage-art'
      viewBox='0 0 560 300'
      preserveAspectRatio='xMidYMid slice'
      aria-hidden='true'
    >
      <circle
        cx='420'
        cy='74'
        r='138'
        fill='none'
        stroke='rgba(255,255,255,0.12)'
        strokeWidth='1'
      />
      <rect
        x='138'
        y='64'
        width='284'
        height='172'
        rx='14'
        fill='rgba(12,10,9,0.2)'
        stroke='rgba(255,255,255,0.24)'
        strokeWidth='1'
      />
      <circle cx='216' cy='124' r='20' fill='rgba(255,255,255,0.22)' />
      <path
        d='M162 210 L248 144 L312 190 L356 156 L402 210 Z'
        fill='rgba(255,255,255,0.14)'
      />
    </svg>
  )
}

export function MultimodalStudio(props: MultimodalStudioProps) {
  const { t } = useTranslation()
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null)
  const [inputView, setInputView] = useState<'form' | 'json'>('form')
  const [layerDecompositionActive, setLayerDecompositionActive] =
    useState(false)
  const syncFromJsonRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    setInputView('form')
    setLayerDecompositionActive(false)
  }, [props.mode])

  useEffect(() => {
    setLayerDecompositionActive(false)
  }, [props.sessionKey])

  const handleSelectInputView = (nextView: 'form' | 'json') => {
    if (nextView === inputView) return
    if (inputView === 'json' && nextView === 'form') {
      syncFromJsonRef.current?.()
    }
    setInputView(nextView)
  }

  const handleOpenKeyPicker = () => {
    if (inputView === 'json') {
      syncFromJsonRef.current?.()
      setInputView('form')
      window.setTimeout(() => props.onOpenKeyPicker?.(), 0)
      return
    }
    props.onOpenKeyPicker?.()
  }

  const promptOptional = props.mode === 'image' && layerDecompositionActive
  const promptMaxLength =
    props.mode === 'image'
      ? resolveImageModelProfile(props.currentModel?.model_name).maxPromptLength
      : 2000

  return (
    <div className='pg-workspace-grid' id='pg-workspace-grid'>
      <div className='pg-panel pg-config-panel'>
        <div className='pg-studio-panel-head'>
          <h2 className='pg-studio-panel-title'>
            {t(getModeTitleKey(props.mode))}
          </h2>
          <div
            className='pg-mode-tabs pg-mode-slider'
            role='tablist'
            aria-label={t('Input mode')}
            data-active={inputView}
          >
            <span className='pg-mode-slider-thumb' aria-hidden='true' />
            <button
              type='button'
              role='tab'
              aria-selected={inputView === 'form'}
              onClick={() => handleSelectInputView('form')}
              className={cn('pg-mode-tab', inputView === 'form' && 'is-active')}
            >
              {t('Form')}
            </button>
            <button
              type='button'
              role='tab'
              aria-selected={inputView === 'json'}
              onClick={() => handleSelectInputView('json')}
              className={cn('pg-mode-tab', inputView === 'json' && 'is-active')}
            >
              {t('JSON')}
            </button>
          </div>
        </div>

        <div className='pg-panel-scroll'>
          <div hidden={inputView === 'json'} className='pg-studio-top-fields'>
            {props.billing}
            <label className='pg-field'>
              <span className='pg-field-head'>
                <span className='pg-field-label'>
                  {t('Prompt')}
                  {promptOptional && (
                    <span className='pg-optional-tag'>{t('Optional')}</span>
                  )}
                </span>
                <span className='pg-char-count' aria-hidden='true'>
                  {props.draft.length} / {promptMaxLength}
                </span>
              </span>
              <Textarea
                className='pg-textarea'
                rows={4}
                value={props.draft}
                onChange={(event) => props.onDraftChange(event.target.value)}
                placeholder={getPromptPlaceholder(props.mode, promptOptional)}
              />
            </label>
          </div>

          {stage && (
            <MediaSession
              key={props.sessionKey}
              canSavePresets={props.canSavePresets}
              mode={props.mode}
              currentModel={props.currentModel}
              draft={props.draft}
              onDraftChange={props.onDraftChange}
              keyGuide={props.keyGuide}
              needsKeySelection={props.needsKeySelection}
              onOpenKeyPicker={handleOpenKeyPicker}
              priceQuote={props.priceQuote}
              statusNotice={props.statusNotice}
              preset={props.preset}
              billingKeyId={props.billingKeyId}
              onRunningChange={props.onRunningChange}
              inputView={inputView}
              onLayerDecompositionChange={setLayerDecompositionActive}
              syncFromJsonRef={syncFromJsonRef}
              stage={stage}
              footerSlot={footerSlot}
            />
          )}
        </div>

        <div ref={setFooterSlot} className='pg-studio-footer-slot' />
      </div>
      <div
        ref={setStage}
        className={cn(
          'pg-panel',
          props.currentModel ? 'pg-stage-panel' : 'pg-preview-panel'
        )}
      />
    </div>
  )
}

function MediaSession(
  props: Omit<MultimodalStudioProps, 'billing' | 'sessionKey'> & {
    inputView: 'form' | 'json'
    onLayerDecompositionChange: (active: boolean) => void
    syncFromJsonRef: MutableRefObject<(() => void) | null>
    stage: HTMLDivElement
    footerSlot: HTMLDivElement | null
  }
) {
  const { t } = useTranslation()
  const mode = props.mode
  const current = props.currentModel
  const prompt = props.draft
  const setPrompt = props.onDraftChange
  const { status } = useStatus()
  const baseUrl = resolveBaseUrl(status?.server_address)

  const hasModels = !!current
  const activeModel: MediaOption = {
    id: current?.model_name ?? '',
    vendor: current?.vendor_name ?? '',
  }

  const imageProfile = useMemo(
    () => resolveImageModelProfile(current?.model_name),
    [current?.model_name]
  )
  const useGeminiNative = useMemo(
    () =>
      mode === 'image' &&
      usesGeminiNativeImageEndpoint(
        imageProfile,
        current?.supported_endpoint_types
      ),
    [current?.supported_endpoint_types, imageProfile, mode]
  )
  const imagePreset =
    props.preset?.mode === 'image' ? props.preset.parameters : undefined
  const videoPreset =
    props.preset?.mode === 'video' ? props.preset.parameters : undefined
  const audioPreset =
    props.preset?.mode === 'audio' ? props.preset.parameters : undefined
  const [videoTask, setVideoTask] = useState<'t2v' | 'i2v' | 'ref2v' | 'edit'>(
    videoPreset?.videoTask ?? 't2v'
  )
  const [resolution, setResolution] = useState<'480p' | '720p' | '1080p'>(
    videoPreset?.resolution ?? '720p'
  )
  const [aspectRatio, setAspectRatio] = useState(
    videoPreset?.aspectRatio ?? '16:9'
  )
  const [duration, setDuration] = useState(videoPreset?.duration ?? 5)
  const [nativeAudio, setNativeAudio] = useState(
    videoPreset?.nativeAudio ?? true
  )
  const [cameraFixed, setCameraFixed] = useState(
    videoPreset?.cameraFixed ?? false
  )
  const [imageParams, setImageParams] = useState<ImageStudioParams>(() =>
    createDefaultImageParams(imageProfile, imagePreset)
  )
  const [voice, setVoice] = useState(audioPreset?.voice ?? 'marin')
  const [audioFormat, setAudioFormat] = useState<
    'mp3' | 'wav' | 'opus' | 'aac' | 'flac'
  >(audioPreset?.audioFormat ?? 'mp3')
  const [speed, setSpeed] = useState(audioPreset?.speed ?? 1)
  const [instructions, setInstructions] = useState(
    audioPreset?.instructions ?? ''
  )
  const [references, setReferences] = useState<ImageReferenceItem[]>([])
  const [jsonDraft, setJsonDraft] = useState('')
  const [jsonDirty, setJsonDirty] = useState(false)
  const [showRefInput, setShowRefInput] = useState(false)
  const [refInput, setRefInput] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const layerDecompositionEnabled =
    mode === 'image' &&
    imageProfile.supportsLayerDecomposition &&
    imageParams.layerDecomposition
  const { onLayerDecompositionChange } = props
  useEffect(() => {
    onLayerDecompositionChange(layerDecompositionEnabled)
  }, [layerDecompositionEnabled, onLayerDecompositionChange])

  const [runStatus, setRunStatus] = useState<
    'idle' | 'running' | 'done' | 'error'
  >('idle')
  const [runElapsedMs, setRunElapsedMs] = useState(0)
  const [partialPreviewImage, setPartialPreviewImage] =
    useState<GeneratedImageItem | null>(null)
  const [partialPreviewCount, setPartialPreviewCount] = useState(0)
  const { onRunningChange } = props
  const pendingRun = useRef<AbortController | null>(null)
  useEffect(() => () => pendingRun.current?.abort(), [])
  useEffect(() => {
    onRunningChange(runStatus === 'running')
    if (runStatus === 'running') return () => onRunningChange(false)
  }, [onRunningChange, runStatus])
  useEffect(() => {
    if (runStatus !== 'running') return
    const startedAt = Date.now()
    setRunElapsedMs(0)
    const timer = window.setInterval(() => {
      setRunElapsedMs(Date.now() - startedAt)
    }, 100)
    return () => window.clearInterval(timer)
  }, [runStatus])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [generatedImages, setGeneratedImages] = useState<GeneratedImageItem[]>(
    []
  )
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [generatedVideoUrl, setGeneratedVideoUrl] = useState<string | null>(
    null
  )
  const [videoTaskInfo, setVideoTaskInfo] = useState<{
    taskId: string
    statusText: string
  } | null>(null)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [isAudioPlaying, setIsAudioPlaying] = useState(false)
  const [audioProgress, setAudioProgress] = useState(0)
  const [audioDurationSec, setAudioDurationSec] = useState(6)
  const [sessionRuns, setSessionRuns] = useState<SessionRunRecord[]>([])
  const audioElementRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl)
      }
    }
  }, [audioUrl])

  const effectivePrompt = prompt.trim()
  const formImageRoute = useMemo(
    () =>
      resolveImageRoute({
        prompt: effectivePrompt,
        referenceCount: references.length,
        layerDecomposition: layerDecompositionEnabled,
        alwaysUseEditsWithReferences:
          imageProfile.referenceRoutingMode === 'always-edits',
      }),
    [
      effectivePrompt,
      imageProfile.referenceRoutingMode,
      layerDecompositionEnabled,
      references.length,
    ]
  )

  const payloadObject = useMemo(() => {
    if (props.mode === 'video') {
      return {
        model: activeModel.id,
        task: videoTask,
        prompt: effectivePrompt,
        resolution,
        ratio: aspectRatio,
        duration,
        generate_audio: nativeAudio,
        camera_fixed: cameraFixed,
        ...(references.length > 0
          ? { references: references.map((item) => item.url) }
          : {}),
      }
    }
    if (props.mode === 'image') {
      return buildImageRequestPayload({
        model: activeModel.id,
        prompt: effectivePrompt,
        references: references.map((item) => item.url),
        profile: imageProfile,
        params: imageParams,
        useGeminiNative,
      })
    }
    return {
      model: activeModel.id,
      voice,
      input: effectivePrompt,
      response_format: audioFormat,
      speed,
      ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
    }
  }, [
    activeModel.id,
    aspectRatio,
    audioFormat,
    cameraFixed,
    duration,
    effectivePrompt,
    imageParams,
    imageProfile,
    instructions,
    nativeAudio,
    props.mode,
    references,
    resolution,
    speed,
    useGeminiNative,
    videoTask,
    voice,
  ])

  const payloadJson = useMemo(
    () => JSON.stringify(payloadObject, null, 2),
    [payloadObject]
  )

  const activeJsonText =
    props.inputView === 'json' && jsonDirty ? jsonDraft : payloadJson
  const parsedJson = useMemo(
    () => parseEditedJsonPayload(activeJsonText),
    [activeJsonText]
  )

  const effectiveImageRoute = useMemo(() => {
    if (props.mode !== 'image') return formImageRoute
    if (props.inputView === 'json' && jsonDirty && parsedJson.ok) {
      const jsonPrompt = extractPromptFromImagePayload(parsedJson.value) ?? ''
      const jsonRefCount = extractImageReferenceCountFromPayload(
        parsedJson.value
      )
      const jsonLayerMode = parsedJson.value.layer_decomposition === true
      return resolveImageRoute({
        prompt: jsonPrompt,
        referenceCount: jsonRefCount,
        layerDecomposition: jsonLayerMode,
        alwaysUseEditsWithReferences:
          imageProfile.referenceRoutingMode === 'always-edits',
      })
    }
    return formImageRoute
  }, [
    formImageRoute,
    imageProfile.referenceRoutingMode,
    jsonDirty,
    parsedJson,
    props.inputView,
    props.mode,
  ])

  const resolvedImageEndpoint = useGeminiNative
    ? getGeminiImageEndpointPath(activeModel.id)
    : effectiveImageRoute.endpoint
  const endpointPath = getEndpointPath(
    props.mode,
    props.mode === 'image' ? resolvedImageEndpoint : undefined
  )

  let activePayloadForSend: Record<string, unknown> | null = payloadObject
  if (props.inputView === 'json') {
    activePayloadForSend = parsedJson.ok ? parsedJson.value : null
  }
  const activePayloadJson =
    props.inputView === 'json' ? activeJsonText : payloadJson

  props.syncFromJsonRef.current = () => {
    if (!jsonDirty || !parsedJson.ok) {
      setJsonDirty(false)
      setJsonDraft('')
      return
    }
    const record = parsedJson.value
    if (props.mode === 'image') {
      const extractedPrompt = extractPromptFromImagePayload(record)
      if (extractedPrompt !== undefined) {
        setPrompt(extractedPrompt)
      }
      const extractedRefs = extractReferencesFromPayload(record)
      if (extractedRefs !== undefined) {
        setReferences(
          extractedRefs.map((url, idx) => ({
            id: `ref-json-${Date.now()}-${idx}`,
            url,
          }))
        )
      } else {
        setReferences([])
      }
      setImageParams((prev) =>
        syncImageParamsFromJson(record, imageProfile, prev)
      )
    } else if (props.mode === 'video') {
      if (typeof record.prompt === 'string') setPrompt(record.prompt)
      if (
        record.resolution === '480p' ||
        record.resolution === '720p' ||
        record.resolution === '1080p'
      ) {
        setResolution(record.resolution)
      }
      if (
        record.ratio === '16:9' ||
        record.ratio === '9:16' ||
        record.ratio === '1:1' ||
        record.ratio === '4:3' ||
        record.ratio === '3:4' ||
        record.ratio === '21:9'
      ) {
        setAspectRatio(record.ratio)
      }
      if (typeof record.duration === 'number') {
        setDuration(Math.min(15, Math.max(4, Math.round(record.duration))))
      }
      if (typeof record.generate_audio === 'boolean') {
        setNativeAudio(record.generate_audio)
      }
      if (typeof record.camera_fixed === 'boolean') {
        setCameraFixed(record.camera_fixed)
      }
    } else {
      if (typeof record.input === 'string') setPrompt(record.input)
      if (
        record.voice === 'marin' ||
        record.voice === 'cedar' ||
        record.voice === 'alloy' ||
        record.voice === 'ash' ||
        record.voice === 'coral' ||
        record.voice === 'nova' ||
        record.voice === 'sage'
      ) {
        setVoice(record.voice)
      }
      if (
        record.response_format === 'mp3' ||
        record.response_format === 'wav' ||
        record.response_format === 'opus' ||
        record.response_format === 'aac' ||
        record.response_format === 'flac'
      ) {
        setAudioFormat(record.response_format)
      }
      if (typeof record.speed === 'number') {
        setSpeed(Math.min(2, Math.max(0.5, record.speed)))
      }
      if (typeof record.instructions === 'string') {
        setInstructions(record.instructions)
      }
    }
    setJsonDirty(false)
    setJsonDraft('')
  }

  const presetRequiresReference =
    mode === 'image' &&
    props.inputView === 'form' &&
    imagePreset?.imageTask === 'edit' &&
    references.length === 0
  const effectiveImageTask: 'generate' | 'edit' = presetRequiresReference
    ? 'edit'
    : effectiveImageRoute.task

  const layerNeedsSingleReference =
    mode === 'image' &&
    props.inputView === 'form' &&
    layerDecompositionEnabled &&
    references.length !== 1
  const videoNeedsReference =
    mode === 'video' &&
    props.inputView === 'form' &&
    videoTask !== 't2v' &&
    references.length === 0
  const insufficientReferences =
    presetRequiresReference || layerNeedsSingleReference || videoNeedsReference

  const customPixelValidation =
    mode === 'image' &&
    props.inputView === 'form' &&
    !layerDecompositionEnabled &&
    imageProfile.sizeSpec.supportsCustomPixels &&
    imageParams.sizeMode === 'pixels'
      ? validateImagePixelSize(imageParams.pixelSize, imageProfile)
      : null
  const invalidCustomPixels = Boolean(
    customPixelValidation && !customPixelValidation.valid
  )

  const supportedSceneModel =
    !!current &&
    supportsStudioTask(
      current,
      mode,
      mode === 'image' ? effectiveImageTask : videoTask
    )
  const selectedKey = props.billingKeyId
  const keyAllowed = !!selectedKey
  const jsonInvalid = props.inputView === 'json' && !parsedJson.ok

  const jsonHasPromptOrLayer = (() => {
    if (props.inputView !== 'json') return true
    if (!parsedJson.ok) return false
    if (mode === 'image') {
      if (parsedJson.value.layer_decomposition === true) return true
      const extracted = extractPromptFromImagePayload(parsedJson.value)
      return typeof extracted === 'string' && extracted.trim().length > 0
    }
    if (mode === 'audio') {
      return (
        typeof parsedJson.value.input === 'string' &&
        parsedJson.value.input.trim().length > 0
      )
    }
    return (
      typeof parsedJson.value.prompt === 'string' &&
      parsedJson.value.prompt.trim().length > 0
    )
  })()

  const promptReady =
    props.inputView === 'json'
      ? jsonHasPromptOrLayer
      : Boolean(effectivePrompt) || layerDecompositionEnabled

  let blockingReason: string | undefined
  if (jsonInvalid) {
    blockingReason = t(parsedJson.errorKey)
  } else if (!supportedSceneModel) {
    if (props.preset) {
      blockingReason = t('This model is not available for this preset.')
    } else if (mode === 'image') {
      blockingReason = t('This model does not have {{endpoint}} configured.', {
        endpoint: endpointPath,
      })
    } else {
      blockingReason = t('This model is not available for this preset.')
    }
  } else if (layerNeedsSingleReference) {
    blockingReason = t(
      'Layer decomposition requires exactly 1 reference image.'
    )
  } else if (insufficientReferences) {
    blockingReason = t('Add reference materials first ({{count}} required).', {
      count: 1,
    })
  } else if (customPixelValidation && !customPixelValidation.valid) {
    if (customPixelValidation.reason === 'format') {
      blockingReason = t(
        'Enter dimensions in WIDTHxHEIGHT format (e.g. 2048x2048).'
      )
    } else if (customPixelValidation.reason === 'multiple') {
      blockingReason = t(
        'Width and height must both be multiples of {{multiple}} px.',
        { multiple: imageProfile.pixelRange?.edgeMultiple ?? 16 }
      )
    } else if (customPixelValidation.reason === 'maxEdge') {
      blockingReason = t('Each edge must not exceed {{maxEdge}} px.', {
        maxEdge: imageProfile.pixelRange?.maxEdge ?? 3840,
      })
    } else if (customPixelValidation.reason === 'ratio') {
      blockingReason =
        imageProfile.pixelRange?.maxRatio === 3
          ? t('Aspect ratio must stay between 1:3 and 3:1.')
          : t('Aspect ratio must stay between 1:16 and 16:1.')
    } else {
      blockingReason = t(
        'Total pixels are outside the supported range for this model.'
      )
    }
  } else if (!keyAllowed) {
    blockingReason = t('Choose a key that allows this model and group.')
  }

  const curlCommand = useMemo(() => {
    const authHeaderLine = useGeminiNative
      ? '  -H "x-goog-api-key: $MAGIROUTER_API_KEY"'
      : '  -H "Authorization: Bearer $MAGIROUTER_API_KEY"'
    return `curl ${baseUrl}${endpointPath} \\\n${authHeaderLine} \\\n  -H "Content-Type: application/json" \\\n  -d '${activePayloadJson}'`
  }, [activePayloadJson, baseUrl, endpointPath, useGeminiNative])

  const copyWithFeedback = async (key: string, value: string) => {
    const copied = await copyToClipboard(value)
    if (!copied) return
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1800)
  }

  const maxImageReferences = layerDecompositionEnabled
    ? 1
    : imageProfile.maxReferences

  const appendReferenceItem = (url: string, name?: string) => {
    const cleaned = url.trim()
    const maxLimit = mode === 'image' ? maxImageReferences : 9
    if (!cleaned) return
    const entryId = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setReferences((prev) => {
      if (prev.length >= maxLimit) return prev
      return [...prev, { id: entryId, url: cleaned, name }]
    })
    if (
      mode === 'image' &&
      imageProfile.supportsSvgOutput &&
      imageParams.outputFormat === 'svg'
    ) {
      setImageParams((prev) =>
        prev.outputFormat === 'svg' ? { ...prev, outputFormat: 'png' } : prev
      )
    }
  }

  const addVideoReference = () => {
    const cleaned = refInput.trim()
    if (!cleaned || references.length >= 9) return
    appendReferenceItem(cleaned)
    setRefInput('')
    setShowRefInput(false)
  }

  const reorderReference = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= references.length ||
      toIndex >= references.length ||
      fromIndex === toIndex
    ) {
      return
    }
    setReferences((prev) => {
      const next = [...prev]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return next
    })
  }

  const moveReference = (index: number, direction: -1 | 1) => {
    reorderReference(index, index + direction)
  }

  const removeReference = (index: number) => {
    setReferences((prev) => prev.filter((_, itemIdx) => itemIdx !== index))
  }

  const handleReset = () => {
    setPrompt('')
    setResolution('720p')
    setAspectRatio('16:9')
    setDuration(5)
    setNativeAudio(true)
    setCameraFixed(false)
    setImageParams(createDefaultImageParams(imageProfile))
    setVoice('marin')
    setAudioFormat('mp3')
    setSpeed(1)
    setInstructions('')
    setReferences([])
    setJsonDirty(false)
    setJsonDraft('')
    setErrorMessage(null)
  }

  const handlePatchImageParams = (patch: Partial<ImageStudioParams>) => {
    setImageParams((prev) => ({ ...prev, ...patch }))
  }

  const appendRunRecord = (
    statusType: SessionRunRecord['status'],
    summary: string
  ) => {
    const now = new Date()
    const timeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    setSessionRuns((prev) => [
      {
        id: `run-${Date.now()}`,
        mode: props.mode,
        model: activeModel.id,
        status: statusType,
        summary,
        timeLabel,
      },
      ...prev.slice(0, 5),
    ])
  }

  const handleSubmit = async () => {
    if (
      pendingRun.current ||
      !selectedKey ||
      insufficientReferences ||
      invalidCustomPixels ||
      jsonInvalid ||
      !activePayloadForSend ||
      !supportedSceneModel ||
      !hasModels ||
      !promptReady
    ) {
      return
    }

    const request = new AbortController()
    pendingRun.current = request
    setRunStatus('running')
    setPartialPreviewImage(null)
    setPartialPreviewCount(0)
    setErrorMessage(null)
    const runStartedAt = Date.now()

    try {
      const apiKeyValue = await resolveApiKeyValue(selectedKey)
      const authHeader = `Bearer ${apiKeyValue}`
      if (request.signal.aborted) return
      if (props.mode === 'image') {
        const requestHeaders: Record<string, string> = useGeminiNative
          ? {
              'x-goog-api-key': apiKeyValue,
              'Content-Type': 'application/json',
            }
          : {
              Authorization: authHeader,
              'Content-Type': 'application/json',
            }
        const response = await fetch(endpointPath, {
          signal: request.signal,
          redirect: 'error',
          credentials: 'omit',
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify(activePayloadForSend),
        })
        const contentType = response.headers.get('content-type') ?? ''
        let items: GeneratedImageItem[] = []
        if (response.ok && contentType.includes('text/event-stream')) {
          if (response.body?.getReader) {
            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            let fullText = ''
            let lineBuffer = ''
            while (true) {
              const chunk = await reader.read()
              if (request.signal.aborted) return
              if (chunk.done) break
              const decoded = decoder.decode(chunk.value, { stream: true })
              fullText += decoded
              lineBuffer += decoded
              const lines = lineBuffer.split(/\r?\n/)
              lineBuffer = lines.pop() ?? ''
              for (const line of lines) {
                const trimmed = line.trim()
                if (!trimmed.startsWith('data:')) continue
                const dataStr = trimmed.slice(5).trim()
                if (!dataStr || dataStr === '[DONE]') continue
                try {
                  const parsed: unknown = JSON.parse(dataStr)
                  if (parsed && typeof parsed === 'object') {
                    const eventType = (parsed as Record<string, unknown>).type
                    if (
                      eventType === 'image_generation.partial_image' ||
                      eventType === 'image_edit.partial_image'
                    ) {
                      const partialItems = extractGeneratedImagesFromPayload(
                        { data: [parsed] },
                        imageParams.outputFormat
                      )
                      if (partialItems[0]) {
                        setPartialPreviewImage(partialItems[0])
                        setPartialPreviewCount((prev) => prev + 1)
                      }
                    }
                  }
                } catch {
                  // ignore incomplete or keepalive SSE lines
                }
              }
            }
            fullText += decoder.decode()
            if (request.signal.aborted) return
            items = parseSseGeneratedImages(fullText, imageParams.outputFormat)
          } else {
            const rawText = await response.text()
            if (request.signal.aborted) return
            items = parseSseGeneratedImages(rawText, imageParams.outputFormat)
          }
        } else {
          const json = await response.json().catch(() => null)
          if (request.signal.aborted) return
          if (!response.ok) {
            throw new Error(
              extractErrorMessage(json, `请求失败（HTTP ${response.status}）`)
            )
          }
          items = extractGeneratedImagesFromPayload(
            json,
            imageParams.outputFormat
          )
        }
        if (items.length === 0) {
          throw new Error('接口已返回成功，但未包含可预览的图像地址或 Base64。')
        }
        setGeneratedImages(items)
        setSelectedImageIndex(0)
        setPartialPreviewImage(null)
        setPartialPreviewCount(0)
        setRunStatus('done')
        const durationLabel = formatElapsedDuration(Date.now() - runStartedAt)
        const activeSize = getActiveImageSize(imageProfile, imageParams)
        const sizeLabel =
          activeSize === 'auto' && imageProfile.isGeminiImage
            ? `${imageParams.sizeTier} · ${t('Auto')}`
            : activeSize
        appendRunRecord(
          'done',
          `生成 ${items.length} 张图像 · ${sizeLabel} · ${durationLabel}`
        )
        return
      }

      if (props.mode === 'audio') {
        const response = await fetch(endpointPath, {
          signal: request.signal,
          redirect: 'error',
          credentials: 'omit',
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(activePayloadForSend),
        })
        if (!response.ok) {
          const errJson = await response.json().catch(() => null)
          throw new Error(
            extractErrorMessage(errJson, `请求失败（HTTP ${response.status}）`)
          )
        }
        const blob = await response.blob()
        if (request.signal.aborted) return
        const nextObjectUrl = URL.createObjectURL(blob)
        setAudioUrl(nextObjectUrl)
        setAudioProgress(0)
        setIsAudioPlaying(false)
        setRunStatus('done')
        appendRunRecord(
          'done',
          `合成成功 · ${voice} · ${audioFormat.toUpperCase()}`
        )
        return
      }

      const response = await fetch(endpointPath, {
        signal: request.signal,
        redirect: 'error',
        credentials: 'omit',
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(activePayloadForSend),
      })
      const json = await response.json().catch(() => null)
      if (request.signal.aborted) return
      if (!response.ok) {
        throw new Error(
          extractErrorMessage(json, `请求失败（HTTP ${response.status}）`)
        )
      }
      const directUrl =
        json?.url ||
        json?.data?.[0]?.url ||
        json?.video_url ||
        json?.output?.url ||
        null
      const taskId = String(
        json?.task_id || json?.id || json?.data?.task_id || ''
      )
      if (typeof directUrl === 'string' && directUrl) {
        setGeneratedVideoUrl(directUrl)
        setVideoTaskInfo(null)
        setRunStatus('done')
        appendRunRecord('done', `视频生成完成 · ${resolution} · ${duration}s`)
      } else {
        const safeTaskId = taskId || 'submitted'
        const statusText = String(json?.status || 'IN_PROGRESS')
        setGeneratedVideoUrl(null)
        setVideoTaskInfo({ taskId: safeTaskId, statusText })
        setRunStatus('done')
        appendRunRecord('queued', `异步任务已提交 · ${safeTaskId}`)
      }
    } catch (caughtError) {
      if (request.signal.aborted) return
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : '调用失败，请检查密钥权限、余额或模型分组配置。'
      setRunStatus('error')
      setErrorMessage(message)
      appendRunRecord('error', message)
    } finally {
      pendingRun.current = null
    }
  }

  const handleCancelRun = () => {
    if (!pendingRun.current) return
    pendingRun.current.abort()
    pendingRun.current = null
    setPartialPreviewImage(null)
    setPartialPreviewCount(0)
    const hasExistingOutput =
      (mode === 'image' && generatedImages.length > 0) ||
      (mode === 'video' && Boolean(generatedVideoUrl || videoTaskInfo)) ||
      (mode === 'audio' && Boolean(audioUrl))
    setRunStatus(hasExistingOutput ? 'done' : 'idle')
  }

  const handleToggleAudioPlay = () => {
    const audioEl = audioElementRef.current
    if (!audioEl || !audioUrl) return
    if (isAudioPlaying) {
      audioEl.pause()
      setIsAudioPlaying(false)
    } else {
      void audioEl.play()
      setIsAudioPlaying(true)
    }
  }

  const showVideoReferenceZone = props.mode === 'video' && videoTask !== 't2v'

  const stageStatusLabel = getStageStatusLabel(runStatus)
  const elapsedDisplay = formatElapsedDuration(runElapsedMs)
  const expectedPartialImages =
    mode === 'image' && imageProfile.supportsStream && imageParams.stream
      ? imageParams.partialImages
      : 0
  const stageProgressPercent = computeStageProgressPercent({
    elapsedMs: runElapsedMs,
    mode,
    layerDecomposition: layerDecompositionEnabled,
    sizeTier: imageParams.sizeTier,
    partialPreviewCount,
    expectedPartialImages,
  })
  let stageProgressPhase = t(
    getStageProgressPhaseKey({
      elapsedMs: runElapsedMs,
      mode,
      layerDecomposition: layerDecompositionEnabled,
    })
  )
  if (partialPreviewCount > 0) {
    stageProgressPhase =
      expectedPartialImages > 0
        ? t('Rendering preview frame {{current}} / {{total}}…', {
            current: partialPreviewCount,
            total: Math.max(partialPreviewCount, expectedPartialImages),
          })
        : t('Received {{count}} streaming preview frame(s)…', {
            count: partialPreviewCount,
          })
  }

  const activeImageSize = getActiveImageSize(imageProfile, imageParams)
  const imageIntentLabel = t(getImageIntentLabelKey(effectiveImageRoute.intent))
  const videoStageBadge = `VIDEO · ${getVideoTaskLabel(videoTask)} · ${resolution}`
  const imageStageBadge =
    imageProfile.isSeedream || imageProfile.isGeminiImage
      ? `IMAGE · ${imageIntentLabel} · ${imageProfile.family}`
      : `IMAGE · ${imageIntentLabel} · ${imageParams.quality}`
  const stageModeBadge = mode === 'video' ? videoStageBadge : imageStageBadge
  let imageStageSpec: string
  if (imageProfile.isGeminiImage) {
    const ratioDisplay =
      imageParams.aspectRatio === 'auto'
        ? t('Auto')
        : `${imageParams.aspectRatio} · ${formatPixelDisplay(activeImageSize)}`
    imageStageSpec = [imageParams.sizeTier, ratioDisplay]
      .filter(Boolean)
      .join(' · ')
  } else if (imageProfile.isSeedream) {
    imageStageSpec = [
      activeImageSize,
      imageProfile.outputFormats.length > 0
        ? imageParams.outputFormat.toUpperCase()
        : null,
      imageParams.responseFormat,
    ]
      .filter(Boolean)
      .join(' · ')
  } else {
    imageStageSpec = [
      activeImageSize,
      imageProfile.maxImageCount > 1
        ? t('{{count}} image(s)', {
            count:
              imageParams.outputFormat === 'svg' ? 1 : imageParams.imageCount,
          })
        : null,
      imageProfile.outputFormats.length > 0
        ? imageParams.outputFormat.toUpperCase()
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const estSpeechSeconds = Math.max(
    3,
    Math.round(effectivePrompt.length / 4.2 / speed)
  )
  const displayDurationSec = audioUrl ? audioDurationSec : estSpeechSeconds
  const activeWaveBars = Math.round(audioProgress * AUDIO_WAVE_HEIGHTS.length)
  const activePreviewImage =
    generatedImages[selectedImageIndex] ?? generatedImages[0]
  const isLayerOutput =
    mode === 'image' &&
    generatedImages.length > 0 &&
    isLayerDecompositionOutput(generatedImages)
  let stageIdleDescription =
    '调整左侧参数会同步更新规格、预估费用与请求体；提交后将使用所选密钥真实调用网关并写入日志。'
  if (videoTaskInfo) {
    stageIdleDescription = `当前状态：${videoTaskInfo.statusText}。异步渲染结果与真实扣费明细将自动写入调用日志。`
  } else if (mode === 'image' && layerDecompositionEnabled) {
    stageIdleDescription = t(
      'Layer decomposition splits 1 reference image into a base canvas plus transparent RGBA layers with coordinates and optional OCR text.'
    )
  }

  const jsonEditorView = (
    <div className='pg-json-panel'>
      <div className='pg-json-toolbar'>
        <code className='pg-json-endpoint'>
          POST {baseUrl}
          {endpointPath}
        </code>
        <div className='pg-json-toolbar-actions'>
          {jsonDirty && (
            <button
              type='button'
              className='el-btn el-btn-xs el-btn-ghost'
              onClick={() => {
                setJsonDirty(false)
                setJsonDraft('')
              }}
            >
              <RotateCcw size={12} aria-hidden='true' />
              <span>{t('Sync from form')}</span>
            </button>
          )}
          <button
            type='button'
            className='el-btn el-btn-xs el-btn-white'
            onClick={() => void copyWithFeedback('json', activeJsonText)}
          >
            {copiedKey === 'json' ? t('Copied') : t('Copy JSON')}
          </button>
          <button
            type='button'
            className='el-btn el-btn-xs el-btn-white'
            onClick={() => void copyWithFeedback('curl', curlCommand)}
          >
            {copiedKey === 'curl' ? t('Copied') : t('Copy cURL')}
          </button>
        </div>
      </div>

      <JsonCodeEditor
        value={activeJsonText}
        onChange={(nextValue) => {
          setJsonDraft(nextValue)
          setJsonDirty(true)
        }}
        ariaLabel={t('Request body JSON')}
        heightClassName='pg-json-code-editor-area'
        className='pg-json-code-editor'
      />

      {!parsedJson.ok && (
        <p className='pg-field-error' role='alert'>
          {t(parsedJson.errorKey)}
        </p>
      )}
    </div>
  )

  const canSubmitRequest =
    runStatus !== 'running' &&
    hasModels &&
    promptReady &&
    keyAllowed &&
    !insufficientReferences &&
    !invalidCustomPixels &&
    !jsonInvalid &&
    supportedSceneModel

  const showSelectKeyAction = Boolean(props.needsKeySelection && !keyAllowed)

  const renderPrimaryActionButton = (compactEmpty?: boolean) => {
    if (showSelectKeyAction) {
      return (
        <button
          type='button'
          className={cn(
            'el-btn el-btn-primary pg-generate-btn',
            compactEmpty && 'w-full justify-center'
          )}
          onClick={() => props.onOpenKeyPicker?.()}
        >
          <KeyRound size={14} aria-hidden='true' />
          <span>{t('Select API key')}</span>
        </button>
      )
    }
    if (!hasModels) {
      return (
        <Button type='button' disabled>
          {t('Generate')}
        </Button>
      )
    }
    return (
      <button
        type='button'
        disabled={!canSubmitRequest}
        className='el-btn el-btn-primary pg-generate-btn'
        onClick={() => void handleSubmit()}
      >
        {runStatus === 'running' ? (
          <>
            <Loader2 size={14} className='animate-spin' />
            <span>{t('Generating...')}</span>
          </>
        ) : (
          <span>{t('Generate')} →</span>
        )}
      </button>
    )
  }

  if (!hasModels) {
    return (
      <>
        {props.inputView === 'json' ? (
          jsonEditorView
        ) : (
          <div className='pg-empty-multimodal'>
            {props.statusNotice}
            {props.keyGuide}
            {renderPrimaryActionButton(true)}
          </div>
        )}
        {props.inputView === 'json' &&
          props.footerSlot &&
          createPortal(
            <div className='pg-cost-footer'>
              {props.keyGuide}
              {renderPrimaryActionButton(true)}
            </div>,
            props.footerSlot
          )}
        {createPortal(
          <div className='pg-empty-preview'>
            <span>{t('Output Preview')}</span>
          </div>,
          props.stage
        )}
      </>
    )
  }

  const capturePreset = () => {
    const model = activeModel.id
    if (mode === 'image') {
      const currentImageSize = getActiveImageSize(imageProfile, imageParams)
      const normalizedPresetSize: '1024x1024' | '1024x1536' | '1536x1024' =
        currentImageSize === '1024x1024' ||
        currentImageSize === '1024x1536' ||
        currentImageSize === '1536x1024'
          ? currentImageSize
          : '1536x1024'
      const normalizedCount: 1 | 2 | 4 =
        imageParams.imageCount === 2 || imageParams.imageCount === 4
          ? imageParams.imageCount
          : 1
      let normalizedQuality: 'auto' | 'low' | 'medium' | 'high' = 'high'
      if (
        imageParams.quality === 'auto' ||
        imageParams.quality === 'low' ||
        imageParams.quality === 'medium' ||
        imageParams.quality === 'high'
      ) {
        normalizedQuality = imageParams.quality
      } else if (imageParams.quality === 'standard') {
        normalizedQuality = 'medium'
      }
      const normalizedFormat: 'png' | 'jpeg' | 'webp' =
        imageParams.outputFormat === 'jpeg' ||
        imageParams.outputFormat === 'webp'
          ? imageParams.outputFormat
          : 'png'
      return {
        mode,
        model,
        prompt,
        parameters: {
          imageTask: effectiveImageTask,
          imageSize: normalizedPresetSize,
          quality: normalizedQuality,
          imageCount: normalizedCount,
          imageFormat: normalizedFormat,
        },
      }
    }
    if (mode === 'audio') {
      return {
        mode,
        model,
        prompt,
        parameters: {
          voice,
          audioFormat,
          speed,
          ...(instructions.trim() ? { instructions } : {}),
        },
      }
    }
    if (videoTask === 'edit') return null
    return {
      mode,
      model,
      prompt,
      parameters: {
        videoTask,
        resolution,
        aspectRatio,
        duration,
        nativeAudio,
        cameraFixed,
      },
    }
  }

  return (
    <>
      {props.inputView === 'form' ? (
        <div className='pg-form-body'>
          {props.mode === 'image' && maxImageReferences > 0 && (
            <ImageReferenceSlots
              references={references}
              maxReferences={maxImageReferences}
              layerDecomposition={layerDecompositionEnabled}
              disabled={runStatus === 'running'}
              onAddUrl={appendReferenceItem}
              onReorder={reorderReference}
              onRemove={removeReference}
            />
          )}

          <div className='pg-params-stack'>
            {props.mode === 'video' && (
              <div className='pg-field'>
                <span className='pg-field-label'>生成方式</span>
                <div className='pg-seg-row'>
                  {(
                    [
                      ['t2v', '文生视频'],
                      ['i2v', '图生视频'],
                      ['ref2v', '多参考生成'],
                      ['edit', '视频编辑'],
                    ] as const
                  ).map(([modeKey, label]) => (
                    <button
                      key={modeKey}
                      type='button'
                      onClick={() => setVideoTask(modeKey)}
                      className={cn(
                        'pg-seg-btn',
                        videoTask === modeKey && 'is-active'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showVideoReferenceZone && (
              <div className='pg-upload-zone'>
                <div className='pg-upload-top'>
                  <span className='pg-upload-lead'>
                    <ImageIcon size={14} />
                    <span className='pg-upload-name'>参考素材</span>
                    <span
                      className='pg-upload-info'
                      title='最多 9 个参考链接，可使用 ↑ / ↓ 调整顺序并在提示词中按序号引用'
                    >
                      ?
                    </span>
                  </span>
                  <span className='pg-upload-actions'>
                    <span className='pg-char-count'>
                      {references.length} / 9
                    </span>
                    <button
                      type='button'
                      className='pg-icon-btn'
                      disabled={references.length >= 9}
                      aria-label='添加参考素材'
                      title='添加参考素材链接'
                      onClick={() => setShowRefInput((prev) => !prev)}
                    >
                      <Plus size={13} />
                    </button>
                  </span>
                </div>

                {showRefInput && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type='url'
                      className='pg-input'
                      style={{ height: '30px', fontSize: '11.5px' }}
                      placeholder='粘贴图片 / 视频链接后回车'
                      value={refInput}
                      onChange={(event) => setRefInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          addVideoReference()
                        }
                      }}
                    />
                    <button
                      type='button'
                      className='el-btn el-btn-xs el-btn-primary'
                      onClick={addVideoReference}
                    >
                      添加
                    </button>
                  </div>
                )}

                {references.length > 0 && (
                  <div className='pg-asset-chips'>
                    {references.map((entry, entryIdx) => (
                      <span key={entry.id} className='pg-asset-chip'>
                        <span className='pg-asset-idx'>#{entryIdx + 1}</span>
                        <span className='pg-asset-name' title={entry.url}>
                          {extractShortLabel(entry.url)}
                        </span>
                        <button
                          type='button'
                          className='pg-asset-move'
                          disabled={entryIdx === 0}
                          aria-label='上移'
                          onClick={() => moveReference(entryIdx, -1)}
                        >
                          <ArrowUp size={10} />
                        </button>
                        <button
                          type='button'
                          className='pg-asset-move'
                          disabled={entryIdx === references.length - 1}
                          aria-label='下移'
                          onClick={() => moveReference(entryIdx, 1)}
                        >
                          <ArrowDown size={10} />
                        </button>
                        <button
                          type='button'
                          className='pg-asset-chip-x'
                          aria-label='删除'
                          onClick={() => removeReference(entryIdx)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {props.mode === 'video' && (
              <>
                <div className='pg-field'>
                  <span className='pg-field-label'>分辨率</span>
                  <div className='pg-seg-row'>
                    {(['480p', '720p', '1080p'] as const).map((item) => (
                      <button
                        key={item}
                        type='button'
                        onClick={() => setResolution(item)}
                        className={cn(
                          'pg-seg-btn',
                          resolution === item && 'is-active'
                        )}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>

                <div className='pg-field'>
                  <span className='pg-field-label'>画幅比例</span>
                  <div className='pg-seg-row'>
                    {(
                      ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const
                    ).map((ratio) => (
                      <button
                        key={ratio}
                        type='button'
                        onClick={() => setAspectRatio(ratio)}
                        className={cn(
                          'pg-seg-btn',
                          aspectRatio === ratio && 'is-active'
                        )}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>

                <div className='pg-field'>
                  <div className='pg-field-head'>
                    <span className='pg-field-label'>时长</span>
                    <span className='pg-slider-val'>{duration}s</span>
                  </div>
                  <input
                    type='range'
                    min={4}
                    max={15}
                    step={1}
                    value={duration}
                    onChange={(event) =>
                      setDuration(Number(event.target.value))
                    }
                    className='w-full accent-black dark:accent-white'
                  />
                </div>

                <div className='pg-toggle-grid'>
                  <label className='pg-toggle-item cursor-pointer'>
                    <span>生成原生音频</span>
                    <input
                      type='checkbox'
                      checked={nativeAudio}
                      onChange={(event) => setNativeAudio(event.target.checked)}
                      className='size-4 accent-black dark:accent-white'
                    />
                  </label>
                  <label className='pg-toggle-item cursor-pointer'>
                    <span>固定镜头</span>
                    <input
                      type='checkbox'
                      checked={cameraFixed}
                      onChange={(event) => setCameraFixed(event.target.checked)}
                      className='size-4 accent-black dark:accent-white'
                    />
                  </label>
                </div>
              </>
            )}

            {props.mode === 'image' && (
              <ImageParameterControls
                profile={imageProfile}
                params={imageParams}
                referenceCount={references.length}
                useGeminiNative={useGeminiNative}
                disabled={runStatus === 'running'}
                onChange={handlePatchImageParams}
              />
            )}

            {props.mode === 'audio' && (
              <>
                <div className='pg-field'>
                  <span className='pg-field-label'>音色 (Voice)</span>
                  <div className='pg-seg-row'>
                    {(
                      [
                        'marin',
                        'cedar',
                        'alloy',
                        'ash',
                        'coral',
                        'nova',
                        'sage',
                      ] as const
                    ).map((voiceName) => (
                      <button
                        key={voiceName}
                        type='button'
                        onClick={() => setVoice(voiceName)}
                        className={cn(
                          'pg-seg-btn',
                          voice === voiceName && 'is-active'
                        )}
                      >
                        {voiceName}
                      </button>
                    ))}
                  </div>
                </div>

                <div className='pg-field'>
                  <span className='pg-field-label'>音频格式</span>
                  <div className='pg-seg-row'>
                    {(['mp3', 'wav', 'opus', 'aac', 'flac'] as const).map(
                      (fmt) => (
                        <button
                          key={fmt}
                          type='button'
                          onClick={() => setAudioFormat(fmt)}
                          className={cn(
                            'pg-seg-btn',
                            audioFormat === fmt && 'is-active'
                          )}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className='pg-field'>
                  <div className='pg-field-head'>
                    <span className='pg-field-label'>语速</span>
                    <span className='pg-slider-val'>{speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type='range'
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={speed}
                    onChange={(event) => setSpeed(Number(event.target.value))}
                    className='w-full accent-black dark:accent-white'
                  />
                </div>

                <div className='pg-field'>
                  <span className='pg-field-label'>语气指令（可选）</span>
                  <input
                    type='text'
                    className='pg-input'
                    value={instructions}
                    onChange={(event) => setInstructions(event.target.value)}
                    placeholder='例如：平稳专业、略带温暖播报语气'
                  />
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        jsonEditorView
      )}

      {props.footerSlot &&
        createPortal(
          <div className='pg-cost-footer'>
            <div className='pg-cost-footer-row'>
              <button
                type='button'
                className='el-btn el-btn-xs el-btn-ghost'
                onClick={handleReset}
              >
                {t('Reset')}
              </button>
              <div className='pg-cost-footer-right'>
                {props.priceQuote}
                {renderPrimaryActionButton()}
              </div>
            </div>
            {props.keyGuide}
            {keyAllowed && blockingReason && (
              <p className='el-body-sm' role='status'>
                {blockingReason}
              </p>
            )}
          </div>,
          props.footerSlot
        )}
      {createPortal(
        <>
          <div className='pg-panel-head'>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  fontSize: '14px',
                  fontWeight: 500,
                  color: 'var(--ink-strong)',
                }}
              >
                预览输出
              </span>
              <span className='channel-status-pill'>
                <span
                  className={cn(
                    'dash-gs-dot',
                    runStatus === 'running' && 'is-running'
                  )}
                />
                <span className='tabular-nums'>
                  {runStatus === 'running'
                    ? `${stageStatusLabel} · ${elapsedDisplay}`
                    : stageStatusLabel}
                </span>
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span
                className='console-head-meta tabular-nums'
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                POST {endpointPath}
              </span>
              <button
                type='button'
                className='el-btn el-btn-xs el-btn-white'
                onClick={() => void copyWithFeedback('stage-curl', curlCommand)}
              >
                {copiedKey === 'stage-curl' ? '已复制' : '复制 cURL'}
              </button>
              {props.canSavePresets && (
                <SavePresetAction
                  available={supportedSceneModel}
                  capture={capturePreset}
                  className='pg-stage-preset-btn'
                />
              )}
            </div>
          </div>

          {errorMessage && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '10px 14px',
                borderRadius: '12px',
                background: 'rgba(250, 64, 40, 0.08)',
                color: 'var(--ink-strong)',
                fontSize: '12.5px',
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <AlertCircle
                  size={15}
                  style={{ color: '#FA4028', flexShrink: 0 }}
                />
                <span>{errorMessage}</span>
              </span>
              {!selectedKey && (
                <Link to='/keys' className='el-btn el-btn-xs el-btn-white'>
                  管理密钥
                </Link>
              )}
            </div>
          )}

          {(() => {
            if (mode === 'audio') {
              return (
                <div className='pg-audio-stage' id='pg-audio-stage'>
                  <div className='pg-audio-head'>
                    <div className='pg-audio-identity'>
                      <span
                        className={cn(
                          'pg-audio-orb',
                          isAudioPlaying && 'is-playing'
                        )}
                      >
                        <AudioLines size={18} />
                      </span>
                      <div>
                        <div className='pg-audio-title'>音色 · {voice}</div>
                        <div className='pg-audio-sub'>
                          {activeModel.id} · 拟真语音合成工作台
                        </div>
                      </div>
                    </div>
                    <div className='pg-audio-pills'>
                      <span className='el-pill tabular-nums'>
                        {audioFormat.toUpperCase()}
                      </span>
                      <span className='el-pill tabular-nums'>
                        {speed.toFixed(2)}x
                      </span>
                      <span className='el-pill tabular-nums'>
                        ~{formatClock(displayDurationSec)}
                      </span>
                    </div>
                  </div>

                  <div className='pg-audio-player'>
                    <div className='pg-audio-wave-row'>
                      <button
                        type='button'
                        className='pg-audio-play-btn'
                        disabled={!audioUrl}
                        aria-label={isAudioPlaying ? '暂停音频' : '播放音频'}
                        title={
                          audioUrl ? '播放或暂停音频' : '请先点击提交生成语音'
                        }
                        onClick={handleToggleAudioPlay}
                      >
                        {isAudioPlaying ? (
                          <Pause size={16} />
                        ) : (
                          <Play size={16} />
                        )}
                      </button>
                      <div className='pg-audio-wave'>
                        {AUDIO_WAVE_HEIGHTS.map((heightPct, barIdx) => (
                          <span
                            key={`wave-bar-${barIdx + 1}-${heightPct}`}
                            className={cn(
                              'pg-audio-bar',
                              barIdx < activeWaveBars && 'is-played'
                            )}
                            style={{ height: `${heightPct}%` }}
                          />
                        ))}
                      </div>
                      <span className='pg-audio-time'>
                        {formatClock(audioProgress * displayDurationSec)} /{' '}
                        {formatClock(displayDurationSec)}
                      </span>
                    </div>

                    {audioUrl && (
                      <audio
                        ref={audioElementRef}
                        src={audioUrl}
                        onLoadedMetadata={(event) => {
                          const secs = event.currentTarget.duration
                          if (Number.isFinite(secs) && secs > 0) {
                            setAudioDurationSec(secs)
                          }
                        }}
                        onTimeUpdate={(event) => {
                          const current = event.currentTarget.currentTime
                          const total = event.currentTarget.duration
                          if (Number.isFinite(total) && total > 0) {
                            setAudioProgress(current / total)
                          }
                        }}
                        onEnded={() => {
                          setIsAudioPlaying(false)
                          setAudioProgress(1)
                        }}
                        className='w-full'
                        controls
                      />
                    )}

                    <div className='pg-audio-transport'>
                      <span className='pg-field-hint'>
                        {audioUrl
                          ? '语音已通过当前密钥实时合成，可直接试听或下载。'
                          : '点击左侧「提交生成 →」将实时调用 /v1/audio/speech 合成可播放音频。'}
                      </span>
                      {audioUrl && (
                        <a
                          href={audioUrl}
                          download={`magirouter-${voice}.${audioFormat}`}
                          className='el-btn el-btn-xs el-btn-white'
                        >
                          <Download size={12} />
                          <span>下载 {audioFormat.toUpperCase()}</span>
                        </a>
                      )}
                    </div>
                  </div>

                  <div className='pg-audio-card'>
                    <div className='pg-audio-card-head'>
                      <span>
                        待合成朗读脚本 · {effectivePrompt.length} 字符
                      </span>
                      <button
                        type='button'
                        className='el-btn el-btn-xs el-btn-white'
                        onClick={() =>
                          void copyWithFeedback('audio-script', effectivePrompt)
                        }
                      >
                        {copiedKey === 'audio-script' ? '已复制' : '复制文案'}
                      </button>
                    </div>
                    <p className='pg-audio-script'>{effectivePrompt}</p>
                    {instructions.trim() && (
                      <div className='pg-audio-cue'>
                        语气指令：{instructions.trim()}
                      </div>
                    )}
                  </div>
                </div>
              )
            }
            if (isLayerOutput && runStatus !== 'running') {
              return (
                <ImageLayerInspector
                  items={generatedImages}
                  selectedIndex={selectedImageIndex}
                  outputFormat={imageParams.outputFormat}
                  onSelectIndex={setSelectedImageIndex}
                />
              )
            }
            const isStageRunning = runStatus === 'running'
            const runningBackdropImage =
              mode === 'image'
                ? (partialPreviewImage ?? activePreviewImage ?? null)
                : null
            const runningStatusTitle = (() => {
              if (mode === 'video') return t('Generating video…')
              if (layerDecompositionEnabled) return t('Decomposing layers…')
              return t('Generating image…')
            })()
            return (
              <div
                className={cn(
                  'create-stage-box',
                  isStageRunning && 'is-running'
                )}
                id='create-stage-box'
              >
                {isStageRunning && (
                  <>
                    {runningBackdropImage ? (
                      <img
                        src={runningBackdropImage.url}
                        alt={runningBackdropImage.label || effectivePrompt}
                        className={cn(
                          'create-stage-art bg-black/80 object-contain',
                          partialPreviewImage
                            ? 'pg-stage-art-partial'
                            : 'pg-stage-art-generating'
                        )}
                      />
                    ) : (
                      <StageArtwork mode={mode} />
                    )}
                    <div className='pg-stage-aurora' aria-hidden='true' />
                    <div className='pg-stage-shimmer' aria-hidden='true' />
                    <div className='create-stage-scrim pg-stage-running-scrim' />

                    <div className='pg-stage-running-top'>
                      <span className='sr-card-route-tag pg-stage-live-badge'>
                        <span
                          className='pg-stage-live-dot'
                          aria-hidden='true'
                        />
                        <span>{stageModeBadge}</span>
                      </span>
                      <span
                        className='sr-card-route-tag pg-stage-timer-pill tabular-nums'
                        data-testid='pg-stage-elapsed-pill'
                      >
                        <Clock size={12} aria-hidden='true' />
                        <span>
                          {t('Elapsed {{time}}', { time: elapsedDisplay })}
                        </span>
                      </span>
                    </div>

                    <div
                      className='pg-stage-running-hud'
                      data-testid='pg-stage-running-overlay'
                      role='status'
                      aria-live='polite'
                    >
                      <div className='pg-stage-orbit' aria-hidden='true'>
                        <span className='pg-stage-orbit-ring' />
                        <Sparkles size={18} className='pg-stage-orbit-icon' />
                      </div>
                      <div className='pg-stage-running-title'>
                        {runningStatusTitle}
                      </div>
                      <div
                        className='pg-stage-running-clock tabular-nums'
                        data-testid='pg-stage-elapsed-clock'
                      >
                        {elapsedDisplay}
                      </div>
                      <p className='pg-stage-running-phase'>
                        {stageProgressPhase}
                      </p>
                      <div className='pg-stage-progress-wrap'>
                        <div
                          className='pg-stage-progress-track'
                          role='progressbar'
                          aria-label={t('Task progress')}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={stageProgressPercent}
                        >
                          <div
                            className='pg-stage-progress-fill'
                            style={{ width: `${stageProgressPercent}%` }}
                          />
                        </div>
                        <span className='pg-stage-progress-pct tabular-nums'>
                          {stageProgressPercent}%
                        </span>
                      </div>
                    </div>

                    <div className='pg-stage-running-foot'>
                      <span className='pg-stage-running-spec tabular-nums'>
                        {activeModel.id} ·{' '}
                        {mode === 'video'
                          ? `${resolution} · ${duration}s · ${aspectRatio}`
                          : imageStageSpec}
                      </span>
                      <button
                        type='button'
                        onClick={handleCancelRun}
                        className='sr-card-route-tag pg-stage-cancel-btn'
                      >
                        <X size={12} aria-hidden='true' />
                        <span>{t('Cancel')}</span>
                      </button>
                    </div>
                  </>
                )}
                {!isStageRunning && mode === 'image' && activePreviewImage && (
                  <>
                    <img
                      src={activePreviewImage.url}
                      alt={activePreviewImage.label || effectivePrompt}
                      className='create-stage-art bg-black/80 object-contain'
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className='sr-card-route-tag'>
                        IMAGE · {activeModel.id}
                        {activePreviewImage.label
                          ? ` · ${activePreviewImage.label}`
                          : ''}
                        {activePreviewImage.size
                          ? ` · ${activePreviewImage.size}`
                          : ''}
                      </span>
                      <a
                        href={activePreviewImage.url}
                        target='_blank'
                        rel='noreferrer'
                        download={`magirouter-image.${imageParams.outputFormat}`}
                        className='sr-card-route-tag no-underline'
                      >
                        下载原图 ↗
                      </a>
                    </div>
                    {generatedImages.length > 1 ? (
                      <div className='pg-stage-thumb-strip'>
                        {generatedImages.map((item, idx) => (
                          <button
                            key={item.id}
                            type='button'
                            onClick={() => setSelectedImageIndex(idx)}
                            className={cn(
                              'pg-stage-thumb',
                              idx === selectedImageIndex && 'is-active'
                            )}
                          >
                            <img
                              src={item.url}
                              alt={item.label || `#${idx + 1}`}
                            />
                            <span>{item.label || `#${idx + 1}`}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div />
                    )}
                  </>
                )}
                {!isStageRunning && mode === 'video' && generatedVideoUrl && (
                  <>
                    <video
                      src={generatedVideoUrl}
                      controls
                      autoPlay
                      loop
                      className='create-stage-art bg-black object-contain'
                    />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <span className='sr-card-route-tag'>
                        VIDEO · {activeModel.id}
                      </span>
                      <a
                        href={generatedVideoUrl}
                        target='_blank'
                        rel='noreferrer'
                        className='sr-card-route-tag no-underline'
                      >
                        下载视频 ↗
                      </a>
                    </div>
                    <div />
                  </>
                )}
                {!isStageRunning &&
                  !(mode === 'image' && generatedImages.length > 0) &&
                  !(mode === 'video' && generatedVideoUrl) && (
                    <>
                      <StageArtwork mode={mode} />
                      <div className='create-stage-scrim' />
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '10px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span className='sr-card-route-tag'>
                          {stageModeBadge}
                        </span>
                        <span className='sr-card-route-tag tabular-nums'>
                          {mode === 'video'
                            ? `${resolution} · ${duration}s · ${aspectRatio}`
                            : imageStageSpec}
                        </span>
                      </div>

                      <div>
                        <h3
                          style={{
                            margin: 0,
                            fontSize: '19px',
                            fontWeight: 500,
                            letterSpacing: '-0.02em',
                          }}
                        >
                          {videoTaskInfo
                            ? `异步任务已提交 · ${videoTaskInfo.taskId}`
                            : `${activeModel.id} · ${props.mode === 'video' ? '视频生成预览' : '图像生成预览'}`}
                        </h3>
                        <p
                          style={{
                            margin: '8px 0 0',
                            fontSize: '13px',
                            color: 'rgba(255,255,255,0.82)',
                            lineHeight: 1.55,
                          }}
                        >
                          {stageIdleDescription}
                        </p>
                        {videoTaskInfo && (
                          <div style={{ marginTop: '10px' }}>
                            <Link
                              to='/usage-logs'
                              className='sr-card-route-tag no-underline'
                            >
                              前往任务日志查看进度 →
                            </Link>
                          </div>
                        )}
                      </div>
                    </>
                  )}
              </div>
            )
          })()}

          {sessionRuns.length > 0 && (
            <div
              style={{
                paddingTop: '12px',
                borderTop: 'var(--hairline) solid var(--divider-color)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                }}
              >
                <span className='pg-field-label'>本次会话调用记录</span>
                <Link to='/usage-logs' className='dash-panel-link'>
                  在调用日志查看全部 →
                </Link>
              </div>
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
              >
                {sessionRuns.map((run) => (
                  <div
                    key={run.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      background: 'var(--bg-subtle)',
                      fontSize: '12px',
                    }}
                  >
                    <span
                      className='truncate'
                      style={{ color: 'var(--ink-strong)' }}
                    >
                      <strong style={{ fontFamily: 'var(--font-mono)' }}>
                        {run.model}
                      </strong>{' '}
                      · {run.summary}
                    </span>
                    <span className='pg-char-count shrink-0'>
                      {run.timeLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>,
        props.stage
      )}
    </>
  )
}
