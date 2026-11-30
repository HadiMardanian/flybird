import React, { useEffect, useMemo, useState } from 'react';
import { PipelineDocument, pipelineSchema } from './core/schema';
import { PERSIAN_TEMPLATES } from './core/templates';
import { validatePipeline } from './core/validator';
import { computeSimpleHash } from './core/workerGenerator';
import { TopNav, WorkspaceTab } from './components/TopNav';
import { PipelineSnapshot, StudioView } from './components/StudioView';
import { DeploymentRecord, DeployView } from './components/DeployView';
import { SimulatorView } from './components/SimulatorView';
import { JsonExportView, QuotasView } from './components/QuotasAndJsonView';

const STORAGE_PIPELINE_KEY = 'teleflow_pipeline_v1';
const STORAGE_SNAPSHOTS_KEY = 'teleflow_snapshots_v1';
const STORAGE_DEPLOYMENTS_KEY = 'teleflow_deployments_v1';

function loadInitialPipeline(): PipelineDocument {
  try {
    const raw = localStorage.getItem(STORAGE_PIPELINE_KEY);
    if (raw) {
      const parsed = pipelineSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
  } catch {
    // fallback to default Persian template
  }
  return structuredClone(PERSIAN_TEMPLATES[0].pipeline);
}

function loadInitialSnapshots(initialPipeline: PipelineDocument): PipelineSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_SNAPSHOTS_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as PipelineSnapshot[];
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch {
    // ignore
  }
  return [
    {
      version: 1,
      hash: computeSimpleHash(JSON.stringify(initialPipeline)),
      savedAt: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
      note: 'نسخه اولیه (قالب پشتیبانی فروشگاه)',
      pipeline: structuredClone(initialPipeline),
    },
  ];
}

function loadInitialDeployments(): DeploymentRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_DEPLOYMENTS_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as DeploymentRecord[];
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    // ignore
  }
  return [];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [pipeline, setPipeline] = useState<PipelineDocument>(() => loadInitialPipeline());
  const [snapshots, setSnapshots] = useState<PipelineSnapshot[]>(() =>
    loadInitialSnapshots(loadInitialPipeline())
  );
  const [deployments, setDeployments] = useState<DeploymentRecord[]>(() =>
    loadInitialDeployments()
  );

  const validation = useMemo(() => validatePipeline(pipeline), [pipeline]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PIPELINE_KEY, JSON.stringify(pipeline));
    } catch {
      // ignore storage quota errors
    }
  }, [pipeline]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SNAPSHOTS_KEY, JSON.stringify(snapshots));
    } catch {
      // ignore
    }
  }, [snapshots]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DEPLOYMENTS_KEY, JSON.stringify(deployments));
    } catch {
      // ignore
    }
  }, [deployments]);

  const handleSaveSnapshot = (note?: string) => {
    const nextVersion = (snapshots[0]?.version ?? 0) + 1;
    const snap: PipelineSnapshot = {
      version: nextVersion,
      hash: computeSimpleHash(JSON.stringify(pipeline)),
      savedAt: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
      note: note || `نسخه v${nextVersion}`,
      pipeline: structuredClone(pipeline),
    };
    setSnapshots((prev) => [snap, ...prev].slice(0, 20));
  };

  const handleRestoreSnapshot = (version: number) => {
    const target = snapshots.find((s) => s.version === version);
    if (target) {
      setPipeline(structuredClone(target.pipeline));
    }
  };

  const handleLoadTemplate = (templateId: string) => {
    const tpl = PERSIAN_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    const cloned = structuredClone(tpl.pipeline);
    setPipeline(cloned);
    const nextVersion = (snapshots[0]?.version ?? 0) + 1;
    setSnapshots((prev) => [
      {
        version: nextVersion,
        hash: computeSimpleHash(JSON.stringify(cloned)),
        savedAt: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        note: `قالب: ${tpl.name}`,
        pipeline: structuredClone(cloned),
      },
      ...prev,
    ]);
  };

  const handleAddDeployment = (rec: DeploymentRecord) => {
    setDeployments((prev) => [rec, ...prev].slice(0, 20));
  };

  const handleUpdateDeploymentStatus = (id: string, status: DeploymentRecord['status']) => {
    setDeployments((prev) => prev.map((d) => (d.id === id ? { ...d, status } : d)));
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#FAFAFB] text-slate-900 overflow-hidden">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenDeploy={() => setActiveTab('deploy')}
      />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {activeTab === 'studio' && (
          <StudioView
            pipeline={pipeline}
            validation={validation}
            snapshots={snapshots}
            onChangePipeline={setPipeline}
            onSaveSnapshot={handleSaveSnapshot}
            onRestoreSnapshot={handleRestoreSnapshot}
            onLoadTemplate={handleLoadTemplate}
          />
        )}

        {activeTab === 'simulator' && <SimulatorView pipeline={pipeline} />}

        {activeTab === 'deploy' && (
          <DeployView
            pipeline={pipeline}
            validation={validation}
            deployments={deployments}
            onAddDeployment={handleAddDeployment}
            onUpdateDeploymentStatus={handleUpdateDeploymentStatus}
            onGoToStudio={() => setActiveTab('studio')}
          />
        )}

        {activeTab === 'quotas' && <QuotasView pipeline={pipeline} validation={validation} />}

        {activeTab === 'json' && (
          <JsonExportView pipeline={pipeline} onApplyJson={setPipeline} />
        )}
      </main>
    </div>
  );
}
