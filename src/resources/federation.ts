import type { HttpClient } from '../http.js';
import type {
  RequestOptions,
  PeerHandshakeParams,
  PeerHandshakeResult,
  SubmitStateTransitionParams,
  StateTransitionResult,
  RelaySignalParams,
  SignalRelayResult,
  SubmitCoSignRequestParams,
  CoSignRequestOptions,
  CoSignRequestResult,
  SubmitDisputeProtocolParams,
  DisputeProtocolResult,
} from '../types.js';

/**
 * Federation peer-facing surface. These endpoints are reached by peer
 * AGLedger instances over the federation protocol: typical SDK users
 * don't call them directly; they're used by federation infrastructure code.
 */
export class FederationResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Establish a peer relationship with another AGLedger instance.
   *
   * The single-use peering token in the body is what admits the call, so the
   * route carries no other authentication. It is checked first: an unknown,
   * consumed or expired token is a 401 before anything else about the request
   * is looked at. A token minted for a different `peerHubId` is a 422 and is
   * not consumed. The receiver answers with its own signing key and the hub id
   * the registration is filed under.
   */
  peerHandshake(
    params: PeerHandshakeParams,
    options?: RequestOptions,
  ): Promise<PeerHandshakeResult> {
    return this.http.post('/federation/v1/peer', params, options);
  }

  /**
   * Submit a cross-boundary state transition to a peer.
   * The receiver validates against its state machine and acknowledges with
   * the current peer-side state.
   */
  submitStateTransition(
    params: SubmitStateTransitionParams,
    options?: RequestOptions,
  ): Promise<StateTransitionResult> {
    return this.http.post('/federation/v1/state-transitions', params, options);
  }

  /**
   * Relay a Settlement Signal (SETTLE / HOLD) to a counterparty peer.
   * The receiver co-signs the signal, so both Servers' signatures cover it. A receiver that
   * registered the record's type with `coSignRequired: true` refuses a signal
   * without `counterSignature` with 422, `retryable: false`, reason
   * `co_sign_required`. The receiver refuses any field `RelaySignalParams`
   * does not name with a 400, free-text `reason` included: the cause crosses
   * the wire as `reasonCode` and `failingRuleIds`, both required (null where
   * there is none). A `reasonCode` outside its enum, a `failingRuleIds` past
   * its bounds, or a `counterSignature` that is not base64url of an
   * ML-DSA-87 or ES384 signature is a 400; a `validUntil` outside the signal window is a 422. A
   * record the receiving Server created itself is refused with an opaque 404,
   * whether or not it was shared to the sender: a peer drives only the records
   * it originated.
   */
  relaySignal(
    params: RelaySignalParams,
    options?: RequestOptions,
  ): Promise<SignalRelayResult> {
    return this.http.post('/federation/v1/signals', params, options);
  }

  /**
   * Ask a counterparty Server to counter-sign a Settlement Signal over its
   * canonical co-sign payload. `state` is the terminal status the firing
   * Server asserts; the receiver compares it with its own record. With
   * `heldState: 'accept'`, a receiver holding the record at a different
   * terminal status counter-signs with that status and answers
   * `stateCompared: false`, and `state` in the answer is the status the
   * counter-signature covers.
   */
  submitCoSignRequest(
    params: SubmitCoSignRequestParams,
    options?: CoSignRequestOptions,
  ): Promise<CoSignRequestResult> {
    const { heldState, ...rest } = options ?? {};
    const sent = heldState === undefined
      ? rest
      : { ...rest, headers: { ...rest.headers, 'x-agledger-co-sign-held-state': heldState } };
    return this.http.post('/federation/v1/co-sign-requests', params, sent);
  }

  /** Submit a dispute-protocol message to a federated counterparty. */
  submitDisputeProtocol(
    params: SubmitDisputeProtocolParams,
    options?: RequestOptions,
  ): Promise<DisputeProtocolResult> {
    return this.http.post('/federation/v1/disputes', params, options);
  }
}
