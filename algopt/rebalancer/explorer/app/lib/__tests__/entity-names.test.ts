import {describe, expect, it} from 'vitest';

import {
  breakableIdentifier,
  disambiguateLabels,
  formatDistinctPair,
  formatIdentifierPair,
  middleTruncate,
} from '@/lib/entity-names';

describe('middleTruncate', () => {
  it('returns short strings unchanged', () => {
    expect(middleTruncate('reservation', 18)).toBe('reservation');
    expect(middleTruncate('1234567890', 10)).toBe('1234567890');
  });

  it('keeps head and distinguishing tail within maxLen', () => {
    const out = middleTruncate('is_server_subtype_100004', 18);
    expect(out.length).toBeLessThanOrEqual(18);
    expect(out).toContain('…');
    expect(out.endsWith('100004')).toBe(true);
  });
});

describe('disambiguateLabels', () => {
  it('keeps short sibling names intact', () => {
    const labels = disambiguateLabels(['server_cpu', 'server_memory'], 22);
    expect(labels.get('server_cpu')).toBe('server_cpu');
    expect(labels.get('server_memory')).toBe('server_memory');
  });

  it('disambiguates siblings sharing a long snake_case prefix', () => {
    const names = [
      'server_multidim_resource_cpu_cores',
      'server_multidim_resource_memory_gb',
      'server_multidim_resource_flash_tb',
      'server_multidim_resource_network_gbps',
    ];
    const labels = disambiguateLabels(names, 20);
    const rendered = names.map(n => labels.get(n)!);
    expect(new Set(rendered).size).toBe(names.length);
    for (const label of rendered) {
      expect(label.length).toBeLessThanOrEqual(20);
      expect(label.split('…').length - 1).toBeLessThanOrEqual(1);
    }
    expect(labels.get('server_multidim_resource_cpu_cores')).toContain('cpu');
    expect(labels.get('server_multidim_resource_memory_gb')).toContain(
      'memory',
    );
  });

  it('disambiguates numeric-suffix sibling columns', () => {
    const names = [
      'is_server_subtype_100004',
      'is_server_subtype_100007',
      'is_server_subtype_100008',
    ];
    const labels = disambiguateLabels(names, 18);
    expect(new Set(names.map(n => labels.get(n))).size).toBe(3);
    expect(labels.get('is_server_subtype_100004')).toContain('100004');
    expect(labels.get('is_server_subtype_100008')).toContain('100008');
  });

  it('disambiguates siblings sharing both a long prefix and a long suffix', () => {
    const names = [
      'server_multidim_resource_cpu_utilization_percentage',
      'server_multidim_resource_mem_utilization_percentage',
      'server_multidim_resource_net_utilization_percentage',
    ];
    const labels = disambiguateLabels(names, 20);
    const rendered = names.map(n => labels.get(n)!);
    expect(new Set(rendered).size).toBe(3);
    for (const label of rendered) {
      expect(label.length).toBeLessThanOrEqual(20);
    }
    expect(
      labels.get('server_multidim_resource_cpu_utilization_percentage'),
    ).toContain('cpu');
    expect(
      labels.get('server_multidim_resource_mem_utilization_percentage'),
    ).toContain('mem');
  });
});

describe('formatDistinctPair', () => {
  it('keeps standard compact formatting when already distinct', () => {
    expect(formatDistinctPair(86900, 89100)).toEqual({
      aText: '86.9K',
      bText: '89.1K',
    });
  });

  it('escalates precision when different values round to the same compact text', () => {
    const {aText, bText} = formatDistinctPair(137120, 137240);
    expect(aText).not.toBe(bText);
    expect(aText).toBe('137.1K');
    expect(bText).toBe('137.2K');
  });

  it('keeps equal values equal', () => {
    expect(formatDistinctPair(137000, 137000)).toEqual({
      aText: '137K',
      bText: '137K',
    });
  });
});

describe('breakableIdentifier', () => {
  it('inserts zero-width spaces after separators only', () => {
    expect(breakableIdentifier('reservation_common_pg_group')).toBe(
      'reservation_\u200bcommon_\u200bpg_\u200bgroup',
    );
  });
});

describe('formatIdentifierPair', () => {
  it('preserves differing parts of hostnames sharing domain suffix and prefix', () => {
    const {aDisplay, bDisplay} = formatIdentifierPair(
      'twshared28690.03.hil5.facebook.com',
      'twshared8522.03.hil3.facebook.com',
      18,
    );
    expect(aDisplay).not.toBe(bDisplay);
    expect(aDisplay).toContain('28690');
    expect(bDisplay).toContain('8522');
  });

  it('keeps short pairs intact', () => {
    expect(
      formatIdentifierPair('FB|HIL3|SRFD_18', 'FB|HIL5|SRFD_12', 18),
    ).toEqual({
      aDisplay: 'FB|HIL3|SRFD_18',
      bDisplay: 'FB|HIL5|SRFD_12',
    });
  });

  it('never returns an empty display when one value equals the shared suffix', () => {
    const {aDisplay, bDisplay} = formatIdentifierPair(
      '/very/long/path/to/shard_x',
      'prefix/very/long/path/to/shard_x',
      18,
    );
    expect(aDisplay.length).toBeGreaterThan(0);
    expect(bDisplay.length).toBeGreaterThan(0);
    expect(aDisplay.length).toBeLessThanOrEqual(18);
    expect(bDisplay.length).toBeLessThanOrEqual(18);
  });
});
