export type DeployTarget = 'dry_run' | 'actions' | 'manual';

/** Where a credential currently lives: repository secret, sealed session, or nowhere. */
export type CredentialState = 'missing' | 'stored' | 'session';

export interface DeploymentRecord {
  id: string;
  scriptName: string;
  url: string;
  buildHash: string;
  pipelineKey: string;
  botUsername: string;
  runtimeVersion: string;
  deployedAt: string;
  mode: 'live' | 'dry_run';
  status: 'active_unverified' | 'healthy' | 'drifted' | 'rolled_back';
}

export interface DeployStepResult {
  stage: string;
  labelFa: string;
  status: 'ok' | 'error' | 'running' | 'pending';
  detail: string;
  durationMs: number;
}

export interface VerifiedTokens {
  botUsername: string;
  accounts: { id: string; name: string }[];
  selectedAccountId: string;
}
