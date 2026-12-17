// Visual Change Assurance workbench shell.
// All evaluation and graph projection comes from the shared @vca/engine package.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyPerspective,
  buildExplorerGraphs,
  buildInnerMap,
  evaluateArchitectureChange,
  findElements,
  neighbourhood,
} from '@vca/engine';
import type {
  ArchitectureSnapshot,
  EvaluationInput,
  Finding,
  FinderMatch,
  Graph,
  Route,
  SnapshotInnerMap,
  SnapshotPerspective,
  SourceVerificationResult,
  ViewId,
} from '@vca/engine';
import { builtinScenarios, defaultScenarioId } from './scenarios/builtin';
import type { ScenarioBundle } from './scenarios/builtin';
import { ExplorerCanvas } from './components/ExplorerCanvas';
import type { Selection } from './components/ExplorerCanvas';
import { SummaryBar } from './components/SummaryBar';
import { FindingsPanel, StateLegend } from './components/FindingsPanel';
import { EvidenceInspector } from './components/EvidenceInspector';
import { CustomLoaderModal } from './components/CustomLoaderModal';

interface VerificationEntry {
  readonly scenarioId: string;
  readonly result: SourceVerificationResult;
}

function devServerEnabled(): boolean {
  const meta = import.meta as unknown as { env?: { DEV?: boolean; MODE?: string } };
  return Boolean(meta.env?.DEV) && meta.env?.MODE !== 'test';
}

export function App() {
  const [customScenarios, setCustomScenarios] = useState<readonly ScenarioBundle[]>([]);
  const [scenarioId, setScenarioId] = useState<string>(defaultScenarioId);
  const [view, setView] = useState<ViewId>('delta');
  const [perspectiveId, setPerspectiveId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [drillParentId, setDrillParentId] = useState<string | null>(null);
  const [finderQuery, setFinderQuery] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [verification, setVerification] = useState<VerificationEntry | null>(null);
  const customCounter = useRef(0);

  const scenarios = useMemo<readonly ScenarioBundle[]>(
    () => [...builtinScenarios, ...customScenarios],
    [customScenarios],
  );

  const activeScenario = useMemo<ScenarioBundle>(() => {
    const found = scenarios.find((scenario) => scenario.id === scenarioId);
    return found ?? builtinScenarios[0]!;
  }, [scenarioId, scenarios]);

  const effectiveInput = useMemo<EvaluationInput>(() => {
    if (verification && verification.scenarioId === activeScenario.id) {
      return { ...activeScenario.input, sourceVerification: verification.result };
    }
    return activeScenario.input;
  }, [activeScenario, verification]);

  const report = useMemo(() => evaluateArchitectureChange(effectiveInput), [effectiveInput]);
  const graphs = useMemo(
    () => buildExplorerGraphs(effectiveInput, report),
    [effectiveInput, report],
  );

  const perspectives = useMemo<readonly SnapshotPerspective[]>(() => {
    const candidates = [
      effectiveInput.observed?.perspectives,
      effectiveInput.proposed?.perspectives,
      effectiveInput.current?.perspectives,
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate) && candidate.length > 0) return candidate;
    }
    return [];
  }, [effectiveInput]);

  const activePerspective = useMemo(
    () => perspectives.find((perspective) => perspective.id === perspectiveId),
    [perspectiveId, perspectives],
  );

  const graph = useMemo(
    () => applyPerspective(graphs[view], activePerspective),
    [activePerspective, graphs, view],
  );

  const activeInnerMaps = useMemo<Readonly<Record<string, SnapshotInnerMap>> | undefined>(() => {
    const mergeInner = (base: ArchitectureSnapshot | undefined, overlay: ArchitectureSnapshot | undefined) => {
      const merged = {
        ...(base?.innerMaps ?? {}),
        ...(overlay?.innerMaps ?? {}),
      };
      return Object.keys(merged).length > 0 ? merged : undefined;
    };
    if (view === 'current') return effectiveInput.current.innerMaps;
    if (view === 'proposed') return effectiveInput.proposed.innerMaps;
    if (view === 'observed') return effectiveInput.observed.innerMaps;
    return mergeInner(effectiveInput.proposed, effectiveInput.observed) ?? effectiveInput.current.innerMaps;
  }, [effectiveInput, view]);

  const activeInnerMap = useMemo(
    () => (drillParentId ? buildInnerMap(graph, activeInnerMaps, drillParentId) : null),
    [activeInnerMaps, drillParentId, graph],
  );

  const displayGraph = useMemo<Graph>(() => {
    if (!activeInnerMap) return graph;
    return {
      nodes: [...activeInnerMap.nodes, ...activeInnerMap.ghosts.map((ghost) => ghost.node)],
      edges: activeInnerMap.edges,
      boundaries: activeInnerMap.boundaries,
    };
  }, [activeInnerMap, graph]);

  const finderMatches = useMemo(
    () => findElements(graph, finderQuery, activeInnerMaps),
    [activeInnerMaps, finderQuery, graph],
  );

  const bright = useMemo<ReadonlySet<string> | null>(() => {
    if (!focusId) return null;
    if (!displayGraph.nodes.some((node) => node.id === focusId)) return null;
    return new Set(neighbourhood(displayGraph, focusId, 1).keys());
  }, [displayGraph, focusId]);

  const hotNodes = useMemo<ReadonlySet<string> | null>(
    () => (route ? new Set(route.nodes) : null),
    [route],
  );
  const hotEdges = useMemo<ReadonlySet<string> | null>(
    () => (route ? new Set(route.edges) : null),
    [route],
  );

  // Optional live source verification against the local dev server repository.
  // Tests and static builds ignore missing endpoints silently.
  useEffect(() => {
    if (!devServerEnabled() || typeof fetch !== 'function') return;
    const scenario = activeScenario;
    const snapshotPath = scenario.repoSnapshotPath;
    const hasVerification = scenario.input.sourceVerification !== undefined;
    if (!snapshotPath && hasVerification) return;

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const run = async () => {
      try {
        let response: Response;
        if (snapshotPath) {
          const init: RequestInit = controller ? { signal: controller.signal } : {};
          response = await fetch(
            `/api/verify-scenario?path=${encodeURIComponent(snapshotPath)}`,
            init,
          );
        } else {
          const init: RequestInit = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snapshot: scenario.input.observed }),
            ...(controller ? { signal: controller.signal } : {}),
          };
          response = await fetch('/api/verify-scenario', init);
        }
        if (!response.ok) return;
        const result = (await response.json()) as SourceVerificationResult;
        if (!cancelled && result && Array.isArray(result.checks)) {
          setVerification({ scenarioId: scenario.id, result });
        }
      } catch {
        // Static build, tests, or dev server unavailable: keep the scenario's inline evidence.
      }
    };
    void run();
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [activeScenario]);

  const resetTransientState = useCallback(() => {
    setSelection(null);
    setActiveFindingId(null);
    setFocusId(null);
    setRoute(null);
    setPerspectiveId(null);
    setDrillParentId(null);
    setFinderQuery('');
  }, []);

  const handleScenarioChange = useCallback(
    (id: string) => {
      setScenarioId(id);
      setView('delta');
      resetTransientState();
    },
    [resetTransientState],
  );

  const handleViewChange = useCallback((next: ViewId) => {
    setView(next);
    setSelection(null);
    setActiveFindingId(null);
    setRoute(null);
    setDrillParentId(null);
  }, []);

  const handleEnterComponent = useCallback((id: string) => {
    setDrillParentId(id);
    setSelection(null);
    setActiveFindingId(null);
    setFocusId(null);
    setRoute(null);
  }, []);

  const handleExitInnerMap = useCallback(() => {
    setDrillParentId(null);
    setSelection(null);
    setFocusId(null);
    setRoute(null);
  }, []);

  const handleSelectGhost = useCallback((targetId: string) => {
    setDrillParentId(null);
    setActiveFindingId(null);
    setFocusId(null);
    setRoute(null);
    setSelection({ kind: 'node', id: targetId });
  }, []);

  const handleSelect = useCallback((next: Selection | null) => {
    setSelection(next);
    setActiveFindingId(null);
    setRoute(null);
  }, []);

  const handleFocus = useCallback((id: string | null) => {
    setFocusId(id);
  }, []);

  const handleRouteChange = useCallback((next: Route | null) => {
    setRoute(next);
  }, []);

  const focusTargetId = useMemo<string | null>(() => {
    if (!selection) return null;
    if (selection.kind === 'node') {
      return displayGraph.nodes.some((node) => node.id === selection.id) ? selection.id : null;
    }
    if (selection.kind === 'edge') {
      const edge = displayGraph.edges.find((candidate) => candidate.id === selection.id);
      return edge ? edge.from : null;
    }
    return null;
  }, [displayGraph, selection]);

  const handleFocusSelected = useCallback(() => {
    if (focusTargetId) setFocusId(focusTargetId);
  }, [focusTargetId]);

  const handleClearFocus = useCallback(() => {
    setFocusId(null);
  }, []);

  const handleResetFit = useCallback(() => {
    setFocusId(null);
    setRoute(null);
    setFitSignal((value) => value + 1);
  }, []);

  const handleSelectFinding = useCallback(
    (finding: Finding) => {
      setActiveFindingId(finding.id);
      setDrillParentId(null);
      setRoute(null);
      setView('delta');
      if (finding.targetKind === 'component') {
        setSelection({ kind: 'node', id: finding.targetId });
      } else if (finding.targetKind === 'connection') {
        setSelection({ kind: 'edge', id: finding.targetId });
      } else if (finding.targetKind === 'file') {
        const fileNode = graphs.delta.nodes.find(
          (node) => node.id === finding.targetId || node.label === finding.targetId,
        );
        setSelection(
          fileNode ? { kind: 'node', id: fileNode.id } : { kind: 'finding', id: finding.id },
        );
      } else {
        setSelection({ kind: 'finding', id: finding.id });
      }
    },
    [graphs.delta],
  );

  const stepFinding = useCallback(
    (direction: -1 | 1) => {
      const list = report.findings;
      if (list.length === 0) return;
      const currentIndex = activeFindingId
        ? list.findIndex((finding) => finding.id === activeFindingId)
        : -1;
      const nextIndex =
        currentIndex < 0
          ? direction > 0
            ? 0
            : list.length - 1
          : (currentIndex + direction + list.length) % list.length;
      const target = list[nextIndex];
      if (target) handleSelectFinding(target);
    },
    [activeFindingId, handleSelectFinding, report.findings],
  );

  const handleSelectFinderMatch = useCallback((match: FinderMatch) => {
    setFinderQuery('');
    setActiveFindingId(null);
    setFocusId(null);
    setRoute(null);
    if (match.parentId) {
      setDrillParentId(match.parentId);
    } else {
      setDrillParentId(null);
    }
    setSelection({ kind: 'node', id: match.id });
  }, []);

  const handleCustomSubmit = useCallback(
    (input: EvaluationInput, label: string) => {
      customCounter.current += 1;
      const id = `custom-${customCounter.current}`;
      const scenario: ScenarioBundle = {
        id,
        label,
        description: 'Custom architecture snapshots loaded from JSON in the browser.',
        input,
      };
      setCustomScenarios((previous) => [...previous, scenario]);
      setScenarioId(id);
      setView('delta');
      setVerification(null);
      resetTransientState();
      setCustomOpen(false);
    },
    [resetTransientState],
  );

  return (
    <div className="flex h-screen min-h-0 flex-col bg-app text-ink">
      <SummaryBar
        scenarios={scenarios}
        scenarioId={activeScenario.id}
        onScenarioChange={handleScenarioChange}
        view={view}
        onViewChange={handleViewChange}
        perspectives={perspectives}
        perspectiveId={perspectiveId}
        onPerspectiveChange={setPerspectiveId}
        report={report}
        focusActive={focusId !== null && bright !== null}
        canFocus={focusTargetId !== null}
        onFocusSelected={handleFocusSelected}
        onClearFocus={handleClearFocus}
        onResetFit={handleResetFit}
        onOpenCustom={() => setCustomOpen(true)}
        finderQuery={finderQuery}
        finderMatches={finderMatches}
        onFinderQueryChange={setFinderQuery}
        onSelectFinderMatch={handleSelectFinderMatch}
        onPrevFinding={() => stepFinding(-1)}
        onNextFinding={() => stepFinding(1)}
      />

      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <section
          aria-label="Findings and legend"
          className="flex shrink-0 flex-col border-b border-line bg-surface lg:w-[318px] lg:border-b-0 lg:border-r xl:w-[340px]"
        >
          <FindingsPanel
            report={report}
            activeFindingId={activeFindingId}
            onSelectFinding={handleSelectFinding}
          />
          <StateLegend />
        </section>

        <section
          aria-label="Architecture canvas"
          className="relative min-h-[380px] flex-1 lg:min-h-0"
        >
          <ExplorerCanvas
            graph={graph}
            view={view}
            innerMap={activeInnerMap}
            onEnterComponent={handleEnterComponent}
            onExitInnerMap={handleExitInnerMap}
            onSelectGhost={handleSelectGhost}
            selected={selection}
            onSelect={handleSelect}
            onFocus={handleFocus}
            focusId={focusId}
            bright={bright}
            hotNodes={hotNodes}
            hotEdges={hotEdges}
            fitSignal={fitSignal}
            heading={activeScenario.label}
          />
        </section>

        <section
          aria-label="Evidence inspector"
          className="shrink-0 border-t border-line bg-surface lg:h-full lg:w-[360px] lg:overflow-hidden lg:border-l lg:border-t-0 xl:w-[400px]"
        >
          <EvidenceInspector
            selection={selection}
            activeFindingId={activeFindingId}
            graph={displayGraph}
            report={report}
            view={view}
            onRouteChange={handleRouteChange}
            onEnterComponent={handleEnterComponent}
          />
        </section>
      </main>

      <CustomLoaderModal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        onSubmit={handleCustomSubmit}
      />
    </div>
  );
}

export default App;
