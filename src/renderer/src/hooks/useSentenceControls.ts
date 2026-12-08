import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Cue } from '../../../shared/captions'
import {
  createSentenceController,
  type ControllerState,
  type PlayerPort,
  type SentenceController
} from '../../../shared/sentence-nav'

export type SentenceControls = ControllerState &
  Pick<
    SentenceController,
    'onTick' | 'toggleLoop' | 'prev' | 'next' | 'seekTo' | 'togglePlay' | 'setRate' | 'toggleSlow' | 'newVideo'
  >

/**
 * 句子导航控制器的 React 绑定：控制器只建一次，port 经 ref 指向最新的播放器操作，
 * 状态用 useSyncExternalStore 订阅。返回的方法在多次渲染之间引用不变。
 */
export function useSentenceControls(cues: Cue[], port: PlayerPort): SentenceControls {
  const portRef = useRef(port)
  useLayoutEffect(() => {
    portRef.current = port
  })
  const [ctrl] = useState(() =>
    createSentenceController({
      seek: (time) => portRef.current.seek(time),
      togglePlay: () => portRef.current.togglePlay(),
      setRate: (rate) => portRef.current.setRate(rate)
    })
  )
  useEffect(() => {
    ctrl.setCues(cues)
  }, [ctrl, cues])
  const state = useSyncExternalStore(ctrl.subscribe, ctrl.getState, ctrl.getState)
  return useMemo(
    () => ({
      ...state,
      onTick: ctrl.onTick,
      toggleLoop: ctrl.toggleLoop,
      prev: ctrl.prev,
      next: ctrl.next,
      seekTo: ctrl.seekTo,
      togglePlay: ctrl.togglePlay,
      setRate: ctrl.setRate,
      toggleSlow: ctrl.toggleSlow,
      newVideo: ctrl.newVideo
    }),
    [state, ctrl]
  )
}
