<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import LiveModelRunner from './LiveModelRunner.vue';
import type { ClaimStatus, ResearchStage } from '@apps/types.js';

// ============================================================================
// 与 learning/05-applications/src/deep-research 对齐的常量与离线预置数据
// ============================================================================

const DEFAULT_MAX_SUBTOPICS = 4;
const DEFAULT_MAX_SOURCES = 8;
const DEFAULT_TOKEN_BUDGET = 2400;
const DEFAULT_MAX_DOC_CHARS = 1200;

type TopicId = 'protocol' | 'context' | 'research';
type DepthId = 'quick' | 'standard' | 'deep';

const DEPTH_SUBTOPIC_COUNT: Record<DepthId, number> = {
  quick: 2,
  standard: 3,
  deep: 4,
};

const TOPIC_PRESETS: Array<{
  id: TopicId;
  label: string;
  topic: string;
  hint: string;
}> = [
  {
    id: 'protocol',
    label: 'MCP 与 A2A 协议分工',
    topic: 'AI Agent 通信协议：MCP 与 A2A 分工演进',
    hint: '协议定位 · MCP 工具/资源/提示原语 · A2A Agent Card 与任务委托',
  },
  {
    id: 'context',
    label: '上下文工程与长期记忆',
    topic: 'Agent 上下文工程与长期记忆',
    hint: 'GSSC 流水线 · Token 预算裁剪 · 截断笔记 · 记忆分层与混合检索',
  },
  {
    id: 'research',
    label: '多智能体编排与 Deep Research',
    topic: '多智能体编排与 Deep Research',
    hint: 'Orchestrator-Worker · Maker-Checker · 引用追踪 · 报告合成',
  },
];

interface SubtopicTemplate {
  title: string;
  question: string;
  keywords: string[];
}

const TOPIC_TEMPLATES: Record<TopicId, SubtopicTemplate[]> = {
  protocol: [
    {
      title: '协议定位与核心职责',
      question: 'MCP 与 A2A 各自解决什么问题，边界在哪里？',
      keywords: ['MCP', 'A2A', '协议', '分工', '工具', '协作'],
    },
    {
      title: 'MCP 工具与上下文接入',
      question: 'MCP 如何通过工具、资源与提示原语接入外部能力？',
      keywords: ['MCP', '工具', '资源', '提示', '上下文', 'JSON-RPC'],
    },
    {
      title: 'A2A 发现与任务委托',
      question: 'A2A 如何通过 Agent Card 发现协作方并完成任务委托？',
      keywords: ['A2A', 'Agent Card', '任务', '委托', '互操作', '状态机'],
    },
    {
      title: '分工边界与演进',
      question: 'MCP 与 A2A 的分工边界为何是互补而非替代？',
      keywords: ['MCP', 'A2A', '边界', '互补', '演进', '协议栈'],
    },
  ],
  context: [
    {
      title: 'GSSC 上下文流水线',
      question: 'GSSC 的 Gather、Select、Structure、Compress 四阶段如何协同？',
      keywords: ['GSSC', 'Gather', 'Select', 'Structure', 'Compress', '上下文工程'],
    },
    {
      title: 'Token 预算与预算裁剪',
      question: '如何用 Token 计数与预算裁剪控制上下文水位？',
      keywords: ['Token', '预算', '裁剪', 'trimMessagesByBudget', 'cl100k_base', 'reserveForOutput'],
    },
    {
      title: '截断保护与结构化笔记',
      question: '超长工具输出如何截断并沉淀为带 sourceId 的结构化笔记？',
      keywords: ['截断', 'truncateToolOutput', '笔记', 'note-store', 'sourceId', '上下文'],
    },
    {
      title: '长期记忆与混合检索',
      question: '长期记忆分层与混合检索如何提升召回质量？',
      keywords: ['长期记忆', '混合检索', '向量', '关键词', '召回', '遗忘'],
    },
  ],
  research: [
    {
      title: 'Orchestrator-Worker 架构',
      question: 'Orchestrator-Worker 如何扇出与扇入深度研究任务？',
      keywords: ['Orchestrator', 'Worker', 'Deep Research', '扇出', '扇入', '上下文隔离'],
    },
    {
      title: 'Maker-Checker 独立核查',
      question: 'Maker-Checker 如何独立验证断言、引用与证据？',
      keywords: ['Maker-Checker', '核查', '断言', '引用', '可信度', '证据'],
    },
    {
      title: '引用追踪与报告合成',
      question: '如何把结构化笔记合成为带编号引用的研究报告？',
      keywords: ['引用', '参考文献', '报告', 'Markdown', '合成', '来源'],
    },
    {
      title: '评估奖励与硬上限',
      question: '如何评估研究质量并用硬上限与降级策略防止失控？',
      keywords: ['评估', '奖励', '硬上限', '熔断', '降级', '失败兜底'],
    },
  ],
};

interface ResearchDoc {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  credibility: number;
  summary: string;
  quote: string;
}

type ResearchDocRecord = Omit<ResearchDoc, 'id'>;

// 16 篇离线语料文档：标题 / URL / 可信度 / 摘要 / 首段笔记摘要均对齐 corpus.ts
const RESEARCH_DOCS: Record<string, ResearchDocRecord> = {
  'protocols/mcp-a2a-boundary': {
    title: 'MCP 与 A2A 的分工边界与演进',
    url: 'https://offline.agent-research.example/protocols/mcp-a2a-boundary',
    domain: 'offline.agent-research.example',
    snippet:
      'MCP 负责智能体与工具/上下文的连接，A2A 负责智能体与智能体之间的任务协作；两者互补而非替代，在多智能体系统中形成分层协议栈。',
    credibility: 0.95,
    summary:
      '讨论 MCP 与 A2A 的演进，最容易混淆的是把两者看成竞争协议。更准确的理解是分层：MCP 位于“能力接入层”，把工具、资源与提示模板标准化后提供给模型或智能体；A2A 位于“协作编排层”，让多个自治智能体通过 Agent Card 发现彼此、委托任务并交换产物。',
    quote:
      'MCP 负责智能体与工具/上下文的连接，A2A 负责智能体与智能体之间的任务协作；两者互补而非替代，在多智能体系统中形成分层协议栈。',
  },
  'protocols/a2a-collaboration': {
    title: 'A2A：Agent2Agent 协作协议',
    url: 'https://offline.agent-research.example/protocols/a2a-collaboration',
    domain: 'offline.agent-research.example',
    snippet:
      'A2A（Agent2Agent）面向自治智能体之间的任务委托与能力发现，借助 Agent Card 描述身份、技能与通信能力，强调跨框架互操作。',
    credibility: 0.91,
    summary:
      'A2A（Agent2Agent）协议解决的是“智能体如何找智能体协作”的问题，而不是“模型如何调用工具”。每个参与协作的智能体通过 Agent Card 发布名称、描述、服务地址、能力声明与技能列表，其他智能体可以据此发现合适的协作者并发起任务委托。',
    quote:
      'A2A（Agent2Agent）面向自治智能体之间的任务委托与能力发现，借助 Agent Card 描述身份、技能与通信能力，强调跨框架互操作。',
  },
  'protocols/mcp-foundation': {
    title: 'MCP：模型上下文协议全景',
    url: 'https://offline.agent-research.example/protocols/mcp-foundation',
    domain: 'offline.agent-research.example',
    snippet:
      'MCP（Model Context Protocol，模型上下文协议）用统一协议把模型与外部工具、资源、提示模板连接起来，降低重复集成成本。',
    credibility: 0.93,
    summary:
      'MCP（Model Context Protocol，模型上下文协议）关注的是模型如何发现并调用外部能力。它把宿主应用、客户端与服务器解耦：宿主提供模型与用户交互界面，客户端维护与服务器的连接，服务器暴露工具、资源与提示模板三类原语。',
    quote:
      'MCP（Model Context Protocol，模型上下文协议）用统一协议把模型与外部工具、资源、提示模板连接起来，降低重复集成成本。',
  },
  'protocols/mcp-primitives': {
    title: 'MCP 工具、资源与提示原语',
    url: 'https://offline.agent-research.example/protocols/mcp-primitives',
    domain: 'offline.agent-research.example',
    snippet:
      'MCP 通过 Tools、Resources、Prompts 三类原语分别表达可执行动作、可读取数据与可复用指令，服务端与客户端通过能力协商决定可用集合。',
    credibility: 0.9,
    summary:
      'MCP 的核心抽象可以概括为三类原语。工具（Tools）是模型可以发起的可执行动作，通常带 JSON Schema 参数描述和有副作用的执行语义；资源（Resources）是模型或应用可以读取的数据，例如文件、文档片段、数据库记录或配置；提示（Prompts）是服务端提供的可复用指令模板，便于把领域经验封装成稳定的交互入口。',
    quote:
      'MCP 通过 Tools、Resources、Prompts 三类原语分别表达可执行动作、可读取数据与可复用指令，服务端与客户端通过能力协商决定可用集合。',
  },
  'protocols/a2a-lifecycle': {
    title: 'A2A 任务生命周期与远程委托',
    url: 'https://offline.agent-research.example/protocols/a2a-lifecycle',
    domain: 'offline.agent-research.example',
    snippet:
      'A2A 用任务状态机描述远程委托从提交到完成或失败的全过程，支持流式进度与异步通知，适合长时程跨智能体协作。',
    credibility: 0.88,
    summary:
      'A2A 的任务生命周期是远程委托可靠性的核心。调用方创建任务后，被调用方进入工作中状态，并在需要更多上下文时请求输入；任务结束后返回完成或失败，调用方也可以在中途取消。状态转换必须可观测，否则调用方无法判断是网络延迟、Agent 卡死还是任务失败。为此，A2A 允许通过流式事件或推送通知持续报告进度，并保留任务标识用于幂等重试与结果查询。',
    quote:
      'A2A 用任务状态机描述远程委托从提交到完成或失败的全过程，支持流式进度与异步通知，适合长时程跨智能体协作。',
  },
  'research/context-isolation': {
    title: '上下文隔离与子代理边界',
    url: 'https://offline.agent-research.example/research/context-isolation',
    domain: 'offline.agent-research.example',
    snippet:
      '上下文隔离让子代理在独立窗口中处理局部任务，只回传结构化摘要与来源引用，降低主控污染、泄露与注意力稀释。',
    credibility: 0.92,
    summary:
      '上下文隔离的核心思想是：不要让一个上下文窗口承担所有中间过程。主控只保留用户目标、计划、子任务状态与经过压缩的产物；每个子代理或 Worker 在自己的窗口中读取原始材料、执行搜索与推理，完成后返回预先约定格式的结果。原始网页、调试日志和冗长工具输出留在局部窗口，不会随着每轮对话反复回灌主控。',
    quote:
      '上下文隔离让子代理在独立窗口中处理局部任务，只回传结构化摘要与来源引用，降低主控污染、泄露与注意力稀释。',
  },
  'context/gssc-pipeline': {
    title: 'GSSC 上下文工程流水线',
    url: 'https://offline.agent-research.example/context/gssc-pipeline',
    domain: 'offline.agent-research.example',
    snippet:
      'GSSC 把上下文装配拆成 Gather、Select、Structure、Compress 四个阶段，用稳定流程在有限 Token 预算内送入高信息密度内容。',
    credibility: 0.94,
    summary:
      'GSSC 是上下文工程中常用的四阶段流水线：Gather（收集）先汇总候选信息，包括系统指令、用户目标、记忆召回、检索片段、工具结果与结构化笔记；Select（选择）按相关性、优先级、新近性与可信度对候选排序，在预算内贪心装填；Structure（结构化）把入选内容排成稳定顺序，例如固定 system、领域上下文、任务状态与当前用户消息，减少提示位置漂移；…',
    quote:
      'GSSC 把上下文装配拆成 Gather、Select、Structure、Compress 四个阶段，用稳定流程在有限 Token 预算内送入高信息密度内容。',
  },
  'context/long-term-memory': {
    title: '长期记忆分层与写入策略',
    url: 'https://offline.agent-research.example/context/long-term-memory',
    domain: 'offline.agent-research.example',
    snippet:
      '长期记忆通常区分情景、语义、程序与工作记忆，通过重要性、时间衰减和访问频次决定写入、召回与遗忘。',
    credibility: 0.91,
    summary:
      '长期记忆让智能体跨会话保留经验，但不应把所有交互都原样追加。常见做法是按认知类型分层：情景记忆记录特定时间发生的交互与结果，适合回忆“上次用户偏好什么”；语义记忆保存稳定事实与概念关系，适合作为领域知识；程序记忆保存可复用的步骤、工具用法与策略；工作记忆则是当前任务的短期状态，通常不持久化。分层后，不同类型可以使用不同的写入、检索与过期策略。',
    quote:
      '长期记忆通常区分情景、语义、程序与工作记忆，通过重要性、时间衰减和访问频次决定写入、召回与遗忘。',
  },
  'context/token-budget': {
    title: 'Token 预算与上下文裁剪',
    url: 'https://offline.agent-research.example/context/token-budget',
    domain: 'offline.agent-research.example',
    snippet:
      'Token 预算是上下文工程的硬约束：用本地计数器估算消息开销，结合输出预留与最近轮次保护，按最旧优先裁剪并保持工具调用原子配对。',
    credibility: 0.92,
    summary:
      'Token 预算管理的目标，是让每次模型调用都落在确定的上下文水位内，同时不破坏协议结构。实现上通常先用分词器对文本与消息计数，再根据上下文窗口减去输出预留，得到可用的输入预算。消息计数除了正文，还要计入角色、每轮框架开销以及工具调用参数的序列化开销；否则估算会系统性偏低，在长对话或工具密集场景中突然超限。裁剪策略需要遵守几条硬规则。',
    quote:
      'Token 预算是上下文工程的硬约束：用本地计数器估算消息开销，结合输出预留与最近轮次保护，按最旧优先裁剪并保持工具调用原子配对。',
  },
  'context/truncation-notes': {
    title: '工具输出截断与结构化笔记',
    url: 'https://offline.agent-research.example/context/truncation-notes',
    domain: 'offline.agent-research.example',
    snippet:
      '超长工具输出应先做头尾保留的中间省略截断，再把关键事实沉淀为带 sourceId 的结构化笔记，避免原始全文污染主控上下文。',
    credibility: 0.9,
    summary:
      '外部工具与检索接口经常返回远大于单轮预算的文本。直接把全文塞回主控，会同时带来三个问题：上下文窗口被少数结果占满、无关细节稀释关键信号、后续每轮调用都重复支付长上下文成本。工具输出截断器通过保留头部与尾部、省略中间重复明细来控制长度，并保证省略提示本身也计入上限，使最终字符串严格不超过最大字符数。',
    quote:
      '超长工具输出应先做头尾保留的中间省略截断，再把关键事实沉淀为带 sourceId 的结构化笔记，避免原始全文污染主控上下文。',
  },
  'context/hybrid-retrieval': {
    title: '混合检索：关键词与向量融合',
    url: 'https://offline.agent-research.example/context/hybrid-retrieval',
    domain: 'offline.agent-research.example',
    snippet:
      '混合检索把关键词匹配与语义向量召回融合，借助权重、重排和过滤兼顾精确术语命中与同义表达覆盖，提升上下文召回稳定性。',
    credibility: 0.89,
    summary:
      '单一检索方式各有盲区。关键词检索对术语、编号、专有名词和精确短语敏感，但难以处理同义改写与跨语言表达；向量检索擅长语义相似，却可能召回主题相近但关键实体不符的片段。混合检索把两路结果合并，常见做法是分别归一化得分后按权重融合，例如语义占较大权重、关键词补足精确命中，再通过去重、重排与阈值过滤得到最终上下文候选。',
    quote:
      '混合检索把关键词匹配与语义向量召回融合，借助权重、重排和过滤兼顾精确术语命中与同义表达覆盖，提升上下文召回稳定性。',
  },
  'research/orchestrator-worker': {
    title: 'Orchestrator-Worker 深度研究架构',
    url: 'https://offline.agent-research.example/research/orchestrator-worker',
    domain: 'offline.agent-research.example',
    snippet:
      'Orchestrator-Worker 把研究任务拆解、并发分派给隔离上下文的 Worker，再扇入结构化笔记与证据，由主控完成核查与报告合成。',
    credibility: 0.95,
    summary:
      'Orchestrator-Worker 是深度研究智能体的典型结构。Orchestrator 负责理解主题、拆解子问题、设定预算与总来源上限，并把子任务并发分派给 Worker；Worker 在各自隔离的上下文中检索来源、阅读正文、提炼结构化笔记，只把短摘要与来源标识回传主控。',
    quote:
      'Orchestrator-Worker 把研究任务拆解、并发分派给隔离上下文的 Worker，再扇入结构化笔记与证据，由主控完成核查与报告合成。',
  },
  'research/maker-checker': {
    title: 'Maker-Checker 独立核查',
    url: 'https://offline.agent-research.example/research/maker-checker',
    domain: 'offline.agent-research.example',
    snippet:
      'Maker-Checker 把生成与核查分离：Maker 提出断言与报告，Checker 独立检查引用是否存在、证据是否重叠，并给出可信度与状态。',
    credibility: 0.94,
    summary:
      'Maker-Checker 是一种把“产出”与“验收”拆开的控制模式。Maker 负责搜索、提炼和撰写，Checker 不参与生成，而是拿着断言、笔记与来源清单重新核对：断言引用的来源是否真实存在，引用编号或 sourceId 能否在来源列表中找到，断言中的关键词与笔记证据是否有足够重叠，是否存在明显矛盾或证据不足。',
    quote:
      'Maker-Checker 把生成与核查分离：Maker 提出断言与报告，Checker 独立检查引用是否存在、证据是否重叠，并给出可信度与状态。',
  },
  'research/citation-trace': {
    title: '引用追踪与来源核验',
    url: 'https://offline.agent-research.example/research/citation-trace',
    domain: 'offline.agent-research.example',
    snippet:
      '引用追踪要求每个关键断言绑定可解析的来源 ID 与参考文献条目，通过编号校验、可信度评估与交叉验证减少幻觉引用。',
    credibility: 0.9,
    summary:
      '引用追踪是研究型智能体可信度的基础。报告中的每个关键断言都应能回指到具体来源，来源列表则至少包含标题、网址、域名、摘要或正文片段与可信度。常见做法是在内部使用稳定的来源 ID（例如 S1、S2）绑定笔记与断言，在最终 Markdown 中映射为顺序引用编号 [1][2]，并在文末生成“参考文献”列表。编号映射必须集中维护，避免正文引用与文末条目错位。',
    quote:
      '引用追踪要求每个关键断言绑定可解析的来源 ID 与参考文献条目，通过编号校验、可信度评估与交叉验证减少幻觉引用。',
  },
  'research/eval-rewards': {
    title: 'Agent 评估与可验证奖励',
    url: 'https://offline.agent-research.example/research/eval-rewards',
    domain: 'offline.agent-research.example',
    snippet:
      'Agent 评估结合轨迹、可验证奖励与多维评分，关注任务是否完成、引用是否可核验、工具使用是否高效以及失败是否可恢复。',
    credibility: 0.9,
    summary:
      '评估智能体不能只看最终答案是否“像样”，还要观察到达答案的过程。轨迹评估记录每一步思考、工具调用、工具结果与耗时，用于检查是否出现无效循环、越权工具调用、遗漏关键步骤或错误恢复。对 Deep Research 而言，还应关注子主题覆盖度、来源数量与多样性、引用是否可解析、断言核查通过率，以及预算与截断事件是否在合理范围。',
    quote:
      'Agent 评估结合轨迹、可验证奖励与多维评分，关注任务是否完成、引用是否可核验、工具使用是否高效以及失败是否可恢复。',
  },
  'research/research-synthesis': {
    title: '研究报告合成与失败兜底',
    url: 'https://offline.agent-research.example/research/research-synthesis',
    domain: 'offline.agent-research.example',
    snippet:
      '报告合成把子主题笔记组织成摘要、章节与参考文献，并通过硬上限、离线回退和优雅降级保证研究流程在异常下仍可交付。',
    credibility: 0.93,
    summary:
      '研究合成的任务不是把笔记简单拼接，而是围绕主题重建论证结构：先写执行摘要，交代研究范围、来源规模与核查结论；再按子主题组织章节，每节引用相关笔记并用编号标注来源；最后生成参考文献列表与验证摘要。章节内容应优先保留带来源的事实与限定条件，避免把未验证的判断写成确定结论。Markdown 输出需要稳定的标题层级与引用格式，方便前端渲染和自动化检查。',
    quote:
      '报告合成把子主题笔记组织成摘要、章节与参考文献，并通过硬上限、离线回退和优雅降级保证研究流程在异常下仍可交付。',
  },
};

interface PresetConfig {
  docs: string[];
  subtopicDocIdx: number[][];
  tokens: number[];
}

// 9 组「主题 × 深度」的真实离线结果索引与 cl100k 消息 Token 计数（由 research-engine 实跑得到）
const PRESET_CONFIGS: Record<string, PresetConfig> = {
  'protocol:quick': {
    docs: [
      'protocols/mcp-a2a-boundary',
      'protocols/a2a-collaboration',
      'protocols/mcp-foundation',
      'protocols/mcp-primitives',
      'protocols/a2a-lifecycle',
      'research/context-isolation',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3, 4],
      [2, 3, 0, 1, 5],
    ],
    tokens: [66, 692, 682, 76],
  },
  'protocol:standard': {
    docs: [
      'protocols/mcp-a2a-boundary',
      'protocols/a2a-collaboration',
      'protocols/mcp-foundation',
      'protocols/mcp-primitives',
      'protocols/a2a-lifecycle',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3],
      [2, 3, 0, 1],
      [1, 0, 4, 2],
    ],
    tokens: [66, 532, 526, 554, 76],
  },
  'protocol:deep': {
    docs: [
      'protocols/mcp-a2a-boundary',
      'protocols/a2a-collaboration',
      'protocols/mcp-foundation',
      'protocols/mcp-primitives',
      'protocols/a2a-lifecycle',
    ],
    subtopicDocIdx: [
      [0, 1, 2],
      [2, 3, 0],
      [1, 0, 4],
      [0, 1, 2],
    ],
    tokens: [66, 398, 416, 452, 396, 76],
  },
  'context:quick': {
    docs: [
      'context/gssc-pipeline',
      'context/long-term-memory',
      'context/token-budget',
      'research/context-isolation',
      'protocols/mcp-foundation',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3, 4],
      [2, 0, 1, 3, 4],
    ],
    tokens: [66, 849, 852, 67],
  },
  'context:standard': {
    docs: [
      'context/gssc-pipeline',
      'context/long-term-memory',
      'context/token-budget',
      'research/context-isolation',
      'context/truncation-notes',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3],
      [2, 0, 1, 3],
      [4, 0, 3, 2],
    ],
    tokens: [66, 747, 750, 721, 67],
  },
  'context:deep': {
    docs: [
      'context/gssc-pipeline',
      'context/long-term-memory',
      'context/token-budget',
      'context/truncation-notes',
      'research/context-isolation',
      'context/hybrid-retrieval',
    ],
    subtopicDocIdx: [
      [0, 1, 2],
      [2, 0, 1],
      [3, 0, 4],
      [5, 1, 0],
    ],
    tokens: [66, 591, 594, 536, 598, 67],
  },
  'research:quick': {
    docs: [
      'research/orchestrator-worker',
      'research/context-isolation',
      'protocols/a2a-lifecycle',
      'protocols/mcp-a2a-boundary',
      'context/gssc-pipeline',
      'research/maker-checker',
      'research/citation-trace',
      'research/eval-rewards',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3, 4],
      [5, 6, 0, 7, 3],
    ],
    tokens: [66, 787, 796, 65],
  },
  'research:standard': {
    docs: [
      'research/orchestrator-worker',
      'research/context-isolation',
      'protocols/a2a-lifecycle',
      'protocols/mcp-a2a-boundary',
      'research/maker-checker',
      'research/citation-trace',
      'research/eval-rewards',
      'research/research-synthesis',
    ],
    subtopicDocIdx: [
      [0, 1, 2, 3],
      [4, 5, 0, 6],
      [7, 5, 0],
    ],
    tokens: [66, 625, 659, 543, 65],
  },
  'research:deep': {
    docs: [
      'research/orchestrator-worker',
      'research/context-isolation',
      'protocols/a2a-lifecycle',
      'research/maker-checker',
      'research/citation-trace',
      'research/research-synthesis',
      'context/truncation-notes',
      'research/eval-rewards',
    ],
    subtopicDocIdx: [
      [0, 1, 2],
      [3, 4, 0],
      [5, 4, 6],
      [5, 7, 0],
    ],
    tokens: [66, 488, 493, 582, 531, 65],
  },
};

const STAGES: Array<{ id: ResearchStage; label: string; progress: number }> = [
  { id: 'decompose', label: '拆解子主题', progress: 10 },
  { id: 'search', label: '并发检索', progress: 25 },
  { id: 'read', label: '隔离阅读', progress: 40 },
  { id: 'extract', label: '预算检查', progress: 55 },
  { id: 'verify', label: '独立核查', progress: 75 },
  { id: 'synthesize', label: '合成研报', progress: 90 },
  { id: 'complete', label: '完成交付', progress: 100 },
];

// ============================================================================
// 由真实离线引擎结果回放：子主题 / 来源 / 笔记 / 核查 / 报告 / 预算裁剪
// ============================================================================

interface SourceView {
  id: string;
  citation: number;
  docId: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  credibility: number;
  usedInSubTopics: string[];
}

interface SubtopicView {
  id: string;
  title: string;
  question: string;
  keywords: string[];
  status: 'done';
  sourceIds: string[];
  summary: string;
}

interface NoteView {
  id: string;
  subTopicId: string;
  sourceId: string;
  sourceCitation: number;
  content: string;
  quote: string;
  kind: 'fact';
  tags: string[];
  createdAt: number;
}

interface ClaimView {
  id: string;
  subTopicId: string;
  claim: string;
  status: ClaimStatus;
  confidence: number;
  supportingSourceIds: string[];
  evidence: string[];
  note: string;
}

interface TrimInfo {
  active: boolean;
  budgetTokens: number;
  beforeTokens: number;
  afterTokens: number;
  droppedCount: number;
  keptMessages: number;
}

interface ReportSectionView {
  id: string;
  title: string;
  content: string;
  subTopicId: string;
  sourceIds: string[];
}

interface ResearchSimulation {
  topicId: TopicId;
  topicText: string;
  depth: DepthId;
  tokenBudget: number;
  sources: SourceView[];
  subtopics: SubtopicView[];
  notes: NoteView[];
  claims: ClaimView[];
  verification: {
    totalClaims: number;
    supportedClaims: number;
    contradictedClaims: number;
    unverifiedClaims: number;
    overallConfidence: number;
    summary: string;
  };
  trim: TrimInfo;
  title: string;
  executiveSummary: string;
  sections: ReportSectionView[];
  markdown: string;
  wordCount: number;
  truncatedCount: number;
  stageDetails: Record<ResearchStage, string>;
}

const BASE_TIME = 1_760_000_000_000;

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[。；;，,.\s]+$/g, '');
}

function summarizeResearchContent(text: string, maxChars = 180): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;

  let summary = '';
  const sentences = cleaned.split(/(?<=[。！？!?])/);
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    if (summary && summary.length + piece.length > maxChars) break;
    summary += piece;
    if (summary.length >= maxChars) break;
  }
  if (!summary) summary = cleaned;
  if (summary.length > maxChars) {
    summary = `${summary.slice(0, maxChars - 1).trimEnd()}…`;
  }
  return summary;
}

function countWords(markdown: string): number {
  const chineseCharacters = (markdown.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const asciiWords = (markdown.match(/[A-Za-z0-9]+/g) ?? []).length;
  return chineseCharacters + asciiWords;
}

function buildResearchSimulation(
  topicId: TopicId,
  depth: DepthId,
  rawTokenBudget: number
): ResearchSimulation {
  const topicPreset = TOPIC_PRESETS.find((item) => item.id === topicId) ?? TOPIC_PRESETS[0]!;
  const topicText = topicPreset.topic;
  const config = PRESET_CONFIGS[`${topicId}:${depth}`]!;
  const docIds = config.docs;
  const docs = docIds.map((docId) => ({
    docId,
    ...RESEARCH_DOCS[docId]!,
  }));

  const subtopicCount = Math.min(
    DEPTH_SUBTOPIC_COUNT[depth],
    DEFAULT_MAX_SUBTOPICS,
    config.subtopicDocIdx.length
  );
  const templates = TOPIC_TEMPLATES[topicId];

  const subtopics: SubtopicView[] = [];
  for (let index = 0; index < subtopicCount; index += 1) {
    const template = templates[index]!;
    const docIndexes = config.subtopicDocIdx[index] ?? [];
    const sourceIds = docIndexes.map((docIndex) => `S${docIndex + 1}`);
    const summary = summarizeResearchContent(
      docIndexes
        .slice(0, 2)
        .map((docIndex) => docs[docIndex]?.summary ?? '')
        .join('；'),
      200
    );
    subtopics.push({
      id: `st-${index + 1}`,
      title: template.title,
      question: template.question,
      keywords: [...template.keywords],
      status: 'done',
      sourceIds,
      summary,
    });
  }

  const usedMap = new Map<string, string[]>();
  for (const subtopic of subtopics) {
    for (const sourceId of subtopic.sourceIds) {
      const used = usedMap.get(sourceId) ?? [];
      if (!used.includes(subtopic.id)) used.push(subtopic.id);
      usedMap.set(sourceId, used);
    }
  }

  const sources: SourceView[] = docs.map((doc, index) => {
    const id = `S${index + 1}`;
    return {
      id,
      citation: index + 1,
      docId: doc.docId,
      title: doc.title,
      url: doc.url,
      domain: doc.domain,
      snippet: doc.snippet,
      credibility: doc.credibility,
      usedInSubTopics: usedMap.get(id) ?? [],
    };
  });

  const notes: NoteView[] = [];
  for (const subtopic of subtopics) {
    for (const sourceId of subtopic.sourceIds) {
      const docIndex = Number(sourceId.slice(1)) - 1;
      const doc = docs[docIndex];
      if (!doc) continue;
      notes.push({
        id: `note-${String(notes.length + 1).padStart(2, '0')}`,
        subTopicId: subtopic.id,
        sourceId,
        sourceCitation: docIndex + 1,
        content: doc.summary,
        quote: doc.quote,
        kind: 'fact',
        tags: [subtopic.id, ...subtopic.keywords.slice(0, 2)],
        createdAt: BASE_TIME + (notes.length + 1) * 1000,
      });
    }
  }

  const claims: ClaimView[] = subtopics.map((subtopic) => {
    const firstNote = notes.find((note) => note.subTopicId === subtopic.id);
    if (!firstNote) {
      return {
        id: `claim-${subtopic.id}`,
        subTopicId: subtopic.id,
        claim: `子主题「${subtopic.title}」尚未检索到可用来源`,
        status: 'unverified',
        confidence: 0.12,
        supportingSourceIds: [],
        evidence: [],
        note: '未找到绑定来源的笔记证据，判定为未验证',
      };
    }
    const excerpt =
      firstNote.content.length > 160 ? `${firstNote.content.slice(0, 160)}…` : firstNote.content;
    return {
      id: `claim-${subtopic.id}`,
      subTopicId: subtopic.id,
      claim: `${stripTrailingPunctuation(firstNote.content)} [${firstNote.sourceId}]`,
      status: 'supported',
      confidence: 0.97,
      supportingSourceIds: [firstNote.sourceId],
      evidence: [excerpt],
      note: '引用来源存在，关键词与证据重叠度 100%',
    };
  });

  const supportedClaims = claims.filter((claim) => claim.status === 'supported').length;
  const contradictedClaims = claims.filter((claim) => claim.status === 'contradicted').length;
  const unverifiedClaims = claims.filter((claim) => claim.status === 'unverified').length;
  const overallConfidence =
    claims.length === 0
      ? 0
      : Math.round(
          (claims.reduce((sum, claim) => sum + claim.confidence, 0) / claims.length) * 1000
        ) / 1000;
  const verification = {
    totalClaims: claims.length,
    supportedClaims,
    contradictedClaims,
    unverifiedClaims,
    overallConfidence,
    summary:
      `共核查 ${claims.length} 条断言：支持 ${supportedClaims} 条，反驳 ${contradictedClaims} 条，` +
      `未验证 ${unverifiedClaims} 条，综合置信度 ${(overallConfidence * 100).toFixed(0)}%。`,
  };

  const citationIndex = new Map(sources.map((source) => [source.id, source.citation]));
  const sections: ReportSectionView[] = subtopics.map((subtopic, index) => {
    const subtopicNotes = notes.filter((note) => note.subTopicId === subtopic.id);
    const seen = new Set<string>();
    const lines: string[] = [];
    const sourceIds = new Set<string>();
    for (const note of subtopicNotes) {
      const citation = citationIndex.get(note.sourceId);
      if (!citation) continue;
      const key = `${note.sourceId}::${note.content}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sourceIds.add(note.sourceId);
      lines.push(`- ${note.content} [${citation}]`);
    }
    if (lines.length === 0) {
      lines.push('- 本子主题暂未检索到可引用来源，相关结论仍需进一步核实。');
    }
    return {
      id: `section-${index + 1}`,
      title: subtopic.title,
      content: lines.join('\n'),
      subTopicId: subtopic.id,
      sourceIds: [...sourceIds],
    };
  });

  const verificationPercent = Math.round(verification.overallConfidence * 100);
  const title = `深度研究报告：${topicText}`;
  const focusTitles = subtopics
    .slice(0, 3)
    .map((subtopic) => subtopic.title)
    .join('、');
  const verifiedSentence =
    verification.contradictedClaims > 0
      ? `其中 ${verification.contradictedClaims} 条存在证据冲突，需谨慎对待。`
      : '所有可核查断言均未发现明显反驳证据。';
  const executiveSummary =
    `本报告围绕「${topicText}」展开，拆解为 ${subtopics.length} 个子主题` +
    `${focusTitles ? `（${focusTitles}）` : ''}，综合 ${sources.length} 个来源完成证据整理。` +
    `Maker-Checker 共核查 ${verification.totalClaims} 条核心断言：支持 ${verification.supportedClaims} 条、` +
    `未验证 ${verification.unverifiedClaims} 条，综合置信度 ${verificationPercent}%。${verifiedSentence}`;

  const markdownParts: string[] = [
    `# ${title}`,
    `> 运行模式：offline ｜ 研究深度：${depth} ｜ 来源数：${sources.length} ｜ 核查置信度：${verificationPercent}%`,
    '## 执行摘要',
    executiveSummary,
  ];
  sections.forEach((section, index) => {
    markdownParts.push(`## ${index + 1}. ${section.title}`);
    markdownParts.push(section.content);
  });
  markdownParts.push('## 参考文献');
  if (sources.length === 0) {
    markdownParts.push('（本次研究未检索到可用来源）');
  } else {
    sources.forEach((source) => {
      const domainLabel = source.domain ? `（${source.domain}）` : '';
      markdownParts.push(`[${source.citation}] ${source.title}. ${source.url}${domainLabel}`);
    });
  }
  const markdown = markdownParts.join('\n\n');

  // 与 trimMessagesByBudget(..., { reserveForOutput: 0, keepRecentTurns: 0 }) 同口径：
  // 首条 system 永久保留，其余消息按最旧优先淘汰；budgetTokens 下限为 64。
  const tokenBudget = Number.isFinite(rawTokenBudget)
    ? Math.max(1, Math.floor(rawTokenBudget))
    : DEFAULT_TOKEN_BUDGET;
  const budgetTokens = Math.max(64, tokenBudget);
  const tokens = config.tokens;
  const beforeTokens = tokens.reduce((sum, count) => sum + count, 0);
  let afterTokens = beforeTokens;
  let dropCursor = 1;
  let droppedCount = 0;
  while (afterTokens > budgetTokens && dropCursor < tokens.length) {
    afterTokens -= tokens[dropCursor]!;
    droppedCount += 1;
    dropCursor += 1;
  }
  const trim: TrimInfo = {
    active: droppedCount > 0 || beforeTokens > budgetTokens,
    budgetTokens,
    beforeTokens,
    afterTokens,
    droppedCount,
    keptMessages: Math.max(0, tokens.length - droppedCount),
  };

  const stageDetails: Record<ResearchStage, string> = {
    decompose: `拆解研究主题「${topicText}」`,
    search: `Orchestrator 并发派发 ${subtopics.length} 个 Worker，来源总上限 ${DEFAULT_MAX_SOURCES}`,
    read: 'Worker 在隔离上下文阅读来源并提炼结构化笔记',
    extract: '检查汇总前上下文 Token 水位并执行预算裁剪',
    verify: 'Maker-Checker 独立核查关键断言与引用来源',
    synthesize: '整合笔记、引用编号与核查结果生成研究报告',
    complete: `研究完成：${subtopics.length} 个子主题、${sources.length} 个来源、${notes.length} 条笔记`,
  };

  return {
    topicId,
    topicText,
    depth,
    tokenBudget,
    sources,
    subtopics,
    notes,
    claims,
    verification,
    trim,
    title,
    executiveSummary,
    sections,
    markdown,
    wordCount: countWords(markdown),
    truncatedCount: 0,
    stageDetails,
  };
}

// ============================================================================
// 交互状态与标记
// ============================================================================

const topicId = ref<TopicId>('protocol');
const depth = ref<DepthId>('standard');
const tokenBudget = ref(DEFAULT_TOKEN_BUDGET);
const stageIdx = ref(STAGES.length - 1);
const playing = ref(false);
const reportMode = ref<'preview' | 'markdown'>('preview');
const selectedSourceId = ref<string | null>(null);
const trimPulseKey = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

const simulation = computed(() =>
  buildResearchSimulation(topicId.value, depth.value, tokenBudget.value)
);
const safeStageIdx = computed(() => Math.min(Math.max(stageIdx.value, 0), STAGES.length - 1));
const currentStage = computed(
  () => STAGES[safeStageIdx.value] ?? STAGES[0]!
);
const currentTopicPreset = computed(
  () => TOPIC_PRESETS.find((item) => item.id === topicId.value) ?? TOPIC_PRESETS[0]!
);
const sourceMap = computed(() => new Map(simulation.value.sources.map((source) => [source.id, source])));

const revealSources = computed(() => safeStageIdx.value >= 1);
const revealNotes = computed(() => safeStageIdx.value >= 2);
const revealTrim = computed(() => safeStageIdx.value >= 3);
const revealVerify = computed(() => safeStageIdx.value >= 4);
const revealReport = computed(() => safeStageIdx.value >= 5);

const TRIM_PROBES: Array<{ status: ClaimStatus; claim: string; note: string }> = [
  {
    status: 'partially_supported',
    claim: 'MCP 用统一协议连接外部工具与资源 [S1][S99]',
    note: '有效来源支持，但 [S99] 无法解析，降级为 partially_supported',
  },
  {
    status: 'unverified',
    claim: '火星已经建成永久性殖民城市 [S99]',
    note: '引用来源不存在，无法核验，保守判为 unverified',
  },
];

watch(simulation, () => {
  stop();
  stageIdx.value = STAGES.length - 1;
  selectedSourceId.value = null;
  trimPulseKey.value += 1;
});

function stop() {
  playing.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function selectTopic(id: TopicId) {
  if (topicId.value === id) return;
  stop();
  topicId.value = id;
}

function selectDepth(next: DepthId) {
  if (depth.value === next) return;
  stop();
  depth.value = next;
}

function setBudget(value: number) {
  stop();
  tokenBudget.value = Math.max(80, Math.min(2400, Math.round(value)));
}

function setStage(index: number) {
  stop();
  stageIdx.value = Math.max(0, Math.min(STAGES.length - 1, index));
}

function resetFlow() {
  stop();
  stageIdx.value = 0;
}

function prevStage() {
  stop();
  stageIdx.value = Math.max(0, safeStageIdx.value - 1);
}

function nextStage() {
  stop();
  stageIdx.value = Math.min(STAGES.length - 1, safeStageIdx.value + 1);
}

function togglePlay() {
  if (playing.value) {
    stop();
    return;
  }
  if (safeStageIdx.value >= STAGES.length - 1) stageIdx.value = 0;
  playing.value = true;
  timer = setInterval(() => {
    if (stageIdx.value < STAGES.length - 1) stageIdx.value += 1;
    else stop();
  }, 1500);
}

function selectSource(sourceId?: string) {
  if (!sourceId) return;
  selectedSourceId.value = selectedSourceId.value === sourceId ? null : sourceId;
}

function sourceCitation(sourceId: string): number {
  return sourceMap.value.get(sourceId)?.citation ?? 0;
}

function displayStatus(index: number): 'pending' | 'searching' | 'reading' | 'done' {
  if (safeStageIdx.value === 0) return 'pending';
  if (safeStageIdx.value === 1) return index % 2 === 0 ? 'searching' : 'pending';
  if (safeStageIdx.value === 2) return 'reading';
  return 'done';
}

function claimHighlighted(claim: ClaimView): boolean {
  return selectedSourceId.value !== null && claim.supportingSourceIds.includes(selectedSourceId.value);
}

function splitLines(content: string): string[] {
  return content.split('\n');
}

interface MdSegment {
  kind: 'text' | 'cite';
  text: string;
  sourceId?: string;
}

function parseReportLine(line: string): MdSegment[] {
  const text = line.replace(/^- /, '');
  const pattern = /\[(\d+)\]/g;
  const segments: MdSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    const number = Number(match[1]);
    const source = simulation.value.sources[number - 1];
    if (source) {
      segments.push({ kind: 'cite', text: `[${number}]`, sourceId: source.id });
    } else {
      segments.push({ kind: 'text', text: match[0] });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return segments;
}

function trimPct(value: number): number {
  const maxScale = Math.max(
    simulation.value.trim.beforeTokens,
    simulation.value.tokenBudget,
    1
  );
  return Math.max(0, Math.min(100, (value / maxScale) * 100));
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="rl-wrap sh-no-print">
    <div class="rl-head">
      <div class="rl-head-main">
        <div class="rl-title">自动化深度研究双模实验台（ResearchLab）</div>
        <div class="rl-sub">
          7 阶段严格对齐 ResearchStage；子主题 / 来源 / 笔记 / 核查 / 报告与 cl100k 消息 Token 数由离线引擎实跑得到，
          4 项硬上限与常量口径对齐 research-engine.ts
        </div>
      </div>
      <div class="rl-caps">
        <span class="rl-cap">maxSubTopics {{ DEFAULT_MAX_SUBTOPICS }}</span>
        <span class="rl-cap">maxSources {{ DEFAULT_MAX_SOURCES }}</span>
        <span class="rl-cap">maxDocChars {{ DEFAULT_MAX_DOC_CHARS }}</span>
        <span class="rl-cap">tokenBudget {{ DEFAULT_TOKEN_BUDGET }}</span>
      </div>
    </div>

    <!-- 本地真实大模型与 Wikipedia 实时调用舱 -->
    <LiveModelRunner
      paradigm="apps_research"
      title="真实引擎直连（本地 .env 大模型拆解 + 免费 Wikipedia 检索 + Maker-Checker）"
      hint="点击后由本地 VitePress 服务端调用 streamDeepResearch(mode='live')：真实大模型拆解子主题，并发调用免费 Wikipedia API（失败自动降级离线语料）并实时流式回传。"
      :payload="{ topic: currentTopicPreset.topic, depth, tokenBudget }"
    />

    <!-- 主题、深度与预算选择 -->
    <div class="rl-controls">
      <div class="rl-control-block">
        <div class="rl-control-label">研究主题（预设对齐 corpus.ts 三个方向）</div>
        <div class="rl-topics">
          <button
            v-for="preset in TOPIC_PRESETS"
            :key="preset.id"
            type="button"
            class="rl-topic sh-focusable"
            :class="{ active: topicId === preset.id }"
            @click="selectTopic(preset.id)"
          >
            <span class="rl-topic-title">{{ preset.label }}</span>
            <span class="rl-topic-hint">{{ preset.hint }}</span>
          </button>
        </div>
      </div>

      <div class="rl-control-row">
        <div class="rl-control-block">
          <div class="rl-control-label">研究深度（quick=2 / standard=3 / deep=4）</div>
          <div class="rl-depth">
            <button
              v-for="item in [
                { id: 'quick', label: 'quick · 2 子主题' },
                { id: 'standard', label: 'standard · 3 子主题' },
                { id: 'deep', label: 'deep · 4 子主题' },
              ]"
              :key="item.id"
              type="button"
              class="rl-depth-btn sh-focusable"
              :class="{ active: depth === item.id }"
              @click="selectDepth(item.id as DepthId)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="rl-control-block rl-budget-control">
          <div class="rl-control-label">
            汇总 Token 预算
            <strong class="rl-budget-val">{{ tokenBudget }}</strong>
            <span class="rl-budget-sub">
              （cl100k 消息计数；默认 {{ DEFAULT_TOKEN_BUDGET }}，最小 80）
            </span>
          </div>
          <div class="rl-budget-row">
            <input
              v-model.number="tokenBudget"
              type="range"
              class="rl-range"
              min="80"
              max="2400"
              step="40"
              aria-label="汇总 Token 预算"
            />
            <div class="rl-budget-btns">
              <button type="button" class="rl-mini-btn sh-focusable" @click="setBudget(2400)">
                默认 2400
              </button>
              <button type="button" class="rl-mini-btn warn sh-focusable" @click="setBudget(240)">
                极小预算 240
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 7 阶段回放 -->
    <div class="rl-stagebar">
      <div class="rl-stagebar-top">
        <div class="rl-stage-pills">
          <button
            v-for="(stage, index) in STAGES"
            :key="stage.id"
            type="button"
            class="rl-stage-pill sh-focusable"
            :class="{
              active: safeStageIdx === index,
              passed: index < safeStageIdx,
              final: stage.id === 'complete',
            }"
            @click="setStage(index)"
          >
            <span class="rl-stage-num">{{ index + 1 }}</span>
            <span class="rl-stage-id">{{ stage.id }}</span>
            <span class="rl-stage-label">{{ stage.label }}</span>
          </button>
        </div>
        <div class="rl-playback">
          <button type="button" class="rl-mini-btn sh-focusable" @click="resetFlow">重置</button>
          <button
            type="button"
            class="rl-mini-btn sh-focusable"
            :disabled="safeStageIdx === 0"
            @click="prevStage"
          >
            上一步
          </button>
          <button
            type="button"
            class="rl-mini-btn sh-focusable"
            :disabled="safeStageIdx === STAGES.length - 1"
            @click="nextStage"
          >
            下一步
          </button>
          <button type="button" class="rl-mini-btn primary sh-focusable" @click="togglePlay">
            {{ playing ? '暂停' : '自动播放' }}
          </button>
        </div>
      </div>
      <div class="rl-progress-track">
        <div class="rl-progress-fill" :style="{ width: `${currentStage.progress}%` }" />
      </div>
      <div class="rl-stage-detail">
        <button
          type="button"
          class="rl-stage-badge sh-focusable"
          @click="setStage(safeStageIdx)"
        >
          {{ currentStage.id }} · {{ currentStage.progress }}%
        </button>
        <span class="rl-stage-detail-text">{{ simulation.stageDetails[currentStage.id] }}</span>
      </div>
    </div>

    <div class="rl-grid">
      <!-- 左列：大纲树 + NoteStore -->
      <div class="rl-col">
        <div class="rl-card">
          <div class="rl-card-head">
            <div>
              <div class="rl-card-title">递归子主题大纲树实时展开</div>
              <div class="rl-card-sub">
                {{ currentTopicPreset.label }} · 深度 {{ depth }}（{{ simulation.subtopics.length }} 个子主题）·
                来源上限 {{ DEFAULT_MAX_SOURCES }}，实际扇入 {{ simulation.sources.length }} 篇
              </div>
            </div>
            <span class="rl-chip">{{ depth }} · {{ DEPTH_SUBTOPIC_COUNT[depth] }} 子主题</span>
          </div>

          <div class="rl-tree">
            <div class="rl-tree-root">
              <span class="rl-root-dot" />
              <div class="rl-root-body">
                <div class="rl-root-title">{{ simulation.topicText }}</div>
                <div class="rl-root-sub">root · {{ currentTopicPreset.id }} · offline-corpus</div>
              </div>
            </div>

            <div class="rl-tree-children">
              <div
                v-for="(subtopic, index) in simulation.subtopics"
                :key="subtopic.id"
                class="rl-branch"
              >
                <div class="rl-branch-head">
                  <span class="rl-branch-line" />
                  <code class="rl-sub-id">{{ subtopic.id }}</code>
                  <div class="rl-sub-title">{{ subtopic.title }}</div>
                  <span class="rl-status" :class="displayStatus(index)">
                    {{ displayStatus(index) }}
                  </span>
                </div>

                <div class="rl-branch-body">
                  <div class="rl-sub-question">
                    <span class="rl-leaf-label">Q</span>
                    <span>{{ subtopic.question }}</span>
                  </div>
                  <div class="rl-sub-keywords">
                    <span class="rl-leaf-label">KW</span>
                    <span v-for="keyword in subtopic.keywords" :key="keyword" class="rl-kw">
                      {{ keyword }}
                    </span>
                  </div>

                  <div v-if="revealSources" class="rl-sub-sources">
                    <span class="rl-leaf-label">SRC</span>
                    <button
                      v-for="sourceId in subtopic.sourceIds"
                      :key="sourceId"
                      type="button"
                      class="rl-src-chip sh-focusable"
                      :class="{ active: selectedSourceId === sourceId }"
                      @click="selectSource(sourceId)"
                    >
                      {{ sourceId }} → [{{ sourceCitation(sourceId) }}]
                    </button>
                  </div>
                  <div v-else class="rl-locked-hint">search 阶段将回传该子主题的来源集合…</div>

                  <div v-if="revealNotes" class="rl-sub-summary">
                    <span class="rl-leaf-label">SUMMARY</span>
                    <span>{{ subtopic.summary }}</span>
                  </div>
                  <div v-else class="rl-locked-hint">read 阶段将展开 Worker 提炼的结构化摘要…</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="rl-card">
          <div class="rl-card-head">
            <div>
              <div class="rl-card-title">NoteStore · 精炼笔记卡片</div>
              <div class="rl-card-sub">
                category = fact · 每条笔记绑定 subTopicId / sourceId / tags；点击来源编号可在右侧报告高亮对应来源
              </div>
            </div>
            <span class="rl-chip">{{ revealNotes ? simulation.notes.length : 0 }} 条笔记</span>
          </div>

          <div v-if="!revealNotes" class="rl-placeholder">
            read 阶段 Worker 将在隔离上下文中阅读来源并把摘要写入 NoteStore；点击「下一步」推进到 read 或直接跳到
            verify / synthesize。
          </div>
          <div v-else class="rl-notes">
            <div
              v-for="note in simulation.notes"
              :key="note.id"
              class="rl-note"
              :class="{ highlighted: selectedSourceId === note.sourceId }"
            >
              <div class="rl-note-head">
                <code class="rl-note-id">{{ note.id }}</code>
                <span class="rl-note-sub">{{ note.subTopicId }}</span>
                <button
                  type="button"
                  class="rl-note-src sh-focusable"
                  @click="selectSource(note.sourceId)"
                >
                  {{ note.sourceId }} → [{{ note.sourceCitation }}]
                </button>
                <span class="rl-note-kind">{{ note.kind }}</span>
              </div>
              <div class="rl-note-content">{{ note.content }}</div>
              <div v-if="note.quote" class="rl-note-quote">“{{ note.quote }}”</div>
              <div class="rl-note-tags">
                <span v-for="tag in note.tags" :key="tag" class="rl-note-tag">{{ tag }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 右列：Token 水位 + Maker-Checker -->
      <div class="rl-col">
        <div class="rl-card" :class="{ 'trim-card-active': revealTrim && simulation.trim.active }">
          <div class="rl-card-head">
            <div>
              <div class="rl-card-title">上下文 Token 预算水位条</div>
              <div class="rl-card-sub">
                trimMessagesByBudget(messages, { maxTokens: {{ tokenBudget }}, reserveForOutput: 0,
                keepRecentTurns: 0 }, counter)
              </div>
            </div>
            <span
              class="rl-chip"
              :class="revealTrim && simulation.trim.active ? 'warn' : 'ok'"
            >
              {{ revealTrim && simulation.trim.active ? 'context_trim 已触发' : '水位安全' }}
            </span>
          </div>

          <div class="rl-water-legend">
            <span>
              裁剪前 <strong>{{ simulation.trim.beforeTokens }}</strong> tok
            </span>
            <span>
              预算 <strong>{{ tokenBudget }}</strong> tok
            </span>
            <span>
              {{ revealTrim ? '裁剪后' : '裁剪后（extract 阶段计算）' }}
              <strong>{{ revealTrim ? simulation.trim.afterTokens : '—' }}</strong>
              <template v-if="revealTrim"> tok</template>
            </span>
          </div>

          <div :key="trimPulseKey" class="rl-water-wrap">
            <div class="rl-water-track">
              <div
                class="rl-water-before"
                :style="{ width: `${trimPct(simulation.trim.beforeTokens)}%` }"
              />
              <div
                class="rl-water-after"
                :class="{ danger: simulation.trim.active }"
                :style="{ width: `${revealTrim ? trimPct(simulation.trim.afterTokens) : 0}%` }"
              />
              <div
                class="rl-water-budget-line"
                :style="{ left: `${trimPct(tokenBudget)}%` }"
                :title="`Token 预算 ${tokenBudget}`"
              />
            </div>
            <div class="rl-water-scale">
              <span>0</span>
              <span>预算线 {{ tokenBudget }}</span>
              <span>{{ Math.max(simulation.trim.beforeTokens, tokenBudget) }} tok</span>
            </div>
          </div>

          <div v-if="!revealTrim" class="rl-placeholder">
            extract 阶段将汇总 NoteStore 笔记并检查 Token 水位；当前展示的是预估裁剪前水位。点击「下一步」或
            「自动播放」推进到 extract。
          </div>
          <template v-else>
            <div
              v-if="simulation.trim.active"
              :key="`trim-${trimPulseKey}`"
              class="rl-trim-alert"
            >
              <div class="rl-trim-alert-title">⚡ context_trim 事件</div>
              <div class="rl-trim-alert-grid">
                <span>
                  beforeTokens <strong>{{ simulation.trim.beforeTokens }}</strong>
                </span>
                <span>
                  afterTokens <strong>{{ simulation.trim.afterTokens }}</strong>
                </span>
                <span>
                  droppedCount <strong>{{ simulation.trim.droppedCount }}</strong>
                </span>
                <span>
                  budgetTokens <strong>{{ simulation.trim.budgetTokens }}</strong>
                </span>
                <span>
                  summarizedCount <strong>0</strong>
                </span>
                <span>
                  preservedToolPairs <strong>0</strong>
                </span>
              </div>
              <div class="rl-trim-alert-note">
                首条 system 消息被保留；最旧的
                {{ simulation.trim.droppedCount }} 条非 system 消息被淘汰，剩余
                {{ simulation.trim.keptMessages }} 条消息仍在预算内。
              </div>
            </div>
            <div v-else class="rl-trim-safe">
              ✅ 裁剪前 {{ simulation.trim.beforeTokens }} tokens ≤ 预算
              {{ simulation.trim.budgetTokens }}，未触发 context_trim；保留全部
              {{ simulation.trim.keptMessages }} 条消息。
            </div>
          </template>

          <div class="rl-water-facts">
            <span>cl100k 消息口径（每条消息 4 token 框架开销）</span>
            <span>DEFAULT_MAX_DOC_CHARS = {{ DEFAULT_MAX_DOC_CHARS }}</span>
            <span>truncatedCount = {{ simulation.truncatedCount }}</span>
          </div>
        </div>

        <div class="rl-card">
          <div class="rl-card-head">
            <div>
              <div class="rl-card-title">Maker-Checker 独立核查</div>
              <div class="rl-card-sub">
                verifyResearchClaims：引用解析 + 关键词重叠；阈值 0.25 / 0.08；不参与检索与写作
              </div>
            </div>
            <span
              class="rl-chip"
              :class="
                simulation.verification.unverifiedClaims > 0 ||
                simulation.verification.contradictedClaims > 0
                  ? 'warn'
                  : 'ok'
              "
            >
              {{ revealVerify ? `综合置信度 ${(simulation.verification.overallConfidence * 100).toFixed(0)}%` : '等待 verify' }}
            </span>
          </div>

          <div v-if="!revealVerify" class="rl-placeholder">
            verify 阶段将逐条核查子主题核心断言：引用是否存在、关键词与「来源标题 + 摘要 + 笔记」证据是否重叠。
            点击「下一步」推进到 verify。
          </div>
          <template v-else>
            <div class="rl-verify-stats">
              <div class="rl-verify-stat">
                <span>totalClaims</span>
                <strong>{{ simulation.verification.totalClaims }}</strong>
              </div>
              <div class="rl-verify-stat">
                <span>supported</span>
                <strong>{{ simulation.verification.supportedClaims }}</strong>
              </div>
              <div class="rl-verify-stat">
                <span>unverified</span>
                <strong>{{ simulation.verification.unverifiedClaims }}</strong>
              </div>
              <div class="rl-verify-stat">
                <span>overallConfidence</span>
                <strong>{{ simulation.verification.overallConfidence.toFixed(2) }}</strong>
              </div>
            </div>

            <div class="rl-claims">
              <div
                v-for="claim in simulation.claims"
                :key="claim.id"
                class="rl-claim"
                :class="{ highlighted: claimHighlighted(claim) }"
              >
                <div class="rl-claim-head">
                  <span class="rl-claim-badge" :class="claim.status">{{ claim.status }}</span>
                  <span class="rl-claim-id">{{ claim.id }}</span>
                  <span class="rl-claim-conf">置信度 {{ claim.confidence.toFixed(2) }}</span>
                </div>
                <div class="rl-claim-text">{{ claim.claim }}</div>
                <div class="rl-claim-meta">
                  <button
                    v-for="sourceId in claim.supportingSourceIds"
                    :key="sourceId"
                    type="button"
                    class="rl-src-chip sh-focusable"
                    :class="{ active: selectedSourceId === sourceId }"
                    @click="selectSource(sourceId)"
                  >
                    {{ sourceId }} → [{{ sourceCitation(sourceId) }}]
                  </button>
                  <span class="rl-claim-note">{{ claim.note }}</span>
                </div>
              </div>
            </div>

            <div class="rl-probes">
              <div class="rl-probes-title">徽章状态探针（仅演示样式，不写入本次研报）</div>
              <div v-for="probe in TRIM_PROBES" :key="probe.status" class="rl-probe">
                <span class="rl-claim-badge" :class="probe.status">{{ probe.status }}</span>
                <span class="rl-probe-body">
                  <strong>{{ probe.claim }}</strong>
                  <small>{{ probe.note }}</small>
                </span>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- Markdown 研报预览 -->
    <div class="rl-card rl-report-card">
      <div class="rl-card-head">
        <div>
          <div class="rl-card-title">Markdown 研报预览</div>
          <div class="rl-card-sub">
            synthesize 阶段生成；点击正文中的 [1][2] 高亮右侧对应来源卡片，点击来源卡片可取消高亮或切换
          </div>
        </div>
        <div class="rl-report-tabs">
          <button
            type="button"
            class="rl-mini-btn sh-focusable"
            :class="{ active: reportMode === 'preview' }"
            @click="reportMode = 'preview'"
          >
            渲染预览
          </button>
          <button
            type="button"
            class="rl-mini-btn sh-focusable"
            :class="{ active: reportMode === 'markdown' }"
            @click="reportMode = 'markdown'"
          >
            Markdown 源文
          </button>
        </div>
      </div>

      <div v-if="!revealReport" class="rl-placeholder">
        synthesize 阶段将把 NoteStore 笔记、引用编号与核查结果合成研报；点击「下一步」推进到 synthesize，或直接点击
        complete 查看最终结果（默认停在 complete）。
      </div>

      <div v-else-if="reportMode === 'preview'" class="rl-report-body">
        <div class="rl-report-preview">
          <h3 class="rl-report-title">{{ simulation.title }}</h3>
          <div class="rl-report-meta">
            offline 离线语料 · 深度 {{ depth }} · {{ simulation.sources.length }} 个来源 ·
            {{ simulation.notes.length }} 条笔记 · 核查置信度
            {{ (simulation.verification.overallConfidence * 100).toFixed(0) }}% · 约
            {{ simulation.wordCount }} 字
          </div>

          <div class="rl-report-section">
            <h4>执行摘要</h4>
            <p class="rl-exec-summary">{{ simulation.executiveSummary }}</p>
          </div>

          <div
            v-for="(section, index) in simulation.sections"
            :key="section.id"
            class="rl-report-section"
          >
            <h4>{{ index + 1 }}. {{ section.title }}</h4>
            <div
              v-for="(line, lineIndex) in splitLines(section.content)"
              :key="`${section.id}-${lineIndex}`"
              class="rl-report-line"
            >
              <span class="rl-report-bullet">•</span>
              <span class="rl-report-line-body">
                <template v-for="(segment, segIndex) in parseReportLine(line)" :key="segIndex">
                  <button
                    v-if="segment.kind === 'cite' && segment.sourceId"
                    type="button"
                    class="rl-cite sh-focusable"
                    :class="{ active: selectedSourceId === segment.sourceId }"
                    :title="`高亮来源 ${segment.sourceId}`"
                    @click="selectSource(segment.sourceId)"
                  >
                    {{ segment.text }}
                  </button>
                  <span v-else>{{ segment.text }}</span>
                </template>
              </span>
            </div>
          </div>
        </div>

        <aside class="rl-report-side">
          <div class="rl-report-side-title">
            参考文献 · {{ simulation.sources.length }} 篇
            <span v-if="selectedSourceId" class="rl-selected-hint">
              已高亮 {{ selectedSourceId }} → [{{ sourceCitation(selectedSourceId) }}]
            </span>
          </div>
          <div class="rl-source-list">
            <article
              v-for="source in simulation.sources"
              :key="source.id"
              class="rl-source-card"
              :class="{ active: selectedSourceId === source.id }"
              role="button"
              tabindex="0"
              :aria-label="`来源 ${source.id} ${source.title}`"
              @click="selectSource(source.id)"
              @keydown.enter.prevent="selectSource(source.id)"
              @keydown.space.prevent="selectSource(source.id)"
            >
              <div class="rl-source-top">
                <code class="rl-source-id">{{ source.id }}</code>
                <span class="rl-source-cite">[{{ source.citation }}]</span>
                <span class="rl-source-cred">
                  可信度 {{ (source.credibility * 100).toFixed(0) }}%
                </span>
              </div>
              <div class="rl-source-title">{{ source.title }}</div>
              <div class="rl-source-domain">{{ source.domain }}</div>
              <div class="rl-source-snippet">{{ source.snippet }}</div>
              <div class="rl-source-used">
                用于：
                <span v-for="subtopicId in source.usedInSubTopics" :key="subtopicId" class="rl-used-chip">
                  {{ subtopicId }}
                </span>
              </div>
            </article>
          </div>
        </aside>
      </div>

      <pre v-else class="rl-markdown-raw">{{ simulation.markdown }}</pre>
    </div>
  </div>
</template>

<style scoped>
.rl-wrap {
  margin: 20px 0;
  padding: 16px;
  border: 1px solid var(--sh-border);
  border-radius: var(--sh-radius-lg);
  background: var(--sh-surface);
  box-shadow: var(--sh-shadow);
  color: var(--vp-c-text-1);
  min-width: 0;
}
.rl-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}
.rl-head-main {
  flex: 1 1 340px;
  min-width: 0;
}
.rl-title {
  font-size: 15.5px;
  font-weight: 700;
  line-height: 1.4;
}
.rl-sub {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-caps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rl-cap {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 99px;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  white-space: nowrap;
}
.rl-controls {
  padding: 11px 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
}
.rl-control-block {
  min-width: 0;
}
.rl-control-label {
  font-size: 12px;
  color: var(--vp-c-text-2);
  line-height: 1.5;
  margin-bottom: 5px;
}
.rl-budget-val {
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-1);
  font-size: 12.5px;
}
.rl-budget-sub {
  font-size: 11px;
}
.rl-topics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 7px;
}
.rl-topic {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.rl-topic:hover {
  border-color: var(--sh-border-strong);
}
.rl-topic.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  box-shadow: 0 0 0 1px var(--sh-action) inset;
}
.rl-topic-title {
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.4;
}
.rl-topic-hint {
  font-size: 11px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
}
.rl-control-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
  gap: 12px;
  align-items: start;
}
.rl-depth {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rl-depth-btn,
.rl-mini-btn {
  padding: 5px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-1);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.rl-depth-btn:hover,
.rl-mini-btn:hover:not(:disabled) {
  border-color: var(--sh-border-strong);
}
.rl-depth-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 700;
}
.rl-mini-btn.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-weight: 700;
}
.rl-mini-btn.warn {
  border-color: var(--sh-final);
  color: var(--sh-final);
}
.rl-mini-btn.primary {
  border-color: #38bdf8;
  background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%);
  color: #ffffff;
  font-weight: 700;
  box-shadow: 0 3px 12px rgba(37, 99, 235, 0.32);
}
.rl-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.rl-budget-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.rl-range {
  flex: 1 1 150px;
  min-width: 120px;
  accent-color: var(--sh-action);
  cursor: pointer;
}
.rl-budget-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.rl-stagebar {
  padding: 15px;
  border-radius: var(--sh-radius-lg);
  border: 1px solid rgba(56, 189, 248, 0.34);
  background:
    radial-gradient(circle at 12% 20%, rgba(56, 189, 248, 0.16), transparent 45%),
    radial-gradient(circle at 88% 75%, rgba(52, 211, 153, 0.15), transparent 45%),
    linear-gradient(rgba(56, 189, 248, 0.055) 1px, transparent 1px),
    linear-gradient(90deg, rgba(56, 189, 248, 0.055) 1px, transparent 1px),
    linear-gradient(155deg, #071225 0%, #0d1f3d 55%, #071326 100%);
  background-size: auto, auto, 22px 22px, 22px 22px, auto;
  box-shadow:
    inset 0 1px 0 rgba(125, 211, 252, 0.14),
    0 12px 28px rgba(2, 6, 23, 0.3);
  color: #f1f5f9;
  margin-bottom: 14px;
  min-width: 0;
}
.rl-stagebar-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 10px;
}
.rl-stage-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1 1 420px;
  min-width: 0;
}
.rl-stage-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 9px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(11, 24, 46, 0.78);
  backdrop-filter: blur(8px);
  color: #e2e8f0;
  cursor: pointer;
  font-size: 11px;
  line-height: 1.3;
  min-width: 0;
  transition:
    border-color 0.2s var(--sh-ease),
    box-shadow 0.2s var(--sh-ease),
    transform 0.2s var(--sh-ease);
}
.rl-stage-pill:hover {
  border-color: rgba(56, 189, 248, 0.65);
  transform: translateY(-1px);
}
.rl-stage-pill.passed {
  border-color: rgba(52, 211, 153, 0.6);
}
.rl-stage-pill.active {
  border-color: #38bdf8;
  background: rgba(14, 165, 233, 0.22);
  box-shadow: 0 0 16px rgba(56, 189, 248, 0.35);
  transform: translateY(-1px);
}
.rl-stage-pill.final.active {
  border-color: #34d399;
  background: rgba(16, 185, 129, 0.22);
  box-shadow: 0 0 16px rgba(52, 211, 153, 0.35);
}
.rl-stage-num {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 700;
  background: rgba(56, 189, 248, 0.18);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #bae6fd;
  flex: none;
}
.rl-stage-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: #7dd3fc;
}
.rl-stage-pill.final .rl-stage-id {
  color: #6ee7b7;
}
.rl-stage-label {
  color: #cbd5e1;
  font-size: 10.5px;
}
.rl-playback {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.rl-playback .rl-mini-btn:not(.primary) {
  background: rgba(15, 23, 42, 0.72);
  border-color: rgba(148, 163, 184, 0.34);
  color: #e2e8f0;
}
.rl-playback .rl-mini-btn:not(.primary):hover:not(:disabled) {
  border-color: rgba(56, 189, 248, 0.7);
  color: #ffffff;
}
.rl-stagebar .rl-stage-detail-text {
  color: #cbd5e1;
}
.rl-stagebar .rl-stage-badge {
  background: rgba(14, 165, 233, 0.22);
  border-color: rgba(56, 189, 248, 0.55);
  color: #e0f2fe;
}
.rl-progress-track {
  height: 8px;
  border-radius: 99px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(56, 189, 248, 0.28);
  overflow: hidden;
  margin-bottom: 9px;
}
.rl-progress-fill {
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, #0ea5e9 0%, #a855f7 55%, #34d399 100%);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.65);
  transition: width 0.3s var(--sh-ease);
}
.rl-stage-detail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  font-size: 12px;
  line-height: 1.5;
}
.rl-stage-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  color: var(--sh-action);
  cursor: pointer;
}
.rl-stage-detail-text {
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr);
  gap: 12px;
  align-items: start;
  margin-bottom: 12px;
}
.rl-col {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.rl-card {
  padding: 12px;
  border-radius: var(--sh-radius);
  border: 1px solid var(--sh-border);
  background: var(--vp-c-bg-soft);
  min-width: 0;
}
.rl-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 9px;
}
.rl-card-title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}
.rl-card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 99px;
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.rl-chip.ok {
  color: var(--sh-observe);
  border-color: var(--sh-observe);
  background: var(--sh-observe-bg);
}
.rl-chip.warn {
  color: var(--sh-danger);
  border-color: var(--sh-danger);
  background: var(--sh-danger-bg);
}
.rl-tree {
  display: grid;
  gap: 4px;
}
.rl-tree-root {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
}
.rl-root-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--sh-action);
  box-shadow: 0 0 0 3px var(--sh-action-bg);
  flex: none;
}
.rl-root-body {
  min-width: 0;
}
.rl-root-title {
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}
.rl-root-sub {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.rl-tree-children {
  display: grid;
  gap: 7px;
  margin-left: 5px;
  padding-left: 12px;
  border-left: 1px dashed var(--sh-border-strong);
}
.rl-branch {
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  padding: 8px;
  min-width: 0;
}
.rl-branch-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 6px;
}
.rl-branch-line {
  width: 6px;
  height: 1px;
  background: var(--sh-border-strong);
  flex: none;
}
.rl-sub-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  padding: 1px 5px;
  border-radius: 4px;
}
.rl-sub-title {
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}
.rl-status {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.rl-status.pending {
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border-color: var(--sh-border);
}
.rl-status.searching {
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border-color: var(--sh-action);
}
.rl-status.reading {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.rl-status.done {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.rl-branch-body {
  display: grid;
  gap: 5px;
  margin-top: 6px;
  padding-left: 10px;
  border-left: 1px dashed var(--sh-border);
}
.rl-sub-question,
.rl-sub-keywords,
.rl-sub-sources,
.rl-sub-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
  min-width: 0;
}
.rl-leaf-label {
  flex: none;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 700;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  border-radius: 3px;
  padding: 0 4px;
}
.rl-kw {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--sh-surface-2);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.rl-src-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  cursor: pointer;
  line-height: 1.5;
}
.rl-src-chip:hover,
.rl-src-chip.active {
  background: var(--sh-action);
  color: var(--sh-surface);
}
.rl-locked-hint {
  font-size: 11px;
  color: var(--vp-c-text-2);
  font-style: italic;
  line-height: 1.5;
}
.rl-placeholder {
  padding: 13px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-border-strong);
  font-size: 12px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.rl-notes {
  display: grid;
  gap: 7px;
  max-height: 430px;
  overflow-y: auto;
  padding-right: 2px;
}
.rl-note {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.rl-note.highlighted {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.rl-note-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-bottom: 4px;
}
.rl-note-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  padding: 0 4px;
  border-radius: 3px;
}
.rl-note-sub {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.rl-note-src {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 99px;
  border: 1px solid var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  cursor: pointer;
}
.rl-note-kind {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border: 1px solid var(--sh-observe);
  border-radius: 99px;
  padding: 0 5px;
}
.rl-note-content {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.rl-note-quote {
  margin-top: 4px;
  padding-left: 7px;
  border-left: 2px solid var(--sh-border-strong);
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-note-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}
.rl-note-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.rl-water-legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  font-size: 11.5px;
  color: var(--vp-c-text-2);
  margin-bottom: 7px;
}
.rl-water-legend strong {
  font-family: var(--vp-font-family-mono);
  color: var(--vp-c-text-1);
}
.rl-water-wrap {
  margin-bottom: 9px;
}
.rl-water-track {
  position: relative;
  height: 20px;
  border-radius: 99px;
  background: var(--sh-surface-3);
  border: 1px solid var(--sh-border);
  overflow: hidden;
}
.rl-water-before {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--sh-action-bg);
  transition: width 0.3s var(--sh-ease);
}
.rl-water-after {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--sh-observe);
  border-radius: 99px;
  transition: width 0.35s var(--sh-ease);
  opacity: 0.85;
}
.rl-water-after.danger {
  background: var(--sh-danger);
}
.rl-water-budget-line {
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 0;
  border-left: 2px dashed var(--sh-final);
  z-index: 2;
}
.rl-water-scale {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 8px;
  margin-top: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.rl-water-scale span:nth-child(2) {
  color: var(--sh-final);
}
.trim-card-active {
  border-color: var(--sh-danger);
}
.rl-trim-alert {
  padding: 9px 10px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-danger);
  background: var(--sh-danger-bg);
  animation: rl-trim-pulse 0.9s ease 2;
}
.rl-trim-alert-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--sh-danger);
  margin-bottom: 5px;
}
.rl-trim-alert-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 4px 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  color: var(--vp-c-text-2);
}
.rl-trim-alert-grid strong {
  color: var(--vp-c-text-1);
}
.rl-trim-alert-note {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.rl-trim-safe {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-observe);
  background: var(--sh-observe-bg);
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-1);
}
.rl-water-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
  margin-top: 8px;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.rl-verify-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(105px, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}
.rl-verify-stat {
  padding: 6px 7px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.rl-verify-stat span {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.rl-verify-stat strong {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
}
.rl-claims {
  display: grid;
  gap: 7px;
  max-height: 350px;
  overflow-y: auto;
  padding-right: 2px;
}
.rl-claim {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease);
}
.rl-claim.highlighted {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
}
.rl-claim-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-bottom: 4px;
}
.rl-claim-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 99px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.rl-claim-badge.supported {
  color: var(--sh-observe);
  background: var(--sh-observe-bg);
  border-color: var(--sh-observe);
}
.rl-claim-badge.partially_supported {
  color: var(--sh-final);
  background: var(--sh-final-bg);
  border-color: var(--sh-final);
}
.rl-claim-badge.contradicted {
  color: var(--sh-danger);
  background: var(--sh-danger-bg);
  border-color: var(--sh-danger);
}
.rl-claim-badge.unverified {
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border-color: var(--sh-border-strong);
}
.rl-claim-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.rl-claim-conf {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.rl-claim-text {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.rl-claim-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin-top: 5px;
}
.rl-claim-note {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-probes {
  margin-top: 9px;
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px dashed var(--sh-border-strong);
  background: var(--vp-c-bg-soft);
  display: grid;
  gap: 5px;
}
.rl-probes-title {
  font-size: 10.5px;
  color: var(--vp-c-text-2);
  line-height: 1.45;
}
.rl-probe {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 5px;
}
.rl-probe-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  font-size: 11px;
  line-height: 1.45;
}
.rl-probe-body strong {
  font-weight: 600;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.rl-probe-body small {
  font-size: 10px;
  color: var(--vp-c-text-2);
  line-height: 1.4;
}
.rl-report-card {
  margin-bottom: 0;
}
.rl-report-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.rl-report-body {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(260px, 0.9fr);
  gap: 12px;
  align-items: start;
}
.rl-report-preview {
  min-width: 0;
  padding: 12px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
}
.rl-report-title {
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.45;
  word-break: break-word;
}
.rl-report-meta {
  margin-top: 4px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--sh-border);
  font-size: 11px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}
.rl-report-section {
  margin-top: 10px;
}
.rl-report-section h4 {
  margin: 0 0 4px;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.45;
}
.rl-exec-summary {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-report-line {
  display: flex;
  gap: 5px;
  align-items: flex-start;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--vp-c-text-1);
  word-break: break-word;
}
.rl-report-bullet {
  flex: none;
  color: var(--sh-action);
  line-height: 1.65;
}
.rl-report-line-body {
  min-width: 0;
}
.rl-cite {
  display: inline-block;
  margin: 0 1px;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid var(--sh-action);
  background: var(--sh-action-bg);
  color: var(--sh-action);
  font-family: var(--vp-font-family-mono);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.5;
  vertical-align: baseline;
  cursor: pointer;
}
.rl-cite:hover,
.rl-cite.active {
  background: var(--sh-action);
  color: var(--sh-surface);
}
.rl-report-side {
  min-width: 0;
}
.rl-report-side-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  font-size: 12px;
  font-weight: 700;
  margin-bottom: 6px;
}
.rl-selected-hint {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 600;
  color: var(--sh-action);
}
.rl-source-list {
  display: grid;
  gap: 7px;
  max-height: 560px;
  overflow-y: auto;
  padding-right: 2px;
}
.rl-source-card {
  padding: 8px 9px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  cursor: pointer;
  min-width: 0;
  transition:
    border-color 0.18s var(--sh-ease),
    background 0.18s var(--sh-ease),
    box-shadow 0.18s var(--sh-ease);
}
.rl-source-card:hover {
  border-color: var(--sh-border-strong);
}
.rl-source-card.active {
  border-color: var(--sh-action);
  background: var(--sh-action-bg);
  box-shadow: 0 0 0 1px var(--sh-action) inset;
}
.rl-source-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-bottom: 3px;
}
.rl-source-id {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--sh-action);
  background: var(--sh-action-bg);
  border: 1px solid var(--sh-action);
  border-radius: 4px;
  padding: 0 4px;
}
.rl-source-cite {
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.rl-source-cred {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  color: var(--sh-observe);
}
.rl-source-title {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.45;
  word-break: break-word;
}
.rl-source-domain {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  line-height: 1.4;
  color: var(--vp-c-text-2);
  overflow-wrap: anywhere;
}
.rl-source-snippet {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  word-break: break-word;
}
.rl-source-used {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  margin-top: 4px;
  font-size: 10px;
  color: var(--vp-c-text-2);
}
.rl-used-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 9.5px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--sh-border);
  color: var(--vp-c-text-2);
}
.rl-markdown-raw {
  margin: 0;
  padding: 12px;
  border-radius: var(--sh-radius-sm);
  border: 1px solid var(--sh-border);
  background: var(--sh-surface);
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--vp-c-text-1);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 520px;
  overflow-y: auto;
}
@keyframes rl-trim-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
  50% {
    box-shadow: 0 0 0 4px var(--sh-danger-bg);
  }
}
@media (max-width: 900px) {
  .rl-grid,
  .rl-report-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .rl-control-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .rl-source-list {
    max-height: 360px;
  }
}
@media (max-width: 640px) {
  .rl-wrap {
    padding: 12px;
  }
  .rl-notes,
  .rl-claims {
    max-height: 320px;
  }
}
</style>
