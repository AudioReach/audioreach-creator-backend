/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityRef} from '../../domain/identity/entity-identity.js';
import type {IssueFactCode} from '../../domain/issues/issue-context-map.js';
import type {IssueFact} from '../../domain/issues/issue-fact.js';
import type {QueryServices} from '../ports/persistence/query-services/query-services.js';
import type {UnitOfWork} from '../ports/persistence/unit-of-work.js';
import {
  EntityNamer,
  queryServiceReads,
  unitOfWorkReads,
  type IdentityReads,
  type RenderedEntityRef,
} from '../identity/entity-namer.js';
import {IdentityFormatter} from '../identity/identity-formatter.js';
import type {Issue} from './issue.js';
import {
  FIX_OPTION_TEMPLATES,
  MESSAGE_TEMPLATES,
  type FixOptionCode,
} from './issue-templates.js';

export type {IdentityRead, IdentityReads} from '../identity/entity-namer.js';

const formatter = new IdentityFormatter();

/**
 * Turns issue facts into issues people can read.
 *
 * It names every referenced entity through `EntityNamer`, then writes each
 * message and fix-option description from its template. A command renders
 * inside its unit of work, before commit or rollback.
 */
export class IssueRenderer {
  private readonly namer: EntityNamer;

  constructor(reads: IdentityReads, fileSystemId: number) {
    this.namer = new EntityNamer(reads, fileSystemId);
  }

  /** A renderer that reads through the repositories of `uow`. */
  static forUnitOfWork(uow: UnitOfWork): IssueRenderer {
    return new IssueRenderer(
      unitOfWorkReads(uow),
      uow.getWriteContext().session.fileSystemId,
    );
  }

  /** A renderer that reads through the query services, for query handlers. */
  static forQueryServices(
    qs: QueryServices,
    fileSystemId: number,
  ): IssueRenderer {
    return new IssueRenderer(queryServiceReads(qs), fileSystemId);
  }

  /**
   * Renders `facts` without reading: each reference is named by its own
   * identity, or by the systemId fallback. For producers that already have
   * every identity they can know, such as the failures of a batch read.
   */
  static renderWithoutReads<C extends IssueFactCode>(
    facts: readonly IssueFact<C>[],
  ): Issue<C>[] {
    return facts.map(fact => renderFact(fact, renderOwnIdentity));
  }

  async render<C extends IssueFactCode>(
    facts: readonly IssueFact<C>[],
  ): Promise<Issue<C>[]> {
    if (facts.length === 0) return [];

    // 1. Collect every reference of the facts.
    const refs = collectRefs(facts);
    // 2. Name them; references without identity are read, one batch per type.
    const rendered = await this.namer.resolve(refs);
    // 3. Look each reference up by object: `mapRefs` passes the originals.
    const byRef = new Map(refs.map((ref, i) => [ref, rendered[i]]));
    const renderRef = (ref: EntityRef): RenderedEntityRef => byRef.get(ref)!;
    // 4. Write each issue's message and fix-option descriptions.
    return facts.map(fact => renderFact(fact, renderRef));
  }
}

/** `ref` named by its own identity, or the systemId fallback. */
function renderOwnIdentity(ref: EntityRef): RenderedEntityRef {
  return {
    entityType: ref.entityType,
    systemId: ref.systemId,
    displayName: formatter.format(ref),
  };
}

/** Every reference in `facts`, in the order they appear. */
function collectRefs<C extends IssueFactCode>(
  facts: readonly IssueFact<C>[],
): EntityRef[] {
  const refs: EntityRef[] = [];
  for (const fact of facts) {
    // `mapRefs` visits every reference. Here it is used only to visit them:
    // the callback returns each reference unchanged, and the copy that
    // `mapRefs` builds is discarded.
    // A generic `IssueFact<C>` does not widen to the `IssueFact` union.
    mapRefs(fact as IssueFact, ref => {
      refs.push(ref);
      return ref;
    });
  }
  return refs;
}

/**
 * The rendered issue of `fact`. The template maps are typed per code; the
 * mapped draft is cast to the code's draft type, which it matches by
 * construction (`mapRefs` changes only entity references).
 */
function renderFact<C extends IssueFactCode>(
  fact: IssueFact<C>,
  renderRef: (ref: EntityRef) => RenderedEntityRef,
): Issue<C> {
  // A generic `IssueFact<C>` does not widen to the `IssueFact` union.
  // Render every reference, then split the fix options from the rest: a
  // message template reads the issue without its fix options.
  const {fixOptions, ...draft} = mapRefs(fact as IssueFact, renderRef);

  // Each code has its own template, typed for that code's draft. TypeScript
  // cannot prove that the template picked by a runtime `fact.code` accepts
  // this `draft`, so the cast states it.
  const message = (
    MESSAGE_TEMPLATES[fact.code] as (issue: typeof draft) => string
  )(draft);

  // A fix option's template is picked by the code, then by the option's kind.
  // Only codes with fix-option kinds have templates. The types let any other
  // code have only an empty list, so its missing templates are never read.
  const renderedFixOptions = fixOptions?.map(option => {
    const templates = FIX_OPTION_TEMPLATES[
      fact.code as FixOptionCode
    ] as Readonly<Record<string, (option: unknown) => string>>;
    return {...option, description: templates[option.kind](option)};
  });

  // `...(x && {key: x})` adds `key` only when `x` is present, so an issue
  // without fix options has no `fixOptions` property. The double cast is
  // needed because TypeScript cannot match this object to the per-code
  // `Issue<C>` union.
  return {
    ...draft,
    message,
    ...(renderedFixOptions && {fixOptions: renderedFixOptions}),
  } as unknown as Issue<C>;
}

/**
 * `fact` with every entity reference passed through `mapRef`, and
 * `relatedEntities` and `params` always present.
 */
function mapRefs<R>(fact: IssueFact, mapRef: (ref: EntityRef) => R) {
  // Take out the fields that hold references; `rest` keeps the others
  // (code, severity, ...), which are copied unchanged.
  const {impactedEntity, impactedUsecases, fixOptions, ...rest} = fact;
  return {
    ...rest,
    // These two override the values copied from `rest`.
    relatedEntities: mapRelated(fact.relatedEntities, mapRef),
    params: fact.params ?? {},
    // `...(x && {key: ...})` adds `key` only when `x` is present; when `x` is
    // undefined, spreading it adds nothing.
    ...(impactedEntity && {impactedEntity: mapRef(impactedEntity)}),
    ...(impactedUsecases && {
      impactedUsecases: impactedUsecases.map(ref => mapRef(ref)),
    }),
    ...(fixOptions && {
      // A fix option has its own related entities. Its other fields, such
      // as `commandPayload`, are copied unchanged.
      fixOptions: fixOptions.map(option => ({
        ...option,
        // Type-only: lets a kind of any code be used as a template key.
        kind: option.kind as string,
        relatedEntities: mapRelated(option.relatedEntities, mapRef),
        params: option.params ?? {},
      })),
    }),
  };
}

/** Maps each role: one entity, a list of entities, or a list of groups. */
function mapRelated<R>(
  related: object | undefined,
  mapRef: (ref: EntityRef) => R,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(related ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([role, value]) => [role, mapValue(value, mapRef)]),
  );
}

/**
 * Maps one role value. It calls itself for each array item, and
 * `mapRelated` calls it again for each role of a group, so references at
 * any depth are reached.
 */
function mapValue<R>(value: unknown, mapRef: (ref: EntityRef) => R): unknown {
  if (isEntityRef(value)) return mapRef(value);
  if (Array.isArray(value)) return value.map(item => mapValue(item, mapRef));
  return mapRelated(value as object, mapRef);
}

/** A group has no `entityType`, so this tells a reference from a group. */
function isEntityRef(value: unknown): value is EntityRef {
  return typeof value === 'object' && value !== null && 'entityType' in value;
}
