import { OPEN_STATUSES, VALID_TRANSITIONS, roundMoney } from './orders.service';

describe('order status rules', () => {
  it('never reopens a finished order', () => {
    expect(VALID_TRANSITIONS.COMPLETED).toEqual([]);
    expect(VALID_TRANSITIONS.CANCELLED).toEqual([]);
  });

  it('cannot skip the kitchen', () => {
    expect(VALID_TRANSITIONS.PENDING).not.toContain('READY');
    expect(VALID_TRANSITIONS.CONFIRMED).not.toContain('COMPLETED');
  });

  it('every open order can still be cancelled', () => {
    for (const s of OPEN_STATUSES) expect(VALID_TRANSITIONS[s]).toContain('CANCELLED');
  });

  it('rounds money to cents', () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(24000 * 3)).toBe(72000);
  });
});
