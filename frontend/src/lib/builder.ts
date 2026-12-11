import { Attribution } from 'ox/erc8021'

/** Base Builder Code (registered on the Base Dashboard). Attached to every transaction the app sends as an ERC-8021 data suffix. */
export const BUILDER_CODE = 'bc_cwqeh8as'
/** codes + length + schema id + the repeating 0x8021 marker; appended to calldata, ignored by the contracts */
export const DATA_SUFFIX = Attribution.toDataSuffix({ codes: [BUILDER_CODE] })
