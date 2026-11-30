import { describe, expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  buildVideoPollingGuideSnippets,
  buildVideoRequestPayload,
  createDefaultVideoParams,
  parseVideoTaskStatusResponse,
  resolveVideoDownloadTarget,
  resolveVideoEndpointPath,
  resolveVideoModelProfile,
  syncVideoParamsFromJson,
  validateVideoParams,
} from '../video-model-params'

function makeModel(
  modelName: string,
  overrides?: Partial<PricingModel>
): PricingModel {
  return {
    id: 1,
    model_name: modelName,
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai-video'],
    ...overrides,
  }
}

describe('video-model-params profiles', () => {
  it('matches all 9 target video models with accurate capabilities', () => {
    const seedance2 = resolveVideoModelProfile('Seedance 2.0')
    expect(seedance2.family).toBe('seedance-2.0')
    expect(seedance2.resolutions).toEqual(['480p', '720p', '1080p', '4k'])
    expect(seedance2.minDuration).toBe(4)
    expect(seedance2.maxDuration).toBe(15)
    expect(seedance2.supportsSmartDuration).toBe(true)
    expect(seedance2.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 1,
      refImages: 9,
      refVideos: 3,
      refAudios: 3,
    })

    const seedance2Fast = resolveVideoModelProfile(
      'doubao-seedance-2-0-fast-260128'
    )
    expect(seedance2Fast.family).toBe('seedance-2.0-fast')
    expect(seedance2Fast.resolutions).toEqual(['480p', '720p'])
    expect(seedance2Fast.maxDuration).toBe(15)

    const seedance2Mini = resolveVideoModelProfile('Seedance 2.0 Mini')
    expect(seedance2Mini.family).toBe('seedance-2.0-mini')
    expect(seedance2Mini.resolutions).toEqual(['480p', '720p'])

    const seedance25 = resolveVideoModelProfile('Seedance 2.5')
    expect(seedance25.family).toBe('seedance-2.5')
    expect(seedance25.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(seedance25.maxDuration).toBe(30)

    const seedance25Flash = resolveVideoModelProfile('Seedance 2.5 Flash')
    expect(seedance25Flash.family).toBe('seedance-2.5-flash')
    expect(seedance25Flash.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(seedance25Flash.maxDuration).toBe(30)

    const wan3 = resolveVideoModelProfile('Wan 3.0')
    expect(wan3.family).toBe('wan-3.0')
    expect(wan3.resolutions).toEqual(['480P', '720P', '1080P'])
    expect(wan3.defaultResolution).toBe('1080P')
    expect(wan3.minDuration).toBe(2)
    expect(wan3.maxDuration).toBe(30)
    expect(wan3.supportsPromptExtend).toBe(true)
    expect(wan3.supportsShotType).toBe(true)
    expect(wan3.promptOptionalWithMedia).toBe(true)

    const wan3Prime = resolveVideoModelProfile('wan-3.0-prime')
    expect(wan3Prime.family).toBe('wan-3.0-prime')
    expect(wan3Prime.resolutions).toEqual(['480P', '720P', '1080P'])

    const magi2 = resolveVideoModelProfile('MAGI-2')
    expect(magi2.family).toBe('magi-2')
    expect(magi2.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(magi2.ratios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4'])
    expect(magi2.mediaCaps.refImages).toBe(4)

    const muse = resolveVideoModelProfile('muse')
    expect(muse.family).toBe('muse')
    expect(muse.modes).toEqual(['t2v', 'ref2v'])
    expect(muse.resolutions).toEqual(['720p'])
    expect(muse.ratios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4'])
    expect(muse.minDuration).toBe(1)
    expect(muse.maxDuration).toBe(60)
    expect(muse.defaultDuration).toBe(1)
    expect(muse.mediaCaps.refImages).toBe(10)
    expect(muse.mediaCaps.refVideos).toBe(0)
    expect(muse.mediaCaps.refAudios).toBe(0)
    expect(muse.supportsAudio).toBe(false)
  })

  it('builds wire-accurate payloads for Muse, Seedance, Wan 3.0, and MAGI-2', () => {
    const museProfile = resolveVideoModelProfile('muse')
    const museParams = createDefaultVideoParams(museProfile)
    museParams.videoTask = 'ref2v'
    museParams.duration = 6
    museParams.aspectRatio = '9:16'
    const musePayload = buildVideoRequestPayload({
      model: 'muse',
      prompt: 'A cinematic product reveal',
      profile: museProfile,
      params: museParams,
      media: [
        {
          id: 'img-1',
          role: 'reference_image',
          url: 'https://cdn.example.com/product.png',
        },
      ],
    })
    expect(musePayload).toEqual({
      model: 'muse',
      prompt: 'A cinematic product reveal',
      duration: 6,
      resolution: '720p',
      size: '9:16',
      reference_images: ['https://cdn.example.com/product.png'],
    })
    expect('reference_videos' in musePayload).toBe(false)
    expect('reference_audios' in musePayload).toBe(false)

    const seedanceProfile = resolveVideoModelProfile('Seedance 2.5')
    const seedanceParams = createDefaultVideoParams(seedanceProfile)
    seedanceParams.videoTask = 'ref2v'
    seedanceParams.smartDuration = true
    seedanceParams.resolution = '1080p'
    seedanceParams.aspectRatio = 'adaptive'
    seedanceParams.seed = '42'
    const seedancePayload = buildVideoRequestPayload({
      model: 'Seedance 2.5',
      prompt: 'Fast tracking shot',
      profile: seedanceProfile,
      params: seedanceParams,
      media: [
        {
          id: 'vid-1',
          role: 'reference_video',
          url: 'https://cdn.example.com/ref.mp4',
        },
      ],
    })
    expect(seedancePayload).toEqual({
      model: 'Seedance 2.5',
      prompt: 'Fast tracking shot',
      seconds: -1,
      metadata: {
        resolution: '1080p',
        ratio: 'adaptive',
        generate_audio: true,
        camera_fixed: false,
        watermark: false,
        seed: 42,
        content: [
          {
            type: 'video_url',
            video_url: { url: 'https://cdn.example.com/ref.mp4' },
            role: 'reference_video',
          },
        ],
      },
    })

    const wanProfile = resolveVideoModelProfile('wan-3.0-prime')
    const wanParams = createDefaultVideoParams(wanProfile)
    wanParams.videoTask = 'i2v'
    wanParams.shotType = 'multi'
    wanParams.negativePrompt = 'blurry'
    const wanPayload = buildVideoRequestPayload({
      model: 'wan-3.0-prime',
      prompt: '',
      profile: wanProfile,
      params: wanParams,
      media: [
        {
          id: 'ff-1',
          role: 'first_frame',
          url: 'https://cdn.example.com/start.png',
        },
      ],
    })
    expect(wanPayload).toEqual({
      model: 'wan-3.0-prime',
      resolution: '1080P',
      ratio: '16:9',
      duration: 5,
      audio: true,
      prompt_extend: true,
      watermark: false,
      shot_type: 'multi',
      negative_prompt: 'blurry',
      media: [
        { type: 'first_frame', url: 'https://cdn.example.com/start.png' },
      ],
    })

    expect(
      validateVideoParams({
        profile: wanProfile,
        params: wanParams,
        media: [
          {
            id: 'ff-1',
            role: 'first_frame',
            url: 'https://cdn.example.com/start.png',
          },
        ],
        prompt: '',
      }).valid
    ).toBe(true)
  })

  it('narrows capabilities for restricted upstream variants and preserves Wan uppercase P', () => {
    const restrictedSeedance = resolveVideoModelProfile(
      makeModel('Seedance 2.0', {
        tags: '官方特惠,@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;rv:0;sd:0',
      })
    )
    expect(restrictedSeedance.isRestricted).toBe(true)
    expect(restrictedSeedance.modes).toEqual(['t2v'])
    expect(restrictedSeedance.resolutions).toEqual(['720p'])
    expect(restrictedSeedance.minDuration).toBe(5)
    expect(restrictedSeedance.maxDuration).toBe(5)
    expect(restrictedSeedance.supportsAudio).toBe(false)
    expect(restrictedSeedance.supportsSmartDuration).toBe(false)
    expect(restrictedSeedance.mediaCaps.refVideos).toBe(0)
    expect(restrictedSeedance.restrictionBadges).toEqual(
      expect.arrayContaining([
        '仅文生视频',
        '仅支持 720p',
        '时长固定 5s',
        '不支持智能时长',
        '不支持音频生成',
        '不支持参考视频',
      ])
    )

    const restrictedSeedanceWithNoCamera = resolveVideoModelProfile(
      makeModel('Seedance 2.0', {
        tags: '@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;cf:0;sd:0',
      })
    )
    const restrictedPayload = buildVideoRequestPayload({
      model: 'Seedance 2.0',
      prompt: 'City skyline at dusk',
      profile: restrictedSeedanceWithNoCamera,
      params: createDefaultVideoParams(restrictedSeedanceWithNoCamera),
      media: [],
    })
    expect(restrictedPayload.metadata).toEqual({
      resolution: '720p',
      ratio: '16:9',
      watermark: false,
    })
    expect(
      'generate_audio' in
        (restrictedPayload.metadata as Record<string, unknown>)
    ).toBe(false)
    expect(
      'camera_fixed' in (restrictedPayload.metadata as Record<string, unknown>)
    ).toBe(false)

    const restrictedWanNoAudio = resolveVideoModelProfile(
      makeModel('wan-3.0-prime', {
        tags: '@mr:vcap:v1=r:720p;au:0',
      })
    )
    const restrictedWanPayload = buildVideoRequestPayload({
      model: 'wan-3.0-prime',
      prompt: 'Calm river',
      profile: restrictedWanNoAudio,
      params: createDefaultVideoParams(restrictedWanNoAudio),
      media: [],
    })
    expect('audio' in restrictedWanPayload).toBe(false)

    const restrictedWan = resolveVideoModelProfile(
      makeModel('wan-3.0-prime', {
        tags: '@mr:vcap:v1=r:720p',
      })
    )
    expect(restrictedWan.resolutions).toEqual(['720P'])
    expect(restrictedWan.isRestricted).toBe(true)

    const schemaRestricted = resolveVideoModelProfile(
      makeModel('Seedance 2.5', {
        billing_usage_schema: {
          resolution: { enum: ['720p'] },
          generate_audio: { enum: ['false'] },
          video_input: { enum: ['false'] },
        },
      })
    )
    expect(schemaRestricted.resolutions).toEqual(['720p'])
    expect(schemaRestricted.supportsAudio).toBe(false)
    expect(schemaRestricted.mediaCaps.refVideos).toBe(0)

    const customMagi2 = resolveVideoModelProfile(
      makeModel('magi-2-1080p-按条', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=r:1080p;a:16:9+21:9;d:4-30;ri:10;rv:5;ra:5',
      })
    )
    expect(customMagi2.resolutions).toEqual(['1080p'])
    expect(customMagi2.ratios).toEqual(['16:9', '21:9'])
    expect(customMagi2.minDuration).toBe(4)
    expect(customMagi2.maxDuration).toBe(30)
    expect(customMagi2.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 0,
      refImages: 10,
      refVideos: 5,
      refAudios: 5,
    })
    expect(customMagi2.mediaNote).toBeUndefined()

    const shortGeneric = resolveVideoModelProfile(
      makeModel('custom-video-v1', {
        tags: '@mr:vcap:v1=d:1-3',
      })
    )
    expect(shortGeneric.minDuration).toBe(1)
    expect(shortGeneric.maxDuration).toBe(3)

    const longGeneric = resolveVideoModelProfile(
      makeModel('custom-video-v1', {
        tags: '@mr:vcap:v1=d:20-30',
      })
    )
    expect(longGeneric.minDuration).toBe(20)
    expect(longGeneric.maxDuration).toBe(30)
  })

  it('parses async task responses, resolves authenticated /content downloads, and builds polling guides', () => {
    expect(resolveVideoEndpointPath(makeModel('muse'))).toBe('/v1/videos')

    const queued = parseVideoTaskStatusResponse({
      id: 'task_12345',
      task_id: 'task_12345',
      object: 'video',
      model: 'muse',
      status: 'queued',
      progress: 0,
    })
    expect(queued).toEqual({
      taskId: 'task_12345',
      rawStatus: 'queued',
      state: 'queued',
      progress: 0,
      resultUrl: undefined,
      errorMessage: undefined,
    })

    const done = parseVideoTaskStatusResponse({
      id: 'task_12345',
      task_id: 'task_12345',
      status: 'completed',
      progress: 100,
      result_url: 'https://api-new.ip233.com/v1/videos/task_12345/content',
    })
    expect(done.state).toBe('completed')
    expect(done.progress).toBe(100)

    const authDownload = resolveVideoDownloadTarget(
      'task_12345',
      done.resultUrl,
      '/v1/videos'
    )
    expect(authDownload).toEqual({
      url: '/v1/videos/task_12345/content',
      requiresAuth: true,
    })

    const externalDownload = resolveVideoDownloadTarget(
      'task_12345',
      'https://cdn.vendor.example/output/video.mp4',
      '/v1/videos'
    )
    expect(externalDownload).toEqual({
      url: 'https://cdn.vendor.example/output/video.mp4',
      requiresAuth: false,
    })

    const snippets = buildVideoPollingGuideSnippets({
      baseUrl: 'https://api-new.ip233.com',
      endpointPath: '/v1/videos',
      payloadJson: '{"model":"muse","prompt":"hello"}',
      taskId: 'task_12345',
    })
    expect(snippets.submitCurl).toContain(
      'POST "https://api-new.ip233.com/v1/videos"'
    )
    expect(snippets.pollCurl).toContain('/v1/videos/task_12345')
    expect(snippets.downloadCurl).toContain('/v1/videos/task_12345/content')
    expect(snippets.bashScript).toContain('sleep 5')
    expect(snippets.powershellScript).toContain('Invoke-RestMethod')
  })

  it('syncs JSON edits back into video parameters', () => {
    const seedanceProfile = resolveVideoModelProfile('Seedance 2.0')
    const initial = createDefaultVideoParams(seedanceProfile)
    const synced = syncVideoParamsFromJson(
      {
        model: 'Seedance 2.0',
        prompt: 'Edited',
        seconds: -1,
        metadata: {
          resolution: '4k',
          ratio: '21:9',
          generate_audio: false,
          camera_fixed: true,
          watermark: true,
          seed: 99,
        },
      },
      seedanceProfile,
      initial
    )
    expect(synced.smartDuration).toBe(true)
    expect(synced.resolution).toBe('4k')
    expect(synced.aspectRatio).toBe('21:9')
    expect(synced.nativeAudio).toBe(false)
    expect(synced.cameraFixed).toBe(true)
    expect(synced.watermark).toBe(true)
    expect(synced.seed).toBe('99')
  })
})
