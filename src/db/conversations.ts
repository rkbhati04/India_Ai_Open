import { randomUUID } from 'node:crypto';
import type { Queryable } from './pool.js';

type Turn = { user: string; assistant: string };
type Summary = { id: string; title: string; version: number; updatedAt: Date };
type Conversation = Summary & { messages: Turn[]; state: Record<string, unknown> };
type Append = Pick<Conversation, 'state' | 'version'> & { turn: Turn };

const summaryColumns = 'id, title, version, updated_at as "updatedAt"';
const columns = summaryColumns + ', messages, state';

// Conversation history never owns the active cart. State is untrusted client data.
export class ConversationStore {
  private readonly memory = new Map<string, Map<string, Conversation>>();

  constructor(private readonly db?: Queryable) {}

  async create(userId: string, title = 'New chat'): Promise<Conversation> {
    const id = randomUUID();
    if (this.db) {
      const result = await this.db.query<Conversation>(
        `insert into conversations (id, user_id, title) values ($1, $2, $3) returning ${columns}`,
        [id, userId, title],
      );
      return result.rows[0]!;
    }
    const chats = this.memory.get(userId) ?? new Map<string, Conversation>();
    const chat: Conversation = { id, title, version: 0, updatedAt: new Date(), messages: [], state: {} };
    chats.set(id, chat);
    this.memory.set(userId, chats);
    return structuredClone(chat);
  }

  async list(userId: string): Promise<Summary[]> {
    if (this.db) {
      const result = await this.db.query<Summary>(
        `select ${summaryColumns} from conversations where user_id = $1 order by updated_at desc, id`,
        [userId],
      );
      return result.rows;
    }
    return [...(this.memory.get(userId)?.values() ?? [])]
      .map(({ id, title, version, updatedAt }) => ({ id, title, version, updatedAt: new Date(updatedAt) }))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
  }

  async get(userId: string, id: string): Promise<Conversation | undefined> {
    if (!this.db) return structuredClone(this.memory.get(userId)?.get(id));
    const result = await this.db.query<Conversation>(
      `select ${columns} from conversations where user_id = $1 and id = $2`, [userId, id],
    );
    return result.rows[0];
  }

  async append(userId: string, id: string, input: Append): Promise<Conversation | 'stale' | undefined> {
    if (this.db) {
      // A single conditional update keeps history and state in sync across processes.
      const result = await this.db.query<Conversation>(
        `update conversations
            set messages = messages || $4::jsonb, state = $5::jsonb,
                version = version + 1, updated_at = now()
          where user_id = $1 and id = $2 and version = $3
          returning ${columns}`,
        [userId, id, input.version, JSON.stringify([input.turn]), JSON.stringify(input.state)],
      );
      if (result.rows[0]) return result.rows[0];
      const owned = await this.db.query('select 1 from conversations where user_id = $1 and id = $2', [userId, id]);
      return owned.rows.length ? 'stale' : undefined;
    }
    // No await between checking the version and advancing it.
    const chat = this.memory.get(userId)?.get(id);
    if (!chat) return undefined;
    if (chat.version !== input.version) return 'stale';
    chat.messages.push(structuredClone(input.turn));
    chat.state = structuredClone(input.state);
    chat.version++;
    chat.updatedAt = new Date();
    return structuredClone(chat);
  }
}
