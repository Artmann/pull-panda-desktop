import { trackEvent } from '@/app/lib/product-analytics'
import { tracedFetch } from '@/app/lib/telemetry/traced-fetch'
import type {
  MergeAutomation,
  MergeMethod,
  MergeRequirement
} from '@/types/merge-requirements'
import { toCountBucket } from '@/types/product-analytics'
import type { PullRequest } from '@/types/pull-request'
import type { Comment } from '@/types/pull-request-details'
import type {
  CheckoutPullRequestResult,
  CloneRepoResult,
  PickFolderResult,
  VerifyRepoResult
} from '@/types/repo-checkout'

interface ApiConnection {
  baseUrl: string
  secret: string
}

let apiConnection: ApiConnection | null = null

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === 'string' && payload.length > 0) {
    return payload
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    'message' in payload &&
    typeof (payload as { message: unknown }).message === 'string' &&
    (payload as { message: string }).message.length > 0
  ) {
    return (payload as { message: string }).message
  }

  return fallback
}

async function getApiConnection(): Promise<ApiConnection> {
  if (apiConnection) {
    return apiConnection
  }

  const connection = await window.electron.getApiConnection()

  if (!connection) {
    throw new Error('API server not available')
  }

  apiConnection = connection

  return apiConnection
}

// Every request to the local API goes through here so the per-launch secret
// is always attached. The server rejects requests without it.
async function apiFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const { baseUrl, secret } = await getApiConnection()
  const headers = new Headers(init.headers)

  headers.set('Authorization', `Bearer ${secret}`)

  return tracedFetch(`${baseUrl}${path}`, { ...init, headers })
}

interface JsonRequestOptions {
  body?: unknown
  errorMessage: string
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST'
}

async function sendJsonRequest(
  path: string,
  options: JsonRequestOptions
): Promise<Response> {
  const response = await apiFetch(path, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json'
    },
    ...(options.body !== undefined && { body: JSON.stringify(options.body) })
  })

  if (!response.ok) {
    throw new Error(
      extractErrorMessage(
        await readErrorPayload(response),
        options.errorMessage
      )
    )
  }

  return response
}

/**
 * The `error` field of a failed response, or null when the body is not the
 * JSON we expect — a proxy error page or an empty body, for example — so the
 * caller's descriptive fallback is shown instead of a JSON parse error.
 */
async function readErrorPayload(response: Response): Promise<unknown> {
  try {
    const payload: unknown = await response.json()

    return typeof payload === 'object' && payload !== null && 'error' in payload
      ? payload.error
      : null
  } catch {
    return null
  }
}

interface CreateCommentRequest {
  body: string
  owner: string
  pullNumber: number
  repo: string
  reviewCommentId?: number
}

interface CreateReviewRequest {
  owner: string
  pullNumber: number
  repo: string
}

interface CreateReviewResponse {
  authorAvatarUrl: string | null
  authorLogin: string | null
  body: string | null
  gitHubId: string
  gitHubNumericId: number
  id: string
  state: string
}

interface ReviewComment {
  body: string
  line: number
  path: string
  side: 'LEFT' | 'RIGHT'
}

interface SubmitReviewRequest {
  body?: string
  comments?: ReviewComment[]
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'
  owner: string
  pullNumber: number
  repo: string
  reviewId: number
}

interface DeleteReviewRequest {
  owner: string
  pullNumber: number
  repo: string
  reviewId: number
}

export async function createReview(
  request: CreateReviewRequest
): Promise<CreateReviewResponse> {
  const response = await sendJsonRequest('/api/reviews', {
    body: request,
    errorMessage: 'Failed to create review',
    method: 'POST'
  })

  return response.json()
}

export async function getPendingReview(
  request: CreateReviewRequest
): Promise<CreateReviewResponse | null> {
  const params = new URLSearchParams({
    owner: request.owner,
    pullNumber: String(request.pullNumber),
    repo: request.repo
  })

  const response = await apiFetch(`/api/reviews/pending?${params}`)

  if (!response.ok) {
    const error = await response.json()

    throw new Error(
      extractErrorMessage(error.error, 'Failed to fetch pending review')
    )
  }

  return response.json()
}

const reviewVerdicts = {
  APPROVE: 'approve',
  COMMENT: 'comment',
  REQUEST_CHANGES: 'request_changes'
} as const

export async function submitReview(
  request: SubmitReviewRequest
): Promise<void> {
  await sendJsonRequest(`/api/reviews/${request.reviewId}/submit`, {
    body: {
      body: request.body,
      comments: request.comments,
      event: request.event,
      owner: request.owner,
      pullNumber: request.pullNumber,
      repo: request.repo
    },
    errorMessage: 'Failed to submit review',
    method: 'POST'
  })

  trackEvent({
    name: 'review_submitted',
    properties: {
      commentCount: toCountBucket(request.comments?.length ?? 0),
      verdict: reviewVerdicts[request.event]
    }
  })
}

export async function deleteReview(
  request: DeleteReviewRequest
): Promise<void> {
  const params = new URLSearchParams({
    owner: request.owner,
    pullNumber: String(request.pullNumber),
    repo: request.repo
  })

  await sendJsonRequest(`/api/reviews/${request.reviewId}?${params}`, {
    errorMessage: 'Failed to delete review',
    method: 'DELETE'
  })
}

interface ReviewThreadResolutionRequest {
  owner: string
  pullNumber: number
  repo: string
  threadId: string
}

interface ReviewThreadResolutionResponse {
  gitHubId: string
  isResolved: boolean
  resolvedByLogin: string | null
}

export async function resolveReviewThread(
  request: ReviewThreadResolutionRequest
): Promise<ReviewThreadResolutionResponse> {
  const response = await sendJsonRequest('/api/review-threads/resolve', {
    body: request,
    errorMessage: 'Failed to resolve review thread',
    method: 'POST'
  })

  trackEvent({ name: 'thread_resolved' })

  return response.json()
}

export async function unresolveReviewThread(
  request: ReviewThreadResolutionRequest
): Promise<ReviewThreadResolutionResponse> {
  const response = await sendJsonRequest('/api/review-threads/unresolve', {
    body: request,
    errorMessage: 'Failed to unresolve review thread',
    method: 'POST'
  })

  return response.json()
}

// Resolves with the comment as stored locally, in the same shape sync delivers,
// so callers can swap it in for their optimistic placeholder.
export async function createComment(
  request: CreateCommentRequest
): Promise<Comment> {
  const response = await sendJsonRequest('/api/comments', {
    body: request,
    errorMessage: 'Failed to create comment',
    method: 'POST'
  })

  trackEvent({
    name: 'comment_posted',
    properties: {
      kind: request.reviewCommentId === undefined ? 'conversation' : 'reply'
    }
  })

  return response.json()
}

export async function updateComment(request: {
  body: string
  commentId: string
}): Promise<Comment> {
  const response = await sendJsonRequest(`/api/comments/${request.commentId}`, {
    body: { body: request.body },
    errorMessage: 'Failed to update comment',
    method: 'PATCH'
  })

  return response.json()
}

export async function markPullRequestActive(
  pullRequestId: string
): Promise<void> {
  const response = await apiFetch(
    `/api/pull-requests/${pullRequestId}/activate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      }
    }
  )

  if (!response.ok) {
    let message = 'Failed to mark pull request active'

    try {
      const error = await response.json()
      message = extractErrorMessage(error.error, message)
    } catch {
      // Response wasn't JSON
    }

    throw new Error(message)
  }
}

export async function setFocusedPullRequest(
  pullRequestId: string
): Promise<void> {
  const response = await apiFetch(`/api/pull-requests/${pullRequestId}/focus`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    }
  })

  if (!response.ok) {
    throw new Error('Failed to set focused pull request')
  }
}

export async function clearFocusedPullRequest(): Promise<void> {
  const response = await apiFetch(`/api/pull-requests/focus/clear`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    }
  })

  if (!response.ok) {
    throw new Error('Failed to clear focused pull request')
  }
}

export async function syncPullRequestDetails(
  pullRequestId: string
): Promise<void> {
  await sendJsonRequest(`/api/pull-requests/${pullRequestId}/sync`, {
    errorMessage: 'Failed to sync pull request details',
    method: 'POST'
  })
}

export interface MergeOptions extends MergeAutomation {
  allowMergeCommit: boolean
  allowRebaseMerge: boolean
  allowSquashMerge: boolean
  mergeable: boolean | null
  mergeableState: string
  requirements: MergeRequirement[]
}

interface EnableAutoMergeRequest {
  commitBody?: string
  commitHeadline?: string
  /** Leave out when the base branch uses a merge queue. */
  mergeMethod?: MergeMethod
  pullRequestId: string
}

export async function enableAutoMerge(
  request: EnableAutoMergeRequest
): Promise<MergeOptions> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}/auto-merge`,
    {
      body: {
        ...(request.commitBody !== undefined && {
          commitBody: request.commitBody
        }),
        ...(request.commitHeadline !== undefined && {
          commitHeadline: request.commitHeadline
        }),
        ...(request.mergeMethod !== undefined && {
          mergeMethod: request.mergeMethod
        })
      },
      errorMessage: 'Failed to enable auto-merge',
      method: 'POST'
    }
  )

  trackEvent({ name: 'auto_merge_enabled' })

  return response.json()
}

export async function disableAutoMerge(
  pullRequestId: string
): Promise<MergeOptions> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${pullRequestId}/auto-merge`,
    {
      errorMessage: 'Failed to disable auto-merge',
      method: 'DELETE'
    }
  )

  return response.json()
}

export async function enqueuePullRequest(
  pullRequestId: string
): Promise<MergeOptions> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${pullRequestId}/merge-queue`,
    {
      errorMessage: 'Failed to add the pull request to the merge queue',
      method: 'POST'
    }
  )

  trackEvent({ name: 'merge_queue_joined' })

  return response.json()
}

export async function dequeuePullRequest(
  pullRequestId: string
): Promise<MergeOptions> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${pullRequestId}/merge-queue`,
    {
      errorMessage: 'Failed to remove the pull request from the merge queue',
      method: 'DELETE'
    }
  )

  return response.json()
}

export async function getMergeOptions(
  pullRequestId: string
): Promise<MergeOptions> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${pullRequestId}/merge-options`,
    {
      errorMessage: 'Failed to fetch merge options',
      method: 'GET'
    }
  )

  return response.json()
}

interface MergePullRequestRequest {
  commitMessage?: string
  commitTitle?: string
  deleteBranch?: boolean
  mergeMethod: MergeMethod
  owner: string
  pullNumber: number
  pullRequestId: string
  repo: string
}

export async function mergePullRequest(
  request: MergePullRequestRequest
): Promise<PullRequest> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}/merge`,
    {
      body: {
        ...(request.commitMessage !== undefined && {
          commitMessage: request.commitMessage
        }),
        ...(request.commitTitle !== undefined && {
          commitTitle: request.commitTitle
        }),
        ...(request.deleteBranch && { deleteBranch: true }),
        mergeMethod: request.mergeMethod,
        owner: request.owner,
        pullNumber: request.pullNumber,
        repo: request.repo
      },
      errorMessage: 'Failed to merge pull request',
      method: 'POST'
    }
  )

  trackEvent({
    name: 'pull_request_merged',
    properties: { method: request.mergeMethod }
  })

  return response.json()
}

interface UpdatePullRequestBranchRequest {
  expectedHeadSha?: string
  owner: string
  pullNumber: number
  pullRequestId: string
  repo: string
}

export async function updatePullRequestBranch(
  request: UpdatePullRequestBranchRequest
): Promise<void> {
  await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}/update-branch`,
    {
      body: {
        ...(request.expectedHeadSha !== undefined && {
          expectedHeadSha: request.expectedHeadSha
        }),
        owner: request.owner,
        pullNumber: request.pullNumber,
        repo: request.repo
      },
      errorMessage: 'Failed to update pull request branch',
      method: 'POST'
    }
  )
}

interface UpdatePullRequestRequest {
  body?: string
  isDraft?: boolean
  owner: string
  pullNumber: number
  pullRequestId: string
  repo: string
  state?: 'open' | 'closed'
  title?: string
}

export async function updatePullRequest(
  request: UpdatePullRequestRequest
): Promise<PullRequest> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}`,
    {
      body: {
        body: request.body,
        isDraft: request.isDraft,
        owner: request.owner,
        pullNumber: request.pullNumber,
        repo: request.repo,
        state: request.state,
        title: request.title
      },
      errorMessage: 'Failed to update pull request',
      method: 'PATCH'
    }
  )

  return response.json()
}

export async function updatePullRequestHidden(
  pullRequestId: string,
  hidden: boolean
): Promise<PullRequest> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${pullRequestId}/hidden`,
    {
      body: { hidden },
      errorMessage: hidden
        ? 'Could not hide the pull request.'
        : 'Could not unhide the pull request.',
      method: 'POST'
    }
  )

  return response.json()
}

export async function pickRepoFolder(): Promise<PickFolderResult> {
  const response = await apiFetch(`/api/repo-checkout/pick-folder`, {
    method: 'POST'
  })

  if (!response.ok) {
    throw new Error('Failed to open folder picker')
  }

  return response.json()
}

export async function verifyConnectedRepo(args: {
  fullName: string
  localPath: string
}): Promise<VerifyRepoResult> {
  const response = await sendJsonRequest('/api/repo-checkout/verify', {
    body: args,
    errorMessage: 'Failed to verify repository',
    method: 'POST'
  })

  return response.json()
}

export async function cloneConnectedRepo(args: {
  fullName: string
  parentDir: string
}): Promise<CloneRepoResult> {
  const response = await sendJsonRequest('/api/repo-checkout/clone', {
    body: args,
    errorMessage: 'Failed to clone repository',
    method: 'POST'
  })

  return response.json()
}

export async function setConnectedRepo(args: {
  fullName: string
  localPath: string
}): Promise<void> {
  await sendJsonRequest('/api/repo-checkout/set', {
    body: args,
    errorMessage: 'Failed to save connected repository',
    method: 'POST'
  })

  trackEvent({ name: 'repo_connected' })
}

export async function checkoutPullRequestBranch(
  pullRequestId: string
): Promise<CheckoutPullRequestResult> {
  const response = await sendJsonRequest('/api/repo-checkout/checkout', {
    body: { pullRequestId },
    errorMessage: 'Failed to check out branch',
    method: 'POST'
  })

  trackEvent({ name: 'branch_checked_out' })

  return response.json()
}

interface ReviewerMutationRequest {
  logins: string[]
  pullRequestId: string
}

export async function requestReviewers(
  request: ReviewerMutationRequest
): Promise<PullRequest> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}/reviewers`,
    {
      body: { logins: request.logins },
      errorMessage: 'Failed to request reviewers',
      method: 'POST'
    }
  )

  trackEvent({
    name: 'reviewers_requested',
    properties: { count: toCountBucket(request.logins.length) }
  })

  return response.json()
}

export async function removeReviewers(
  request: ReviewerMutationRequest
): Promise<PullRequest> {
  const response = await sendJsonRequest(
    `/api/pull-requests/${request.pullRequestId}/reviewers`,
    {
      body: { logins: request.logins },
      errorMessage: 'Failed to remove reviewers',
      method: 'DELETE'
    }
  )

  return response.json()
}

export interface Collaborator {
  avatarUrl: string
  login: string
}

export async function fetchCollaborators(args: {
  owner: string
  repo: string
}): Promise<Collaborator[]> {
  const response = await apiFetch(
    `/api/repos/${args.owner}/${args.repo}/collaborators`
  )

  if (!response.ok) {
    const error = await response.json()

    throw new Error(
      extractErrorMessage(error.error, 'Failed to load collaborators')
    )
  }

  const data = (await response.json()) as { collaborators: Collaborator[] }

  return data.collaborators
}

export interface CodeownerEntry {
  login: string
  patterns: string[]
}

export async function fetchCodeowners(args: {
  owner: string
  pullRequestId: string
  repo: string
}): Promise<CodeownerEntry[]> {
  const params = new URLSearchParams({ pullRequestId: args.pullRequestId })
  const response = await apiFetch(
    `/api/repos/${args.owner}/${args.repo}/codeowners?${params}`
  )

  if (!response.ok) {
    const error = await response.json()

    throw new Error(
      extractErrorMessage(error.error, 'Failed to load code owners')
    )
  }

  const data = (await response.json()) as { owners: CodeownerEntry[] }

  return data.owners
}

// Loads an image blob through the authenticated API and returns an object URL
// for an <img>. The caller must release it with `URL.revokeObjectURL`.
export async function fetchBlobImageUrl(request: {
  filePath: string
  owner: string
  repo: string
  sha: string
}): Promise<string> {
  const params = new URLSearchParams({ path: request.filePath })
  const owner = encodeURIComponent(request.owner)
  const repo = encodeURIComponent(request.repo)
  const sha = encodeURIComponent(request.sha)

  const response = await apiFetch(
    `/api/repos/${owner}/${repo}/blobs/${sha}?${params}`
  )

  if (!response.ok) {
    throw new Error('Failed to load image')
  }

  return URL.createObjectURL(await response.blob())
}

interface FileContentsResult {
  newContents: string
  oldContents: string
}

export async function getFileContents(request: {
  blobSha: string | null
  owner: string
  path: string
  previousFilename: string | null
  pullNumber: number
  repo: string
  status: string | null
}): Promise<FileContentsResult> {
  const owner = encodeURIComponent(request.owner)
  const repo = encodeURIComponent(request.repo)

  const params = new URLSearchParams({ path: request.path })

  if (request.blobSha) {
    params.set('blobSha', request.blobSha)
  }

  if (request.previousFilename) {
    params.set('previousFilename', request.previousFilename)
  }

  if (request.status) {
    params.set('status', request.status)
  }

  const response = await apiFetch(
    `/api/repos/${owner}/${repo}/pulls/${String(request.pullNumber)}/file-contents?${params}`
  )

  if (!response.ok) {
    const error = await response.json()

    throw new Error(
      extractErrorMessage(error.error, 'Failed to load file contents')
    )
  }

  return response.json()
}

export async function triggerSync(): Promise<void> {
  const response = await apiFetch('/api/syncs', {
    method: 'POST'
  })

  if (!response.ok) {
    throw new Error('Failed to trigger sync')
  }
}
