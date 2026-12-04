import { localStorageGetItem } from 'ranuts/utils';
import { stripEmptyThinkingPrefix } from '@ranuts/agent-core/llm/thinking';
import type { LLMMessage } from '@ranuts/agent-core/llm/types';
import { createHistoryStorage, type HistoryStorage } from './storage';
import {
  ConversationConflictError,
  createConversationRepository,
  prepareConversationRecord,
  validConversationId,
  type Conversation,
  type ConversationData,
  type ConversationRecord,
  type ConversationRepository,
  type StoredConversations,
} from './conversation-db';
export type { Conversation } from './conversation-db';

export interface ConversationSearchRecord extends Conversation {
  readonly empty: boolean;
  /** Returns detached searchable text, never the owner's message array. */
  text(): Iterable<string>;
}

export interface ConversationStoreOptions {
  repository?: ConversationRepository;
  onError?: (error: unknown) => void;
  /** Volatile request owners that an automatic restore must keep in memory. */
  retainedConversations?(): readonly string[];
}
function blankConversation(): ConversationRecord {
  const now = Date.now();
  return { id: crypto.randomUUID(), title: '', createdAt: now, updatedAt: now, messages: [] };
}
function titleFor(messages: LLMMessage[]): string {
  const first = messages.find((message) => message.role === 'user' && typeof message.content === 'string');
  return typeof first?.content === 'string' ? first.content.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

/** Memory is authoritative for this page; disk writes require an explicit opt-in. */
export function createConversationStore(onChange?: () => void, options: ConversationStoreOptions = {}) {
  const repository = options.repository ?? createConversationRepository();
  let sessions = [blankConversation()];
  let active = sessions[0].id;
  let saving = false;
  let epoch = 0;
  let knownRevision: number | undefined;
  let memoryRevision = 0;
  let historyGeneration = 0;
  let dirty = false;
  const touched = new Set<string>();
  const removed = new Set<string>();
  let savedIds = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastError: unknown;
  let savePending = false;
  let saveQueued = false;
  const detached = new WeakMap<ConversationRecord, ConversationRecord>();

  const searchRecords = new WeakMap<ConversationRecord, ConversationSearchRecord>();
  let searchOwner: ConversationRecord[] | undefined;
  let searchEntries: readonly ConversationSearchRecord[] = [];
  const searchSnapshot = (): readonly ConversationSearchRecord[] => {
    if (searchOwner === sessions) return searchEntries;
    searchOwner = sessions;
    searchEntries = sessions.map((record) => {
      let entry = searchRecords.get(record);
      if (!entry) {
        const { id, title, createdAt, updatedAt } = record;
        entry = {
          id,
          title,
          createdAt,
          updatedAt,
          empty: !title && !record.messages.length,
          *text() {
            for (const message of record.messages) {
              if (typeof message.content === 'string') {
                for (let offset = 0; offset < message.content.length; offset += 4096)
                  yield message.content.slice(offset, offset + 4096);
                yield ' ';
              } else
                for (const part of message.content) {
                  if (part.type === 'text')
                    for (let offset = 0; offset < part.text.length; offset += 4096)
                      yield part.text.slice(offset, offset + 4096);
                  // Yield even for image-only blocks so huge arrays remain interruptible.
                  yield ' ';
                }
            }
          },
        };
        searchRecords.set(record, entry);
      }
      return entry;
    });
    return searchEntries;
  };

  const snapshot = (): ConversationData => structuredClone({ version: 1, activeId: active, sessions });
  // Session records are replaced on edits, so unchanged messages need only one detached copy.
  const persistenceSnapshot = (): ConversationData => ({
    version: 1,
    activeId: active,
    sessions: sessions.map((item) => {
      let copy = detached.get(item);
      if (!copy) {
        copy = prepareConversationRecord(item);
        detached.set(item, copy);
      }
      return copy;
    }),
  });
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const task = queue.then(operation);
    queue = task.catch((error) => {
      saving = false;
      savePending = false;
      epoch++;
      lastError = error;
      options.onError?.(error);
      onChange?.();
    });
    return task;
  };
  const persist = (): void => {
    if (!saving) return;
    savePending = true;
    if (saveQueued) return;
    saveQueued = true;
    const attempt = epoch;
    void enqueue(async () => {
      try {
        // Keep only one in-flight snapshot and one pending latest state, including streaming bursts.
        while (savePending && saving && attempt === epoch) {
          savePending = false;
          const data = persistenceSnapshot();
          const revision = memoryRevision;
          knownRevision = await repository.save(data, knownRevision ?? 0);
          savedIds = new Set(data.sessions.map((item) => item.id));
          if (revision === memoryRevision) {
            dirty = false;
            touched.clear();
            removed.clear();
          }
        }
      } finally {
        saveQueued = false;
      }
    });
  };
  const changed = (): void => {
    memoryRevision++;
    dirty = true;
    onChange?.();
    persist();
  };
  const mergeSaved = (stored: StoredConversations | null): void => {
    if (!stored) {
      knownRevision = 0;
      return;
    }
    const retained = new Set(options.retainedConversations?.() ?? []);
    const current = sessions.filter(
      (item) =>
        (item.messages.length || item.title || touched.has(item.id) || retained.has(item.id)) &&
        (!savedIds.has(item.id) || touched.has(item.id) || retained.has(item.id)),
    );
    if (
      knownRevision !== undefined &&
      knownRevision !== stored.revision &&
      dirty &&
      current.some((item) =>
        stored.sessions.some((saved) => saved.id === item.id && JSON.stringify(saved) !== JSON.stringify(item)),
      )
    )
      throw new ConversationConflictError();
    const imported = structuredClone(stored.sessions).filter((item) => !removed.has(item.id));
    for (const item of current) {
      const index = imported.findIndex((saved) => saved.id === item.id);
      if (index < 0) imported.push(item);
      else imported[index] = item;
    }
    if (!imported.length) imported.push(blankConversation());
    sessions = imported;
    if (!current.some((item) => item.id === active))
      active = sessions.some((item) => item.id === stored.activeId) ? stored.activeId : sessions[0].id;
    knownRevision = stored.revision;
    savedIds = new Set(stored.sessions.map((item) => item.id));
    onChange?.();
  };
  const list = (): Conversation[] =>
    sessions
      .map(({ messages: _messages, ...item }) => ({ ...item }))
      .sort((a, b) => Number(b.id === active) - Number(a.id === active) || b.updatedAt - a.updatedAt);
  const history = (id = active): HistoryStorage => {
    if (!sessions.some((item) => item.id === id)) throw new Error('Unknown conversation');
    const generation = historyGeneration;
    const save = (messages: LLMMessage[]) => {
      if (generation !== historyGeneration) return;
      const item = sessions.find((item) => item.id === id);
      // A detached controller may finish after deletion. It must never resurrect history.
      if (!item) return;
      sessions = sessions.map((session) =>
        session.id === id
          ? { ...session, messages: structuredClone(messages), title: titleFor(messages), updatedAt: Date.now() }
          : session,
      );
      touched.add(id);
      changed();
    };
    return {
      load: () => structuredClone(sessions.find((item) => item.id === id)?.messages ?? []),
      save,
      clear: () => save([]),
    };
  };
  return {
    get activeId() {
      return active;
    },
    get saving() {
      return saving;
    },
    list,
    searchSnapshot,
    history,
    create: () => {
      const item = blankConversation();
      sessions = [...sessions, item];
      touched.add(item.id);
      active = item.id;
      changed();
      return { id: item.id, title: item.title, createdAt: item.createdAt, updatedAt: item.updatedAt };
    },
    select: (id: string) => {
      if (!sessions.some((item) => item.id === id)) throw new Error('Unknown conversation');
      if (active === id) return;
      active = id;
      changed();
    },
    remove: async (id: string): Promise<void> => {
      if (!sessions.some((item) => item.id === id)) throw new Error('Unknown conversation');
      sessions = sessions.filter((item) => item.id !== id);
      removed.add(id);
      if (!sessions.length) sessions.push(blankConversation());
      if (active === id) active = sessions[0].id;
      changed();
      if (!saving && savedIds.has(id)) {
        await enqueue(async () => {
          const stored = await repository.load();
          if ((stored?.revision ?? 0) !== knownRevision) throw new ConversationConflictError();
          const remaining = stored?.sessions.filter((item) => item.id !== id) ?? [];
          knownRevision = await repository.save(
            {
              version: 1,
              activeId: remaining.some((item) => item.id === stored?.activeId)
                ? stored!.activeId
                : (remaining[0]?.id ?? ''),
              sessions: remaining,
            },
            knownRevision ?? 0,
          );
          savedIds.delete(id);
        });
      } else {
        await queue;
        if (lastError !== undefined) throw lastError;
      }
    },
    flush: async (): Promise<void> => {
      await queue;
      if (lastError !== undefined) throw lastError;
    },
    restoreSaved: (): Promise<void> =>
      enqueue(async () => {
        lastError = undefined;
        mergeSaved(await repository.load());
      }),
    // Explicit recovery keeps local variants in memory; saving remains opt-in.
    // Do not mutate local state until the read succeeds. A later save still
    // compares the loaded database revision, including races with another tab.
    recoverSaved: (copyLabel = 'Local copy'): Promise<void> => {
      saving = false;
      savePending = false;
      epoch++;
      return enqueue(async () => {
        const stored = await repository.load();
        const merged = structuredClone(stored?.sessions ?? []);
        const localIds = new Set<string>();
        let nextActive = active;
        for (const item of sessions) {
          if (!touched.has(item.id) && savedIds.has(item.id)) continue;
          if (!item.messages.length && !item.title && !touched.has(item.id)) continue;
          const remote = merged.find((entry) => entry.id === item.id);
          if (remote && JSON.stringify(remote) === JSON.stringify(item)) continue;
          const copy = structuredClone(item);
          if (remote) {
            copy.id = crypto.randomUUID();
            copy.title = `${copy.title || copyLabel} (${copyLabel})`;
            if (active === item.id) nextActive = copy.id;
          }
          merged.push(copy);
          localIds.add(copy.id);
        }
        if (!merged.length) merged.push(blankConversation());
        sessions = merged;
        active = merged.some((item) => item.id === nextActive) ? nextActive : merged[0].id;
        knownRevision = stored?.revision ?? 0;
        savedIds = new Set(stored?.sessions.map((item) => item.id) ?? []);
        touched.clear();
        for (const id of localIds) touched.add(id);
        removed.clear();
        dirty = localIds.size > 0;
        memoryRevision++;
        historyGeneration++;
        lastError = undefined;
        onChange?.();
      });
    },
    setSaving: async (enabled: boolean): Promise<void> => {
      if (!enabled) {
        saving = false;
        savePending = false;
        epoch++;
        onChange?.();
        await queue;
        return;
      }
      const attempt = ++epoch;
      return enqueue(async () => {
        lastError = undefined;
        const stored = await repository.load();
        if (attempt !== epoch) return;
        mergeSaved(stored);
        const data = persistenceSnapshot();
        const revision = memoryRevision;
        if (
          !stored ||
          JSON.stringify(data) !==
            JSON.stringify({ version: stored.version, activeId: stored.activeId, sessions: stored.sessions })
        ) {
          knownRevision = await repository.save(data, knownRevision ?? 0);
          savedIds = new Set(data.sessions.map((item) => item.id));
        }
        if (revision === memoryRevision) {
          dirty = false;
          touched.clear();
          removed.clear();
        }
        if (attempt !== epoch) return;
        saving = true;
        onChange?.();
        if (revision !== memoryRevision) persist();
      });
    },
    importLegacy: async (): Promise<void> => {
      let indexed: Conversation[] = [];
      try {
        const old = JSON.parse(localStorageGetItem('agent_sessions_v1') || 'null');
        if (Array.isArray(old?.sessions))
          indexed = old.sessions.filter(
            (item: Conversation) =>
              item &&
              validConversationId(item.id) &&
              typeof item.title === 'string' &&
              Number.isFinite(item.createdAt) &&
              Number.isFinite(item.updatedAt),
          );
      } catch {
        /* The default legacy conversation can still be imported. */
      }
      const now = Date.now();
      if (!indexed.some((item) => item.id === 'default'))
        indexed.unshift({ id: 'default', title: '', createdAt: now, updatedAt: now });
      const imported = indexed
        .map(({ id, title, createdAt, updatedAt }) => ({
          id,
          title,
          createdAt,
          updatedAt,
          messages: createHistoryStorage(id).load(),
        }))
        .filter((item) => item.messages.length && !sessions.some((existing) => existing.id === item.id));
      if (!imported.length) return;
      sessions = [...sessions.filter((item) => item.messages.length || item.title), ...imported];
      if (!sessions.some((item) => item.id === active)) active = imported[0].id;
      changed();
      await queue;
      if (lastError !== undefined) throw lastError;
    },
    clearAll: (): Promise<void> => {
      saving = false;
      savePending = false;
      epoch++;
      return enqueue(async () => {
        lastError = undefined;
        // Keep a revision tombstone so stale tabs cannot silently resurrect deleted records.
        knownRevision = await repository.clear();
        const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
        for (const key of keys)
          if (key === 'agent_sessions_v1' || key?.startsWith('agent_history_')) localStorage.removeItem(key);
        sessions = [blankConversation()];
        touched.clear();
        removed.clear();
        savedIds.clear();
        active = sessions[0].id;
        dirty = false;
        memoryRevision++;
        onChange?.();
      });
    },
    exportJSON: (): string => {
      const exported = snapshot();
      // Clean an empty model protocol prefix only in this detached download.
      const clean = (text: string) => stripEmptyThinkingPrefix(text);
      for (const session of exported.sessions) {
        for (const message of session.messages) {
          if (message.role !== 'assistant') continue;
          if (typeof message.content === 'string') message.content = clean(message.content);
          else if (message.content[0]?.type === 'text') message.content[0].text = clean(message.content[0].text);
        }
      }
      return JSON.stringify({ ...exported, exportedAt: new Date().toISOString() }, null, 2);
    },
  };
}
