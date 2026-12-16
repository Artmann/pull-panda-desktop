interface SignOutSteps<TokenResult> {
  // Deletes GitHub data from the database and resets in-memory sync state.
  clearData: () => Promise<void>
  clearToken: () => Promise<TokenResult>
  // Stops the schedulers and interrupts sync work that is in flight.
  stopSyncing: () => Promise<void>
}

// Signs the user out. Syncing stops first so nothing writes the old account's
// data back while it is being cleared.
export async function signOut<TokenResult>(
  steps: SignOutSteps<TokenResult>
): Promise<TokenResult> {
  await steps.stopSyncing()

  const result = await steps.clearToken()

  await steps.clearData()

  return result
}
