import type { GroupRenameMapping } from '../types'
import { safeJsonParse } from '../utils/json-parser'
import { isObjectRecord } from '../utils/json-validators'

export const DEFAULT_GROUP_NAME = 'default'
export const DEFAULT_GROUP_DESCRIPTION = 'Default group'
const MAX_GROUP_NAME_LENGTH = 64

export type GroupPricingRow = {
  _id: string
  originalName?: string
  name: string
  ratio: string
  topupRatio: string
  selectable: boolean
  userManagementOnly: boolean
  description: string
  isProtectedDefault?: boolean
}

export type GroupFormFieldValues = {
  GroupRatio: string
  TopupGroupRatio: string
  UserUsableGroups: string
  GroupGroupRatio: string
  AutoGroups: string
  MaxTokenAutoGroups: number
  DefaultUseAutoGroup: boolean
  SmartRoutingConfig?: string
  GroupSpecialUsableGroup: string
  UserManagementGroups: string
}

export type GroupRenameCandidate = {
  rowId: string
  oldName: string
  newName: string
}

export type DuplicateGroupEntry = {
  name: string
  rows: GroupPricingRow[]
}

export type GroupRowsAnalysis = {
  duplicateNameSet: Set<string>
  duplicateGroups: DuplicateGroupEntry[]
  invalidRowMap: Map<string, string>
  renames: GroupRenameCandidate[]
  hasIssues: boolean
  needsConfirmation: boolean
}

export type GroupPricingSortField =
  | 'none'
  | 'name'
  | 'userManagementOnly'
  | 'ratio'
  | 'topupRatio'
  | 'selectable'
  | 'description'

export const DEFAULT_GROUP_SORT_DESC: Record<GroupPricingSortField, boolean> = {
  none: false,
  name: false,
  userManagementOnly: true,
  ratio: false,
  topupRatio: false,
  selectable: true,
  description: false,
}

function compareGroupText(a: string, b: string, locale?: string): number {
  return a.localeCompare(b, locale, { numeric: true, sensitivity: 'base' })
}

function parseOptionalNumeric(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function compareNullableNumber(
  left: number | null,
  right: number | null,
  desc: boolean
): number {
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  const diff = left - right
  return desc ? -diff : diff
}

function compareNullableText(
  left: string,
  right: string,
  desc: boolean,
  locale?: string
): number {
  const leftEmpty = left === ''
  const rightEmpty = right === ''
  if (leftEmpty && rightEmpty) return 0
  if (leftEmpty) return 1
  if (rightEmpty) return -1
  const diff = compareGroupText(left, right, locale)
  return desc ? -diff : diff
}

function selectableSortRank(row: GroupPricingRow): number | null {
  if (row.userManagementOnly) return null
  return row.selectable ? 1 : 0
}

export function sortGroupPricingRows(
  rows: readonly GroupPricingRow[],
  field: GroupPricingSortField,
  desc: boolean,
  locale?: string
): GroupPricingRow[] {
  if (field === 'none') {
    return [...rows]
  }

  const indexed = rows.map((row, index) => ({ row, index }))
  indexed.sort((entryA, entryB) => {
    const left = entryA.row
    const right = entryB.row
    let cmp = 0

    if (field === 'name') {
      cmp = compareNullableText(
        left.name.trim(),
        right.name.trim(),
        desc,
        locale
      )
    } else if (field === 'userManagementOnly') {
      const diff =
        Number(left.userManagementOnly) - Number(right.userManagementOnly)
      cmp = desc ? -diff : diff
    } else if (field === 'ratio') {
      const leftRatio = left.userManagementOnly
        ? null
        : parseOptionalNumeric(left.ratio)
      const rightRatio = right.userManagementOnly
        ? null
        : parseOptionalNumeric(right.ratio)
      cmp = compareNullableNumber(leftRatio, rightRatio, desc)
    } else if (field === 'topupRatio') {
      cmp = compareNullableNumber(
        parseOptionalNumeric(left.topupRatio),
        parseOptionalNumeric(right.topupRatio),
        desc
      )
    } else if (field === 'selectable') {
      cmp = compareNullableNumber(
        selectableSortRank(left),
        selectableSortRank(right),
        desc
      )
    } else if (field === 'description') {
      const leftDesc =
        left.userManagementOnly || left.selectable
          ? left.description.trim()
          : ''
      const rightDesc =
        right.userManagementOnly || right.selectable
          ? right.description.trim()
          : ''
      cmp = compareNullableText(leftDesc, rightDesc, desc, locale)
    }

    if (cmp !== 0) return cmp
    const nameTie = compareGroupText(
      left.name.trim(),
      right.name.trim(),
      locale
    )
    if (nameTie !== 0) return nameTie
    return entryA.index - entryB.index
  })

  return indexed.map((entry) => entry.row)
}

let groupPricingIdCounter = 0
export function createGroupPricingId(): string {
  groupPricingIdCounter += 1
  return `gpr_${groupPricingIdCounter}`
}

export function normalizeRatio(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 1
}

export function parseRatioMap(value: string): Record<string, number> {
  return safeJsonParse<Record<string, number>>(value, {
    fallback: {},
    silent: true,
  })
}

export function parseUsableMap(value: string): Record<string, string> {
  return safeJsonParse<Record<string, string>>(value, {
    fallback: {},
    silent: true,
  })
}

export function parseNestedRatioMap(
  value: string
): Record<string, Record<string, number>> {
  return safeJsonParse<Record<string, Record<string, number>>>(value, {
    fallback: {},
    silent: true,
  })
}

export function buildGroupPricingRows(
  groupRatio: string,
  userUsableGroups: string,
  topupGroupRatio: string,
  userManagementGroups: string,
  savedGroupNames?: ReadonlySet<string>
): GroupPricingRow[] {
  const ratioMap = parseRatioMap(groupRatio)
  const usableMap = parseUsableMap(userUsableGroups)
  const topupMap = parseRatioMap(topupGroupRatio)
  const userManagementMap = parseUsableMap(userManagementGroups)
  const names = new Set([
    ...Object.keys(ratioMap),
    ...Object.keys(usableMap),
    ...Object.keys(topupMap),
    ...Object.keys(userManagementMap),
  ])

  return [...names].map((name) => {
    const userManagementOnly = Object.hasOwn(userManagementMap, name)
    const description = userManagementOnly
      ? String(userManagementMap[name] ?? usableMap[name] ?? '')
      : String(usableMap[name] ?? '')
    const trimmed = name.trim()

    return {
      _id: createGroupPricingId(),
      originalName: savedGroupNames?.has(trimmed) ? trimmed : undefined,
      name,
      ratio: String(normalizeRatio(ratioMap[name])),
      topupRatio: Object.hasOwn(topupMap, name) ? String(topupMap[name]) : '',
      selectable: Object.hasOwn(usableMap, name),
      userManagementOnly,
      description,
      isProtectedDefault: name === DEFAULT_GROUP_NAME,
    }
  })
}

export function serializeGroupPricingRows(rows: readonly GroupPricingRow[]) {
  const groupRatio: Record<string, number> = {}
  const userUsableGroups: Record<string, string> = {}
  const topupGroupRatio: Record<string, number> = {}
  const userManagementGroups: Record<string, string> = {}

  for (const row of rows) {
    const name = row.name.trim()
    if (!name) continue
    if (row.userManagementOnly) {
      userManagementGroups[name] = row.description
      delete groupRatio[name]
      delete userUsableGroups[name]
    } else {
      delete userManagementGroups[name]
      groupRatio[name] = normalizeRatio(row.ratio)
      if (row.selectable) {
        userUsableGroups[name] = row.description
      } else {
        delete userUsableGroups[name]
      }
    }
    const topup = row.topupRatio.trim()
    if (topup !== '' && Number.isFinite(Number(topup))) {
      topupGroupRatio[name] = Number(topup)
    }
  }

  return {
    GroupRatio: JSON.stringify(groupRatio, null, 2),
    UserUsableGroups: JSON.stringify(userUsableGroups, null, 2),
    TopupGroupRatio: JSON.stringify(topupGroupRatio, null, 2),
    UserManagementGroups: JSON.stringify(userManagementGroups, null, 2),
  }
}

export function groupPricingSignature(
  rows: readonly GroupPricingRow[]
): string {
  const serialized = serializeGroupPricingRows(rows)
  return JSON.stringify({
    groupRatio: parseRatioMap(serialized.GroupRatio),
    userUsableGroups: parseUsableMap(serialized.UserUsableGroups),
    topupGroupRatio: parseRatioMap(serialized.TopupGroupRatio),
    userManagementGroups: parseUsableMap(serialized.UserManagementGroups),
  })
}

export function sourceGroupPricingSignature(
  groupRatio: string,
  userUsableGroups: string,
  topupGroupRatio: string,
  userManagementGroups: string
): string {
  return JSON.stringify({
    groupRatio: parseRatioMap(groupRatio),
    userUsableGroups: parseUsableMap(userUsableGroups),
    topupGroupRatio: parseRatioMap(topupGroupRatio),
    userManagementGroups: parseUsableMap(userManagementGroups),
  })
}

export function validateGroupName(
  rawName: string,
  isProtectedDefault?: boolean
): string | null {
  const trimmed = rawName.trim()
  if (!trimmed) {
    return 'Group name cannot be empty'
  }
  if (isProtectedDefault) {
    return null
  }
  const lower = trimmed.toLowerCase()
  if (lower === DEFAULT_GROUP_NAME || lower === 'auto' || lower === 'all') {
    return 'Reserved group name is not allowed'
  }
  if ([...trimmed].length > MAX_GROUP_NAME_LENGTH) {
    return 'Group name must be 64 characters or fewer'
  }
  if (trimmed.includes(',') || trimmed.includes('::')) {
    return "Group name cannot contain commas or '::'"
  }
  for (const char of trimmed) {
    const code = char.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) {
      return 'Group name contains invalid control characters'
    }
  }
  return null
}

export function analyzeGroupRows(
  rows: readonly GroupPricingRow[]
): GroupRowsAnalysis {
  const rowsByName = new Map<string, GroupPricingRow[]>()
  const invalidRowMap = new Map<string, string>()
  const renames: GroupRenameCandidate[] = []

  for (const row of rows) {
    const trimmed = row.name.trim()
    const validationError = validateGroupName(row.name, row.isProtectedDefault)
    if (validationError) {
      invalidRowMap.set(row._id, validationError)
    }
    if (trimmed) {
      const bucket = rowsByName.get(trimmed)
      if (bucket) {
        bucket.push(row)
      } else {
        rowsByName.set(trimmed, [row])
      }
    }
    if (
      row.originalName &&
      row.originalName !== DEFAULT_GROUP_NAME &&
      trimmed !== '' &&
      trimmed !== row.originalName
    ) {
      renames.push({
        rowId: row._id,
        oldName: row.originalName,
        newName: trimmed,
      })
    }
  }

  const duplicateGroups: DuplicateGroupEntry[] = []
  const duplicateNameSet = new Set<string>()
  for (const [name, bucket] of rowsByName.entries()) {
    if (bucket.length > 1) {
      duplicateNameSet.add(name)
      duplicateGroups.push({ name, rows: bucket })
    }
  }

  const hasIssues = duplicateGroups.length > 0 || invalidRowMap.size > 0
  return {
    duplicateNameSet,
    duplicateGroups,
    invalidRowMap,
    renames,
    hasIssues,
    needsConfirmation: hasIssues || renames.length > 0,
  }
}

export function extractGroupNamesFromValues(source: {
  GroupRatio: string
  TopupGroupRatio: string
  UserUsableGroups: string
  UserManagementGroups: string
}): Set<string> {
  const names = new Set<string>()
  for (const raw of [
    source.GroupRatio,
    source.TopupGroupRatio,
    source.UserUsableGroups,
    source.UserManagementGroups,
  ]) {
    if (!raw) continue
    try {
      const parsed: unknown = JSON.parse(raw)
      if (isObjectRecord(parsed)) {
        for (const key of Object.keys(parsed)) {
          const trimmed = key.trim()
          if (trimmed) names.add(trimmed)
        }
      }
    } catch {
      // Ignore malformed draft JSON.
    }
  }
  return names
}

function remapStringList(
  items: readonly string[],
  renameMap: ReadonlyMap<string, string>
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const next = renameMap.get(trimmed) ?? trimmed
    if (seen.has(next)) continue
    seen.add(next)
    result.push(next)
  }
  return result
}

function remapNestedRecord<T>(
  source: Record<string, Record<string, T>>,
  renameMap: ReadonlyMap<string, string>,
  handleVisibilityPrefixes: boolean
): Record<string, Record<string, T>> {
  const updated: Record<string, Record<string, T>> = {}
  for (const [outerKey, innerMap] of Object.entries(source)) {
    const nextOuter = renameMap.get(outerKey) ?? outerKey
    const nextInner: Record<string, T> = {}
    for (const [innerKey, val] of Object.entries(innerMap)) {
      let nextInnerKey = innerKey
      if (handleVisibilityPrefixes) {
        let prefix = ''
        let target = innerKey
        if (innerKey.startsWith('+:')) {
          prefix = '+:'
          target = innerKey.slice(2)
        } else if (innerKey.startsWith('-:')) {
          prefix = '-:'
          target = innerKey.slice(2)
        }
        const trimmedTarget = target.trim()
        const mapped = renameMap.get(trimmedTarget)
        if (mapped) {
          nextInnerKey = `${prefix}${mapped}`
        }
      } else {
        nextInnerKey = renameMap.get(innerKey) ?? innerKey
      }
      if (!Object.hasOwn(nextInner, nextInnerKey)) {
        nextInner[nextInnerKey] = val
      }
    }
    if (Object.hasOwn(updated, nextOuter)) {
      for (const [innerKey, val] of Object.entries(nextInner)) {
        if (!Object.hasOwn(updated[nextOuter], innerKey)) {
          updated[nextOuter][innerKey] = val
        }
      }
    } else {
      updated[nextOuter] = nextInner
    }
  }
  return updated
}

export function applyRenamesToReferenceFields<T extends GroupFormFieldValues>(
  values: T,
  renames: readonly GroupRenameMapping[]
): T {
  if (renames.length === 0) return values
  const renameMap = new Map<string, string>()
  for (const item of renames) {
    const oldName = item.old_name.trim()
    const newName = item.new_name.trim()
    if (oldName && newName && oldName !== newName) {
      renameMap.set(oldName, newName)
    }
  }
  if (renameMap.size === 0) return values

  const next = { ...values }

  const autoGroups = safeJsonParse<string[]>(values.AutoGroups, {
    fallback: [],
    silent: true,
  })
  if (Array.isArray(autoGroups) && autoGroups.length > 0) {
    next.AutoGroups = JSON.stringify(
      remapStringList(autoGroups, renameMap),
      null,
      2
    )
  }

  const groupGroupRatio = parseNestedRatioMap(values.GroupGroupRatio)
  if (Object.keys(groupGroupRatio).length > 0) {
    next.GroupGroupRatio = JSON.stringify(
      remapNestedRecord(groupGroupRatio, renameMap, false),
      null,
      2
    )
  }

  const specialUsable = safeJsonParse<Record<string, Record<string, string>>>(
    values.GroupSpecialUsableGroup,
    { fallback: {}, silent: true }
  )
  if (Object.keys(specialUsable).length > 0) {
    next.GroupSpecialUsableGroup = JSON.stringify(
      remapNestedRecord(specialUsable, renameMap, true),
      null,
      2
    )
  }

  if (values.SmartRoutingConfig && values.SmartRoutingConfig.trim() !== '') {
    const smart = safeJsonParse<Record<string, unknown>>(
      values.SmartRoutingConfig,
      { fallback: {}, silent: true }
    )
    if (isObjectRecord(smart) && Object.keys(smart).length > 0) {
      const updatedSmart: Record<string, unknown> = { ...smart }
      for (const field of [
        'excluded_groups',
        'pinned_groups',
        'demoted_groups',
      ]) {
        const current = smart[field]
        if (
          Array.isArray(current) &&
          current.every((entry) => typeof entry === 'string')
        ) {
          updatedSmart[field] = remapStringList(current, renameMap)
        }
      }
      next.SmartRoutingConfig = JSON.stringify(updatedSmart, null, 2)
    }
  }

  return next
}
