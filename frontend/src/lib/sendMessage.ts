import { api, type ApiError, type Message, type SendPayload } from "@/lib/api";

/**
 * One send path for every kind of message.
 *
 * There were four near-identical copies of this (text, voice note, sticker, GIF),
 * and every one of them did the same wrong thing on failure:
 *
 *     catch { setMessages(current => current.filter(m => m.id !== clientNonce)) }
 *
 * The bubble was *removed*. The message the user just watched appear silently
 * vanished, and if they missed the error banner they reasonably believed it had
 * been sent. In a messenger, ambiguity about whether a message went out is the
 * worst failure mode there is -- worse than an obvious error, because the user
 * does not know to act.
 *
 * So a failed send now stays on screen, marked, with its request retained so
 * Retry can re-POST byte-for-byte. That is safe because the server enforces
 * `UNIQUE(sender_id, client_nonce)` and short-circuits on a repeat nonce: if the
 * original request actually landed and only the response was lost, the retry
 * returns the existing message rather than duplicating it.
 *
 * This is also the foundation for the offline outbox: once a message has a
 * delivery state machine, persisting the queue to IndexedDB is a small extension.
 */
export type MessageUpdater = (update: (current: Message[]) => Message[]) => void;

export function buildOptimisticMessage(params: {
  conversationId: string;
  clientNonce: string;
  sender: Message["sender"];
  body: string | null;
  type?: string;
  attachments?: Message["attachments"];
  replyTo?: Message["replyTo"];
  payload: SendPayload;
}): Message {
  return {
    // The nonce doubles as the temporary id, so reconciliation can match on
    // either id or clientNonce without a second lookup table.
    id: params.clientNonce,
    conversationId: params.conversationId,
    body: params.body,
    createdAt: new Date().toISOString(),
    type: params.type ?? "text",
    sender: params.sender,
    status: null,
    isDeleted: false,
    clientNonce: params.clientNonce,
    deliveryState: "sending",
    sendPayload: params.payload,
    attachments: params.attachments ?? [],
    replyTo: params.replyTo ?? null,
  };
}

/**
 * POST a message, reconciling the optimistic bubble in place.
 *
 * Returns the server message on success and `null` on failure; the caller only
 * needs to know whether to clear the composer.
 */
export async function postMessage(
  conversationId: string,
  payload: SendPayload,
  setMessages: MessageUpdater,
): Promise<Message | null> {
  try {
    const sent = await api<Message>(`/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setMessages((current) =>
      current.map((message) =>
        message.id === payload.clientNonce || message.clientNonce === payload.clientNonce
          ? { ...sent, deliveryState: "sent" as const }
          : message,
      ),
    );
    return sent;
  } catch (cause) {
    const reason = (cause as ApiError).message ?? "Message failed to send.";
    setMessages((current) =>
      current.map((message) =>
        message.id === payload.clientNonce
          ? { ...message, deliveryState: "failed" as const, failureReason: reason, sendPayload: payload }
          : message,
      ),
    );
    return null;
  }
}

/** Re-send a failed message using its retained payload. */
export async function retryMessage(
  conversationId: string,
  message: Message,
  setMessages: MessageUpdater,
): Promise<Message | null> {
  if (!message.sendPayload) return null;
  setMessages((current) =>
    current.map((item) =>
      item.id === message.id
        ? { ...item, deliveryState: "sending" as const, failureReason: null }
        : item,
    ),
  );
  return postMessage(conversationId, message.sendPayload, setMessages);
}

/** Abandon a failed message. */
export function discardMessage(messageId: string, setMessages: MessageUpdater): void {
  setMessages((current) => current.filter((message) => message.id !== messageId));
}
