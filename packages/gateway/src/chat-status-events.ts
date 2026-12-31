// packages/gateway/src/chat-status-events.ts
//
// Turns an adapter's StatusUpdate into the chat surface's stream event.
// Split out from the gateway's inline handler so the routing — in particular
// that a checklist is state rather than a tool call — is testable on its own.

import { ChecklistItem, WriteDiff } from '@codey/core';
import { ChatStreamEvent } from './chat-runner';

interface ParsedStatus {
  type?: string;
  tool?: string;
  message?: string;
  input?: Record<string, unknown>;
  output?: string;
  callId?: string;
  failed?: boolean;
  checklist?: ChecklistItem[];
}

/** Which call an event is about and whether it failed, when the agent said. */
export function toolCallFacts(parsed: { callId?: string; failed?: boolean }): { callId?: string; failed?: true } {
  return {
    ...(parsed.callId ? { callId: parsed.callId } : {}),
    ...(parsed.failed ? { failed: true as const } : {}),
  };
}

export function chatStreamEventForStatus(
  chatId: string,
  parsed: ParsedStatus,
  /** Files a shell command wrote, when the caller sampled them. */
  writes?: string[],
  /** What the call changed in those files, when the caller recorded it. */
  writeDiffs?: WriteDiff[],
): ChatStreamEvent | null {
  const message = parsed.message ?? '';
  switch (parsed.type) {
    case 'tool_start':
      return { type: 'tool_start', chatId, tool: parsed.tool, message, input: parsed.input, ...toolCallFacts(parsed) };
    case 'tool_end':
      return {
        type: 'tool_end', chatId, tool: parsed.tool, message, output: parsed.output, ...toolCallFacts(parsed),
        ...(writes?.length ? { writes } : {}),
        ...(writeDiffs?.length ? { writeDiffs } : {}),
      };
    case 'checklist':
      // No items means nothing to show; emitting it would blank a panel that
      // is currently displaying a perfectly good list.
      if (!parsed.checklist?.length) return null;
      return { type: 'checklist', chatId, message, items: parsed.checklist };
    default:
      return { type: 'info', chatId, message };
  }
}

/** Whether a status update belongs in the message's saved tool transcript.
 *  A checklist restates the whole list on every revision — recording each
 *  restatement would fill the transcript with rows that were never tools. */
export function isPersistableToolCall(type?: string): boolean {
  return type !== 'checklist';
}
