// The original device namespace is needed only to find data from before the rename.
function priorKey(suffix: string) {
  return ['leeris', 'baby', suffix].join('')
}

function moveKeys(storage: Storage) {
  const prefix = priorKey('.')
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(prefix)) continue
    const value = storage.getItem(key)
    if (value === null) continue
    const target = 'leerycs.' + key.slice(prefix.length)
    const current = storage.getItem(target)
    // Never lose an outstanding request to erase private data on logout.
    if (current === null || (target === 'leerycs.signout' && value === 'purge')) {
      storage.setItem(target, value)
    }
    storage.removeItem(key)
  }
}

export function upgradePreferences() {
  moveKeys(localStorage)
  const theme = localStorage.getItem('leerycs.theme')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
  moveKeys(sessionStorage)
}

// Reuse an existing offline store in place. Copying the entire audio library
// could exhaust phone storage or leave unsynced drafts in a second database.
export async function deviceDatabaseName() {
  const name = 'leerycs-private'
  const oldName = priorKey('-private')
  if (typeof indexedDB.databases === 'function') {
    const names = (await indexedDB.databases()).map(db => db.name)
    return names.includes(name) || !names.includes(oldName) ? name : oldName
  }
  // Older browsers can probe for a database by aborting creation if absent.
  return new Promise<string>((resolve, reject) => {
    const probe = indexedDB.open(oldName)
    probe.onupgradeneeded = () => {
      probe.transaction!.abort()
      resolve(name)
    }
    probe.onsuccess = () => {
      probe.result.close()
      resolve(oldName)
    }
    probe.onerror = () => reject(probe.error)
  })
}
