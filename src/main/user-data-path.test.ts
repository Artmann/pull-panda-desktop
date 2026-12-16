import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { developmentUserDataPath } from './user-data-path'

describe('developmentUserDataPath', () => {
  it('uses a folder next to the installed app instead of its folder', () => {
    const appDataPath = path.join('home', 'AppData', 'Roaming')

    expect(developmentUserDataPath(appDataPath)).toEqual(
      path.join(appDataPath, 'Pull Panda Dev')
    )
  })
})
