export type ErrorTag =
  | 'wrong_policy'
  | 'hallucinated_fact'
  | 'wrong_tone'
  | 'missing_step'
  | 'formatting'
  | 'custom';

export interface PiiRedactionReport {
  totalRedacted: number;
  counts: {
    email: number;
    phone: number;
    ssn: number;
    creditCard: number;
    orderId: number;
    customTerm: number;
  };
}

export interface DiffHunk {
  value: string;
  added?: boolean;
  removed?: boolean;
}

export type RuleScope =
  | 'customer_replies'
  | 'internal_notes'
  | 'vip_escalations'
  | 'all_channels';

export type RuleTier = 'facts_policy' | 'tone_voice' | 'brevity_format';

export type CaptureSource =
  | 'passive_copilot'
  | 'pasted_draft'
  | 'manual_snapshot'
  | 'sandbox'
  | 'context_menu';

export interface CapturedDiff {
  id: string;
  createdAt: string; // ISO-8601
  sourceDomain: string;
  sourceUrlRedacted: string;
  customerContext: string; // PII-redacted ticket/prompt context
  aiDraft: string; // PII-redacted original AI output
  humanFinal: string; // PII-redacted final sent text
  diffHunks: DiffHunk[];
  changeRatio: number; // 0.0 to 1.0
  redactionReport: PiiRedactionReport;
  status: 'pending' | 'approved' | 'one_off' | 'archived';
  tags: ErrorTag[];
  customTag?: string;
  qaNote?: string;
  scope?: RuleScope;
  tier?: RuleTier;
  datasetId?: string;
  capturedBy?: string;
  captureSource?: CaptureSource;
  enginePinHash?: string;
  diffHash?: string;
  dpoEligible?: boolean;
}

export interface DeterministicRubric {
  mustContain: string[];
  mustNotContain: string[];
  regexMustMatch?: string;
  maxWords?: number;
  minNgramSimilarity?: number; // 0.0 to 1.0 against humanFinal
}

export interface RuleOverrideEntry {
  id: string;
  overriddenByCaptureId: string;
  overriddenByCaseId: string;
  severity: 'blocking' | 'warning';
  reason: string;
  newRuleScope: RuleScope;
  createdAt: string;
}

export interface EvalCase {
  id: string;
  sourceCaptureId: string;
  inputContext: string;
  badAiOutput: string;
  expectedHumanOutput: string;
  tags: ErrorTag[];
  qaNote?: string;
  scope?: RuleScope;
  tier?: RuleTier;
  rubric: DeterministicRubric;
  createdAt?: string;
  lastMatchedAt?: string;
  lastReviewedAt?: string;
  matchCount?: number;
  enginePinHash?: string;
  diffHash?: string;
  ruleVersion?: number;
  ruleHash?: string;
  overrideLog?: RuleOverrideEntry[];
  dpoEligible?: boolean;
}

export interface EvalDataset {
  id: string;
  name: string;
  version: string; // e.g., "v1.0"
  createdAt: string;
  updatedAt: string;
  cases: EvalCase[];
  enginePinHash?: string;
  datasetHash?: string;
}

export interface EvalCaseResult {
  caseId: string;
  candidateOutput: string;
  passed: boolean;
  score: number; // 0 to 100
  failedChecks: string[];
  error?: string;
  llmJudgeScore?: number; // 1 to 5
  llmJudgeRationale?: string;
  ruleVersion?: number;
  ruleHash?: string;
}

export interface EvalRunResult {
  id: string;
  datasetId: string;
  datasetVersion: string;
  createdAt: string;
  mode: 'offline_rubric' | 'ollama' | 'openai' | 'anthropic' | 'gemini';
  baselineLabel: string;
  candidateLabel: string;
  baselinePassRate: number; // 0 to 100
  candidatePassRate: number; // 0 to 100
  delta: number; // candidatePassRate - baselinePassRate
  baselineResults: EvalCaseResult[];
  candidateResults: EvalCaseResult[];
  useLlmJudge?: boolean;
  aborted?: boolean;
}

export interface PiiToggles {
  email: boolean;
  phone: boolean;
  ssn: boolean;
  creditCard: boolean;
  orderId: boolean;
  customTerm: boolean;
}

export interface ByokKeys {
  ollamaEndpoint: string;
  ollamaModel: string;
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  geminiApiKey: string;
  geminiModel: string;
}

export type TeamSyncMode = 'off' | 'webhook' | 'github';

export interface TeamSyncConfig {
  mode: TeamSyncMode;
  autoPush: boolean;
  repLabel: string;
  webhookUrl: string;
  webhookSecret: string;
  githubRepo: string;
  githubBranch: string;
  githubPath: string;
  githubToken: string;
  previewConfirmed?: boolean;
  lastSyncedAt?: string;
}

export interface WorkspaceSettings {
  id: 'workspace_settings';
  captureEnabled: boolean;
  allowlistedDomains: string[];
  minChangeRatio: number;
  piiToggles: PiiToggles;
  customRedactionTerms: string[];
  theme: 'dark' | 'light';
  byokKeys: ByokKeys;
  teamSync: TeamSyncConfig;
}

export interface WorkspaceExportPayload {
  schemaVersion: 1;
  exportedAt: string;
  captures: CapturedDiff[];
  datasets: EvalDataset[];
  evalRuns: EvalRunResult[];
  settings: WorkspaceSettings;
}

export interface EvalProgressUpdate {
  completedCases: number;
  totalCases: number;
  currentCaseId: string;
}

export interface EvalRunConfig {
  mode: EvalRunResult['mode'];
  baselineLabel?: string;
  candidateLabel?: string;
  baselineSystemPrompt?: string;
  candidateSystemPrompt?: string;
  offlineCandidateOutputs?: Record<string, string>;
  byok?: Partial<ByokKeys>;
  fetchImpl?: typeof fetch;
  useLlmJudge?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: EvalProgressUpdate) => void;
}
