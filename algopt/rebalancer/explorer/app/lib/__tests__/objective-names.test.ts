import {describe, expect, it} from 'vitest';

import {middleEllipsis, objectiveName} from '@/lib/objective-names';

describe('objectiveName', () => {
  it('titles a constraint by its family and names what it is on', () => {
    expect(
      objectiveName(
        'CONSTRAINT:DISABLED_SERVERS:AvoidDisabledServers:Reservation :: No disabled servers on disabled_server_count :: priority group<default>',
      ),
    ).toEqual({title: 'Disabled servers', subject: 'disabled_server_count'});
  });

  it('keeps the detail after the family as the subject', () => {
    expect(
      objectiveName('OBJECTIVE:RESERVATION_CAPACITY_UB relative_unit_4895'),
    ).toEqual({
      title: 'Reservation capacity ub',
      subject: 'relative_unit_4895',
    });
  });

  it('sentence-cases a plain name', () => {
    expect(objectiveName('minimize_servers')).toEqual({
      title: 'Minimize servers',
      subject: null,
    });
  });
});

describe('middleEllipsis', () => {
  it('keeps both ends of a long string', () => {
    expect(middleEllipsis('abcdefghij', 7)).toBe('abc…hij');
    expect(middleEllipsis('short', 7)).toBe('short');
  });
});
