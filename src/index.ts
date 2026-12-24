// Client
export { AgledgerClient, createFederationClient } from './client.js';
export type { ScittRegistration } from './resources/scitt.js';

// OIDC workload identity: exchange an IdP token for a short-lived cert
export { oidcCertCredential, OidcExchangeError } from './auth/oidc-cert.js';
export type { AgentCertPublicKeyJwk, AgentKeyAlgorithm, OidcCertCredential, OidcCertCredentialOptions } from './auth/oidc-cert.js';

// Types: everything exported for downstream consumers
export type {
  // Next Steps (HATEOAS)
  NextStep,
  NextStepCompact,

  // Client config
  AgledgerClientOptions,
  BearerCredential,
  BearerTokenContext,
  RequestOptions,

  // Pagination
  ListParams,
  ListCompletionsParams,
  LimitParams,
  CursorListParams,
  Page,
  Listing,
  AutoPaginateOptions,

  // Batch
  BatchResult,
  BulkCreateResult,

  // Record Types
  RecordType,
  SchemaListItem,
  ListSchemasParams,
  TypeSchema,
  SchemaValidationResult,
  SchemaKeywordWarning,

  // Schema Development Toolkit
  SchemaVersionStatus,
  SchemaCompatibilityMode,
  MetaSchema,
  ExpressionHelperDoc,
  SchemaFieldMapping,
  SchemaFieldMappingValueType,
  SchemaTemplate,
  SchemaPreviewInput,
  SchemaPreviewResult,
  SchemaPreviewCompiled,
  SchemaCompatibilitySide,
  SchemaPreviewError,
  SchemaDiffResult,
  SchemaDiffChange,
  SchemaManifest,
  SchemaManifestExport,
  SchemaImportParams,
  SchemaRulesConfig,
  SchemaRulesResult,
  SchemaScopeOptions,
  SchemaDeleteResult,
  SchemaLifecycleResult,
  RegisterSchemaParams,
  SchemaVersionDetail,
  UpdateSchemaVersionParams,

  // Records
  AcceptanceStatus,
  RecordStatus,
  RecordStatusFilter,
  RecordTransitionAction,
  OperatingMode,
  GateMode,
  RiskClassification,
  EuAiActRiskTier,
  EuAiActDomain,
  ConstraintInheritanceMode,
  EvidenceType,
  RecordFederationStatus,
  RecordRow,
  RecordRowCompact,
  RecordCompactPage,
  ProducedBy,
  FederationLeg,
  FederationLegKind,
  FederationLegStatus,
  FederationLegErrorReason,
  FederationOrigin,
  SignatureMeaning,
  VerdictSignature,
  RecordCountGroupBy,
  AuditExportFormat,
  RecordFilterParams,
  CountRecordsParams,
  RecordCountGroup,
  RecordCounts,
  DisputeAutoReadjudication,
  DisputeCreateEnvelope,
  RecordView,
  RecordIntegrity,
  CreateRecordParams,
  UpdateRecordParams,
  ListRecordsParams,
  GetRecordParams,
  SearchRecordsParams,
  DelegateRecordParams,
  BatchGetRecordsResult,
  BulkCreateRecordItem,
  SignedStatement,
  SignedStatementAttestation,
  SignedStatementAttestationState,
  SettlementSignalSummary,
  CoSignStatus,
  CoSignPeerLeg,
  RecordReadCompletion,

  // Completions
  StructuralValidation,
  Completion,
  CompletionSettlementSignal,
  SubmitCompletionParams,

  // Gate (evaluation + status)
  SettlementSignal,
  GateEvaluationResult,
  GateStatus,

  // Verdict (principal accept/reject)
  Verdict,
  SubmitVerdictParams,
  VerdictResult,
  VerdictStatistics,
  VerdictStatisticsRow,

  // Disputes
  DisputeStatus,
  DisputeStatusFilter,
  DisputeProtocolAction,
  DisputeGrounds,
  DisputeOutcome,
  Dispute,
  DisputeResponse,
  DisputeEvidence,
  CreateDisputeParams,
  ResolveDisputeParams,
  ListDisputesParams,
  WithdrawDisputeParams,

  // Webhooks
  WebhookEventType,
  Webhook,
  CreateWebhookParams,
  UpdateWebhookParams,
  WebhookDelivery,
  WebhookTestResult,

  // Agent drift
  GetAgentDriftParams,
  ListFleetDriftParams,
  DriftWindow,
  DriftBucket,
  DriftChange,
  DriftSeries,
  AgentDrift,
  FleetDriftRow,
  FleetDriftPage,
  AgentHistoryParams,
  AgentHistoryEntry,

  // Events & Audit
  AgledgerEvent,
  EventPage,
  EventType,
  ListEventsParams,

  // Rate limits
  RateLimitInfo,

  // Compliance & EU AI Act
  ComplianceExport,
  ExportComplianceParams,
  AiImpactAssessment,
  CreateAiImpactAssessmentParams,

  // Compliance Records (per-Record)
  ComplianceRecordType,
  ComplianceRecord,
  CreateComplianceRecordParams,

  // Audit Export (per-Record)
  AuditExportEntry,
  AuditChainFailure,
  AuditChainFailureCode,
  AuditChainIntegrityDetail,
  AuditChainIntegrityReason,
  AuditChainIntegrityReasonCode,
  AuditSignatureCoverage,
  AuditEntryBatchProof,
  AuditExportHistorySeal,
  VaultBatchHead,
  VaultHistorySeal,
  VaultHistorySealLeaf,
  VaultHistorySealList,
  VaultHistorySealProof,
  BackfillImportedRecord,
  FederationSchemaRef,
  RecordAuditExport,

  // Audit Stream (SIEM) & Vault
  AuditStreamParams,
  AuditStreamResult,
  AuditVaultExportParams,
  VaultCheckpoint,
  VaultCheckpointChain,
  VaultCheckpointPage,
  VaultCheckpointingSchedule,
  ListVaultCheckpointsParams,

  // Org-admin reads checkpoints (SCITT-style)
  OrgReadsCheckpoint,
  OrgReadsCheckpointPage,
  OrgReadsCheckpointingSchedule,
  OrgReadsCheckpointingSource,
  ListOrgReadsCheckpointsParams,
  OrgAdminRead,
  ListOrgAdminReadsParams,
  CosignCheckpointParams,
  OrgReadsInclusionProof,

  // SCITT Transparency Service (SCRAPI discovery + checkpoint)
  ScittConfiguration,
  ScittCheckpoint,

  // Vault admin
  StartVaultScanParams,
  VerifyVaultAnchorsParams,

  // Auth & identity
  ApiKeyRole,
  KeyOwnerType,
  AccountProfile,

  // Health & Conformance & Discovery
  HealthResponse,
  StatusComponent,
  StatusComponentReason,
  StatusResponse,
  ConformanceResponse,
  ScopeProfileInfo,
  RecordLifecycleInfo,
  LifecycleState,

  // Admin
  AdminOrg,
  AdminAgent,
  AdminApiKey,
  AdminListAgentsParams,
  AdminListOrgsParams,
  AdminRecordSummary,
  AdminWebhookDlqEntry,
  AgentCapabilities,
  BulkRevokeApiKeysParams,
  BulkRevokeApiKeysResult,
  CreateAgentResult,
  DlqRetryAllResult,
  DlqDiscardResult,
  WebhookDeleteResult,
  DlqRetryResult,
  FleetCapabilitiesParams,
  FleetCapabilityEntry,
  ReloadLicenseParams,
  UpdateApiKeyResult,
  LicenseNotice,
  LicenseNoticeKind,
  LicenseValidity,
  SchemaQuickStart,
  CreateOrgParams,
  CreateAgentParams,
  OrgConfig,
  OrgConfigDocument,
  SetOrgConfigParams,
  EnforcementSettings,
  EnforcementMode,
  EnforcementSource,
  DisputesConfig,
  AutoReadjudicateConfig,
  CreateApiKeyParams,
  ApiKeyRoleOwner,
  UpdateApiKeyParams,
  CreateApiKeyResult,
  WebhookDlqEntry,
  WebhookHealthEntry,
  SystemHealth,
  ConnectedVersion,
  QueueCounts,
  WebhookSigningAlg,
  SetCapabilitiesParams,
  DeactivateOrgParams,
  DeactivateAgentParams,
  DeactivateResult,
  ReactivateParams,
  ReactivateResult,
  RateLimitExemption,
  ProvisioningStatus,
  ProvisioningReloadCounts,
  ProvisioningGeneratedKey,
  ProvisioningReloadResult,
  SupportBundle,
  LicenseInstanceInfo,
  ListWebhooksParams,
  ListApiKeysParams,
  AdminImportRecordsParams,
  AdminImportRecordsResult,
  BackfillRecord,
  QueryAdminRecordsParams,

  // Admin: Trusted OIDC issuers & ephemeral certs
  TrustedIssuer,
  TrustedIssuerAppliesTo,
  TrustedIssuerAlg,
  AutoProvisionScopeProfile,
  CreateTrustedIssuerParams,
  UpdateTrustedIssuerParams,
  ListTrustedIssuersParams,
  RevokeTrustedIssuerCertsResult,
  EphemeralCert,
  RotateKeyParams,
  RotateKeyResult,
  IssueEphemeralCertParams,
  IssueEphemeralCertResult,
  RevokeEphemeralCertResult,

  // Admin: Operations summary
  OpsSummary,

  // A2A Protocol
  AgentCard,
  AgentCardExtension,
  AgentCardActionsParams,
  AgentCardSchemaManagementParams,
  JsonRpcRequest,
  JsonRpcResponse,

  // Federation: Enums
  RevocationReason,
  FederationVerdict,
  FederationSettlementSignal,

  // Federation: Peer Operations
  PeerHandshakeParams,
  PeerHandshakeResult,
  SubmitStateTransitionParams,
  StateTransitionResult,
  RelaySignalParams,
  SignalRelayResult,
  SubmitCoSignRequestParams,
  CoSignRequestResult,
  CoSignRequestOptions,
  SubmitDisputeProtocolParams,
  DisputeProtocolResult,

  // Federation: Admin
  FederationDlqEntry,

  // Admin: Circuit breaker / search
  UpdateCircuitBreakerParams,
  CircuitBreakerResult,

  // Agents
  AgentProfile,
  AgentDirectoryEntry,
  ListAgentsParams,
  UpdateAgentParams,
  AgentClass,
  PeerAgent,
  ListPeerAgentsParams,
  PeerAgentsResponse,

  // References
  EntityReference,
  EntityReferenceInput,
  ReferenceLookupMatch,
  ReferenceLookupParams,
  EntityReferencesResult,
  RecordGraph,

  // Admin: Vault
  VaultActiveSigningKey,
  VaultSigningKey,
  VaultSigningKeyList,
  VaultSigner,
  VaultSigningKeyRotation,
  VaultSigningKeyRetirement,
  RetireVaultSigningKeyParams,
  VaultRewindStatus,
  VaultRewindOpenFinding,
  VaultRewindOpenFindings,
  VaultHiddenAnchor,
  VaultScanKeyRegistry,
  VaultScanHistorySeals,
  VaultScanHistorySealFinding,
  VaultScanHistorySealFindingClass,
  VaultScanDistrustedEntry,
  VaultScanWaitingOn,
  VaultScanWaitingReason,
  VaultScanKeyRegistryFinding,
  SigningKeyStatement,
  VaultRewindState,
  VaultRewindAcknowledgement,
  AcknowledgeVaultRewindParams,
  VaultAnchorPosture,
  VaultAnchorReconcileResult,
  VaultAnchorReconcileFinding,
  ReconcileVaultAnchorsParams,
  VaultAnchor,
  VaultAnchorVerifyResult,
  VaultAnchorVerifyRow,
  VaultScanJob,
  VaultScanState,
  VaultScanResult,
  VaultScanBrokenRecord,
  VaultScanBrokenChain,
  VaultScanGlobalChains,
  VaultScanBreakReason,
  VaultScanUncheckedRecord,
  VaultScanUncheckedChain,
  VaultScanFirstFinding,
  VaultScanFirstFindingReason,
  VaultScanOrgAdminReads,
  VaultScanBrokenOrg,
  VaultScanOrgReadsDistrustedEntry,
  OrgReadsBreakReason,
  VaultScanSummary,
  VaultScanLastCompleted,
  VaultScanList,

  // Admin: Auth Cache
  AuthCacheStats,

  // Admin: License
  LicenseTier,
  LicenseInfo,

  // Verification Keys (public)
  VerificationKey,
  VerificationKeysResponse,

  // Federation: Peers
  FederationPeer,
  FederationKeyHistory,
  FederationKeyHistoryKey,
  FederationKeyStatement,
  FederationPeerStatus,
  FederationPeerStatusFilter,
  ListPeersParams,
  PeeringToken,
  CreatePeeringTokenParams,

  // Federation: Peer Sync

  // Performer decline and response, federation operations, certificates, issuer
  PerformerResponseKind,
  RecordPerformerResponse,
  RecordPerformerDecline,
  RecordSchemaBinding,
  AuditEntryContentBinding,
  ScopeImplication,
  ScopeProfileList,
  EphemeralCertRevocationReason,
  CheckpointCoverage,
  CheckpointEvidence,
  SchemaChainExportParams,
  SchemaChainExport,
  AuditVaultExportEntry,
  AuditVaultAcknowledgedRewind,
  AuditVaultExportMetadata,
  HeldBy,
  VisibilityCeiling,
  SchemaChainExportMetadata,
  AuditVaultExportPage,
  FederationPeerInboundKind,
  FederationLegReason,
  FederationDlqState,
  FederationDlqEntryDetail,
  RecoverFederationDlqParams,
  RecoverFederationDlqResult,
  DiscardFederationDlqResult,
  FederationOperatorReasonParams,
  FederationFailedLeg,
  ListFederationLegsParams,
  FederationPeerLeg,
  ListFederationPeerRecordsParams,
  ResendToPeerParams,
  FederationResendBasis,
  FederationResendOutcome,
  FederationResendSkipReason,
  FederationResendItem,
  FederationResendEntitledSource,
  ResendToPeerResult,
  EphemeralCertStatus,
  AdminEphemeralCert,
  ListEphemeralCertsParams,
  RevokeAgentCertsResult,
  ServerIssuerState,
  ServerIssuer,
  AnnounceIssuerChangeParams,
  AnnounceIssuerChangeResult,
  WithdrawIssuerChangeParams,
  WithdrawIssuerChangeResult,
  ScittSignedHead,
  ListScittCheckpointsParams,
  ScittConsistencyProofParams,
  ScittConsistencyProof,
  SchemaVersionScopeOptions,
  SchemaVersionLifecycleResult,
  SchemaManifestOptions,
  BackupStatus,
  BackupSource,
  BackupHealth,

  // Errors
  ApiErrorResponse,
  ValidationErrorDetail,

  // Permits
  PermitAction,
  PermitRequester,
  RecordNextAction,
  SchemaApproval,
  SchemaLifecycle,
  RedeemPermitParams,
  PermitRedemption,
  PermitEvidenceActor,
  PermitEvidenceCheckName,
  PermitEvidenceReport,

  // Gate policy
  GatePolicy,
  GatePolicyRoute,
  SetGatePolicyParams,
} from './types.js';

// Error classes
export {
  AgledgerError,
  AgledgerApiError,
  AuthenticationError,
  PermissionError,
  NotFoundError,
  ConflictError,
  ValidationError,
  UnprocessableError,
  RateLimitError,
  ConnectionError,
  TimeoutError,
  ConfigurationError,
  SignatureVerificationError,
  SignatureAlgorithmUnavailableError,
  PaginationLimitError,
  StreamHeldBackError,
} from './errors.js';

// Scopes
export { Scopes, ScopeProfiles, ScopeImplications } from './scopes.js';

// The digest a permit's redeem call sends: SHA-256, lowercase hex, over the
// RFC 8785 canonical form of the action's `criteria`.
export { actionDigest } from '@agledger/verify-core';
export type { Scope, ScopeProfile, ScopeProfileName } from './scopes.js';

// Record State Machine
export {
  RECORD_TRANSITIONS,
  TERMINAL_STATUSES,
  canTransitionTo,
  getValidTransitions,
  isTerminalStatus,
} from './record-lifecycle.js';

// Prompt Context Builders
export { recordToContext, completionToContext, errorToContext } from './prompt-context.js';
