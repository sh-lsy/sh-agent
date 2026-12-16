import { z } from 'zod';
import { defineTool } from '@paradigms/tools.js';
import type { ExecutableTool, NoteEntry, NoteStore } from '../types.js';

const NOTE_CATEGORIES = ['task_state', 'decision', 'blocker', 'fact'] as const;
const noteCategorySchema = z.enum(NOTE_CATEGORIES);

function createNoteId(): string {
  return `note-${globalThis.crypto.randomUUID()}`;
}

/**
 * 轻量笔记存储：用于保存任务状态、关键决策、阻塞点与事实，
 * 是上下文工程里「跨轮稳定信息」的低成本载体。
 */
export function createNoteStore(): NoteStore {
  const notes = new Map<string, NoteEntry>();

  return {
    create(input): NoteEntry {
      const now = Date.now();
      const entry: NoteEntry = {
        id: input.id ?? createNoteId(),
        title: input.title,
        category: input.category,
        content: input.content,
        tags: [...input.tags],
        createdAt: now,
        updatedAt: now,
      };
      notes.set(entry.id, entry);
      return entry;
    },

    update(id, patch): NoteEntry | undefined {
      const existing = notes.get(id);
      if (!existing) return undefined;
      const updated: NoteEntry = {
        ...existing,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.category === undefined ? {} : { category: patch.category }),
        ...(patch.content === undefined ? {} : { content: patch.content }),
        ...(patch.tags === undefined ? {} : { tags: [...patch.tags] }),
        updatedAt: Date.now(),
      };
      notes.set(id, updated);
      return updated;
    },

    get(id): NoteEntry | undefined {
      return notes.get(id);
    },

    list(category?: NoteEntry['category']): NoteEntry[] {
      const all = [...notes.values()];
      return category ? all.filter((note) => note.category === category) : all;
    },

    remove(id): boolean {
      return notes.delete(id);
    },

    clear(): void {
      notes.clear();
    },
  };
}

/**
 * 把 NoteStore 包装成模型可调用的工具：save_note / list_notes。
 */
export function createNoteTools(store: NoteStore): ExecutableTool[] {
  const saveNoteTool = defineTool({
    name: 'save_note',
    description: '保存一条结构化笔记（任务状态、决策、阻塞点或事实），便于后续轮次查阅',
    schema: z.object({
      title: z.string().min(1).describe('笔记标题'),
      content: z.string().min(1).describe('笔记正文'),
      category: noteCategorySchema.optional().describe('分类：task_state / decision / blocker / fact，默认 fact'),
      tags: z.array(z.string()).optional().describe('标签列表'),
    }),
    execute: ({ title, content, category, tags }) => {
      const note = store.create({
        title,
        content,
        category: category ?? 'fact',
        tags: tags ?? [],
      });
      return `【笔记已保存】id=${note.id} category=${note.category} title=${note.title}`;
    },
  });

  const listNotesTool = defineTool({
    name: 'list_notes',
    description: '列出已保存的笔记，可按分类过滤',
    schema: z.object({
      category: noteCategorySchema.optional().describe('可选分类过滤'),
    }),
    execute: ({ category }) => {
      const notes = store.list(category);
      if (notes.length === 0) {
        return category ? `【笔记列表】分类 ${category} 下暂无笔记。` : '【笔记列表】暂无笔记。';
      }
      const lines = notes.map((note, index) => {
        const tags = note.tags.length > 0 ? ` tags=[${note.tags.join(', ')}]` : '';
        return `${index + 1}. [${note.id}] (${note.category}${tags}) ${note.title}：${note.content}`;
      });
      return `【笔记列表】共 ${notes.length} 条：\n${lines.join('\n')}`;
    },
  });

  return [saveNoteTool, listNotesTool] as ExecutableTool[];
}
