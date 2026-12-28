// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useRef, type MouseEvent } from 'react';

/**
 * What the dimmed area behind a dialog needs for a click on it to close the dialog.
 *
 * A click that began there as well as ended there. The browser reports a click on
 * the nearest element that holds both ends of it, so text marked inside the dialog
 * with the button let go outside of it is a click on what is behind, and it closed
 * the log somebody was about to copy a line from.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedHere = useRef(false);
  return {
    onMouseDown: (e: MouseEvent) => {
      pressedHere.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      if (pressedHere.current && e.target === e.currentTarget) onClose();
    },
  };
}
