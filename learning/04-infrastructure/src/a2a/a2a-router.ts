import type {
  A2AAgentCard,
  A2AAgentHandler,
  A2AHandlerResult,
  A2ARouter,
  A2ATaskRecord,
} from '../types.js';

interface RegisteredAgent {
  card: A2AAgentCard;
  handler: A2AAgentHandler;
}

function createTaskId(): string {
  return `a2a-task-${globalThis.crypto.randomUUID()}`;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function matchSkill(card: A2AAgentCard, keyword: string): boolean {
  return card.skills.some((skill) => {
    const searchable = [
      skill.id,
      skill.name,
      skill.description,
      ...(skill.tags ?? []),
      ...(skill.examples ?? []),
    ];
    return searchable.some((text) => text.toLowerCase().includes(keyword));
  });
}

/**
 * A2A v1.0 轻量路由：Agent Card 注册发现 + 任务委派状态机。
 *
 * 状态流转：submitted → working → completed（成功）
 *                         ↘ failed（未找到 Agent / handler 抛错）
 * 委派永远 resolve 一条任务记录而不是 reject：
 * 调用方（尤其是多 Agent 编排链路）需要拿到可观测的失败现场与 taskId。
 */
export function createA2ARouter(): A2ARouter {
  const agents = new Map<string, RegisteredAgent>();
  const tasks = new Map<string, A2ATaskRecord>();

  const router: A2ARouter = {
    registerAgent(card: A2AAgentCard, handler: A2AAgentHandler): void {
      agents.set(card.name, { card, handler });
    },

    discover(): A2AAgentCard[] {
      return [...agents.values()].map((entry) => entry.card);
    },

    findBySkill(keyword: string): A2AAgentCard[] {
      const normalized = keyword.trim().toLowerCase();
      if (normalized.length === 0) return router.discover();
      return [...agents.values()]
        .filter((entry) => matchSkill(entry.card, normalized))
        .map((entry) => entry.card);
    },

    async delegate(targetAgent, input, options = {}): Promise<A2ATaskRecord> {
      const createdAt = Date.now();
      const task: A2ATaskRecord = {
        id: createTaskId(),
        targetAgent,
        ...(options.skillId === undefined ? {} : { skillId: options.skillId }),
        input,
        state: 'submitted',
        createdAt,
        updatedAt: createdAt,
        artifacts: [],
      };
      tasks.set(task.id, task);

      const notify = () => {
        task.updatedAt = Date.now();
        try {
          options.onStateChange?.(task);
        } catch {
          // 观测回调异常不应中断任务状态机
        }
      };

      notify();

      const registered = agents.get(targetAgent);
      if (!registered) {
        task.state = 'failed';
        task.error = `未找到目标 Agent "${targetAgent}"，无法委派任务。`;
        notify();
        return task;
      }

      task.state = 'working';
      notify();

      try {
        const result: A2AHandlerResult = await registered.handler(input, task);
        const artifacts = result.artifacts ? result.artifacts.map((artifact) => ({ ...artifact })) : [];
        // 若 handler 只返回 output 而没有显式 artifacts，将其落为文本 artifact，
        // 否则 A2ATaskRecord 里将没有任何可回读的产出内容。
        if (artifacts.length === 0 && result.output) {
          artifacts.push({
            name: 'output.txt',
            mimeType: 'text/plain',
            content: result.output,
          });
        }
        task.artifacts = artifacts;
        task.state = 'completed';
        notify();
      } catch (err: unknown) {
        task.state = 'failed';
        task.error = formatError(err);
        notify();
      }

      return task;
    },

    getTask(taskId: string): A2ATaskRecord | undefined {
      return tasks.get(taskId);
    },
  };

  return router;
}
