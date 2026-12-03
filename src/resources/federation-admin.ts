import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  RequestOptions,
  Page,
  FederationPeer,
  ListPeersParams,
  PeeringToken,
  CreatePeeringTokenParams,
  FederationDlqEntry,
  FederationDlqEntryDetail,
  ListFederationDlqParams,
  RecoverFederationDlqParams,
  RecoverFederationDlqResult,
  DiscardFederationDlqResult,
  FederationOperatorReasonParams,
  FederationFailedLeg,
  ListFederationLegsParams,
  FederationPeerLeg,
  ListFederationPeerRecordsParams,
  ResendToPeerParams,
  ResendToPeerResult,
  NextStep,
} from '../types.js';

/**
 * Federation admin surface: operator-side management of peer Servers
 * and the federation outbound DLQ. Requires the `admin` role.
 */
export class FederationAdminResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create a single-use peering token for peer-to-peer federation setup,
   * bound at mint to the peer's hub id and to the local org its records
   * project into. Refused with 404 when `boundOrgId` is not a local org and
   * 409 when a peer is already registered under `peerHubId`.
   */
  createPeeringToken(
    params: CreatePeeringTokenParams,
    options?: RequestOptions,
  ): Promise<PeeringToken> {
    return this.http.post<PeeringToken>('/federation/v1/admin/peering-tokens', params, options);
  }

  /** List all peer Servers known to this instance. */
  listPeers(
    params?: ListPeersParams,
    options?: RequestOptions,
  ): Promise<Page<FederationPeer>> {
    return this.http.getPage<FederationPeer>('/federation/v1/admin/peers', params as Record<string, unknown>, options);
  }

  /** Get details for a specific peer Server. Takes `peerHubId`, not `peerId`. */
  getPeer(
    peerHubId: string,
    options?: RequestOptions,
  ): Promise<FederationPeer> {
    return this.http.get<FederationPeer>(path`/federation/v1/admin/peers/${peerHubId}`, undefined, options);
  }

  /** Revoke a peer Server (irreversible). */
  revokePeer(
    peerHubId: string,
    params: { reason: string },
    options?: RequestOptions,
  ): Promise<{ revoked: true; nextSteps?: NextStep[] }> {
    return this.http.post(path`/federation/v1/admin/peers/${peerHubId}/revoke`, params, options);
  }

  /** Permanently remove a revoked peer's record. */
  deletePeer(
    peerHubId: string,
    options?: RequestOptions,
  ): Promise<{ deleted: true; peerHubId: string; nextSteps?: NextStep[] }> {
    return this.http.delete(path`/federation/v1/admin/peers/${peerHubId}`, undefined, options);
  }

  /**
   * List failed outbound federation messages in the dead-letter queue. Filter by
   * `peerHubId` and `recordId`.
   */
  listDlq(
    params?: ListFederationDlqParams,
    options?: RequestOptions,
  ): Promise<Page<FederationDlqEntry>> {
    return this.http.getPage<FederationDlqEntry>('/federation/v1/admin/dlq', params as Record<string, unknown>, options);
  }

  /**
   * Read one dead-lettered outbound job by id: its leg's attempts and last
   * error, whether it still waits, and once settled what settled it.
   */
  getDlqEntry(id: string, options?: RequestOptions): Promise<FederationDlqEntryDetail> {
    return this.http.get<FederationDlqEntryDetail>(path`/federation/v1/admin/dlq/${id}`, undefined, options);
  }

  /**
   * Rule one dead-lettered job out of delivery. The legs it names are given up
   * with reason `operator_discarded`, a signed `FEDERATION_DELIVERY_FAILED`
   * entry with `abandoned: true` goes on the record's chain, and the entry
   * leaves the DLQ. `reason` is optional (max 500 characters).
   */
  discardDlq(
    id: string,
    params: FederationOperatorReasonParams = {},
    options?: RequestOptions,
  ): Promise<DiscardFederationDlqResult> {
    return this.http.post<DiscardFederationDlqResult>(path`/federation/v1/admin/dlq/${id}/discard`, params, options);
  }

  /**
   * Recover stuck or failed outbound federation jobs, optionally narrowed to
   * one peer (`peerHubId`) or record (`recordId`). `{ dryRun: true }` changes
   * nothing: it answers `recovered: 0` and reports how many jobs are eligible
   * in `inspected`. `superseded` counts jobs a newer dispatch of the same leg
   * replaced.
   */
  recoverDlq(
    params: RecoverFederationDlqParams = {},
    options?: RequestOptions,
  ): Promise<RecoverFederationDlqResult> {
    return this.http.post<RecoverFederationDlqResult>('/federation/v1/admin/dlq/recover', params, options);
  }

  /**
   * List outbound legs that did not reach their peer (one record, one peer,
   * one kind), oldest first: legs out of retries, legs the peer refused for
   * good, legs dropped with a revoked peer, expired signals and given-up dead
   * letters. Filter by `peerHubId`, `recordId`, `kind` and `reason`. `total` is
   * the unfiltered count.
   */
  listLegs(params?: ListFederationLegsParams, options?: RequestOptions): Promise<Page<FederationFailedLeg>> {
    return this.http.getPage<FederationFailedLeg>('/federation/v1/admin/legs', params as Record<string, unknown>, options);
  }

  /**
   * List what this Server shared with one peer: every leg it wrote for it, with
   * its delivery status, oldest first. Filter by `status`, `kind` and
   * `recordId`. A record with no leg here was never sent to the peer.
   */
  listPeerRecords(
    peerHubId: string,
    params?: ListFederationPeerRecordsParams,
    options?: RequestOptions,
  ): Promise<Page<FederationPeerLeg>> {
    return this.http.getPage<FederationPeerLeg>(
      path`/federation/v1/admin/peers/${peerHubId}/records`,
      params as Record<string, unknown>,
      options,
    );
  }

  /**
   * Hold outbound delivery to an active peer, for maintenance on either side.
   * Held legs spend no retries and do not dead-letter. `reason` is optional
   * (max 500 characters). End it with {@link resumePeer}.
   */
  pausePeer(
    peerHubId: string,
    params: FederationOperatorReasonParams = {},
    options?: RequestOptions,
  ): Promise<FederationPeer> {
    return this.http.post<FederationPeer>(path`/federation/v1/admin/peers/${peerHubId}/pause`, params, options);
  }

  /**
   * End a pause. Held legs are delivered within about 300 seconds, each
   * record's in its original order. Only a paused peer can be resumed.
   */
  resumePeer(peerHubId: string, options?: RequestOptions): Promise<FederationPeer> {
    return this.http.post<FederationPeer>(path`/federation/v1/admin/peers/${peerHubId}/resume`, {}, options);
  }

  /**
   * Re-send to one active or paused peer what each record it is owed holds now
   * and the peer does not: the current status, the latest Settlement Signal and
   * the latest dispute. `{ dryRun: true }` lists what would be sent. Page with
   * `cursor`.
   */
  resendToPeer(
    peerHubId: string,
    params: ResendToPeerParams = {},
    options?: RequestOptions,
  ): Promise<ResendToPeerResult> {
    return this.http.post<ResendToPeerResult>(path`/federation/v1/admin/peers/${peerHubId}/resend`, params, options);
  }

  /**
   * This instance's federation identity: the hub id a peer must be given, the
   * handshake signing key, and whether it can complete a handshake at all.
   * `instanceId` is null and `configured` false until the Server has both a
   * UUID hub id and a signing key; `nextSteps` names what is missing.
   */
  getInstance(options?: RequestOptions): Promise<{
    instanceId: string | null;
    configured: boolean;
    /** SPKI-DER, base64. The peer verifies this Server's signed messages against it. */
    signingPublicKey?: string | null;
    nextSteps: NextStep[];
  }> {
    return this.http.get('/federation/v1/admin/instance', undefined, options);
  }
}
