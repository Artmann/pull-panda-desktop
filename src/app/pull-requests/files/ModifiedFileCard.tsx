import {
  Columns2Icon,
  ExternalLinkIcon,
  Loader2,
  Rows3Icon,
  UnfoldVertical
} from 'lucide-react'
import { memo, useCallback, useMemo, useState, type ReactElement } from 'react'
import { shallowEqual } from 'react-redux'
import { toast } from 'sonner'

import type { Comment, ModifiedFile } from '@/types/pull-request-details'
import type { PullRequest } from '@/types/pull-request'

import { Badge } from '@/app/components/ui/badge'
import { Button } from '@/app/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@/app/components/ui/tooltip'
import { CopyToClipboardButton } from '@/app/components/CopyToClipboardButton'
import { getFileContents } from '@/app/lib/api'
import { useAppSelector } from '@/app/store/hooks'
import { type PendingReviewComment } from '@/app/store/pending-review-comments-slice'
import { isImagePath } from '@/lib/images'
import { useLandmark } from '@/app/pull-requests/PullRequestNavigationProvider'
import { FileCard, FileCardBody, FileCardHeader } from '../components/FileCard'
import {
  PierreDiff,
  type DiffLayout,
  type FullFileContents
} from '../diffs/PierreDiff'
import type { FileViewState } from './file-view-state'
import { ImageFileView } from './ImageFileView'

const emptyPendingComments: PendingReviewComment[] = []

// Full file contents are cached so scrolling a card out of the virtualized
// list and back does not refetch. The cache is memory-only and lives for the
// session. It is keyed by what the contents were loaded for, not just the file
// id: a new push keeps the id but changes the blob and the patch, and the old
// contents would no longer line up with the diff.
const fullFileCache = new Map<string, FullFileContents>()

interface LoadedFullFile {
  contents: FullFileContents
  key: string
}

function getFullFileCacheKey(file: ModifiedFile): string {
  return JSON.stringify([
    file.id,
    file.blobSha,
    file.previousFilename,
    file.status,
    file.diffHunk
  ])
}

interface ModifiedFileCardProps {
  eager?: boolean
  file: ModifiedFile
  layout?: DiffLayout
  onViewStateChange: (filePath: string, change: Partial<FileViewState>) => void
  pullRequest: PullRequest
  // Held by the files list rather than the card, so it survives the card
  // scrolling out of the virtualized list and back.
  viewState: FileViewState
}

export const ModifiedFileCard = memo(function ModifiedFileCard({
  eager = false,
  file,
  layout = 'unified',
  onViewStateChange,
  pullRequest,
  viewState
}: ModifiedFileCardProps): ReactElement {
  const filePath = file.filePath
  const viewControls = useFileViewControls({
    eager,
    filePath,
    layout,
    onViewStateChange,
    viewState
  })
  const effectiveLayout = viewControls.layout

  const hasTextDiff = !isImagePath(filePath) && Boolean(file.diffHunk)
  const viewFileUrl = `https://github.com/${pullRequest.repositoryOwner}/${pullRequest.repositoryName}/blob/HEAD/${encodeURI(filePath)}`

  const { fullFile, handleExpand, isExpanding } = useFullFile(file, pullRequest)

  const canExpand = hasTextDiff && !fullFile
  const canToggleLayout = hasTextDiff && hasBothSides(file)

  const allPendingComments = useAppSelector(
    (state) =>
      state.pendingReviewComments[pullRequest.id] ?? emptyPendingComments
  )

  const allSubmittedComments: Comment[] = useAppSelector(
    (state) =>
      state.comments.items.filter((c) => c.pullRequestId === pullRequest.id),
    shallowEqual
  )

  const filePendingComments = useMemo(
    () => allPendingComments.filter((comment) => comment.path === filePath),
    [allPendingComments, filePath]
  )

  const fileSubmittedComments = useMemo(
    () => allSubmittedComments.filter((comment) => comment.path === filePath),
    [allSubmittedComments, filePath]
  )

  const landmarkRef = useLandmark(`file-${filePath}`)

  return (
    <div ref={landmarkRef}>
      <FileCard
        collapsed={viewState.collapsed}
        onCollapsedChange={viewControls.onCollapsedChange}
      >
        <FileCardHeader>
          <div className="flex-1 flex items-center gap-2 font-mono text-xs">
            <span className="truncate">{file.filePath}</span>

            <CopyToClipboardButton
              label="Copy file path"
              size="icon-xs"
              value={file.filePath}
            />

            <FileStatusBadge status={file.status} />
          </div>

          <FileChangeStats
            additions={file.additions}
            deletions={file.deletions}
          />

          <div className="flex items-center gap-1">
            {canToggleLayout && (
              <LayoutToggleButton
                layout={effectiveLayout}
                onToggle={viewControls.onToggleLayout}
              />
            )}

            <ExpandFullFileButton
              canExpand={canExpand}
              isExpanding={isExpanding}
              onExpand={handleExpand}
            />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="View file on GitHub"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    window.electron.openUrl(viewFileUrl)
                  }}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ExternalLinkIcon className="size-3" />
                </Button>
              </TooltipTrigger>

              <TooltipContent>View file on GitHub</TooltipContent>
            </Tooltip>
          </div>
        </FileCardHeader>

        <FileCardBody
          eager={viewControls.eager}
          fallback={<DiffQueuedFallback />}
          lazy={Boolean(file.diffHunk)}
          onRendered={viewControls.onRendered}
        >
          <ModifiedFileBody
            file={file}
            fullFile={fullFile}
            layout={effectiveLayout}
            pendingComments={filePendingComments}
            pullRequest={pullRequest}
            submittedComments={fileSubmittedComments}
          />
        </FileCardBody>
      </FileCard>
    </div>
  )
})

function useFullFile(
  file: ModifiedFile,
  pullRequest: PullRequest
): {
  fullFile: FullFileContents | null
  handleExpand: () => void
  isExpanding: boolean
} {
  const cacheKey = getFullFileCacheKey(file)
  const [loadedFullFile, setLoadedFullFile] = useState<LoadedFullFile | null>(
    null
  )
  const [isExpanding, setIsExpanding] = useState(false)

  const fullFile =
    loadedFullFile?.key === cacheKey
      ? loadedFullFile.contents
      : (fullFileCache.get(cacheKey) ?? null)

  const handleExpand = () => {
    expandFullFile({
      cacheKey,
      file,
      fullFile,
      isExpanding,
      pullRequest,
      setIsExpanding,
      setLoadedFullFile
    })
  }

  return { fullFile, handleExpand, isExpanding }
}

// Split view has nothing to show for fully added or deleted files — the other
// side would be empty, so the package renders a single column and the toggle
// looks like a no-op. Hide it for those files.
function hasBothSides(file: ModifiedFile): boolean {
  return file.status !== 'added' && file.status !== 'removed'
}

interface FileViewControls {
  // Render the diff straight away, without the lazy queue: one of the first
  // files, or one that already rendered before the card was remounted.
  eager: boolean
  layout: DiffLayout
  onCollapsedChange: (collapsed: boolean) => void
  onRendered: () => void
  onToggleLayout: () => void
}

function useFileViewControls({
  eager,
  filePath,
  layout,
  onViewStateChange,
  viewState
}: {
  eager: boolean
  filePath: string
  layout: DiffLayout
  onViewStateChange: (filePath: string, change: Partial<FileViewState>) => void
  viewState: FileViewState
}): FileViewControls {
  // Per-file layout override. Most files follow the global setting; this lets
  // a single diff be flipped between unified and split without affecting the
  // rest of the view. Session-only on purpose.
  const effectiveLayout = viewState.layoutOverride ?? layout

  const onCollapsedChange = useCallback(
    (collapsed: boolean) => {
      onViewStateChange(filePath, { collapsed })
    },
    [filePath, onViewStateChange]
  )

  const onRendered = useCallback(() => {
    onViewStateChange(filePath, { rendered: true })
  }, [filePath, onViewStateChange])

  return {
    eager: eager || viewState.rendered,
    layout: effectiveLayout,
    onCollapsedChange,
    onRendered,
    onToggleLayout: () => {
      onViewStateChange(filePath, {
        layoutOverride: toggleLayout(effectiveLayout)
      })
    }
  }
}

function DiffQueuedFallback(): ReactElement {
  return (
    <div className="px-3 py-3 text-xs text-muted-foreground">
      Diff rendering queued.
    </div>
  )
}

function expandFullFile({
  cacheKey,
  file,
  fullFile,
  isExpanding,
  pullRequest,
  setIsExpanding,
  setLoadedFullFile
}: {
  cacheKey: string
  file: ModifiedFile
  fullFile: FullFileContents | null
  isExpanding: boolean
  pullRequest: PullRequest
  setIsExpanding: (isExpanding: boolean) => void
  setLoadedFullFile: (loaded: LoadedFullFile) => void
}): void {
  if (fullFile || isExpanding) {
    return
  }

  setIsExpanding(true)

  getFileContents({
    blobSha: file.blobSha,
    owner: pullRequest.repositoryOwner,
    path: file.filePath,
    previousFilename: file.previousFilename,
    pullNumber: pullRequest.number,
    repo: pullRequest.repositoryName,
    status: file.status
  })
    .then((contents) => {
      fullFileCache.set(cacheKey, contents)
      setLoadedFullFile({ contents, key: cacheKey })
      setIsExpanding(false)
    })
    .catch((error: unknown) => {
      setIsExpanding(false)
      toast.error(
        error instanceof Error ? error.message : 'Failed to load full file'
      )
    })
}

function ExpandFullFileButton({
  canExpand,
  isExpanding,
  onExpand
}: {
  canExpand: boolean
  isExpanding: boolean
  onExpand: () => void
}): ReactElement | null {
  if (!canExpand && !isExpanding) {
    return null
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label="Load full file to expand unchanged lines"
          className="text-muted-foreground hover:text-foreground"
          disabled={isExpanding}
          onClick={onExpand}
          size="icon-xs"
          variant="ghost"
        >
          {isExpanding ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <UnfoldVertical className="size-3" />
          )}
        </Button>
      </TooltipTrigger>

      <TooltipContent>Load full file to expand unchanged lines</TooltipContent>
    </Tooltip>
  )
}

function FileChangeStats({
  additions,
  deletions
}: {
  additions: number | null
  deletions: number | null
}): ReactElement {
  return (
    <>
      {(additions ?? 0) > 0 && (
        <span className="text-status-success-foreground tabular-nums">
          +{additions}
        </span>
      )}

      {(deletions ?? 0) > 0 && (
        <span className="text-status-danger-foreground tabular-nums">
          -{deletions}
        </span>
      )}
    </>
  )
}

function FileStatusBadge({
  status
}: {
  status: string | null
}): ReactElement | null {
  if (status === 'added') {
    return (
      <Badge className="bg-status-success text-status-success-foreground border-status-success-border uppercase text-2xs">
        New
      </Badge>
    )
  }

  if (status === 'removed') {
    return (
      <Badge className="bg-status-danger text-status-danger-foreground border-status-danger-border uppercase text-2xs">
        Deleted
      </Badge>
    )
  }

  return null
}

function LayoutToggleButton({
  layout,
  onToggle
}: {
  layout: DiffLayout
  onToggle: () => void
}): ReactElement {
  const isUnified = layout === 'unified'

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={
            isUnified
              ? 'Switch this file to split view'
              : 'Switch this file to unified view'
          }
          className="text-muted-foreground hover:text-foreground"
          onClick={onToggle}
          size="icon-xs"
          variant="ghost"
        >
          {isUnified ? (
            <Columns2Icon className="size-3" />
          ) : (
            <Rows3Icon className="size-3" />
          )}
        </Button>
      </TooltipTrigger>

      <TooltipContent>
        {isUnified
          ? 'Switch this file to split view'
          : 'Switch this file to unified view'}
      </TooltipContent>
    </Tooltip>
  )
}

function ModifiedFileBody({
  file,
  fullFile,
  layout,
  pendingComments,
  pullRequest,
  submittedComments
}: {
  file: ModifiedFile
  fullFile: FullFileContents | null
  layout: DiffLayout
  pendingComments: PendingReviewComment[]
  pullRequest: PullRequest
  submittedComments: Comment[]
}): ReactElement {
  if (isImagePath(file.filePath)) {
    return (
      <ImageFileView
        file={file}
        pullRequest={pullRequest}
      />
    )
  }

  if (!file.diffHunk) {
    return (
      <div className="py-2 px-3 text-muted-foreground">
        No changes to display.
      </div>
    )
  }

  return (
    <PierreDiff
      file={file}
      fullFile={fullFile ?? undefined}
      hideHeader
      layout={layout}
      pendingComments={pendingComments}
      pullRequest={pullRequest}
      registerCommentLandmarks={true}
      submittedComments={submittedComments}
    />
  )
}

function toggleLayout(layout: DiffLayout): DiffLayout {
  return layout === 'unified' ? 'split' : 'unified'
}
