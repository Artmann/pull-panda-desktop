import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ipcChannels } from '../../../lib/ipc/channels'
import { getApiMainWindow } from '../main-window-ref'
import { navigateRoute } from './navigate'

vi.mock('../main-window-ref', () => ({ getApiMainWindow: vi.fn() }))

const getApiMainWindowMock = vi.mocked(getApiMainWindow)

const makeWindow = () => {
  const send = vi.fn()
  const window = {
    focus: vi.fn(),
    show: vi.fn(),
    webContents: { send }
  } as unknown as NonNullable<ReturnType<typeof getApiMainWindow>>

  return { send, window }
}

const postNavigate = (body: string) =>
  navigateRoute.request('/', {
    body,
    headers: { 'Content-Type': 'application/json' },
    method: 'POST'
  })

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /', () => {
  it('sends the path to the renderer', async () => {
    const { send, window } = makeWindow()

    getApiMainWindowMock.mockReturnValue(window)

    const response = await postNavigate(JSON.stringify({ path: '/settings' }))

    expect({
      json: await response.json(),
      sent: send.mock.calls,
      status: response.status
    }).toEqual({
      json: { path: '/settings', success: true },
      sent: [[ipcChannels.NavigateTo, '/settings']],
      status: 200
    })
  })

  it('responds with 400 for invalid JSON', async () => {
    getApiMainWindowMock.mockReturnValue(makeWindow().window)

    const response = await postNavigate('not json')

    expect({ json: await response.json(), status: response.status }).toEqual({
      json: { error: 'Invalid JSON body' },
      status: 400
    })
  })

  it.each([
    [{}],
    [{ path: 42 }],
    [{ path: 'https://evil.test' }],
    [{ path: '' }],
    [null]
  ])('responds with 400 for the body %j', async (body) => {
    const { send, window } = makeWindow()

    getApiMainWindowMock.mockReturnValue(window)

    const response = await postNavigate(JSON.stringify(body))

    expect({ sent: send.mock.calls, status: response.status }).toEqual({
      sent: [],
      status: 400
    })
  })
})
