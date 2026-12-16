/**
 * @vitest-environment jsdom
 */
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'

import { ThemeProvider } from '@/app/lib/store/themeContext'

import {
  clearMarkdownCache,
  markdownCacheLimit,
  renderMarkdown
} from './markdown-cache'

const suggestion = '```suggestion\nconst answer = 42\n```\n'

function renderToContainer(element: ReactElement | null): HTMLElement {
  if (!element) {
    throw new Error('Expected markdown to parse into an element.')
  }

  // Code blocks read the Shiki themes from the app theme.
  return render(<ThemeProvider>{element}</ThemeProvider>).container
}

describe('renderMarkdown', () => {
  beforeEach(() => {
    clearMarkdownCache()
  })

  it('parses markdown into react elements', () => {
    const container = renderToContainer(
      renderMarkdown({ content: '# Title' }).element
    )

    expect(container.querySelector('h1')?.textContent).toEqual('Title')
  })

  it('returns the very same rendering for repeated content', () => {
    const first = renderMarkdown({ content: '# Title' })
    const second = renderMarkdown({ content: '# Title' })

    // Identity is the assertion: a shared element lets React bail out of
    // re-rendering the subtree, and it proves we did not parse twice.
    expect(second).toBe(first)
  })

  it('keeps separate entries for the same content at different paths', () => {
    const typescript = renderMarkdown({ content: suggestion, path: 'a.ts' })
    const unknown = renderMarkdown({ content: suggestion })

    expect(typescript.id).not.toEqual(unknown.id)
    expect(
      renderToContainer(typescript.element).querySelector('code')?.className
    ).toEqual('language-typescript')
  })

  it('leaves a fence alone when no path suggests a language', () => {
    const container = renderToContainer(
      renderMarkdown({ content: suggestion }).element
    )

    expect(container.querySelector('code')?.className).toEqual(
      'language-suggestion'
    )
  })

  it('evicts the least recently used entry once the cache is full', () => {
    const oldest = renderMarkdown({ content: '# Entry 0' })
    const newest = renderMarkdown({ content: `# Entry ${markdownCacheLimit}` })

    for (let index = 1; index < markdownCacheLimit; index += 1) {
      renderMarkdown({ content: `# Entry ${index}` })
    }

    // The loop filled the window, so `# Entry 0` was pushed out while the entry
    // added just before it survived. Check the survivor first: looking up the
    // evicted one re-inserts it and would evict something else in turn.
    expect(
      renderMarkdown({ content: `# Entry ${markdownCacheLimit}` }).id
    ).toEqual(newest.id)
    expect(renderMarkdown({ content: '# Entry 0' }).id).not.toEqual(oldest.id)
  })

  describe('sanitising', () => {
    function renderHtml(content: string): string {
      return renderToContainer(renderMarkdown({ content }).element).innerHTML
    }

    it.each([
      [
        'forms',
        '<form action="https://evil.test"><button>Go</button></form>',
        '<form'
      ],
      ['scripts', '<script>window.pwned = true</script>', 'pwned'],
      ['iframes', '<iframe src="https://evil.test"></iframe>', '<iframe'],
      [
        'meta refreshes',
        '<meta http-equiv="refresh" content="0;url=https://evil.test">',
        '<meta'
      ],
      [
        'event handlers',
        '<img src="https://x.test/a.png" onerror="alert(1)">',
        'onerror'
      ],
      [
        'javascript: links',
        '<a href="javascript:alert(1)">click</a>',
        'javascript:'
      ],
      [
        'javascript: markdown links',
        '[click](javascript:alert(1))',
        'javascript:'
      ],
      ['inline styles', '<div style="position:fixed">x</div>', 'position:fixed']
    ])('strips %s', (_name, content, forbidden) => {
      expect(renderHtml(content).includes(forbidden)).toEqual(false)
    })

    it('keeps numbered task list checkboxes', () => {
      const container = renderToContainer(
        renderMarkdown({ content: '- [ ] one\n- [x] two\n' }).element
      )
      const checkboxes = Array.from(
        container.querySelectorAll('input[type="checkbox"]')
      ).map((input) => ({
        checked: (input as HTMLInputElement).checked,
        taskIndex: input.getAttribute('data-task-index')
      }))

      expect(checkboxes).toEqual([
        { checked: false, taskIndex: '0' },
        { checked: true, taskIndex: '1' }
      ])
    })

    it('keeps details, images, tables and code blocks', () => {
      const container = renderToContainer(
        renderMarkdown({
          content: [
            '<details><summary>More</summary>Hidden</details>',
            '',
            '<img src="https://example.com/a.png" alt="A" width="100">',
            '',
            '| a | b |',
            '| - | - |',
            '| 1 | 2 |',
            '',
            '```ts',
            'const answer = 42',
            '```'
          ].join('\n')
        }).element
      )

      expect({
        code: container.querySelector('pre')?.textContent?.trim(),
        details: container.querySelector('details summary')?.textContent,
        image: {
          alt: container.querySelector('img')?.getAttribute('alt'),
          src: container.querySelector('img')?.getAttribute('src'),
          width: container.querySelector('img')?.getAttribute('width')
        },
        tableCells: Array.from(container.querySelectorAll('td')).map(
          (cell) => cell.textContent
        )
      }).toEqual({
        code: 'const answer = 42',
        details: 'More',
        image: { alt: 'A', src: 'https://example.com/a.png', width: '100' },
        tableCells: ['1', '2']
      })
    })
  })
})
