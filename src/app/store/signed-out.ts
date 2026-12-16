import { createAction } from '@reduxjs/toolkit'

/**
 * Dispatched after the user signs out. Everything that came from GitHub is
 * dropped so the next account doesn't see it. Connected repositories (local
 * folders), drafts and pending review comments are the user's own unsent work
 * and survive sign-out.
 */
export const signedOut = createAction('auth/signedOut')
