import React, { useEffect, useMemo, useState } from 'react';
import { PipelineDocument, pipelineSchema } from './core/schema';
import { PERSIAN_TEMPLATES } from './core/templates';
import { validatePipeline } from './core/validator';
import { computeSimpleHash } from './core/workerGenerator';
import { buildCloudflareTokenUrl } from './core/cloudflare';
import { TopNav, WorkspaceTab } from './components/TopNav';
import { PipelineSnapshot, StudioView } from './components/StudioView';
import { DeploymentRecord, DeployView } from './components/DeployView';
import { SimulatorView } from './components/SimulatorView';
import { JsonExportView, QuotasView } from './components/QuotasAndJsonView';
import { LoginView } from './components/LoginView';
import { ConnectionsView } from './components/ConnectionsView';
import {
  ApiError,
  FlowSaveResult,
  FlowSyncState,
  RepoSummary,
  SessionInfo,
  apiPost,
  fetchSession,
} from './lib/api';

const STORAGE_PIPELINE_KEY = 'teleflow_pipeline_v1';
const STORAGE_SNAPSHOTS_KEY = 'teleflow_snapshots_v1';
const STORAGE_DEPLOYMENTS_KEY = 'teleflow_deployments_v1';
const STORAGE_REPO_KEY = 'teleflow_repo_v1';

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

function loadSelectedRepo(): RepoSummary | null {
  try {
    const raw = localStorage.getItem(STORAGE_REPO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RepoSummary;
    return parsed?.fullName ? parsed : null;
  } catch {
    return null;
  }
}

const OAUTH_NOTICES: Record<string, string> = {
  state_mismatch: 'نشست ورود منقضی شد. لطفاً دوباره با گیت‌هاب وارد شو.',
  exchange_failed: 'تبادل کد ورود با گیت‌هاب ناموفق بود. دوباره تلاش کن.',
  oauth_not_configured: 'ورود با گیت‌هاب پیکربندی نشده است.',
  network_error: 'ارتباط با گیت‌هاب برقرار نشد. دوباره تلاش کن.',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [pipeline, setPipeline] = useState<PipelineDocument>(() => loadInitialPipeline());
  const [snapshots, setSnapshots] = useState<PipelineSnapshot[]>(() =>
    loadInitialSnapshots(loadInitialPipeline())
  );
  const [deployments, setDeployments] = useState<DeploymentRecord[]>(() =>
    loadInitialDeployments()
  );

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [repo, setRepo] = useState<RepoSummary | null>(() => loadSelectedRepo());
  const [sync, setSync] = useState<FlowSyncState>({ state: 'idle' });

  const validation = useMemo(() => validatePipeline(pipeline), [pipeline]);

  const refreshSession = async () => {
    try {
      const info = await fetchSession();
      setSession(info);
      return info;
    } catch (error) {
      setSession({
        signedIn: false,
        user: null,
        oauthConfigured: false,
        sessionSecretConfigured: false,
        flowPath: 'teleflow/pipeline.json',
      });
      setSessionError(error instanceof ApiError ? error.message : null);
      return null;
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const github = params.get('github');
    if (github) {
      if (github === 'connected') setActiveTab('connections');
      if (github === 'error') setSessionError(OAUTH_NOTICES[params.get('reason') ?? ''] ?? 'ورود ناموفق بود.');
      window.history.replaceState({}, '', window.location.pathname);
    }
    void refreshSession();
  }, []);

  useEffect(() => {
    const handler = () => void refreshSession();
    window.addEventListener('teleflow:session-lost', handler);
    return () => window.removeEventListener('teleflow:session-lost', handler);
  }, []);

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

  useEffect(() => {
    try {
      if (repo) localStorage.setItem(STORAGE_REPO_KEY, JSON.stringify(repo));
      else localStorage.removeItem(STORAGE_REPO_KEY);
    } catch {
      // ignore
    }
  }, [repo]);

  /** Commits the given workflow to the connected repository. */
  const pushFlow = async (target: PipelineDocument, note?: string) => {
    if (!repo) return;
    setSync({ state: 'saving' });
    try {
      const result = await apiPost<FlowSaveResult>('/api/github/flow', {
        repo: repo.fullName,
        note,
        pipeline: target,
      });
      setSync({ state: 'saved', result });
    } catch (error) {
      setSync({
        state: 'error',
        message: error instanceof ApiError ? error.message : 'ذخیره در گیت‌هاب ناموفق بود.',
      });
    }
  };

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
    void pushFlow(pipeline, snap.note);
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

  const handleSignOut = async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      // cookie is cleared server-side; ignore transport errors
    }
    setSession({
      signedIn: false,
      user: null,
      oauthConfigured: session?.oauthConfigured ?? false,
      sessionSecretConfigured: session?.sessionSecretConfigured ?? false,
      flowPath: session?.flowPath ?? 'teleflow/pipeline.json',
    });
    setActiveTab('studio');
  };

  if (!session) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#FAFAFB]">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-600" aria-hidden="true" />
          در حال بررسی نشست…
        </div>
      </div>
    );
  }

  if (!session.signedIn) {
    return (
      <LoginView
        info={session}
        notice={sessionError}
        onSignedIn={() => {
          setSessionError(null);
          void refreshSession();
        }}
      />
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#FAFAFB] text-slate-900 overflow-hidden">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenDeploy={() => setActiveTab('deploy')}
        repoName={repo?.fullName ?? null}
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
            repo={repo}
            onAddDeployment={handleAddDeployment}
            onUpdateDeploymentStatus={handleUpdateDeploymentStatus}
            onGoToStudio={() => setActiveTab('studio')}
          />
        )}

        {activeTab === 'connections' && (
          <ConnectionsView
            session={session}
            repo={repo}
            onSelectRepo={setRepo}
            onSignedOut={() => void handleSignOut()}
            pipeline={pipeline}
            onLoadPipeline={setPipeline}
            sync={sync}
            onSaveFlow={() => pushFlow(pipeline)}
            cloudflareTokenUrl={buildCloudflareTokenUrl()}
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
