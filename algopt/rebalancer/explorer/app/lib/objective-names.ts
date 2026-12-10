/**
 * Short titles for objective and constraint names, which come in many
 * service-specific shapes: "CONSTRAINT:DISABLED_SERVERS:Avoid… :: …",
 * "OBJECTIVE:RESERVATION_CAPACITY_UB relative_unit_4895…", "minimize_servers".
 */

const PREFIX =
  /^(OBJECTIVE|SOFT_CONSTRAINT|CONSTRAINT|Goal|Constraint|UnfixableGoal|UnfixableConstraint|BaseShapeMatching)\s*:\s*/;
// An upper-case family glued to a lower-case detail: "CPU_UTILhost_123".
const GLUED = /^([A-Z][A-Z0-9_]*[A-Z0-9])_?([a-z][A-Za-z0-9_.]*)$/;
// An upper-case family before a colon, a space or the end.
const FAMILY = /^([A-Z][A-Z0-9_]{2,}[A-Z0-9])(?=\s*:|\s*$|\s)/;
const MAX_SUBJECT = 120;

/** some_NAME_here → "Some name here". */
function sentenceCase(s: string): string {
  const words = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface ObjectiveName {
  // The family, in sentence case: "Disabled servers".
  title: string;
  // What it applies to, when the name says: "relative_unit_4895…".
  subject: string | null;
}

export function objectiveName(name: string): ObjectiveName {
  let rest = name.trim();
  const prefix = rest.match(PREFIX);
  if (prefix != null) {
    rest = rest.slice(prefix[0].length);
  }
  let family: string | null = null;
  let detail = '';
  const glued = rest.match(GLUED);
  const fm = rest.match(FAMILY);
  if (glued != null && glued[1] !== 'LOAD_TEST') {
    family = sentenceCase(glued[1]);
    detail = glued[2];
  } else if (fm != null && !fm[1].startsWith('LOAD_TEST')) {
    family = sentenceCase(fm[1]);
    detail = rest
      .slice(fm[0].length)
      .replace(/^\s*:+\s*/, '')
      .trim();
  } else {
    family = sentenceCase(rest.replace(/^LOAD_TEST/, '').replace(/_\d+$/, ''));
  }
  detail = detail
    .replace(/priority group<default>/, ' ')
    .replace(/::/g, '·')
    .replace(/\s*·\s*$/, '')
    .replace(/^\s*·\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const on = detail.match(/\b(?:on|of) ([A-Za-z0-9_]{6,})(?=\s|$)/);
  let subject: string | null =
    on != null ? on[1] : detail !== '' ? detail : null;
  if (subject != null && sentenceCase(subject) === family) {
    subject = null;
  }
  if (subject != null && subject.length > MAX_SUBJECT) {
    subject = `${subject.slice(0, MAX_SUBJECT - 2)}…`;
  }
  return {title: family, subject};
}

/** "abcdefghij", 7 → "abc…hij". */
export function middleEllipsis(s: string, max: number): string {
  if (s.length <= max) {
    return s;
  }
  const head = Math.floor((max - 1) / 2);
  return `${s.slice(0, head)}…${s.slice(s.length - (max - 1 - head))}`;
}
