import { strokeIcon } from './strokeIcon'

import type { JSX } from 'react'

export default function FilePlusIcon(): JSX.Element {
  return strokeIcon(<>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6m-8 4v6m-3-3h6" />
  </>)
}
