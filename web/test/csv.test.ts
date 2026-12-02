import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../src/csv';

describe('csvCell', () => {
  it('leaves plain text alone', () => {
    expect(csvCell('Investor approved')).toBe('Investor approved');
    expect(csvCell('0xF6f5247E6C6Ac3865765D2CBf166a6DCF3C2326C')).toBe('0xF6f5247E6C6Ac3865765D2CBf166a6DCF3C2326C');
    expect(csvCell('')).toBe('');
  });

  it('quotes a cell that holds a comma, a quote or a line break', () => {
    expect(csvCell('1,000,000.00 tUSD')).toBe('"1,000,000.00 tUSD"');
    expect(csvCell('say "hello"')).toBe('"say ""hello"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('two\r\nlines')).toBe('"two\r\nlines"');
  });

  it('stops a spreadsheet from running a cell as a formula', () => {
    expect(csvCell('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('=1,2')).toBe('"\'=1,2"');
  });
});

describe('toCsv', () => {
  it('writes a header row and one line per row, ending each with CRLF', () => {
    const csv = toCsv(['Time', 'Details'], [
      ['2026-12-02 15:04', '1,000,000.00 tUSD'],
      ['2026-12-02 15:05', 'plain'],
    ]);
    expect(csv).toBe('Time,Details\r\n2026-12-02 15:04,"1,000,000.00 tUSD"\r\n2026-12-02 15:05,plain\r\n');
  });

  it('writes only the header when there are no rows', () => {
    expect(toCsv(['A', 'B'], [])).toBe('A,B\r\n');
  });
});
