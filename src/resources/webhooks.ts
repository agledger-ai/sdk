import { path } from '../path.js';
import type { HttpClient } from '../http.js';
import type {
  Webhook,
  CreateWebhookParams,
  UpdateWebhookParams,
  WebhookDelivery,
  WebhookTestResult,
  WebhookDlqEntry,
  DlqRetryResult,
  DlqRetryAllResult,
  DlqDiscardResult,
  WebhookDeleteResult,
  Page,
  CursorListParams,
  ListWebhooksParams,
  RequestOptions,
} from '../types.js';

export class WebhooksResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Register a new webhook subscription.
   *
   * Set `signingAlg` to the RFC 9421 name of the Server's vault key
   * (`ml-dsa-87` by default, `ecdsa-p384-sha384` on a FIPS-mode Server) for
   * non-repudiable RFC 9421 deliveries signed with that key (verify them with
   * `verifyRfc9421` from `@agledger/sdk/webhooks`). Settlement-event
   * subscriptions default to it when the Server has a vault signing key.
   */
  create(params: CreateWebhookParams, options?: RequestOptions): Promise<Webhook> {
    return this.http.post<Webhook>('/v1/webhooks', params, options);
  }

  /**
   * List all webhooks, optionally filtered by exact URL match.
   *
   * @example
   * ```ts
   * const all = await client.webhooks.list();
   * const filtered = await client.webhooks.list({ url: 'https://example.com/webhook' });
   * ```
   */
  list(params?: ListWebhooksParams, options?: RequestOptions): Promise<Page<Webhook>> {
    return this.http.getPage<Webhook>('/v1/webhooks', params as Record<string, unknown>, options);
  }

  /** Get a single webhook by ID. */
  get(webhookId: string, options?: RequestOptions): Promise<Webhook> {
    return this.http.get<Webhook>(path`/v1/webhooks/${webhookId}`, undefined, options);
  }

  /**
   * Update a webhook subscription (URL, event types, etc.).
   *
   * @example
   * ```ts
   * await client.webhooks.update('wh-123', { url: 'https://new-url.com/hook' });
   * ```
   */
  update(webhookId: string, params: UpdateWebhookParams, options?: RequestOptions): Promise<Webhook> {
    return this.http.patch<Webhook>(path`/v1/webhooks/${webhookId}`, params, options);
  }

  /**
   * Deactivate a webhook subscription. Its dead-lettered deliveries stay in the
   * DLQ, where a retry is now refused; `deadLetters` counts them and each keeps
   * system health degraded until discarded with `discardDlq()`.
   */
  delete(webhookId: string, options?: RequestOptions): Promise<WebhookDeleteResult> {
    return this.http.delete<WebhookDeleteResult>(path`/v1/webhooks/${webhookId}`, undefined, options);
  }

  /** Pause webhook deliveries. The subscription remains active but deliveries are held. */
  pause(webhookId: string, options?: RequestOptions): Promise<Webhook> {
    return this.http.post<Webhook>(path`/v1/webhooks/${webhookId}/pause`, undefined, options);
  }

  /** Resume a paused webhook. Held deliveries are released. */
  resume(webhookId: string, options?: RequestOptions): Promise<Webhook> {
    return this.http.post<Webhook>(path`/v1/webhooks/${webhookId}/resume`, undefined, options);
  }

  /** Rotate webhook signing secret. Returns the updated webhook with new secret. */
  rotate(webhookId: string, options?: RequestOptions): Promise<Webhook> {
    return this.http.post<Webhook>(path`/v1/webhooks/${webhookId}/rotate`, undefined, options);
  }

  /** Send a test ping to the webhook URL. */
  ping(webhookId: string, options?: RequestOptions): Promise<WebhookTestResult> {
    return this.http.post<WebhookTestResult>(path`/v1/webhooks/${webhookId}/ping`, undefined, options);
  }

  /** List delivery attempts for a webhook, optionally filtered by status. */
  listDeliveries(
    webhookId: string,
    params?: CursorListParams & { status?: 'PENDING' | 'DELIVERED' | 'FAILED' | 'DEAD_LETTER' },
    options?: RequestOptions,
  ): Promise<Page<WebhookDelivery>> {
    return this.http.getPage<WebhookDelivery>(
      path`/v1/webhooks/${webhookId}/deliveries`,
      params as Record<string, unknown>,
      options,
    );
  }

  /** List dead-letter queue entries for a specific webhook. */
  listDlq(
    webhookId: string,
    params?: CursorListParams,
    options?: RequestOptions,
  ): Promise<Page<WebhookDlqEntry>> {
    return this.http.getPage<WebhookDlqEntry>(
      path`/v1/webhooks/${webhookId}/dlq`,
      params as Record<string, unknown>,
      options,
    );
  }

  /** Retry all dead-letter queue entries for a specific webhook. */
  retryAllDlq(webhookId: string, options?: RequestOptions): Promise<DlqRetryAllResult> {
    return this.http.post<DlqRetryAllResult>(path`/v1/webhooks/${webhookId}/dlq/retry-all`, undefined, options);
  }

  /** Retry a single dead-letter queue entry for a specific webhook. */
  retryDlq(webhookId: string, dlqId: string, options?: RequestOptions): Promise<DlqRetryResult> {
    return this.http.post<DlqRetryResult>(path`/v1/webhooks/${webhookId}/dlq/${dlqId}/retry`, undefined, options);
  }

  /**
   * Discard a dead-letter queue entry without delivering it. On an inactive
   * subscription this is the only way to clear one. The event itself is kept:
   * `events.list()` and the record still carry it.
   */
  discardDlq(webhookId: string, dlqId: string, options?: RequestOptions): Promise<DlqDiscardResult> {
    return this.http.delete<DlqDiscardResult>(path`/v1/webhooks/${webhookId}/dlq/${dlqId}`, undefined, options);
  }
}
