import path from 'node:path'

const developmentFolderName = 'Pull Panda Dev'

// Dev builds keep their own userData folder (token, API port and secret,
// connected repositories, usage settings). Sharing the installed app's folder
// would let dev overwrite the user's real data, and the single-instance lock,
// which is tied to the folder, would stop `yarn start` while the installed
// app is running.
export function developmentUserDataPath(appDataPath: string): string {
  return path.join(appDataPath, developmentFolderName)
}
