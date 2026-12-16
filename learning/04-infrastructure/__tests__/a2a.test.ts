import { describe, expect, it } from 'vitest';
import type {
  A2AAgentCard,
  A2ATaskState,
} from '../src/types.js';
import { createA2ARouter } from '../src/a2a/a2a-router.js';
import { createDemoA2ARouter } from '../src/a2a/demo-agents.js';

function createCard(
  name: string,
  skills: A2AAgentCard['skills']
): A2AAgentCard {
  return {
    protocolVersion: '1.0',
    name,
    description: `${name} 测试 Agent`,
    url: `https://agents.local/${name}`,
    capabilities: { streaming: false, pushNotifications: false },
    skills,
  };
}

describe('a2a/a2a-router：Agent Card 注册、发现与技能匹配', () => {
  it('discover 返回全部注册卡片，findBySkill 大小写不敏感匹配技能关键词', () => {
    const router = createA2ARouter();
    const researchCard = createCard('research-specialist', [
      {
        id: 'tech-research',
        name: '技术调研',
        description: '调研技术方案与生态',
        tags: ['research', '调研'],
      },
    ]);
    const reviewCard = createCard('code-reviewer', [
      {
        id: 'code-review',
        name: '代码审查',
        description: '审查代码质量与边界条件',
        tags: ['review', '审查'],
      },
    ]);
    router.registerAgent(researchCard, () => ({ output: 'research done' }));
    router.registerAgent(reviewCard, () => ({ output: 'review done' }));

    expect(router.discover().map((card) => card.name)).toEqual([
      'research-specialist',
      'code-reviewer',
    ]);
    expect(router.discover()[0]!.protocolVersion).toBe('1.0');
    expect(router.findBySkill('调研').map((card) => card.name)).toEqual([
      'research-specialist',
    ]);
    expect(router.findBySkill('REVIEW').map((card) => card.name)).toEqual(['code-reviewer']);
    expect(router.findBySkill('代码审查').map((card) => card.name)).toEqual(['code-reviewer']);
    expect(router.findBySkill('quantum')).toEqual([]);
    expect(router.findBySkill('   ').map((card) => card.name)).toEqual([
      'research-specialist',
      'code-reviewer',
    ]);
    expect(router.getTask('missing-task')).toBeUndefined();
  });
});

describe('a2a/a2a-router：任务委派状态机与兜底', () => {
  it('成功路径完整驱动 submitted → working → completed 并产出 Artifacts', async () => {
    const router = createA2ARouter();
    let seenInput = '';
    let seenState = '';
    router.registerAgent(
      createCard('worker', [
        { id: 'work', name: '整理报告', description: '整理评测报告' },
      ]),
      async (input, task) => {
        seenInput = input;
        seenState = task.state;
        return {
          output: `完成：${input}`,
          artifacts: [
            { name: 'out.md', mimeType: 'text/markdown', content: `# 结果\n${input}` },
          ],
        };
      }
    );

    const states: A2ATaskState[] = [];
    const task = await router.delegate('worker', '整理评测报告', {
      skillId: 'work',
      onStateChange: (record) => states.push(record.state),
    });

    expect(states).toEqual(['submitted', 'working', 'completed']);
    expect(task.state).toBe('completed');
    expect(task.targetAgent).toBe('worker');
    expect(task.skillId).toBe('work');
    expect(task.input).toBe('整理评测报告');
    expect(task.error).toBeUndefined();
    expect(task.artifacts).toHaveLength(1);
    expect(task.artifacts[0]!.content).toContain('整理评测报告');
    expect(router.getTask(task.id)).toBe(task);
    expect(seenInput).toBe('整理评测报告');
    expect(seenState).toBe('working');
  });

  it('handler 只返回 output 时自动落为文本 Artifact，避免产出丢失', async () => {
    const router = createA2ARouter();
    router.registerAgent(
      createCard('plain', [{ id: 'plain', name: '纯文本', description: '返回纯文本' }]),
      () => ({ output: '纯文本结果' })
    );
    const task = await router.delegate('plain', 'hello');
    expect(task.state).toBe('completed');
    expect(task.artifacts).toHaveLength(1);
    expect(task.artifacts[0]!).toMatchObject({
      name: 'output.txt',
      mimeType: 'text/plain',
      content: '纯文本结果',
    });
  });

  it('handler 抛错时安全落入 failed 而非 reject', async () => {
    const router = createA2ARouter();
    router.registerAgent(
      createCard('failing', [{ id: 'fail', name: '失败工具', description: '必然抛错' }]),
      async () => {
        throw new Error('handler boom');
      }
    );
    const states: A2ATaskState[] = [];
    const task = await router.delegate('failing', '触发异常', {
      onStateChange: (record) => states.push(record.state),
    });
    expect(states).toEqual(['submitted', 'working', 'failed']);
    expect(task.state).toBe('failed');
    expect(task.error).toContain('handler boom');
    expect(task.artifacts).toEqual([]);
    expect(router.getTask(task.id)?.state).toBe('failed');
  });

  it('未知 Agent 返回 failed 任务记录并可回查', async () => {
    const router = createA2ARouter();
    const states: A2ATaskState[] = [];
    const task = await router.delegate('ghost-agent', 'hello', {
      onStateChange: (record) => states.push(record.state),
    });
    expect(states).toEqual(['submitted', 'failed']);
    expect(task.state).toBe('failed');
    expect(task.error).toContain('ghost-agent');
    expect(task.artifacts).toEqual([]);
    expect(router.getTask(task.id)).toBe(task);
  });
});

describe('a2a/demo-agents：预置协作 Agent 路由', () => {
  it('注册 research-specialist 与 code-reviewer，支持技能发现与委派', async () => {
    const router = createDemoA2ARouter();
    const cards = router.discover();
    expect(cards.map((card) => card.name).sort()).toEqual([
      'code-reviewer',
      'research-specialist',
    ]);
    for (const card of cards) {
      expect(card.protocolVersion).toBe('1.0');
      expect(card.url).toContain(card.name);
      expect(typeof card.capabilities.streaming).toBe('boolean');
      expect(typeof card.capabilities.pushNotifications).toBe('boolean');
      expect(card.skills.length).toBeGreaterThan(0);
    }

    expect(router.findBySkill('技术调研').map((card) => card.name)).toContain(
      'research-specialist'
    );
    expect(router.findBySkill('审查').map((card) => card.name)).toContain('code-reviewer');

    const states: A2ATaskState[] = [];
    const researchTask = await router.delegate(
      'research-specialist',
      '调研向量数据库选型',
      { onStateChange: (record) => states.push(record.state) }
    );
    expect(states).toEqual(['submitted', 'working', 'completed']);
    expect(researchTask.state).toBe('completed');
    expect(researchTask.artifacts[0]!.name).toBe('research-report.md');
    expect(researchTask.artifacts[0]!.content).toContain('调研向量数据库选型');

    const reviewTask = await router.delegate('code-reviewer', '审查 trimMessagesByBudget');
    expect(reviewTask.state).toBe('completed');
    expect(reviewTask.artifacts[0]!.name).toBe('review-report.md');
    expect(reviewTask.artifacts[0]!.content).toContain('trimMessagesByBudget');
    expect(router.getTask(reviewTask.id)).toBe(reviewTask);
  });
});
