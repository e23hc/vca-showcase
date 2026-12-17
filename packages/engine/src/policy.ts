// Policy evaluation over an observed architecture snapshot.
// Deterministic, pure, and browser-safe (zero node:* imports).

import type {
  ArchitectureSnapshot,
  ComponentMatcher,
  Finding,
  PolicyRule,
  SnapshotComponent,
  SnapshotConnection,
} from './types.js';

function safeComponents(snapshot: ArchitectureSnapshot): readonly SnapshotComponent[] {
  if (snapshot === null || typeof snapshot !== 'object') return [];
  const components = (snapshot as { components?: unknown }).components;
  if (!Array.isArray(components)) return [];
  return components.filter(
    (component): component is SnapshotComponent =>
      component !== null
      && typeof component === 'object'
      && !Array.isArray(component)
      && typeof (component as { id?: unknown }).id === 'string',
  );
}

function safeConnections(snapshot: ArchitectureSnapshot): readonly SnapshotConnection[] {
  if (snapshot === null || typeof snapshot !== 'object') return [];
  const connections = (snapshot as { connections?: unknown }).connections;
  if (!Array.isArray(connections)) return [];
  return connections.filter(
    (connection): connection is SnapshotConnection =>
      connection !== null
      && typeof connection === 'object'
      && !Array.isArray(connection)
      && typeof (connection as { id?: unknown }).id === 'string'
      && typeof (connection as { from?: unknown }).from === 'string'
      && typeof (connection as { to?: unknown }).to === 'string',
  );
}

function wrappedComponentIds(snapshot: ArchitectureSnapshot): Set<string> {
  const wrapped = new Set<string>();
  if (snapshot === null || typeof snapshot !== 'object') return wrapped;
  const boundaries = (snapshot as { boundaries?: unknown }).boundaries;
  if (!Array.isArray(boundaries)) return wrapped;
  for (const boundary of boundaries) {
    if (boundary === null || typeof boundary !== 'object' || Array.isArray(boundary)) continue;
    const wraps = (boundary as { wraps?: unknown }).wraps;
    if (!Array.isArray(wraps)) continue;
    for (const id of wraps) {
      if (typeof id === 'string') wrapped.add(id);
    }
  }
  return wrapped;
}

function patternMatches(pattern: string, label: string): boolean {
  try {
    return new RegExp(pattern).test(label);
  } catch {
    // Malformed regular expression: fall back to a plain substring check.
    return label.includes(pattern);
  }
}

/**
 * All specified matcher fields must match (AND semantics); an omitted field is
 * unconstrained. An empty matcher matches every component.
 */
export function matchesComponent(component: SnapshotComponent, matcher: ComponentMatcher | undefined): boolean {
  if (!matcher || typeof matcher !== 'object') return true;
  if (matcher.id !== undefined && component.id !== matcher.id) return false;
  if (matcher.ids !== undefined && !matcher.ids.includes(component.id)) return false;
  if (matcher.type !== undefined && component.type !== matcher.type) return false;
  if (matcher.types !== undefined && !matcher.types.includes(component.type)) return false;
  if (matcher.tag !== undefined && component.tag !== matcher.tag) return false;
  if (matcher.tags !== undefined) {
    if (component.tag === undefined || !matcher.tags.includes(component.tag)) return false;
  }
  if (matcher.labelPattern !== undefined) {
    const label = typeof component.label === 'string' ? component.label : '';
    if (!patternMatches(matcher.labelPattern, label)) return false;
  }
  return true;
}

function isExcludedType(component: SnapshotComponent, excludeTypes: readonly string[] | undefined): boolean {
  return Array.isArray(excludeTypes) && excludeTypes.includes(component.type);
}

function isExcludedTag(component: SnapshotComponent, excludeTags: readonly string[] | undefined): boolean {
  if (component.tag === undefined) return false;
  return Array.isArray(excludeTags) && excludeTags.includes(component.tag);
}

export function evaluatePolicy(observed: ArchitectureSnapshot, rules: readonly PolicyRule[]): Finding[] {
  const findings: Finding[] = [];
  if (observed === null || typeof observed !== 'object' || !Array.isArray(rules)) return findings;

  const components = safeComponents(observed);
  const connections = safeConnections(observed);
  const componentsById = new Map(components.map((component) => [component.id, component]));
  const wrapped = wrappedComponentIds(observed);

  for (const rule of rules) {
    if (rule === null || typeof rule !== 'object') continue;
    switch (rule.kind) {
      case 'forbid-connection': {
        const severity = rule.severity ?? 'error';
        for (const connection of connections) {
          const from = componentsById.get(connection.from);
          const to = componentsById.get(connection.to);
          if (!from || !to) continue;
          if (!matchesComponent(from, rule.from) || !matchesComponent(to, rule.to)) continue;
          if (rule.ignoreTypeOnly === true && connection.dependencyKind === 'type-only') continue;
          const depLabel = connection.dependencyKind === 'type-only'
            ? ' (static type-only import)'
            : connection.dependencyKind === 'mixed'
              ? ' (static value + type import)'
              : connection.dependencyKind === 'value'
                ? ' (static value import)'
                : '';
          findings.push({
            id: `policy:${rule.id}:forbidden-dependency:${connection.id}`,
            ruleId: rule.id,
            kind: 'forbidden-dependency',
            severity,
            targetKind: 'connection',
            targetId: connection.id,
            title: `Forbidden dependency: ${connection.from} -> ${connection.to}`,
            detail: `Connection "${connection.id}" from "${connection.from}" to "${connection.to}"${depLabel} violates policy rule "${rule.id}": ${rule.description}`,
            suggestedAction: `Remove connection "${connection.id}" or update policy rule "${rule.id}".`,
          });
        }
        break;
      }
      case 'require-sources': {
        const severity = rule.severity ?? 'warning';
        for (const component of components) {
          if (component.tag === 'planned') continue;
          if (isExcludedType(component, rule.excludeTypes)) continue;
          if (isExcludedTag(component, rule.excludeTags)) continue;
          const sources = component.sources;
          if (Array.isArray(sources) && sources.length > 0) continue;
          findings.push({
            id: `policy:${rule.id}:missing-source-evidence:${component.id}`,
            ruleId: rule.id,
            kind: 'missing-source-evidence',
            severity,
            targetKind: 'component',
            targetId: component.id,
            title: `Missing source evidence for ${component.label}`,
            detail: `Component "${component.id}" has no source citations (policy rule "${rule.id}": ${rule.description}).`,
            suggestedAction: `Add at least one source citation to component "${component.id}" or exclude it from rule "${rule.id}".`,
          });
        }
        break;
      }
      case 'max-outgoing-connections': {
        const severity = rule.severity ?? 'warning';
        const target = rule.target;
        for (const component of components) {
          if (!matchesComponent(component, target)) continue;
          const count = connections.filter((connection) => connection.from === component.id).length;
          if (count <= rule.max) continue;
          findings.push({
            id: `policy:${rule.id}:policy-violation:${component.id}`,
            ruleId: rule.id,
            kind: 'policy-violation',
            severity,
            targetKind: 'component',
            targetId: component.id,
            title: `Too many outgoing connections for ${component.label}`,
            detail: `Component "${component.id}" has ${count} outgoing connections; rule "${rule.id}" allows at most ${rule.max}.`,
            suggestedAction: `Reduce outgoing connections from "${component.id}" to at most ${rule.max} or adjust policy rule "${rule.id}".`,
          });
        }
        break;
      }
      case 'require-boundary': {
        const severity = rule.severity ?? 'warning';
        for (const component of components) {
          if (!matchesComponent(component, rule.target)) continue;
          if (wrapped.has(component.id)) continue;
          findings.push({
            id: `policy:${rule.id}:policy-violation:${component.id}`,
            ruleId: rule.id,
            kind: 'policy-violation',
            severity,
            targetKind: 'component',
            targetId: component.id,
            title: `Component ${component.label} is not wrapped by any boundary`,
            detail: `Component "${component.id}" is not wrapped by any boundary (policy rule "${rule.id}": ${rule.description}).`,
            suggestedAction: `Wrap component "${component.id}" in an appropriate architecture boundary or adjust policy rule "${rule.id}".`,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  return findings;
}
