import { ChevronDown, ChevronRight, Copy, Check, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { cn } from '@/lib/utils'

import { buildVideoPollingGuideSnippets } from '../lib/video-model-params'

interface VideoPollingGuideProps {
  baseUrl: string
  endpointPath: string
  payloadJson: string
  activeTaskId?: string
  canRecover: boolean
  isRunning: boolean
  onRecoverTask: (taskId: string) => void
}

type ScriptTab = 'steps' | 'bash' | 'powershell'

export function VideoPollingGuide(props: VideoPollingGuideProps) {
  const [expanded, setExpanded] = useState(false)
  const [activeTab, setActiveTab] = useState<ScriptTab>('steps')
  const [recoverInput, setRecoverInput] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const snippets = useMemo(
    () =>
      buildVideoPollingGuideSnippets({
        baseUrl: props.baseUrl,
        endpointPath: props.endpointPath,
        payloadJson: props.payloadJson,
        taskId: props.activeTaskId,
      }),
    [
      props.activeTaskId,
      props.baseUrl,
      props.endpointPath,
      props.payloadJson,
    ]
  )

  const handleCopy = async (key: string, text: string) => {
    const copied = await copyToClipboard(text)
    if (!copied) return
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1800)
  }

  const handleRecoverSubmit = () => {
    const cleaned = recoverInput.trim()
    if (!cleaned || !props.canRecover || props.isRunning) return
    props.onRecoverTask(cleaned)
  }

  return (
    <div className='pg-video-guide' data-testid='pg-video-polling-guide'>
      <button
        type='button'
        className='pg-video-guide-toggle'
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className='pg-video-guide-title'>
          {expanded ? (
            <ChevronDown size={14} aria-hidden='true' />
          ) : (
            <ChevronRight size={14} aria-hidden='true' />
          )}
          <span>异步轮询与下载指南（三步对接 / 任务恢复）</span>
        </span>
        <span className='pg-char-count'>
          {expanded ? '收起' : '展开查看一键脚本'}
        </span>
      </button>

      {expanded && (
        <div className='pg-video-guide-body'>
          <p className='pg-field-hint' style={{ margin: 0 }}>
            视频生成属于耗时异步任务：先提交 1 次拿到 <code>task_id</code>
            ，再每隔 3–5 秒查询进度，完成后通过 <code>/content</code>{' '}
            下载成品。若网络波动导致轮询中断，请直接用原 <code>task_id</code>{' '}
            恢复查询，不要重新提交以免重复扣费。
          </p>

          <div className='pg-video-recover-row'>
            <input
              type='text'
              className='pg-input'
              style={{ height: '30px', fontSize: '12px' }}
              placeholder='输入已有 task_id 恢复查询与下载（无需重新生成）'
              value={recoverInput}
              disabled={props.isRunning}
              onChange={(event) => setRecoverInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleRecoverSubmit()
                }
              }}
            />
            <button
              type='button'
              className='el-btn el-btn-xs el-btn-white shrink-0'
              disabled={
                props.isRunning || !props.canRecover || !recoverInput.trim()
              }
              onClick={handleRecoverSubmit}
            >
              <RefreshCw size={12} aria-hidden='true' />
              <span>按任务 ID 恢复查询</span>
            </button>
          </div>

          <div className='pg-seg-row'>
            {(
              [
                ['steps', '三步命令 (cURL)'],
                ['bash', '自动轮询脚本 (macOS / Linux)'],
                ['powershell', '自动轮询脚本 (Windows PowerShell)'],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type='button'
                className={cn('pg-seg-btn', activeTab === tabKey && 'is-active')}
                onClick={() => setActiveTab(tabKey)}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'steps' && (
            <div className='pg-video-guide-steps'>
              {(
                [
                  {
                    key: 'step1',
                    title: '第 1 步：创建任务（仅执行一次，记录返回的 task_id）',
                    code: snippets.submitCurl,
                  },
                  {
                    key: 'step2',
                    title: '第 2 步：轮询状态（每 3–5 秒查一次，直到 status = completed）',
                    code: snippets.pollCurl,
                  },
                  {
                    key: 'step3',
                    title: '第 3 步：下载成品视频（需带同一把 API Key）',
                    code: snippets.downloadCurl,
                  },
                ] as const
              ).map((step) => (
                <div key={step.key} className='pg-video-code-card'>
                  <div className='pg-video-code-head'>
                    <span>{step.title}</span>
                    <button
                      type='button'
                      className='el-btn el-btn-xs el-btn-white'
                      onClick={() => void handleCopy(step.key, step.code)}
                    >
                      {copiedKey === step.key ? (
                        <Check size={11} aria-hidden='true' />
                      ) : (
                        <Copy size={11} aria-hidden='true' />
                      )}
                      <span>{copiedKey === step.key ? '已复制' : '复制'}</span>
                    </button>
                  </div>
                  <pre className='pg-video-code-pre'>
                    <code>{step.code}</code>
                  </pre>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'bash' && (
            <div className='pg-video-code-card'>
              <div className='pg-video-code-head'>
                <span>保存为 generate_video.sh 后运行（自动提交 → 轮询 → 下载）</span>
                <button
                  type='button'
                  className='el-btn el-btn-xs el-btn-white'
                  onClick={() => void handleCopy('bash', snippets.bashScript)}
                >
                  {copiedKey === 'bash' ? (
                    <Check size={11} aria-hidden='true' />
                  ) : (
                    <Copy size={11} aria-hidden='true' />
                  )}
                  <span>{copiedKey === 'bash' ? '已复制' : '复制脚本'}</span>
                </button>
              </div>
              <pre className='pg-video-code-pre'>
                <code>{snippets.bashScript}</code>
              </pre>
            </div>
          )}

          {activeTab === 'powershell' && (
            <div className='pg-video-code-card'>
              <div className='pg-video-code-head'>
                <span>Windows PowerShell 直接粘贴运行（自动提交 → 轮询 → 下载）</span>
                <button
                  type='button'
                  className='el-btn el-btn-xs el-btn-white'
                  onClick={() =>
                    void handleCopy('powershell', snippets.powershellScript)
                  }
                >
                  {copiedKey === 'powershell' ? (
                    <Check size={11} aria-hidden='true' />
                  ) : (
                    <Copy size={11} aria-hidden='true' />
                  )}
                  <span>
                    {copiedKey === 'powershell' ? '已复制' : '复制脚本'}
                  </span>
                </button>
              </div>
              <pre className='pg-video-code-pre'>
                <code>{snippets.powershellScript}</code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
