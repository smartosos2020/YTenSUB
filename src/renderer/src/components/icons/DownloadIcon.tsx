import { strokeIcon } from './strokeIcon'

import type { JSX } from 'react'

/** Feather download (MIT), see resources/licenses/lucide.txt. */
export default function DownloadIcon(): JSX.Element {
  return strokeIcon(<>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
  </>)
}
