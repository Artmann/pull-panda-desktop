import { useEffect, useRef, useState, type RefObject } from 'react'

import { scheduleIdleTask } from './idle-scheduler'

interface UseLazyRenderOptions {
  eager?: boolean
  enabled?: boolean
  // Called when lazily deferred content is let through. Not called for eager
  // or disabled content, which renders straight away.
  onRender?: () => void
  rootMargin?: string
  timeout?: number
}

interface UseLazyRenderResult<ElementType extends HTMLElement> {
  ref: RefObject<ElementType | null>
  shouldRender: boolean
}

export function useLazyRender<ElementType extends HTMLElement>({
  eager = false,
  enabled = true,
  onRender,
  rootMargin = '800px 0px',
  timeout = 1000
}: UseLazyRenderOptions = {}): UseLazyRenderResult<ElementType> {
  const ref = useRef<ElementType>(null)
  const onRenderRef = useRef(onRender)
  const [shouldRender, setShouldRender] = useState(eager || !enabled)

  // Read from the idle callback, so a new callback each render doesn't
  // restart the observer.
  useEffect(() => {
    onRenderRef.current = onRender
  })

  useEffect(() => {
    if (shouldRender || eager || !enabled) {
      setShouldRender(true)

      return
    }

    const element = ref.current

    const render = () => {
      setShouldRender(true)
      onRenderRef.current?.()
    }

    if (!element || typeof IntersectionObserver === 'undefined') {
      const scheduledTask = scheduleIdleTask(render, timeout)

      return () => scheduledTask.cancel()
    }

    let scheduledTask: ReturnType<typeof scheduleIdleTask> | null = null
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          return
        }

        scheduledTask = scheduleIdleTask(render, timeout)
        observer.disconnect()
      },
      { rootMargin }
    )

    observer.observe(element)

    return () => {
      observer.disconnect()
      scheduledTask?.cancel()
    }
  }, [eager, enabled, rootMargin, shouldRender, timeout])

  return { ref, shouldRender }
}
