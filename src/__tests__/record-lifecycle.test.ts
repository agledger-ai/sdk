import { describe, it, expect } from 'vitest';
import {
  RECORD_TRANSITIONS,
  TERMINAL_STATUSES,
  canTransitionTo,
  getValidTransitions,
  isTerminalStatus,
} from '../record-lifecycle.js';

describe('RECORD_TRANSITIONS', () => {
  it('contains all expected display statuses', () => {
    const statuses = Object.keys(RECORD_TRANSITIONS);
    expect(statuses).toContain('CREATED');
    expect(statuses).toContain('ACTIVE');
    expect(statuses).toContain('PROCESSING');
    expect(statuses).toContain('FULFILLED');
    expect(statuses).toContain('FAILED');
    expect(statuses).toContain('REJECTED');
    expect(statuses).toContain('REVISION_REQUESTED');
    expect(statuses).toContain('RECORDED');
    expect(statuses).toContain('DISPUTED');
    expect(statuses.length).toBeGreaterThanOrEqual(13);
  });

  it('has no arbitration state to reach from DISPUTED', () => {
    // The tier ladder is gone from the Server: a dispute the engine does not
    // auto-resolve waits for the principal to render an outcome, and the
    // Record settles at FULFILLED or FAILED either way.
    expect(Object.keys(RECORD_TRANSITIONS)).not.toContain('PENDING_ARBITRATION');
    expect(getValidTransitions('DISPUTED')).toEqual(['FAILED', 'FULFILLED', 'REMEDIATED']);
  });

  it('is the graph GET /lifecycle serves', () => {
    // `record.states[s].validTransitions` as a Server with permits serves
    // it: the union over both values of flipRecordStatusOnDispute. A dispute
    // reopens a terminal outcome, a decline ends a Record at REJECTED, and a
    // permit runs PENDING_APPROVAL, APPROVED, then REDEEMED.
    expect(RECORD_TRANSITIONS).toEqual({
      CREATED: ['ACTIVE', 'CANCELLED', 'EXPIRED', 'PROPOSED', 'REJECTED'],
      PROPOSED: ['CANCELLED', 'CREATED', 'EXPIRED', 'REJECTED'],
      ACTIVE: ['CANCELLED', 'EXPIRED', 'PROCESSING', 'REJECTED'],
      PROCESSING: ['ACTIVE', 'CANCELLED', 'EXPIRED', 'FAILED', 'FULFILLED'],
      REVISION_REQUESTED: ['ACTIVE', 'CANCELLED', 'EXPIRED', 'PROCESSING', 'REJECTED'],
      DISPUTED: ['FAILED', 'FULFILLED', 'REMEDIATED'],
      FULFILLED: ['DISPUTED', 'FAILED'],
      FAILED: ['CANCELLED', 'DISPUTED', 'FULFILLED', 'REVISION_REQUESTED'],
      REMEDIATED: ['DISPUTED', 'FAILED'],
      EXPIRED: [],
      CANCELLED: [],
      REJECTED: [],
      RECORDED: [],
      PENDING_APPROVAL: ['APPROVED', 'DENIED', 'EXPIRED', 'REVOKED'],
      APPROVED: ['EXPIRED', 'REDEEMED', 'REVOKED'],
      REDEEMED: [],
      DENIED: [],
      REVOKED: [],
    });
  });
});

describe('TERMINAL_STATUSES', () => {
  it('includes all terminal statuses', () => {
    expect(TERMINAL_STATUSES).toContain('FULFILLED');
    expect(TERMINAL_STATUSES).toContain('REMEDIATED');
    expect(TERMINAL_STATUSES).toContain('EXPIRED');
    expect(TERMINAL_STATUSES).toContain('CANCELLED');
    expect(TERMINAL_STATUSES).toContain('REJECTED');
    expect(TERMINAL_STATUSES).toContain('RECORDED');
  });

  it('does not include non-terminal statuses', () => {
    expect(TERMINAL_STATUSES).not.toContain('CREATED');
    expect(TERMINAL_STATUSES).not.toContain('ACTIVE');
    expect(TERMINAL_STATUSES).not.toContain('PROCESSING');
  });
});

describe('canTransitionTo', () => {
  it('allows CREATED → ACTIVE', () => {
    expect(canTransitionTo('CREATED', 'ACTIVE')).toBe(true);
  });

  it('allows CREATED → PROPOSED', () => {
    expect(canTransitionTo('CREATED', 'PROPOSED')).toBe(true);
  });

  it('allows ACTIVE → PROCESSING', () => {
    expect(canTransitionTo('ACTIVE', 'PROCESSING')).toBe(true);
  });

  it('allows FAILED → DISPUTED, and reaches REMEDIATED only through a dispute', () => {
    expect(canTransitionTo('FAILED', 'DISPUTED')).toBe(true);
    expect(canTransitionTo('FAILED', 'REMEDIATED')).toBe(false);
    expect(canTransitionTo('DISPUTED', 'REMEDIATED')).toBe(true);
  });

  it('allows FAILED → REVISION_REQUESTED (rework loop)', () => {
    expect(canTransitionTo('FAILED', 'REVISION_REQUESTED')).toBe(true);
  });

  it('allows REVISION_REQUESTED → PROCESSING (resubmission)', () => {
    expect(canTransitionTo('REVISION_REQUESTED', 'PROCESSING')).toBe(true);
  });

  it('allows REVISION_REQUESTED → EXPIRED', () => {
    expect(canTransitionTo('REVISION_REQUESTED', 'EXPIRED')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransitionTo('CREATED', 'PROCESSING')).toBe(false);
    expect(canTransitionTo('FULFILLED', 'ACTIVE')).toBe(false);
    expect(canTransitionTo('ACTIVE', 'CREATED')).toBe(false);
  });

  it('returns false for unknown statuses (forward compat)', () => {
    expect(canTransitionTo('FUTURE_STATUS', 'ACTIVE')).toBe(false);
  });
});

describe('getValidTransitions', () => {
  it('returns transitions for CREATED', () => {
    expect(getValidTransitions('CREATED')).toEqual(['ACTIVE', 'CANCELLED', 'EXPIRED', 'PROPOSED', 'REJECTED']);
  });

  it('returns what a dispute can do to a terminal outcome, and nothing for the rest', () => {
    expect(getValidTransitions('FULFILLED')).toEqual(['DISPUTED', 'FAILED']);
    expect(getValidTransitions('REDEEMED')).toEqual([]);
    expect(getValidTransitions('REJECTED')).toEqual([]);
    expect(getValidTransitions('RECORDED')).toEqual([]);
  });

  it('returns empty array for unknown statuses (forward compat)', () => {
    expect(getValidTransitions('UNKNOWN_STATUS')).toEqual([]);
  });

  it('follows a permit from its request to its last use', () => {
    expect(getValidTransitions('PENDING_APPROVAL')).toEqual(['APPROVED', 'DENIED', 'EXPIRED', 'REVOKED']);
    expect(getValidTransitions('APPROVED')).toEqual(['EXPIRED', 'REDEEMED', 'REVOKED']);
    expect(canTransitionTo('PENDING_APPROVAL', 'REDEEMED')).toBe(false);
    for (const end of ['REDEEMED', 'DENIED', 'REVOKED']) expect(isTerminalStatus(end)).toBe(true);
    expect(isTerminalStatus('APPROVED')).toBe(false);
  });
});

describe('isTerminalStatus', () => {
  it('returns true for terminal statuses', () => {
    expect(isTerminalStatus('FULFILLED')).toBe(true);
    expect(isTerminalStatus('REMEDIATED')).toBe(true);
    expect(isTerminalStatus('EXPIRED')).toBe(true);
    expect(isTerminalStatus('CANCELLED')).toBe(true);
    expect(isTerminalStatus('RECORDED')).toBe(true);
  });

  it('returns false for non-terminal statuses', () => {
    expect(isTerminalStatus('CREATED')).toBe(false);
    expect(isTerminalStatus('ACTIVE')).toBe(false);
    expect(isTerminalStatus('PROCESSING')).toBe(false);
  });

  it('returns false for unknown statuses (forward compat)', () => {
    expect(isTerminalStatus('FUTURE_STATUS')).toBe(false);
  });
});
