import { describe, it, expect } from 'vitest';
import { formatRelative, formatUtc } from '../api';

describe('date formatting helpers', () => {
  it('handles missing dates gracefully', () => {
    expect(formatUtc(null)).toBe('—');
    expect(formatUtc(undefined)).toBe('—');
    expect(formatRelative(null)).toBe('Never');
  });

  it('formats recent ISO timestamps', () => {
    const justNow = new Date().toISOString();
    expect(formatRelative(justNow)).toBe('Just now');
  });
});
