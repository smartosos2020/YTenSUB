import { strokeIcon } from './strokeIcon'

import type { JSX } from 'react'

/** Lucide maximize/minimize (ISC/MIT), see resources/licenses/lucide.txt. */
export default function FullscreenIcon({ exit = false }: { exit?: boolean }): JSX.Element {
  return strokeIcon(exit ? (
    <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
  ) : (
    <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
  ))
}
