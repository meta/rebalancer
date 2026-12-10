import {formatCompact, formatCount} from './format';
import {cssColor} from './ui-tokens';

export type EntityKind =
  'object' | 'container' | 'scope' | 'partition' | 'dynamic dimension';

/**
 * Display identity for each entity kind, sharing the ProblemMap categorical
 * palette (`cat-1`–`cat-6`).
 */
export const ENTITY_KIND_META: Record<
  EntityKind,
  {
    label: string;
    plural: string;
    color: string;
  }
> = {
  object: {label: 'Object', plural: 'Objects', color: cssColor('cat-1')},
  container: {
    label: 'Container',
    plural: 'Containers',
    color: cssColor('cat-2'),
  },
  scope: {label: 'Scope', plural: 'Scopes', color: cssColor('cat-3')},
  partition: {
    label: 'Partition',
    plural: 'Partitions',
    color: cssColor('cat-5'),
  },
  'dynamic dimension': {
    label: 'Dynamic dim',
    plural: 'Dynamic dims',
    color: cssColor('cat-6'),
  },
};

/** Middle-truncates a long identifier so both head and distinguishing tail stay visible. */
export function middleTruncate(value: string, maxLen: number): string {
  if (maxLen < 5 || value.length <= maxLen) {
    return value;
  }
  const budget = maxLen - 1;
  // Slightly favor the tail where numeric ids, subtypes and resource names live.
  const head = Math.floor(budget * 0.45);
  const tail = budget - head;
  return `${value.slice(0, head)}…${value.slice(value.length - tail)}`;
}

function commonPrefixLen(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) {
    i++;
  }
  return i;
}

function commonSuffixLen(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[a.length - 1 - i] === b[b.length - 1 - i]) {
    i++;
  }
  return i;
}

/** Trims a shared prefix back to the nearest separator boundary when one is close. */
function snapPrefixToBoundary(s: string, len: number): number {
  if (len <= 0) {
    return 0;
  }
  const slice = s.slice(0, len);
  const sep = Math.max(
    slice.lastIndexOf('_'),
    slice.lastIndexOf('.'),
    slice.lastIndexOf(':'),
    slice.lastIndexOf('/'),
    slice.lastIndexOf('-'),
  );
  return sep >= 4 ? sep + 1 : len;
}

/** Trims a shared suffix back to the nearest separator boundary when one is close. */
function snapSuffixToBoundary(s: string, len: number): number {
  if (len <= 0) {
    return 0;
  }
  const slice = s.slice(s.length - len);
  const sep = [
    slice.indexOf('_'),
    slice.indexOf('.'),
    slice.indexOf(':'),
    slice.indexOf('/'),
    slice.indexOf('-'),
  ].reduce((best, i) => (i >= 0 && (best < 0 || i < best) ? i : best), -1);
  return sep >= 0 && slice.length - sep >= 4 ? slice.length - sep : len;
}

/**
 * Produces concise, disambiguated display labels for a sibling list of schema
 * or entity names (nav lists, table column headers) within `maxLen` chars.
 *
 * Siblings that share a long prefix (or both a long prefix and a long suffix)
 * drop the shared boilerplate so their distinguishing portion stays visible.
 */
export function disambiguateLabels(
  names: readonly string[],
  maxLen: number,
): Map<string, string> {
  const out = new Map<string, string>();
  const unique = Array.from(new Set(names));
  if (unique.length === 0) {
    return out;
  }

  // First pass: check which long names share a colliding leading slice.
  const longNames = unique.filter(n => n.length > maxLen);
  const byBucket = new Map<string, string[]>();
  const bucketLen = Math.max(6, Math.floor(maxLen * 0.65));
  for (const name of longNames) {
    const key = name.slice(0, bucketLen);
    const list = byBucket.get(key) ?? [];
    list.push(name);
    byBucket.set(key, list);
  }

  const formatBucket = (group: readonly string[]) => {
    let sharedPrefix = group[0].length;
    let sharedSuffix = group[0].length;
    for (let i = 1; i < group.length; i++) {
      sharedPrefix = Math.min(
        sharedPrefix,
        commonPrefixLen(group[0], group[i]),
      );
      sharedSuffix = Math.min(
        sharedSuffix,
        commonSuffixLen(group[0], group[i]),
      );
    }
    const minLen = Math.min(...group.map(g => g.length));
    // Never let prefix + suffix overlap or consume the whole string.
    if (sharedPrefix + sharedSuffix >= minLen) {
      sharedSuffix = Math.max(0, minLen - sharedPrefix - 1);
    }
    const preCut = snapPrefixToBoundary(group[0], sharedPrefix);
    const sufCut =
      sharedSuffix >= 4 ? snapSuffixToBoundary(group[0], sharedSuffix) : 0;

    for (const name of group) {
      const tail = name.slice(preCut);
      if (tail.length === 0) {
        out.set(name, middleTruncate(name, maxLen));
        continue;
      }
      // If the tail after the shared prefix already fits with an anchor, keep
      // a single ellipsis (`anchor…tail`) so familiar suffixes stay readable.
      if (tail.length < maxLen - 1) {
        const anchorBudget = Math.min(
          Math.max(4, Math.floor(maxLen * 0.3)),
          Math.max(0, maxLen - 1 - tail.length),
        );
        const anchor = anchorBudget > 0 ? name.slice(0, anchorBudget) : '';
        out.set(name, `${anchor}…${tail}`);
        continue;
      }
      // Tail exceeds budget: if siblings also share a long suffix, strip it so
      // the distinguishing middle survives instead of colliding on the suffix.
      if (sufCut > 0 && name.length - sufCut > preCut) {
        const core = name.slice(preCut, name.length - sufCut);
        if (preCut > 0) {
          const budget = Math.max(1, maxLen - 2);
          const trimmed =
            core.length <= budget ? core : middleTruncate(core, budget);
          out.set(name, `…${trimmed}…`);
        } else {
          const budget = Math.max(1, maxLen - 1);
          const trimmed =
            core.length <= budget ? core : middleTruncate(core, budget);
          out.set(name, `${trimmed}…`);
        }
        continue;
      }
      out.set(name, `…${tail.slice(-(maxLen - 1))}`);
    }
  };

  for (const name of unique) {
    if (name.length <= maxLen) {
      out.set(name, name);
      continue;
    }
    const bucket = byBucket.get(name.slice(0, bucketLen)) ?? [name];
    if (bucket.length < 2) {
      out.set(name, middleTruncate(name, maxLen));
    }
  }
  for (const bucket of byBucket.values()) {
    if (bucket.length >= 2) {
      formatBucket(bucket);
    }
  }

  // Second pass: resolve any remaining display collisions (e.g. names that
  // only differed in the middle and landed in different prefix buckets).
  const byLabel = new Map<string, string[]>();
  for (const [name, label] of out) {
    const list = byLabel.get(label) ?? [];
    list.push(name);
    byLabel.set(label, list);
  }
  for (const colliding of byLabel.values()) {
    if (colliding.length >= 2) {
      formatBucket(colliding);
    }
  }

  return out;
}

const COMPACT_UNITS = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
] as const;

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/**
 * Formats an initial → final numeric pair so two genuinely different numbers
 * never render as identical rounded strings (e.g. `137K → 137K`).
 */
export function formatDistinctPair(
  a: number,
  b: number,
): {aText: string; bText: string} {
  const aCompact = formatCompact(a);
  const bCompact = formatCompact(b);
  if (
    a === b ||
    aCompact !== bCompact ||
    !Number.isFinite(a) ||
    !Number.isFinite(b)
  ) {
    return {aText: aCompact, bText: bCompact};
  }
  const maxAbs = Math.max(Math.abs(a), Math.abs(b));
  if (maxAbs >= 1e4) {
    const [unit, suffix] =
      COMPACT_UNITS.find(([u]) => maxAbs >= u) ?? COMPACT_UNITS[3];
    for (const digits of [1, 2, 3, 4]) {
      const fa =
        (a < 0 ? '−' : '') +
        trimZeros((Math.abs(a) / unit).toFixed(digits)) +
        suffix;
      const fb =
        (b < 0 ? '−' : '') +
        trimZeros((Math.abs(b) / unit).toFixed(digits)) +
        suffix;
      if (fa !== fb) {
        return {aText: fa, bText: fb};
      }
    }
  }
  if (Number.isInteger(a) && Number.isInteger(b)) {
    return {aText: formatCount(a), bText: formatCount(b)};
  }
  for (const sig of [4, 5, 6, 7]) {
    const fa = String(Number(a.toPrecision(sig))).replace('-', '−');
    const fb = String(Number(b.toPrecision(sig))).replace('-', '−');
    if (fa !== fb) {
      return {aText: fa, bText: fb};
    }
  }
  return {aText: aCompact, bText: bCompact};
}

/**
 * Inserts zero-width break opportunities after `_`, `.`, `:`, `/` and `-` so
 * long snake_case schema keys wrap at token boundaries instead of leaving a
 * single orphaned letter on the next line.
 */
export function breakableIdentifier(name: string): string {
  return name.replace(/([_.:/-])(?=[A-Za-z0-9])/g, '$1\u200b');
}

/**
 * Formats an `a → b` pair of identifiers so two values sharing a long prefix
 * and/or suffix (like `twshared28690.03.hil5.facebook.com` and
 * `twshared8522.03.hil3.facebook.com`) keep their differing part visible
 * instead of both collapsing to `twsha…book.com`.
 */
export function formatIdentifierPair(
  a: string,
  b: string,
  maxEach: number,
): {aDisplay: string; bDisplay: string} {
  if (a.length <= maxEach && b.length <= maxEach) {
    return {aDisplay: a, bDisplay: b};
  }
  const suffixLen = commonSuffixLen(a, b);
  const rawSuffix = suffixLen >= 5 ? a.slice(a.length - suffixLen) : '';
  // Snap shared suffix to a separator boundary (e.g. `.facebook.com`),
  // never consuming the entirety of either identifier.
  const sepIdx = rawSuffix.search(/[._:/-]/);
  const candidateSuffixLen =
    sepIdx >= 0 && rawSuffix.length - sepIdx >= 5
      ? rawSuffix.length - sepIdx
      : 0;
  const trimmedSuffixLen =
    candidateSuffixLen < Math.min(a.length, b.length) ? candidateSuffixLen : 0;

  const coreA =
    trimmedSuffixLen > 0 ? a.slice(0, a.length - trimmedSuffixLen) : a;
  const coreB =
    trimmedSuffixLen > 0 ? b.slice(0, b.length - trimmedSuffixLen) : b;

  const prefixLen = commonPrefixLen(coreA, coreB);
  const cutPrefix = prefixLen >= 6 ? snapPrefixToBoundary(coreA, prefixLen) : 0;

  const formatOne = (full: string, core: string) => {
    if (full.length <= maxEach) {
      return full;
    }
    if (core.length === 0) {
      return middleTruncate(full, maxEach);
    }
    if (core.length <= maxEach) {
      return core;
    }
    if (cutPrefix > 0 && core.length - cutPrefix > 0) {
      const diff = core.slice(cutPrefix);
      const shown =
        diff.length <= maxEach - 1 ? diff : middleTruncate(diff, maxEach - 1);
      return `…${shown}`;
    }
    return middleTruncate(core, maxEach);
  };

  return {
    aDisplay: formatOne(a, coreA),
    bDisplay: formatOne(b, coreB),
  };
}
