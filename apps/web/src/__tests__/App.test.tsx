import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateArchitectureChange } from '@vca/engine';
import type { ArchitectureSnapshot } from '@vca/engine';
import { App } from '../App';
import { builtinScenarios, defaultScenarioId } from '../scenarios/builtin';
import type { ScenarioBundle } from '../scenarios/builtin';

afterEach(() => {
  cleanup();
});

function scenarioById(id: string): ScenarioBundle {
  const found = builtinScenarios.find((scenario) => scenario.id === id);
  if (!found) throw new Error(`Missing built-in scenario ${id}`);
  return found;
}

describe('Visual Change Assurance workbench', () => {
  it('renders the default drifted scenario with advisory fail badge and core findings', () => {
    const scenario = scenarioById(defaultScenarioId);
    const report = evaluateArchitectureChange(scenario.input);

    render(<App />);

    expect(screen.getByText('Visual Change Assurance')).toBeInTheDocument();
    expect(screen.getByTestId('advisory-verdict')).toHaveTextContent('Fail');
    expect(screen.getByText('Advisory — human sign-off required')).toBeInTheDocument();

    const kinds = new Set(report.findings.map((finding) => finding.kind));
    expect(kinds.has('unmet-planned')).toBe(true);
    expect(kinds.has('unplanned')).toBe(true);
    expect(kinds.has('forbidden-dependency')).toBe(true);

    expect(screen.getAllByText('unmet-planned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('unplanned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('forbidden-dependency').length).toBeGreaterThan(0);

    for (const kind of ['unmet-planned', 'unplanned', 'forbidden-dependency']) {
      for (const finding of report.findings.filter((item) => item.kind === kind)) {
        expect(screen.getAllByText(finding.title).length).toBeGreaterThan(0);
      }
    }
  });

  it('renders the exact canonicalDigest prefix and every finding title from the shared engine', () => {
    const scenario = scenarioById(defaultScenarioId);
    const report = evaluateArchitectureChange(scenario.input);

    render(<App />);

    expect(screen.getByTestId('canonical-digest')).toHaveTextContent(
      report.canonicalDigest.slice(0, 12),
    );
    expect(screen.getByTestId('canonical-digest').textContent).toBe(
      report.canonicalDigest.slice(0, 12),
    );
    for (const finding of report.findings) {
      expect(screen.getAllByText(finding.title).length).toBeGreaterThan(0);
    }
  });

  it('switches view tabs and updates canvas nodes and edges per view', () => {
    render(<App />);
    const canvas = screen.getByTestId('explorer-canvas');
    const plannedEdge = () => canvas.querySelector('[data-edge-id="cli-to-exporter"]');
    const plannedNode = () => canvas.querySelector('[data-node-id="report-exporter"]');

    // Default view is Delta & Conformance.
    expect(plannedEdge()).toHaveAttribute('data-state', 'unmet-planned');
    expect(plannedNode()).toHaveAttribute('data-state', 'unmet-planned');

    fireEvent.click(screen.getByRole('tab', { name: 'Proposed' }));
    expect(plannedEdge()).toHaveAttribute('data-state', 'planned');
    expect(plannedNode()).toHaveAttribute('data-state', 'planned');

    fireEvent.click(screen.getByRole('tab', { name: 'Observed' }));
    expect(plannedEdge()).toBeNull();
    expect(plannedNode()).toBeNull();
    expect(canvas.querySelector('[data-edge-id="web-to-verifier"]')).not.toBeNull();
    expect(canvas.querySelector('[data-node-id="shadow-cache"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Current' }));
    expect(plannedEdge()).toBeNull();
    expect(canvas.querySelector('[data-edge-id="web-to-verifier"]')).toBeNull();
    expect(canvas.querySelector('[data-node-id="web-ui"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Delta & Conformance' }));
    expect(plannedEdge()).toHaveAttribute('data-state', 'unmet-planned');
    expect(canvas.querySelector('[data-edge-id="web-to-verifier"]')).toHaveAttribute(
      'data-state',
      'violation',
    );
    expect(screen.getByTestId('zoom-readout')).toHaveTextContent('%');
  });

  it('clicking a finding selects its element and shows details, evidence, and suggested action', () => {
    const scenario = scenarioById(defaultScenarioId);
    const report = evaluateArchitectureChange(scenario.input);
    const finding = report.findings.find(
      (item) => item.kind === 'invalid-source-evidence' && item.targetKind === 'component',
    );
    expect(finding).toBeDefined();

    render(<App />);

    const findingButton = screen.getByText(finding!.title).closest('button');
    expect(findingButton).not.toBeNull();
    fireEvent.click(findingButton!);

    const canvas = screen.getByTestId('explorer-canvas');
    const cliNode = canvas.querySelector('[data-node-id="cli"]');
    expect(cliNode).not.toBeNull();
    expect(cliNode).toHaveAttribute('data-selected', 'true');
    expect(findingButton!).toHaveAttribute('aria-pressed', 'true');

    const card = screen.getByTestId('active-finding');
    expect(within(card).getByText(finding!.detail)).toBeInTheDocument();
    expect(within(card).getByText(finding!.suggestedAction)).toBeInTheDocument();

    const evidence = screen.getByTestId('evidence-section');
    expect(within(evidence).getByText('Line out of range')).toBeInTheDocument();
    expect(within(evidence).getByText('packages/cli/src/run.ts:999-1010')).toBeInTheDocument();
    expect(within(evidence).getByText(finding!.evidence![0]!.reason!)).toBeInTheDocument();

    // Selecting a verified node shows its code excerpt with line numbers.
    const engineNode = canvas.querySelector('[data-node-id="engine-core"]');
    expect(engineNode).not.toBeNull();
    fireEvent.click(engineNode!);
    expect(screen.getByTestId('inspector-state')).toHaveTextContent('Source-backed');
    const excerpts = screen.getAllByTestId('source-excerpt');
    expect(excerpts.length).toBeGreaterThanOrEqual(2);
    expect(excerpts[0]).toHaveTextContent(
      'export function conformanceCompare(proposedGraph: unknown, observedGraph: unknown): ConformanceCompare {',
    );
    expect(within(excerpts[0]!).getByText('73')).toBeInTheDocument();
    expect(excerpts[1]).toHaveTextContent(
      'export function evaluateArchitectureChange(input: EvaluationInput): EvaluationReport {',
    );
    expect(within(excerpts[1]!).getByText('400')).toBeInTheDocument();
    expect(screen.getAllByText('Verified').length).toBeGreaterThan(0);
  });

  it('switching to the clean scenario shows Pass advisory status', () => {
    const clean = scenarioById('self-audit-clean');
    const report = evaluateArchitectureChange(clean.input);
    expect(report.advisoryStatus).toBe('pass');

    render(<App />);
    fireEvent.change(screen.getByLabelText('Scenario'), {
      target: { value: 'self-audit-clean' },
    });

    expect(screen.getByTestId('advisory-verdict')).toHaveTextContent('Pass');
    expect(screen.getByText('No findings in this filter.')).toBeInTheDocument();
    expect(screen.getByTestId('canonical-digest')).toHaveTextContent(
      report.canonicalDigest.slice(0, 12),
    );
  });

  it('loads custom JSON through the modal and evaluates and renders it', () => {
    const current: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Custom Baseline' },
      components: [
        {
          id: 'alpha',
          type: 'backend',
          tag: 'SVC',
          label: 'Alpha Service',
          pos: [40, 40],
          size: [180, 60],
          sources: [{ path: 'src/alpha.ts', line: 1, end_line: 2 }],
        },
      ],
      connections: [],
    };
    const proposed = current;
    const observed: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Custom Observed' },
      components: [
        ...current.components,
        {
          id: 'beta',
          type: 'backend',
          tag: 'BETA',
          label: 'Custom Beta',
          pos: [300, 40],
          size: [180, 60],
        },
      ],
      connections: [],
    };

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Custom JSON...' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();

    // Malformed JSON surfaces validation feedback.
    fireEvent.change(within(dialog).getByLabelText('current.json'), {
      target: { value: '{ not valid json' },
    });
    fireEvent.change(within(dialog).getByLabelText('proposed.json'), {
      target: { value: JSON.stringify(proposed) },
    });
    fireEvent.change(within(dialog).getByLabelText('observed.json'), {
      target: { value: JSON.stringify(observed) },
    });
    fireEvent.change(within(dialog).getByLabelText('Scenario title (optional)'), {
      target: { value: 'My Custom Scenario' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Evaluate scenario' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      /Malformed JSON in current\.json/,
    );

    // Correct the input and submit.
    fireEvent.change(within(dialog).getByLabelText('current.json'), {
      target: { value: JSON.stringify(current) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Evaluate scenario' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const expected = evaluateArchitectureChange({
      title: 'My Custom Scenario',
      current,
      proposed,
      observed,
    });

    expect(screen.getByLabelText('Scenario')).toHaveValue('custom-1');
    expect(screen.getByRole('option', { name: 'My Custom Scenario' })).toBeInTheDocument();
    expect(screen.getByTestId('canonical-digest')).toHaveTextContent(
      expected.canonicalDigest.slice(0, 12),
    );
    expect(screen.getByTestId('advisory-verdict')).toHaveTextContent('Fail');

    const canvas = screen.getByTestId('explorer-canvas');
    const alpha = canvas.querySelector('[data-node-id="alpha"]');
    expect(alpha).not.toBeNull();
    const beta = canvas.querySelector('[data-node-id="beta"]');
    expect(beta).not.toBeNull();
    expect(beta).toHaveAttribute('data-state', 'unplanned');
    expect(screen.getAllByText(expected.findings[0]!.title).length).toBeGreaterThan(0);

    // Custom snapshots never claim verification against VCA's own repository.
    fireEvent.click(alpha!);
    expect(within(screen.getByTestId('evidence-section')).getByText('Not verified locally')).toBeInTheDocument();
  });

  it('surfaces extracted static import provenance, dependency kind, and verified code excerpt for ts-order-drifted and passes for ts-order-clean', () => {
    const drifted = scenarioById('ts-order-drifted');
    const driftedReport = evaluateArchitectureChange(drifted.input);
    expect(driftedReport.advisoryStatus).toBe('fail');

    render(<App />);

    fireEvent.change(screen.getByLabelText('Scenario'), {
      target: { value: 'ts-order-drifted' },
    });

    expect(screen.getByTestId('advisory-verdict')).toHaveTextContent('Fail');
    const canvas = screen.getByTestId('explorer-canvas');
    const violationEdge = canvas.querySelector('[data-edge-id="api-to-infrastructure"]');
    expect(violationEdge).toHaveAttribute('data-state', 'violation');

    const forbiddenFinding = driftedReport.findings.find(
      (finding) => finding.kind === 'forbidden-dependency',
    );
    expect(forbiddenFinding).toBeDefined();
    const findingButton = screen.getByText(forbiddenFinding!.title).closest('button');
    expect(findingButton).not.toBeNull();
    fireEvent.click(findingButton!);

    expect(screen.getByTestId('edge-provenance')).toHaveTextContent('Extracted static import');
    expect(screen.getByTestId('edge-dependency-kind')).toHaveTextContent('Value import');
    const excerpts = screen.getAllByTestId('source-excerpt');
    expect(excerpts[0]).toHaveTextContent(
      "import { InMemoryOrderRepository } from '../infrastructure/order-repository.js';",
    );

    // Switch to clean extracted TS demo -> passes and shows type-only dependency provenance.
    fireEvent.change(screen.getByLabelText('Scenario'), {
      target: { value: 'ts-order-clean' },
    });
    expect(screen.getByTestId('advisory-verdict')).toHaveTextContent('Pass');

    const reportingEdge = canvas.querySelector('[data-edge-id="reporting-to-domain"]');
    expect(reportingEdge).not.toBeNull();
    fireEvent.click(reportingEdge!);
    expect(screen.getByTestId('edge-provenance')).toHaveTextContent('Extracted static import');
    expect(screen.getByTestId('edge-dependency-kind')).toHaveTextContent('Type-only import');
  });

  it('supports monochrome brand marks, component finder, Prev/Next finding stepper, and nested inner-map drill-down', () => {
    const withInner: ArchitectureSnapshot = {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Nested Drilldown Demo' },
      components: [
        {
          id: 'api',
          type: 'frontend',
          tag: 'API',
          label: 'API Gateway',
          icon: 'node-js',
          pos: [40, 100],
          size: [190, 64],
          sources: [{ path: 'src/api.ts', line: 1, end_line: 10 }],
        },
        {
          id: 'core',
          type: 'backend',
          tag: 'CORE',
          label: 'Order Core',
          icon: 'typescript',
          pos: [320, 100],
          size: [200, 64],
          sources: [{ path: 'src/core.ts', line: 1, end_line: 10 }],
        },
      ],
      connections: [{ id: 'api-to-core', from: 'api', to: 'core', label: 'calls' }],
      innerMaps: {
        core: {
          children: [
            {
              id: 'service',
              label: 'Order Service',
              sublabel: 'Domain orchestrator',
              pos: [120, 100],
              size: [190, 60],
              sources: [{ path: 'src/core/service.ts', line: 1, end_line: 20 }],
            },
          ],
          edges: [],
          external: [{ id: 'ext-api-service', from: 'api', to: 'service', label: 'invokes' }],
        },
      },
    };

    render(<App />);

    // Prev/Next finding stepper cycles findings in default scenario.
    const nextButton = screen.getByRole('button', { name: 'Next finding' });
    fireEvent.click(nextButton);
    expect(screen.getByTestId('active-finding')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous finding' }));
    expect(screen.getByTestId('active-finding')).toBeInTheDocument();

    // Load custom snapshot with icon + innerMaps.
    fireEvent.click(screen.getByRole('button', { name: 'Custom JSON...' }));
    const dialog = screen.getByRole('dialog');
    const serialized = JSON.stringify(withInner);
    fireEvent.change(within(dialog).getByLabelText('current.json'), { target: { value: serialized } });
    fireEvent.change(within(dialog).getByLabelText('proposed.json'), { target: { value: serialized } });
    fireEvent.change(within(dialog).getByLabelText('observed.json'), { target: { value: serialized } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Evaluate scenario' }));

    const canvas = screen.getByTestId('explorer-canvas');
    const coreNode = canvas.querySelector('[data-node-id="core"]');
    expect(coreNode).not.toBeNull();
    expect(coreNode).toHaveAttribute('data-has-children', 'true');
    expect(coreNode?.querySelector('[data-brand="typescript"]')).not.toBeNull();

    // Double-click enters nested inner map with breadcrumb and ghost neighbour.
    fireEvent.doubleClick(coreNode!);
    expect(screen.getByTestId('inner-map-breadcrumb')).toHaveTextContent('Overview/Order Core');
    expect(canvas.querySelector('[data-node-id="core/service"]')).not.toBeNull();
    const ghostNode = canvas.querySelector('[data-ghost-id="api"]');
    expect(ghostNode).not.toBeNull();

    // Clicking ghost returns to overview and selects API Gateway.
    fireEvent.click(ghostNode!);
    expect(screen.queryByTestId('inner-map-breadcrumb')).not.toBeInTheDocument();
    expect(canvas.querySelector('[data-node-id="api"]')).toHaveAttribute('data-selected', 'true');

    // Component finder locates nested child and drills into it.
    fireEvent.change(screen.getByLabelText('Find component'), { target: { value: 'Order Service' } });
    const option = screen.getByRole('option', { name: /Order Service/ });
    fireEvent.click(option);
    expect(screen.getByTestId('inner-map-breadcrumb')).toBeInTheDocument();
    expect(canvas.querySelector('[data-node-id="core/service"]')).toHaveAttribute('data-selected', 'true');

    // Clicking Overview in breadcrumb exits back out.
    fireEvent.click(within(screen.getByTestId('inner-map-breadcrumb')).getByRole('button', { name: 'Overview' }));
    expect(screen.queryByTestId('inner-map-breadcrumb')).not.toBeInTheDocument();
  });
});
