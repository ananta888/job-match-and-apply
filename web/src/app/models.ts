export type Section = 'overview' | 'search' | 'jobs' | 'identity' | 'cv' | 'sources' | 'applications' | 'crm' | 'agents' | 'operations' | 'diagnostics';

export interface DiagnosticResult {
  code: string;
  elapsedMs?: number;
  count?: number;
  model?: string;
  protocol?: string;
  adapter?: string;
}
export type WorkModel = 'remote' | 'hybrid' | 'onsite' | 'unknown';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'freelance' | 'internship' | 'unknown';

export interface ScoreExplanation {
  factors: Array<{ label: string; detail: string; points: number; max: number }>;
  penalty: number;
  reasons: string[];
  salary?: string;
}

export interface SearchProfile {
  pinned?: boolean;
  scoring?: { mustHave: number; niceToHave: number; region: number; workModel: number };
  name: string; query: string; regions: string[]; radiusKm: number; workModels: WorkModel[];
  employmentTypes: EmploymentType[]; mustHave: string[]; niceToHave: string[]; exclude: string[];
  minSalary?: number; sourceIds: string[];
}

export interface IdentityProfile {
  id: string; label: string; mode: 'real' | 'incognito'; fullName: string; email: string;
  phone: string; location: string; linkedin: string; placeholders: Record<string, string>;
}

export interface JobPosting {
  id: string; sourceId: string; title: string; company: string; location: string;
  workModel: WorkModel; employmentType: EmploymentType; description: string; skills: string[];
  salaryMin?: number; salaryMax?: number; url?: string; publishedAt?: string;
}

export type ImportedJob=Pick<JobPosting,'title'|'company'|'location'|'description'|'employmentType'|'workModel'>;
export type JobImportResult={key:string;added:boolean;title:string;category:JobInventoryCategory};
export interface JobMatch {
  job: JobPosting; searchPreferenceScore: number; accepted: boolean; matchedMustHave: string[]; missingMustHave: string[];
  matchedNiceToHave: string[]; exclusions: string[]; queryMatched?: boolean;
  explanation?: ScoreExplanation;
  scoreBreakdown: { mustHave: number; niceToHave: number; region: number; workModel: number; exclusions: number };
}

export type JobInventoryCategory = 'inbox' | 'apply' | 'watchlist' | 'archive';

export interface JobInventoryView {
  key: string;
  job: JobPosting;
  category: JobInventoryCategory;
  firstSeenAt: string;
  lastSeenAt: string;
  runCount: number;
  sourceIds: string[];
  discoveredWith?: {
    runId: string; capturedAt: string; query: string; regions: string[]; workModels: string[];
    employmentTypes: string[]; mustHave: string[]; niceToHave: string[]; minSalary?: number; sourceIds: string[];
  };
  match?: { explanation?: ScoreExplanation; score: number; accepted: boolean; matchedMustHave: string[]; missingMustHave: string[]; matchedNiceToHave: string[] };
  status: {
    applied: boolean;
    manualApplied?: { at: string; note?: string };
    cases: Array<{ id: string; documentType: 'cv' | 'cover_letter' | 'email'; state: string; identityMode: 'real' | 'incognito'; updatedAt: string }>;
    documents: Array<{ revisionId: string; applicationCaseId: string; type: 'cv' | 'cover_letter' | 'application_email'; lifecycle: string; usedForApplicationCaseId?: string; usedAt?: string }>;
    appliedWith: Array<{ revisionId: string; applicationCaseId: string; type: 'cv' | 'cover_letter' | 'application_email'; usedAt?: string }>;
    tracking: Array<{ status: string; occurredAt: string }>;
  };
}

export interface SearchRunSummary {
  id: string;
  createdAt: string;
  sourceIds: string[];
  matchCount: number;
  acceptedCount: number;
  newJobCount: number;
  partialFailureCount: number;
}

export interface SourceCapability {
  id: string; name: string; enabled: boolean; access: string; supportsLogin: boolean;
  loginRequiredForSearch: boolean; filters: string[]; pagination: boolean; policyStatus: string;
  contractVersion?: string; compatible?: boolean;
}

export interface JobSourceCapabilities {
  contract: string; contractVersion: string; compatible: boolean; tools: string[];
  errorCategories: string[]; sources: SourceCapability[];
}

export interface SourceStatus {
  id: string; name: string; kind: 'mcp' | 'profile' | 'demo'; enabled: boolean; connected: boolean;
  supportsLogin: boolean; browserAvailable?: boolean; sessionAvailable?: boolean; note: string;
}

export interface AppConfig {
  excludedCompanies?: string[];
  revision: number;
  searchProfile: SearchProfile; identities: IdentityProfile[]; activeIdentityId: string;
  mcp: { mode: 'demo' | 'stdio'; executionIsolation: 'trusted-host'; runtimeTarget?: 'windows' | 'wsl' | 'darwin' | 'linux'; distribution?: string; command: string; args: string[]; env: Record<string, string>; configuredEnvironmentKeys?: string[] };
  assistant: { skillPath: string; candidateProfilePath: string; styleProfilePath: string };
}

export interface ApplicationDraft {
  jobId: string; identityId: string; documentType: 'cv' | 'cover_letter' | 'email'; content: string;
  strongestMatches: string[]; gaps: string[]; warnings: string[];
  lifecycle: 'preview' | 'final';
  pipelineEvidence?: ApplicationPipelineEvidence;
}

export interface ApplicationProfileSetupStatus {
  contract: 'application-profile-setup';
  contractVersion: '1.0';
  candidateProfile: 'present' | 'missing';
  styleProfile: 'present' | 'missing';
  initialized: boolean;
  containsCandidateFacts: boolean;
  note: string;
  created?: Array<'candidate-profile' | 'style-profile'>;
}

export type ApplicationStyleDocumentType = 'cv' | 'cover_letter' | 'email' | 'linkedin';
export type ApplicationStyleExampleDocumentType = ApplicationStyleDocumentType | 'interview';

export interface EditableApplicationStyleProfile {
  language: string;
  locale: string;
  tone: string;
  formality: string;
  directness: string;
  sentenceLength: string;
  technicalDepth: string;
  enthusiasm: string;
  selfPromotion: string;
  humor: string;
  vocabulary: { prefer: string[]; avoid: string[] };
  preferredPatterns: string[];
  avoidPatterns: string[];
  documentStyles: Record<ApplicationStyleDocumentType, {
    perspective: string;
    technicalDensity: string;
    maxSentenceWords: number;
  }>;
  personalizationDefault: 'conservative' | 'professional' | 'personal';
  approvedExamples: Array<{
    id: string;
    documentType: ApplicationStyleExampleDocumentType;
    text: string;
    sourceRef?: string;
    notes?: string;
  }>;
  rejectedExamples: Array<{
    id: string;
    documentType: ApplicationStyleExampleDocumentType;
    text: string;
    reason: string;
  }>;
  qualityThresholds: { maxRepeatedSentenceStarts: number; maxAvoidPatternMatches: number };
  reviewWorkflow: {
    defaultMode: 'compact' | 'standard' | 'rigorous';
    maxRevisionCycles: number;
    preferIndependentAgents: boolean;
  };
}

export interface ApplicationStyleProfileView {
  contract: 'application-style-profile';
  contractVersion: '1.0';
  revision: number;
  sha256: string;
  initialized: true;
  profile: EditableApplicationStyleProfile;
  languageBackend: { backend: 'nspell'; localOnly: true; remoteServiceAllowed: false };
}

export interface LanguageCheckIssue {
  kind?: string;
  ruleId?: string;
  word?: string;
  offset?: number;
  length?: number;
  suggestions?: string[];
  [key: string]: unknown;
}

export interface LanguageCheckResult {
  available: boolean;
  backend?: string;
  issues: LanguageCheckIssue[];
  disclosure?: string;
}

export interface McpRuntimeStatus {
  contract: 'job-search-mcp-runtime-status';
  contractVersion: '1.0';
  mode: 'demo' | 'stdio';
  state: 'demo' | 'ready_to_connect' | 'invalid';
  runtimeTarget?: 'windows' | 'wsl' | 'darwin' | 'linux';
  distribution?: string;
  launchValidated: boolean;
  connected: boolean;
  note: string;
}

export interface JobSearchMcpRuntimeCandidate {
  runtimeTarget: 'windows' | 'wsl' | 'darwin' | 'linux';
  available: boolean;
  active: boolean;
  distribution?: string;
  note: string;
}

export interface CandidateClaim {
  id: string; category?: string; statement: string; status: 'verified' | 'user_confirmed' | 'inferred' | 'unverified' | 'do_not_use';
  evidenceRefs: string[]; allowedOutputs: string[]; validFrom?: string; validTo?: string;
}
export interface SearchSuggestions {
  profile: SearchProfile; roles: string[]; skills: string[]; places: string[]; initial: boolean;
}

export interface CandidateProfileSummary { searchSuggestions?: SearchSuggestions; contractVersion: string; valid: boolean; errors: string[]; profile: Record<string, unknown>; claims: CandidateClaim[]; }
export interface RunSummary {
  traceKey?: string;
  timeoutMs?: number;
  id: string;
  workflow: string;
  provider: string;
  role?: string;
  model?: string;
  parent?: string;
  runtime?: string;
  started: string;
  state: string;
  elapsedMs?: number;
  error?: string;
  size: number;
  truncated: boolean;
}

export interface ApplicationTopic {
  requirement_id: string;
  competency: string;
  priority: 'must_have' | 'important' | 'optional';
  classification: 'direct_match' | 'transferable_match' | 'partial_match' | 'gap';
  evidence_claim_ids: string[];
  supported_wording?: string[];
  matched_skills?: string[];
  alternatives?: string[];
  qualification?: string;
  source_text?: string;
  rationale: string;
}

export const answerTones = ['Sachlich', 'Kreativ', 'Förmlich', 'Lustig', 'Defensiv', 'Selbstbewusst', 'Überheblich', 'Kurz und direkt'] as const;
export type AnswerTone = typeof answerTones[number];
export const documentPresentations = {
  cv: {name:'Lebenslauf',titleLabel:'Titel',learningKey:'cv_change'},
  cover_letter: {name:'Anschreiben',titleLabel:'Betreff',learningKey:'letter_block'}
} as const;
export type DocumentPresentation = typeof documentPresentations[keyof typeof documentPresentations];

export interface DocumentDraft {
  revision:number;
  blocks:{tag:string;original:string;text:string}[];
}
export interface DocumentMerge {
  revision:number;
  blocks:{side:'A'|'B';index:number;text:string}[];
}
export type DocumentPair = {sha256:string;peer:string;peerHash:string};
export interface DocumentTarget {sha256:string;revision:number;index:number}
export interface DocumentRewrite extends DocumentTarget {
  neighbours?:{previous:string;next:string};
  tone:AnswerTone;mode:'rewrite'|'regenerate';instruction:string;draft?:string;variation?:number;
}
export interface ApplicationTopicGroups {
  drafts?: Record<string, string>;
  groups: Array<{ title: string; ids: string[]; question?: { id: string; text: string } }>;
  links: Record<string, string>;
  labels?: Record<string, string>;
  questions?: Array<{id: string; text: string}>;
}
export interface TopicContext {
  tone?: AnswerTone;
  previous?: ApplicationTopicGroups;
  corrections: Array<{id: string; choice: string; statement?: string; claimId?: string}>;
  feedback?: string;
}
export interface CandidateMatchAnalysis {
  jobAnalysis: Record<string, unknown>;
  matchMatrix: { matches?: ApplicationTopic[]; unresolved_questions?: string[] };
}
export type ApplicationCaseState = 'selected' | 'analysis' | 'questions' | 'draft' | 'review' | 'approved' | 'exported' | 'dry_run' | 'submitted' | 'closed';
export type TopicAnswer =
  | { requirementId: string; mode: 'add' | 'partial'; statement: string }
  | { requirementId: string; mode: 'link'; claimId: string; origin?: 'ai' };

export interface ApplicationCase {
  topicAnswers?: TopicAnswer[];
  id: string; job: JobPosting; identityId: string; identityMode: 'real' | 'incognito'; documentType: 'cv' | 'cover_letter' | 'email';
  documentPurpose?: 'profile_cv' | 'vacancy_cv';
  sourceCv?: { caseId: string; revisionId: string; sha256: string; profileSha256: string };
  state: ApplicationCaseState; createdAt: string; updatedAt: string; revision: number;
  artifactNames: string[]; warnings: string[];
  approvedArtifactRevisionId?: string; approvedArtifactSha256?: string; approvedAt?: string;
}
export interface ApplicationSourceCvCandidate {
  caseId: string; revisionId: string; sha256: string;
  jobTitle: string; company: string; createdAt: string;
}
export interface JobDecision { jobId: string; state: 'saved' | 'hidden' | 'neutral'; updatedAt: string }
export interface DataInventory { generatedAt: string; stores: Array<{ id: string; location: string; purpose: string; records: number | null; encryptedFields: string[] }> }
export interface SearchSchedule { id: string; name: string; enabled: boolean; intervalMinutes: number; nextRunAt: string }
export interface ProfileImportPreview {
  fileName: string; sourceKind: string; requiresUserConfirmation: boolean; persisted: boolean;
  proposals: Array<{ id: string; statement: string; status: 'unverified'; decision: 'pending'; conflict: null | { kind: 'duplicate' | 'possible_conflict'; existingClaimId: string; existingStatement: string }; source: { anchor: string; sha256: string } }>;
  warnings: string[];
}

export type CvFactCategory =
  | 'profile' | 'contact' | 'employment' | 'project' | 'education'
  | 'skill' | 'certification' | 'language' | 'additional';
export type CvFactDecision = 'pending' | 'confirmed' | 'rejected';

export interface CvFact {
  id: string;
  claimId?: string;
  category: CvFactCategory;
  recordId: string;
  field: string;
  value: string;
  decision: CvFactDecision;
  provenance: {
    sourceSha256: string;
    anchor: string;
    origin: 'imported' | 'user_supplied';
    recognition?: {
      method: 'deterministic' | 'ai_assisted';
      runId?: string;
      proposalSha256?: string;
      suggestionId?: string;
      selectedAlternativeId?: string;
      confidence?: number;
      questions?: string[];
      sourceSpan?: { lineStart: number; lineEnd: number; charStart: number; charEnd: number };
    };
  };
}

export type CvLayoutSection = Exclude<CvFactCategory, 'contact'>;

export interface CvLayoutPalette {
  text: string;
  heading: string;
  accent: string;
  background: string;
  sidebar?: string;
  sidebarText?: string;
}

export interface CvThemeOriginalLayout {
  columns: 1 | 2;
  palette: CvLayoutPalette;
  fontFamily: 'sans' | 'serif';
  main: CvLayoutSection[];
  side: CvLayoutSection[];
}

export interface CvTheme {
  mode?: 'ats' | 'original';
  template: 'classic' | 'compact' | 'modern';
  font: 'Arial' | 'Calibri' | 'Georgia' | 'Helvetica';
  accentColor: '#1f2937' | '#1d4ed8' | '#047857' | '#7c3aed';
  spacing: 'compact' | 'comfortable' | 'spacious';
  sectionOrder: CvLayoutSection[];
  original?: CvThemeOriginalLayout;
}

export interface AtsCheckReport {
  contract: 'ats-check';
  contractVersion: '1.0';
  engine: 'deterministic-local';
  checkedAt: string;
  htmlSha256: string;
  summary: { pass: number; warn: number; fail: number; parseable: boolean };
  lint: Array<{ id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }>;
  parse: {
    parser: string;
    parserVersion: string;
    detectedSections: Array<{ heading: string; canonical: string | null; itemCount: number }>;
    recovered: { name?: string; email?: string; phone?: string; hasDateRanges: boolean };
    counts: { sections: number; experienceItems: number; educationItems: number; skills: number; bullets: number };
    warnings: string[];
  };
  coverage?: {
    mustHave: { total: number; matched: number; terms: Array<{ term: string; present: boolean }> };
    niceToHave: { total: number; matched: number; terms: Array<{ term: string; present: boolean }> };
  };
  disclaimer: string;
}

export interface CvLayoutFingerprint {
  contract: 'cv-layout-fingerprint';
  contractVersion: '1.0';
  sourceFormat: 'html' | 'pdf' | 'docx' | 'odt';
  columns: 1 | 2;
  palette: CvLayoutPalette;
  fontFamily: 'sans' | 'serif';
  sections: Array<{ section: CvLayoutSection; label: string; column: 'main' | 'side' }>;
  confidence: 'high' | 'medium' | 'low';
  warnings: string[];
}

export interface CvImportRecord {
  contract: 'cv-import';
  contractVersion: '1.0';
  id: string;
  revision: number;
  sha256: string;
  status: 'facts_pending' | 'facts_reviewed' | 'adopted' | 'proposal_ready';
  createdAt: string;
  updatedAt: string;
  source: {
    fileName: string;
    mimeType: 'text/html' | 'application/pdf'
      | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      | 'application/vnd.oasis.opendocument.text';
    bytes: number;
    sha256: string;
    retention: 'upload_deleted_after_local_extraction';
  };
  facts: CvFact[];
  warnings: string[];
  activeRecognitionVersionId: string;
  layoutFingerprint?: CvLayoutFingerprint;
  theme?: CvTheme;
  adoption?: {
    adoptedAt: string;
    adoptedClaimIds: string[];
    adoptedRecordIds: string[];
    candidateProfileSha256: string;
    candidateProfileRevision: string;
    recognitionVersionId?: string;
    recognitionVersionSha256?: string;
    transactionId?: string;
    replacedSnapshotId?: string;
    alreadyAdopted?: boolean;
  };
  proposal?: {
    applicationCaseId: string;
    jobId: string;
    createdAt: string;
    htmlSha256: string;
    documentRevisionId: string;
    documentSha256: string;
    lifecycle: 'approved_revision_preview';
    format: 'html';
    downloadAllowed: boolean;
    inputSnapshot: {
      cvImportRevision: number;
      cvImportSha256: string;
      candidateProfileSha256: string;
      candidateProfileRevision: string;
      styleProfileRevision: number;
      styleProfileSha256: string;
      themeSha256?: string;
      agentWorkflowId: 'evidence-application-package';
      sourceAgentArtifactId: string;
      pipelineContractVersion: string;
      completedStages: string[];
      agentOrchestrationRequired: false;
      recognitionVersionId?: string;
      recognitionVersionSha256?: string;
    };
  };
}

export interface CvImportSummary {
  contract: 'cv-import-summary';
  contractVersion: '1.0';
  id: string;
  revision: number;
  sha256: string;
  status: CvImportRecord['status'];
  createdAt: string;
  updatedAt: string;
  source: CvImportRecord['source'];
  factCounts: { total: number; pending: number; confirmed: number; rejected: number };
  warningCount: number;
  unresolvedConflictCount: number;
  hasTheme: boolean;
  hasLayoutFingerprint: boolean;
  hasAdoption: boolean;
  hasProposal: boolean;
}

export interface CvRecognitionVersionSummary {
  id: string;
  ordinal: number;
  kind: 'deterministic' | 'ai';
  label: string;
  createdAt: string;
  updatedAt: string;
  active: boolean;
  factCounts: { total: number; pending: number; confirmed: number; rejected: number };
  warningCount: number;
  provider?: { id: string; version: string };
}

export interface CvRecognitionVersionList {
  contract: 'cv-recognition-version-list';
  contractVersion: '1.0';
  importId: string;
  activeVersionId: string;
  versions: CvRecognitionVersionSummary[];
}

export interface CvAdoptionLedgerEntry {
  transactionId: string;
  occurredAt: string;
  sourceSha256?: string;
  claimCount: number;
  presentClaimCount: number;
  beforeSha256?: string;
  replacedSnapshotId?: string;
}

export interface CvAdoptionRevocationCandidates {
  contract: 'cv-adoption-revocation-candidates';
  contractVersion: '1.0';
  importId: string;
  candidateProfileSha256: string;
  adoptions: CvAdoptionLedgerEntry[];
}

export interface CvIncognitoPreview {
  contract: 'cv-incognito-preview';
  contractVersion: '1.0';
  importId: string;
  artifactId: string;
  artifactLifecycle: 'proposed' | 'approved';
  html: string;
  htmlSha256: string;
  /** Always false: an incognito preview is never a document revision. */
  usableAsDocumentRevision: false;
}

export interface CvProfileSnapshotSummary {
  id: string;
  createdAt: string;
  candidateProfileSha256: string;
  byteSize: number;
  reason: string;
  claimCount: number;
  label?: string;
  current: boolean;
}

export interface CvProfileSnapshotList {
  contract: 'cv-profile-snapshot-list';
  contractVersion: '1.0';
  importId: string;
  candidateProfileSha256: string;
  snapshots: CvProfileSnapshotSummary[];
}

export type CvFactOperation =
  | { factId: string; action: 'confirm' | 'reject' }
  | { factId: string; action: 'edit'; category: CvFactCategory; recordId: string; field: string; value: string }
  | ({ action: 'add'; category: CvFactCategory; field: string; value: string; explicitlyConfirmed?: true }
    & ({ recordId: string; newRecordKey?: never } | { recordId?: never; newRecordKey: string }));

export interface CvAiStructuringOptions {
  contract: 'cv-ai-structuring-options';
  contractVersion: '1.0';
  capturedAt: string;
  cvImport: { id: string; revision: number; sha256: string };
  providers: Array<{
    providerId: string;
    installations: Array<{
      runtimeTarget: 'windows' | 'wsl' | 'linux' | 'darwin';
      wslDistribution?: string;
      version?: string;
      adapterVersion?: string;
      support: 'supported' | 'untested' | 'unsupported' | 'unavailable';
      authStatus?: 'authenticated' | 'unauthenticated' | 'unknown' | 'not_required';
      ready: boolean;
      blockers: string[];
      network: {
        toolNetwork: 'disabled';
        rootMcpTools: [];
        jobSearchMcpAccessible: false;
        providerControlPlane: 'provider_managed_may_use_network';
      };
    }>;
  }>;
  disclosure: {
    required: true;
    version: '1.0';
    extractedCvTextSentToSelectedProvider: true;
    toolNetwork: 'disabled';
    rootMcpTools: [];
    jobSearchMcpAccessible: false;
    providerControlPlane: 'provider_managed_may_use_network';
  };
}

export interface CvAiSourceAnchor {
  lineStart: number;
  lineEnd: number;
  charStart: number;
  charEnd: number;
  quote: string;
}

export interface CvAiStructuringAlternative {
  id: string;
  value: string;
  sourceAnchor: CvAiSourceAnchor;
  confidence: number;
}

export interface CvAiStructuringSuggestion {
  id: string;
  path: string;
  collection: string;
  recordId: string | null;
  field: string;
  category: string;
  mergeable: boolean;
  sectionKind?: string;
  value: string | null;
  sourceAnchor: CvAiSourceAnchor | null;
  confidence: number;
  alternatives: CvAiStructuringAlternative[];
  questions: string[];
  status: 'unverified';
}

export type CvAiStructuringRunStatus =
  | 'queued' | 'running' | 'validating' | 'suggestions_ready' | 'cancel_requested'
  | 'cancelled' | 'applying' | 'applied' | 'failed' | 'expired';

export type CvAiStructuringMode = 'replace_with_ai_version' | 'review_suggestions';

export interface CvAiStructuringPublicRun {
  contract: 'cv-ai-structuring-run';
  contractVersion: '1.0';
  id: string;
  cvImportId: string;
  revision: number;
  sha256: string;
  status: CvAiStructuringRunStatus;
  mode?: CvAiStructuringMode;
  attempt: number;
  retryOf?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  provider: {
    id: string;
    runtimeTarget: 'windows' | 'wsl' | 'linux' | 'darwin';
    wslDistribution?: string;
    version: string;
    adapterVersion: string;
  };
  disclosure: {
    version: '1.0';
    confirmedAt: string;
    confirmedBy: { id: string; type: 'local' | 'authenticated' };
    extractedCvTextShared: true;
    providerControlPlaneNetworkAcknowledged: true;
    toolNetwork: 'disabled';
    rootMcpTools: [];
    jobSearchMcpAccessible: false;
  };
  binding: {
    cvImportRevision: number;
    cvImportSha256: string;
    sourceId: string;
    sourceSha256: string;
    extractedTextSha256: string;
    baseProposalSha256: string;
    lineManifestSha256: string;
    promptTemplateVersion: 'cv-ai-structuring/1.0';
    promptSha256: string;
    outputContractVersion: '1.0';
    outputSchemaSha256: string;
    inputSha256: string;
  };
  proposal?: { sha256: string; outputSha256: string; suggestions: CvAiStructuringSuggestion[]; discardedCount?: number };
  result?: {
    cvImportRevision: number;
    cvImportSha256: string;
    stagedFactIds: string[];
    factsRemainPending: true;
    recognitionVersionId?: string;
    recognitionVersionCount?: number;
  };
  failure?: { code: string; stage: 'preflight' | 'agent' | 'validation' | 'retention' | 'apply'; retryable: boolean };
  auditTrail: Array<{
    sequence: number;
    occurredAt: string;
    action: 'started' | 'provider_completed' | 'validated' | 'cancel_requested' | 'cancelled'
      | 'retried' | 'apply_started' | 'applied' | 'failed' | 'expired';
    actorId?: string;
    correlationId?: string;
    detailSha256?: string;
  }>;
}

export interface CvAiProviderSelection {
  providerId: string;
  runtimeTarget: 'windows' | 'wsl' | 'linux' | 'darwin';
  wslDistribution?: string;
  expectedVersion: string;
}

export interface CvAiStructuringSelection {
  suggestionId: string;
  alternativeId: string | null;
}

export interface ArtifactRevision {
  id: string; applicationCaseId: string; companyKey: string; jobId: string;
  type: 'cv' | 'cover_letter' | 'application_email'; lifecycle: 'proposed' | 'approved' | 'rejected' | 'used' | 'superseded';
  sha256: string; bytes: number; artifactPath: string; pipelineContractVersion: string;
  pipelineProof?: ApplicationPipelineProof;
  review?: {
    decision: 'approved' | 'rejected'; reviewer: 'local-user'; reviewedAt: string;
    expectedSha256: string; acknowledgedLanguageIssueCount: number;
  };
  createdAt: string; usedAt?: string; usedForApplicationCaseId?: string;
}

export interface ApplicationPipelineEvidence {
  pipelineContractVersion: string;
  completedStages: string[];
  annotatedSha256: string;
  iterationManifestSha256: string;
  candidateProfileSha256: string;
  styleProfileSha256: string;
  artifactSha256: string;
  languageCheck: {
    available: boolean; backend: string; language: string; issueCount: number;
    issuesSha256: string; checkedArtifactSha256: string;
  };
  preparation?: {
    jobAnalysisSha256: string; matchMatrixSha256: string; unresolvedQuestionsSha256: string; matchMatrixValid: true;
  };
}

export interface ApplicationPipelineProof extends ApplicationPipelineEvidence {
  contract: 'application-pipeline-proof';
  contractVersion: '1.0';
  applicationCaseId: string;
  jobId: string;
  identityId: string;
  documentType: ArtifactRevision['type'];
  issuedAt: string;
  signature: string;
}

export interface ApplicationPipelineFinalizeResult { draft: ApplicationDraft; revision: ArtifactRevision; }
export interface ApplicationExportResult {
  fileName: string; mimeType: string; bytes: number; base64: string; revision: number;
  artifactRevisionId: string; artifactSha256: string;
  quality: { valid: boolean; warnings: string[]; [key: string]: unknown };
}
export interface CorrelatedMail {
  id: string; accountId: string; from: string[]; to: string[]; subject: string; sentAt: string; text: string;
  source: 'imap' | 'eml' | 'local_smtp'; responseKind: 'acknowledgement' | 'question' | 'interview' | 'rejection' | 'offer' | 'other';
  calendarEvents: Array<{ title: string; start?: string; end?: string; location?: string }>;
  correlation: { applicationCaseId?: string; companyKey?: string; confidence: number; reasons: string[]; confirmed: boolean };
}
export interface MailAccount {
  id: string; label: string; email: string; host: string; port: number; secure: boolean; username: string;
  enabled: boolean; mailbox: string; lastUid?: number; createdAt: string; updatedAt: string;
}
export interface CompanyCrm {
  key: string; name: string; unassignedMessages: CorrelatedMail[];
  applications: Array<ApplicationCase & { tracking: Array<{ id: string; status: string; occurredAt: string; note?: string }>; messages: CorrelatedMail[]; artifacts: ArtifactRevision[] }>;
}

export type AgentWorkspaceMode = 'read_only' | 'workspace_write';
export type AgentRuntimeTarget = 'windows' | 'wsl' | 'linux' | 'darwin';
export type AgentRunStatus =
  | 'queued' | 'starting' | 'running' | 'waiting_for_input' | 'waiting_for_approval'
  | 'cancelling' | 'cancelled' | 'succeeded' | 'failed' | 'timed_out' | 'orphaned' | 'recovering';

export interface AgentProviderInstallation {
  runtimeTarget: AgentRuntimeTarget;
  distribution?: string;
  version?: string;
  adapterVersion?: string;
  support: 'supported' | 'untested' | 'unsupported' | 'unavailable';
  authStatus?: 'authenticated' | 'unauthenticated' | 'unknown' | 'not_required';
  note?: string;
  executable?: string;
  userApproved?: true;
}

export interface VersionApproval {
  provider: string;
  executable: string;
  runtimeTarget: AgentRuntimeTarget;
  distribution?: string;
  version: string;
  approvedAt: string;
}

export interface VersionApprovalSnapshot {
  schemaVersion: 1;
  updatedAt: string | null;
  approvals: VersionApproval[];
}

export interface AgentWslDistribution {
  name: string;
  enumerated: boolean;
  installations: number;
  supported: number;
}

export interface AgentWslDistributionsView {
  contract: string;
  contractVersion: string;
  available: boolean;
  distributions: AgentWslDistribution[];
  note?: string;
}

export interface ProviderCredentialSummary {
  providerId: string;
  hasSecret: boolean;
  envKeys: string[];
  updatedAt?: string;
}

export interface AgentProvider {
  id: string;
  name: string;
  available: boolean;
  version?: string;
  authStatus?: 'authenticated' | 'unauthenticated' | 'unknown' | 'not_required';
  note?: string;
  transport?: string;
  experimental?: boolean;
  fallbackProviderId?: string;
  installations?: AgentProviderInstallation[];
  capabilities?: string[] | {
    interactiveInput?: boolean;
    approvals?: boolean;
    networkControl?: boolean;
    workspaceModes?: AgentWorkspaceMode[];
  };
}

export type CareerReasoning = 'default' | 'off' | 'low' | 'medium' | 'high';
export type CareerNodeId = 'evidence' | 'author' | 'ats' | 'style' | 'finalizer';
export interface CareerRoleSetting { model?: string; reasoning?: CareerReasoning }
export interface AgentProviderConfigProfile {
  provider: string;
  enabled: boolean;
  runtimeTarget: AgentRuntimeTarget;
  wslDistribution?: string;
  sandbox: 'read-only' | 'workspace-write';
  network: 'disabled' | 'restricted';
  approvalMode: 'deny' | 'explicit';
  model?: string;
  /** Optional OpenAI-compatible base URL (https only); empty = built-in default. */
  baseUrl?: string;
  reasoning?: CareerReasoning;
  roleSettings?: Partial<Record<CareerNodeId, CareerRoleSetting>>;
}

export interface ModelCatalogEntry {
  id: string;
  label?: string;
  note?: string;
}

export interface ProviderModelCatalog {
  providerId: string;
  runtimeTarget: AgentRuntimeTarget;
  wslDistribution?: string;
  source: 'codex-models-cache' | 'claude-stats-cache' | 'opencode-cli' | 'openrouter-api' | 'none';
  models: ModelCatalogEntry[];
  currentModel?: string;
  supportsCustom: boolean;
  note?: string;
}

export interface AgentConfigProfile {
  privacy?: { name: boolean; address: boolean; contact: boolean; extra: string };
  schemaVersion: 2;
  profileId: string;
  updatedAt: string;
  providers: AgentProviderConfigProfile[];
  budgets: {
    warningAtPercent: number;
    maxTotalTokens?: number;
    maxToolCalls?: number;
    maxRunDurationMs?: number;
    maxCostMicros?: { amountMicros: number; currency: string };
  };
  features: {
    codexAppServerExperimental: boolean;
    multiAgentExperimental: boolean;
    realtimeWebSocketExperimental: boolean;
    rawProviderLogs: boolean;
  };
}

export interface AgentConfigProfileView {
  profile: AgentConfigProfile;
  source: 'primary' | 'last_known_good';
  migratedFrom?: 1;
  primaryError?: string;
}

export interface AgentRunRequest {
  providerId: string;
  prompt: string;
  runtimeTarget: AgentRuntimeTarget;
  wslDistribution?: string;
  /** Exact UI-selected installation; validated server-side against live discovery. */
  installation?: { version: string; executable: string };
  workspaceMode: AgentWorkspaceMode;
  network: boolean;
  applicationCaseId?: string;
  parentRunId?: string;
  workflowId?: 'guided-job-analysis' | 'evidence-application-package' | 'employer-response-triage' | 'application-next-actions';
  budget: { wallTimeMinutes: number; maxOutputMiB: number };
}

export interface AgentWorkflow {
  id: NonNullable<AgentRunRequest['workflowId']>;
  version: string;
  title: string;
  description: string;
  requiredScope: 'search_profile' | 'application_case' | 'company';
  producesSuggestionsOnly: true;
  prohibitedActions: string[];
}

export interface AgentRunPreflightNotice {
  code: string;
  field?: string;
  message: string;
}

export interface AgentRunPreflight {
  contract: 'agent-run-preflight';
  contractVersion: '1.0';
  capturedAt: string;
  ready: boolean;
  blockers: AgentRunPreflightNotice[];
  warnings: AgentRunPreflightNotice[];
  provider: {
    id: string;
    name: string;
    available: boolean;
    installation?: {
      runtimeTarget: AgentRuntimeTarget;
      distribution?: string;
      version?: string;
      adapterVersion?: string;
      support: AgentProviderInstallation['support'];
      authStatus?: AgentProviderInstallation['authStatus'];
    };
    source: 'server_discovery';
  };
  runtime: { runtimeTarget: AgentRuntimeTarget; distribution?: string; supported: boolean };
  workspace: { ownership: 'server'; mode: AgentWorkspaceMode; supported: boolean; pathDisclosed: false };
  workflow?: Pick<AgentWorkflow, 'id' | 'version' | 'title' | 'requiredScope' | 'producesSuggestionsOnly' | 'prohibitedActions'>;
  data: {
    declaredScope: 'workspace' | AgentWorkflow['requiredScope'];
    selectedApplicationCaseCount: 0 | 1;
    categories: Array<{
      kind: 'search_preference' | 'job' | 'application_case' | 'candidate_claim' | 'mail' | 'company' | 'tracking_event';
      availability: 'included' | 'conditional' | 'unknown_until_start' | 'not_wired';
      trust: 'local' | 'untrusted';
      maxItems?: number;
    }>;
    exactSourceCount: number | null;
    maxContextCharacters: number;
    actualManifestAvailableAfterStart: true;
  };
  tools: {
    policy: 'deny_by_default';
    allowedRootMcpTools: string[];
    allowlistComplete: boolean;
    providerTooling: 'server_owned_dynamic_tools' | 'prompt_context_only';
    providerToolNamesExposed: boolean;
    prohibitedActions: string[];
  };
  network: {
    requested: boolean;
    effective: 'disabled';
    enforced: boolean;
    trustedHostServices: Array<{
      id: string;
      executionIsolation: 'trusted-host';
      agentAccessible: false;
      invocation: 'root_before_agent';
    }>;
  };
  limits: {
    requested: AgentRunRequest['budget'];
    effective: {
      wallTimeMs: number;
      idleTimeMs: number;
      totalOutputBytes: number;
      stdoutBytes: number;
      stderrBytes: number;
      maxInputBytes: number;
    };
  };
  scheduling?: {
    queueDepth: number;
    active: number;
    limits: AgentQueueLimits;
  };
}

export interface AgentUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  totalTokens?: number;
  toolCalls?: number;
  durationMs?: number;
  cost?: number;
  currency?: string;
}

export interface AgentApproval {
  id: string;
  kind: string;
  title?: string;
  description?: string;
  risk?: 'low' | 'medium' | 'high' | 'critical' | string;
  requestedAt?: string;
  expiresAt?: string;
  target?: string;
  diff?: string;
  expectedRevision?: number;
  status?: 'pending' | 'approved' | 'denied' | 'expired';
  decision?: 'approve' | 'deny';
  summary?: string;
}

export interface AgentRunEvent {
  sequence: number;
  type: string;
  timestamp: string;
  correlationId?: string;
  message?: string;
  level?: 'debug' | 'info' | 'warning' | 'error';
  data?: Record<string, unknown>;
}

export interface AgentRun {
  id: string;
  providerId: string;
  status: AgentRunStatus;
  request: AgentRunRequest;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  usage?: AgentUsage;
  pendingApprovals?: AgentApproval[];
  output?: string;
  error?: string;
  lastEventSequence?: number;
  parentRunId?: string;
  /** Optional immutable provenance fields. Older server contracts omit them; the UI labels that gap explicitly. */
  providerVersion?: string;
  workflowVersion?: string;
  policyVersion?: string;
  contextSummary?: { scope?: string; sourceCount?: number; redactedHash?: string };
}

export interface AgentRunEventsPage {
  events: AgentRunEvent[];
  nextAfter: number;
}

export interface AgentArtifactProvenance {
  runId: string; provider: string; providerVersion: string; adapterVersion: string;
  templateId: string; templateVersion: string; workflowId?: string; workflowVersion?: string;
  applicationCaseId?: string; applicationCaseRevision?: number; jobId?: string; companyKey?: string;
  mailId?: string; documentRevisionId?: string; workspaceRootId?: string;
  identityMode: 'none' | 'real' | 'incognito'; claimIds?: string[]; reviewIds?: string[];
}

export interface AgentArtifactRecord {
  schemaVersion: 1; id: string; kind: string; sha256: string; bytes: number; mediaType: string;
  createdAt: string; updatedAt: string; revision: number;
  lifecycle: 'proposed' | 'approved' | 'used' | 'rejected';
  relativePath?: string; provenance: AgentArtifactProvenance;
  review?: { decision: 'approved' | 'rejected'; actor: string; occurredAt: string };
  adoption?: { sourceReference: string; occurredAt: string };
  contentState?: 'available' | 'deleted'; contentDeletedAt?: string;
}

export interface AgentArtifactContent {
  id: string; sha256: string; mediaType: string; content: string;
}

export interface AgentArtifactAdoptionResult {
  artifact: AgentArtifactRecord;
  documentRevisionId: string;
}

export interface EmployerResponseTriageProposalProjection {
  contract: 'employer-response-triage-proposal'; contractVersion: '1.0'; sha256: string;
  proposal: {
    schemaVersion: 1; classification: 'interview' | 'rejection' | 'request' | 'info' | 'offer' | 'other'; confidence: number;
    selectedMailId: string; sourceReferences: string[];
    caseCandidates: Array<{ caseId: string; confidence: number; reason: string; sourceReferences: string[] }>;
    appointment?: { start: string; end: string; timeZone: string; location: string; sourceReferences: string[] };
    followUp?: { dueAt: string; timeZone: string; reason: string; sourceReferences: string[] };
    replyDraft?: { subject: string; body: string; language: 'de' | 'en'; sourceReferences: string[] };
  };
}

export interface ApplicationNextActionsProposalProjection {
  contract: 'application-next-actions-proposal'; contractVersion: '1.0'; sha256: string;
  proposal: {
    schemaVersion: 1; companyKey: string;
    suggestions: Array<{
      id: string; applicationCaseId: string; kind: 'follow_up' | 'status_review' | 'document_review' | 'duplicate_warning' | 'deadline';
      title: string; reason: string; confidence: number; sourceReferences: string[]; dueAt?: string;
    }>;
    conflicts: Array<{
      id: string; kind: 'duplicate_application' | 'status_disagreement' | 'timeline_overlap' | 'document_disagreement' | 'deadline_collision';
      applicationCaseIds: string[]; reason: string; sourceReferences: string[];
    }>;
  };
}

export type AgentOrchestrationStatus = 'queued' | 'running' | 'waiting_for_gate' | 'cancelling' | 'cancelled' | 'succeeded' | 'failed' | 'orphaned';
export type AgentOrchestrationGate = 'user_input' | 'approval' | 'evidence_complete' | 'review_complete';
export type AgentOrchestrationNodeStatus = 'pending' | 'queued' | 'running' | 'retrying' | 'succeeded' | 'failed' | 'cancelled' | 'policy_blocked' | 'skipped' | 'orphaned';

export interface AgentOrchestrationArtifactReference {
  outputRef: string; artifactId: string; runId: string; sha256: string; lifecycle: 'proposed';
}

export type AgentOrchestrationConflictStrategy = 'accept_complementary' | 'select_variant';

export interface AgentOrchestrationConflictVariant {
  sourceNodeId: string; sourceRole: string; outputRef: string; runId: string; artifactId: string; sha256: string;
}

export interface AgentOrchestrationConflictResolution {
  strategy: AgentOrchestrationConflictStrategy; resolverId: string; resolutionReference: string;
  selectedArtifactId?: string; resolvedAt: string; resolvedAgainstRevision: number; variantsSha256: string;
}

export interface AgentOrchestrationConflict {
  id: string; targetNodeId: string; kind: 'ats_style_fan_in'; status: 'equivalent' | 'unresolved' | 'resolved';
  requiresDomainResolution: boolean; variantsSha256: string; variants: AgentOrchestrationConflictVariant[];
  resolution?: AgentOrchestrationConflictResolution;
}

export interface AgentOrchestrationRecord {
  schemaVersion: 1; id: string; revision: number; workflowId: AgentWorkflow['id']; workflowVersion: string; providerId: string;
  status: AgentOrchestrationStatus; producesSuggestionsOnly: true; promptSha256: string; redactedSummary: string;
  scope: {
    applicationCaseId?: string; applicationCaseRevision?: number; jobId?: string; companyKey?: string; mailId?: string;
    documentRevisionId?: string; workspaceRootId?: string; identityMode: 'none' | 'real' | 'incognito';
  };
  resolvedGates: Array<{ nodeId: string; gate: AgentOrchestrationGate; authority: 'server_evidence' | 'server_revision_confirmation'; bindingSha256: string }>;
  unresolvedGates: Array<{ nodeId: string; gate: AgentOrchestrationGate }>;
  conflicts?: AgentOrchestrationConflict[];
  nodes: Array<{
    nodeId: string; role: string; dependsOn: string[]; status: AgentOrchestrationNodeStatus; estimateMs?: number; timeoutMs?: number; previousTimeoutMs?: number; budget?: {wallTimeMs:number}; attempts: number; runIds: string[];
    inputDigests: Record<string, string>; artifacts: AgentOrchestrationArtifactReference[]; failureCategory?: string; reason?: string;
  }>;
  nodeRunIds: Record<string, string[]>; artifactRefs: AgentOrchestrationArtifactReference[];
  budget: { wallTimeMs: number; tokens: number; costMicros: number; toolCalls: number; iterations: number };
  createdAt: string; updatedAt: string; finishedAt?: string; failureReason?: string;
  recovery?: { recoveredAt: string; processAdoptionAllowed: false; reason: 'server_restart_no_pid_adoption' };
  providerInstallation?: { runtimeTarget: string; wslDistribution?: string; version: string; executable: string };
  /** Frozen per-role execution configuration; later profile changes never rewrite it. */
  runConfig?: {
    workflowVersion: string; providerId: string; runtimeTarget: AgentRuntimeTarget; wslDistribution?: string;
    model?: string; profile?: string; frozenAt: string;
  };
  reusedFrom?: string;
  retryOf?: { orchestrationId: string; nodeId: string };
  clarifications?: true;
  finalizerQuestions?: {
    nodeId: string; runId: string;
    tone?: AnswerTone;
    questions: Array<{ id: string; question: string; why?: string; suggestion?: string }>;
    askedAt: string;
  };
}

export interface FinalizerAnswer {
  id: string;
  question: string;
  answer: string;
}

export interface AgentNodeRetryRefinement {
  instructions?: string;
  includePreviousVersion?: boolean;
  answers?: FinalizerAnswer[];
}

export interface AgentOrchestrationConfirmationInput {
  review?: { documentRevisionId: string; expectedSha256: string; confirmed: true };
  userInput?: { confirmed: true };
}

export interface AgentOrchestrationConflictResolutionRequest {
  expectedRevision: number; variantsSha256: string; strategy: AgentOrchestrationConflictStrategy;
  selectedArtifactId?: string; confirmed: true;
}

export type DocumentVariantReference =
  | {slot:'A'|'B';id:string;sha256:string}
  | (DocumentPair & {slot:'Mitte';id:string;revision:number});
export interface DocumentRevisionRequest { variants: DocumentVariantReference[]; instruction: string }
export interface AgentOrchestrationCreateRequest {
  reuseFrom?: string;
  finalizerAnswers?: Record<string,string>;
  variants?: DocumentVariantReference[];
  workflowId: AgentWorkflow['id']; providerId: string; prompt: string; runtimeTarget: AgentRuntimeTarget; wslDistribution?: string;
  /** Exact UI-selected installation; validated server-side against live discovery. */
  installation?: { version: string; executable: string };
  /** Enables the bounded finalizer clarification round (guided for cover letters). */
  clarifications?: boolean;
  answerTone?: AnswerTone;
  applicationCaseId?: string; mailId?: string; documentRevisionId?: string;
}

export type AgentQueueBlockReason = 'global_limit' | 'provider_limit' | 'workspace_limit' | 'owner_limit';

export interface AgentQueueLimits {
  global: number;
  perProvider: number;
  perWorkspace?: number;
  perOwner?: number;
  queuedGlobal?: number;
  queuedPerWorkspace?: number;
  queuedPerOwner?: number;
}

export interface AgentQueueEntry {
  runId: string;
  provider: string;
  workspaceRoot: string;
  ownerId?: string;
  position: number;
  basePriority: number;
  effectivePriority: number;
  waitMs: number;
  blockedBy: AgentQueueBlockReason[];
}

export interface AgentQueueSnapshot {
  capturedAt: string;
  depth: number;
  active: number;
  limits: AgentQueueLimits;
  activeByProvider: Record<string, number>;
  activeByWorkspace: Record<string, number>;
  activeByOwner: Record<string, number>;
  queue: AgentQueueEntry[];
}

export type AgentRecoveryDecision = 'cleanup' | 'resume';

export interface AgentRecoveryLeaseView {
  runId: string;
  operatorId: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface AgentRecoveryLease extends AgentRecoveryLeaseView {
  leaseId: string;
}

export interface AgentRecoveryRun {
  runId: string;
  state: AgentRunStatus;
  provider: string;
  providerSessionPresent: boolean;
  processAdoptionAllowed: false;
  allowedDecisions: AgentRecoveryDecision[];
  lease?: AgentRecoveryLeaseView;
}

export interface AgentRecoverySnapshot { runs: AgentRecoveryRun[]; }

export interface AgentRecoveryResolution {
  resolved: AgentRun;
  replacement?: AgentRun;
}
