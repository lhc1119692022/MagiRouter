import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { useState } from 'react'

interface VideoPollingGuideProps {
  activeTaskId?: string
  canRecover: boolean
  isRunning: boolean
  onRecoverTask: (taskId: string) => void
}

export function VideoPollingGuide(props: VideoPollingGuideProps) {
  const [expanded, setExpanded] = useState(false)
  const [recoverInput, setRecoverInput] = useState('')

  const handleRecoverSubmit = () => {
    const cleaned = (recoverInput || props.activeTaskId || '').trim()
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
          <span>已有任务？按任务 ID 恢复查询</span>
        </span>
        <span className='pg-char-count'>
          {expanded ? '收起' : '断网 / 刷新页面后取回视频'}
        </span>
      </button>

      {expanded && (
        <div className='pg-video-guide-body'>
          <p className='pg-field-hint' style={{ margin: 0 }}>
            页面提交后会自动轮询进度并下载播放。如果中途刷新页面或网络中断，直接粘贴之前的任务
            ID 即可继续查询并取回视频，无需重新生成。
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
                props.isRunning ||
                !props.canRecover ||
                !(recoverInput.trim() || props.activeTaskId)
              }
              onClick={handleRecoverSubmit}
            >
              <RefreshCw size={12} aria-hidden='true' />
              <span>按任务 ID 恢复查询</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
