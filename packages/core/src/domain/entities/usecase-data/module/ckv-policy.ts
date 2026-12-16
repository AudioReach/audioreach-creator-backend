/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/** Minimal CKV shape: systemId + the parameter ids it carries. */
export interface CkvParameterSet {
  readonly systemId: number;
  readonly parameterSystemIds: readonly number[];
}

/** A CKV whose parameter set differs from its module's CKV policy. */
export interface CkvPolicyMismatch {
  readonly ckvSystemId: number;
  /** Policy parameters this CKV lacks, ascending. */
  readonly missing: number[];
  /** Parameters this CKV carries that are not in the policy, ascending. */
  readonly extra: number[];
}

export interface CkvPolicyDerivation {
  /** Union of all CKV parameters, ascending (REQ-POL-UP-01). */
  readonly policy: number[];
  /**
   * One entry per CKV missing at least one policy parameter. `extra` is
   * always empty here, because the policy is the union.
   */
  readonly mismatches: CkvPolicyMismatch[];
}

/**
 * Derives a module's CKV policy as the union of its CKVs' parameters and
 * reports every CKV that does not carry the full policy (REQ-POL-VAL-01).
 * A module with no CKVs yields an empty policy (REQ-POL-UP-03).
 */
export function deriveCkvPolicy(
  ckvs: readonly CkvParameterSet[],
): CkvPolicyDerivation {
  const union = new Set<number>();
  for (const ckv of ckvs) {
    for (const id of ckv.parameterSystemIds) union.add(id);
  }
  const policy = [...union].sort((a, b) => a - b);
  return {policy, mismatches: findCkvPolicyMismatches(ckvs, policy)};
}

/**
 * CKVs whose parameter set is not exactly `policy` (REQ-POL-VAL-02).
 * Both lists of each mismatch are ascending.
 */
export function findCkvPolicyMismatches(
  ckvs: readonly CkvParameterSet[],
  policy: readonly number[],
): CkvPolicyMismatch[] {
  const policySet = new Set(policy);
  const mismatches: CkvPolicyMismatch[] = [];
  for (const ckv of ckvs) {
    const have = new Set(ckv.parameterSystemIds);
    const missing = [...policySet]
      .filter(id => !have.has(id))
      .sort((a, b) => a - b);
    const extra = [...have]
      .filter(id => !policySet.has(id))
      .sort((a, b) => a - b);
    if (missing.length > 0 || extra.length > 0) {
      mismatches.push({ckvSystemId: ckv.systemId, missing, extra});
    }
  }
  return mismatches;
}
