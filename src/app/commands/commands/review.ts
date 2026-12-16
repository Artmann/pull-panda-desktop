import { MessageSquarePlus } from 'lucide-react'

import { startPendingReview } from '@/app/pull-requests/start-pending-review'

import { commandRegistry } from '../registry'
import { getStore } from '../store-accessor'

// Start review command
commandRegistry.register({
  id: 'review.start',
  label: 'Start Review',
  icon: MessageSquarePlus,
  group: 'pull request',
  shortcut: { key: 'r' },
  isAvailable: (ctx) => {
    const store = getStore()

    if (ctx.view !== 'pr-detail' || !ctx.pullRequest || !store) return false

    // Check if there's already a pending review
    const state = store.getState()

    return !state.pendingReviews[ctx.pullRequest.id]
  },
  execute: (ctx) => {
    const store = getStore()

    if (!ctx.pullRequest || !store) return

    startPendingReview({
      dispatch: store.dispatch,
      pullRequest: ctx.pullRequest
    })
  }
})
