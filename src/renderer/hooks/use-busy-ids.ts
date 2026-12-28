// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useCallback, useState } from 'react';

/**
 * The entries of a list that something is being done to right now, by id:
 * installed, updated, switched or removed.
 *
 * One set for all of it. On the mods page they were a single slot for installs
 * and a second for updates, so pressing Install on another mod took the spinner
 * off the first and left its button live — and a mod could be installed or
 * updated twice at once, each run deleting the file the other had just written.
 * The page for shaders and resource packs had the same slot for longer.
 */
export function useBusyIds() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const working = useCallback(async (ids: string[], work: () => Promise<void>) => {
    setBusy((now) => new Set([...now, ...ids]));
    try {
      await work();
    } finally {
      setBusy((now) => new Set([...now].filter((id) => !ids.includes(id))));
    }
  }, []);
  return { busy, working };
}
