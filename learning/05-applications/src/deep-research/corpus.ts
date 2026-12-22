/**
 * 离线研究语料库：为 Deep Research 提供零网络、可复现的检索底座。
 *
 * 语料按三个方向组织：Agent 通信协议、上下文工程与长期记忆、多智能体编排与深度研究。
 * 每篇文档都保留结构化字段与足够长的正文，便于搜索适配器演示截断保护与笔记提炼。
 */

export interface CorpusDocument {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  content: string;
  /** 来源可信度（0 ~ 1） */
  credibility: number;
  tags: string[];
}

const DOMAIN = 'offline.agent-research.example';

const CORPUS: CorpusDocument[] = [
  // ============================================================================
  // 主题一：AI Agent 通信协议（MCP 与 A2A 分工演进）
  // ============================================================================
  {
    id: 'mcp-foundation',
    title: 'MCP：模型上下文协议全景',
    url: `https://${DOMAIN}/protocols/mcp-foundation`,
    domain: DOMAIN,
    snippet:
      'MCP（Model Context Protocol，模型上下文协议）用统一协议把模型与外部工具、资源、提示模板连接起来，降低重复集成成本。',
    content:
      'MCP（Model Context Protocol，模型上下文协议）关注的是模型如何发现并调用外部能力。它把宿主应用、客户端与服务器解耦：宿主提供模型与用户交互界面，客户端维护与服务器的连接，服务器暴露工具、资源与提示模板三类原语。这样，同一个文件系统、数据库或业务系统只需实现一次 MCP 服务器，就能被多个支持 MCP 的宿主复用，而不必为每个模型供应商重复编写适配层。\n\n' +
      '协议基于 JSON-RPC 风格的消息交换，覆盖能力协商、初始化、工具列表发现、工具调用、资源读取与变更通知等环节。工具调用返回结构化结果，便于模型继续推理，也便于上层做权限控制、超时与审计。MCP 的边界在于“模型到外部能力”的连接：它不规定多个智能体之间如何相互委托任务，也不规定跨组织的服务发现与身份信任模型。因此，在复杂系统中，MCP 通常作为工具接入层，与负责 Agent 间协作的协议配合使用。\n\n' +
      '工程落地时，MCP 的关键风险包括工具描述漂移、服务端越权、传输中断以及返回体过大污染上下文。常见治理手段是给每个服务器设置最小权限、对工具输出做截断与脱敏、在客户端维护健康检查与超时，并把工具调用纳入审计日志。理解这一定位，有助于避免把 MCP 当成万能协议：它解决的是能力接入与上下文供给，而不是端到端的自治协作。',
    credibility: 0.93,
    tags: ['MCP', 'Model Context Protocol', '协议', '工具', '资源', '提示', 'JSON-RPC', '上下文'],
  },
  {
    id: 'mcp-primitives',
    title: 'MCP 工具、资源与提示原语',
    url: `https://${DOMAIN}/protocols/mcp-primitives`,
    domain: DOMAIN,
    snippet:
      'MCP 通过 Tools、Resources、Prompts 三类原语分别表达可执行动作、可读取数据与可复用指令，服务端与客户端通过能力协商决定可用集合。',
    content:
      'MCP 的核心抽象可以概括为三类原语。工具（Tools）是模型可以发起的可执行动作，通常带 JSON Schema 参数描述和有副作用的执行语义；资源（Resources）是模型或应用可以读取的数据，例如文件、文档片段、数据库记录或配置；提示（Prompts）是服务端提供的可复用指令模板，便于把领域经验封装成稳定的交互入口。三类原语分离后，权限与审计可以按类别设计：读资源与执行工具不必共用同一套授权策略。\n\n' +
      '客户端与服务端在初始化阶段交换能力声明，再按需拉取工具列表和资源列表。工具调用通常包含名称、参数、请求标识与超时信息，服务端返回内容块列表，客户端把结果交给模型或应用。资源支持列表读取、模板化 URI 与变更订阅，适合把动态数据源接入上下文。提示模板则通常由用户显式选择，避免模型在未经授权时自行注入高权限指令。\n\n' +
      '原语设计带来的直接收益是接口稳定与生态复用，但也带来上下文膨胀问题：工具越多，工具定义本身越占 Token；资源越大，越容易挤占推理预算。因此，生产系统通常会对工具列表做分组加载、对资源做分页与摘要、对提示模板做版本管理。MCP 只定义交互契约，具体的安全边界、限流与可观测性仍由宿主与服务器共同负责。',
    credibility: 0.9,
    tags: ['MCP', '工具', '资源', '提示', 'Tool', 'Resource', 'Prompt', '能力协商'],
  },
  {
    id: 'a2a-collaboration',
    title: 'A2A：Agent2Agent 协作协议',
    url: `https://${DOMAIN}/protocols/a2a-collaboration`,
    domain: DOMAIN,
    snippet:
      'A2A（Agent2Agent）面向自治智能体之间的任务委托与能力发现，借助 Agent Card 描述身份、技能与通信能力，强调跨框架互操作。',
    content:
      'A2A（Agent2Agent）协议解决的是“智能体如何找智能体协作”的问题，而不是“模型如何调用工具”。每个参与协作的智能体通过 Agent Card 发布名称、描述、服务地址、能力声明与技能列表，其他智能体可以据此发现合适的协作者并发起任务委托。Agent Card 是能力发现与准入判断的入口，通常包含协议版本、支持的流式或推送通知能力，以及技能标签与示例，帮助调用方在不建立私有连接的情况下理解对方边界。\n\n' +
      'A2A 的交互围绕任务展开：调用方提交输入与目标，被调用方维护任务状态并返回消息、产物或状态更新。任务可以处于提交、工作中、需要补充输入、完成、失败或取消等状态，调用方通过轮询、流式事件或推送通知获得进展。由于协作双方可能来自不同组织、使用不同框架，A2A 强调消息与产物的自描述性，并尽量避免要求双方共享内部提示词或私有记忆。\n\n' +
      'A2A 与 MCP 的差别在边界上非常清晰：MCP 让一个智能体获得外部工具与数据，A2A 让多个智能体彼此委托任务。两者可以串联使用——智能体用 MCP 接入本地工具，再通过 A2A 把子任务交给远程专家智能体。实施 A2A 时需要重点考虑身份认证、任务幂等、超时取消、产物格式约定以及跨组织数据最小化暴露。',
    credibility: 0.91,
    tags: ['A2A', 'Agent2Agent', 'Agent Card', '多智能体', '协作', '互操作', '任务委托', '协议'],
  },
  {
    id: 'a2a-lifecycle',
    title: 'A2A 任务生命周期与远程委托',
    url: `https://${DOMAIN}/protocols/a2a-lifecycle`,
    domain: DOMAIN,
    snippet:
      'A2A 用任务状态机描述远程委托从提交到完成或失败的全过程，支持流式进度与异步通知，适合长时程跨智能体协作。',
    content:
      'A2A 的任务生命周期是远程委托可靠性的核心。调用方创建任务后，被调用方进入工作中状态，并在需要更多上下文时请求输入；任务结束后返回完成或失败，调用方也可以在中途取消。状态转换必须可观测，否则调用方无法判断是网络延迟、Agent 卡死还是任务失败。为此，A2A 允许通过流式事件或推送通知持续报告进度，并保留任务标识用于幂等重试与结果查询。\n\n' +
      '在委托过程中，调用方不应假设被调用方共享自己的上下文。任务输入应当包含完成目标所需的最小信息，例如问题描述、交付格式、约束条件与截止时间；被调用方则在隔离的上下文中执行，并只回传结构化产物或摘要。这种边界既降低上下文污染，也减少敏感信息扩散。对于长任务，常见做法是分阶段返回中间产物，让调用方可以在早期发现方向偏差并取消任务。\n\n' +
      'A2A 的工程挑战集中在超时、重试、重复执行与权限收敛。由于远程 Agent 可能执行有副作用的动作，调用方需要为任务设置预算与超时，对被调用方返回的产物做格式校验，并记录任务轨迹用于追责。对高风险操作，通常要求显式确认或人工审批。把任务状态、输入、产物与错误码统一记录后，多智能体编排才能从演示走向可运维。',
    credibility: 0.88,
    tags: ['A2A', '任务', 'Task', '委托', '状态机', '流式', '异步', '多智能体'],
  },
  {
    id: 'mcp-a2a-boundary',
    title: 'MCP 与 A2A 的分工边界与演进',
    url: `https://${DOMAIN}/protocols/mcp-a2a-boundary`,
    domain: DOMAIN,
    snippet:
      'MCP 负责智能体与工具/上下文的连接，A2A 负责智能体与智能体之间的任务协作；两者互补而非替代，在多智能体系统中形成分层协议栈。',
    content:
      '讨论 MCP 与 A2A 的演进，最容易混淆的是把两者看成竞争协议。更准确的理解是分层：MCP 位于“能力接入层”，把工具、资源与提示模板标准化后提供给模型或智能体；A2A 位于“协作编排层”，让多个自治智能体通过 Agent Card 发现彼此、委托任务并交换产物。一个智能体可以同时是 MCP 客户端和 A2A 服务端：它用 MCP 读取数据库或调用业务工具，再用 A2A 把需要专业分工的子任务交给其他智能体。\n\n' +
      '从演进趋势看，协议设计正在从“单点调用”走向“可治理的互操作”。MCP 侧的变化集中在工具发现、授权粒度、传输方式与返回体控制；A2A 侧的变化集中在任务状态机、流式与推送、多轮输入、产物规范与跨组织信任。两条路线并不是互相吞并，而是各自补齐生产所需的可观测性、安全与可靠交付能力，并在网关或编排层汇合。\n\n' +
      '工程选型时可以用三个问题判断边界：如果需求是把某个外部系统或数据源接给模型，优先考虑 MCP；如果需求是让另一个独立智能体承接目标并返回结果，优先考虑 A2A；如果两者都有，就拆分协议职责，避免让一个协议承担全部语义。常见反模式包括用 MCP 工具模拟远程 Agent 对话、把 A2A 当成数据库连接器，以及让主控 Agent 直接读取子 Agent 的全部原始上下文。保持分层与最小暴露，系统更容易测试、替换与扩展。',
    credibility: 0.95,
    tags: ['MCP', 'A2A', '分工', '边界', '互补', '演进', '协议栈', '互操作', '多智能体'],
  },

  // ============================================================================
  // 主题二：Agent 上下文工程与长期记忆
  // ============================================================================
  {
    id: 'gssc-pipeline',
    title: 'GSSC 上下文工程流水线',
    url: `https://${DOMAIN}/context/gssc-pipeline`,
    domain: DOMAIN,
    snippet:
      'GSSC 把上下文装配拆成 Gather、Select、Structure、Compress 四个阶段，用稳定流程在有限 Token 预算内送入高信息密度内容。',
    content:
      'GSSC 是上下文工程中常用的四阶段流水线：Gather（收集）先汇总候选信息，包括系统指令、用户目标、记忆召回、检索片段、工具结果与结构化笔记；Select（选择）按相关性、优先级、新近性与可信度对候选排序，在预算内贪心装填；Structure（结构化）把入选内容排成稳定顺序，例如固定 system、领域上下文、任务状态与当前用户消息，减少提示位置漂移；Compress（压缩）对超长内容做摘要、去重、规范化或截断，并保持引用关系可追溯。\n\n' +
      'GSSC 的价值在于把“往提示里塞更多内容”变成可度量、可复盘的装配流程。Gather 阶段如果缺少来源标签，后续就无法判断哪条信息该被淘汰；Select 阶段如果不区分系统约束与可丢弃历史，就可能裁掉安全规则；Structure 阶段如果顺序不稳定，缓存命中率与模型行为一致性都会下降；Compress 阶段如果只做无差别截断，关键结论和错误码可能恰好被剪掉。因此，每个阶段都需要明确输入输出和验收指标。\n\n' +
      '在 Deep Research 场景中，GSSC 常与笔记存储配合：Worker 在隔离上下文中完成检索和提炼，只把结构化摘要写回主控；主控在汇总前用 Token 计数与预算裁剪器检查水位，再按优先级选择笔记。这样做既避免原始网页整段进入主控上下文，也让最终报告中的每个论断都能回指来源。GSSC 不是一次性提示技巧，而是贯穿多轮任务的上下文治理方式。',
    credibility: 0.94,
    tags: ['GSSC', 'Gather', 'Select', 'Structure', 'Compress', '上下文工程', 'Token', '预算', '流水线'],
  },
  {
    id: 'token-budget',
    title: 'Token 预算与上下文裁剪',
    url: `https://${DOMAIN}/context/token-budget`,
    domain: DOMAIN,
    snippet:
      'Token 预算是上下文工程的硬约束：用本地计数器估算消息开销，结合输出预留与最近轮次保护，按最旧优先裁剪并保持工具调用原子配对。',
    content:
      'Token 预算管理的目标，是让每次模型调用都落在确定的上下文水位内，同时不破坏协议结构。实现上通常先用分词器对文本与消息计数，再根据上下文窗口减去输出预留，得到可用的输入预算。消息计数除了正文，还要计入角色、每轮框架开销以及工具调用参数的序列化开销；否则估算会系统性偏低，在长对话或工具密集场景中突然超限。\n\n' +
      '裁剪策略需要遵守几条硬规则。第一，首条系统消息通常必须保留，因为角色约束与安全规则不能因为压缩而丢失。第二，assistant 的工具调用消息与其后紧随的 tool 结果消息是一个原子组，只能整组保留或整组淘汰，否则会产生孤立工具消息或缺失结果的调用。第三，按时间从最旧的非保护消息开始淘汰，并保留最近若干轮用户交互，避免模型忘记当前目标。若需要摘要，摘要本身也占 Token，必须在预算内重新计算。\n\n' +
      '在 Deep Research 等长任务中，Token 预算不只是成本控制，也是质量保障。主控上下文里塞满原始网页会稀释注意力，导致关键证据被忽略；把子任务笔记压缩成短摘要，再在汇总前做预算检查，才能把有限窗口留给论证结构。裁剪报告应记录裁剪前后 Token、淘汰条数、摘要条数与被截断的工具输出数量，便于回溯“模型为什么没看到某条信息”。预算触发裁剪时发出结构化事件，也能让终端与前端实时展示水位变化。',
    credibility: 0.92,
    tags: ['Token', '预算', 'trimMessagesByBudget', '裁剪', 'js-tiktoken', 'cl100k_base', 'reserveForOutput', '上下文工程'],
  },
  {
    id: 'truncation-notes',
    title: '工具输出截断与结构化笔记',
    url: `https://${DOMAIN}/context/truncation-notes`,
    domain: DOMAIN,
    snippet:
      '超长工具输出应先做头尾保留的中间省略截断，再把关键事实沉淀为带 sourceId 的结构化笔记，避免原始全文污染主控上下文。',
    content:
      '外部工具与检索接口经常返回远大于单轮预算的文本。直接把全文塞回主控，会同时带来三个问题：上下文窗口被少数结果占满、无关细节稀释关键信号、后续每轮调用都重复支付长上下文成本。工具输出截断器通过保留头部与尾部、省略中间重复明细来控制长度，并保证省略提示本身也计入上限，使最终字符串严格不超过最大字符数。头尾比例可以按场景调整，例如结论与错误码常出现在尾部时保留更多尾段。\n\n' +
      '截断只解决“单条返回不撑爆上下文”，还需要结构化笔记解决“跨轮次稳定信息如何复用”。笔记存储通常保存标题、分类、正文、标签与时间戳，适合记录任务状态、关键决策、阻塞点与事实。对 Deep Research 而言，Worker 读完来源后应立刻把核心事实压缩成短笔记，并附上 sourceId 与子主题标识；主控后续只读取这些笔记，而不是重新展开原始文档。这样，每条结论都能追溯到来源，同时上下文占用可控。\n\n' +
      '设计笔记时要注意粒度与可验证性：一条笔记只表达一个可核查的事实或判断，避免把多个未经区分的说法混在一起；正文保留关键实体、数字与限定词，去掉网页导航和重复铺垫；标签用于按子主题或主题过滤。笔记与来源 ID 的绑定关系是后续 Maker-Checker 核查的基础。若只存摘要而丢掉来源，验证阶段就无法判断断言是否有证据支撑。',
    credibility: 0.9,
    tags: ['截断', 'truncateToolOutput', '头尾截断', '笔记', 'note-store', '上下文', 'sourceId', '结构化笔记'],
  },
  {
    id: 'long-term-memory',
    title: '长期记忆分层与写入策略',
    url: `https://${DOMAIN}/context/long-term-memory`,
    domain: DOMAIN,
    snippet:
      '长期记忆通常区分情景、语义、程序与工作记忆，通过重要性、时间衰减和访问频次决定写入、召回与遗忘。',
    content:
      '长期记忆让智能体跨会话保留经验，但不应把所有交互都原样追加。常见做法是按认知类型分层：情景记忆记录特定时间发生的交互与结果，适合回忆“上次用户偏好什么”；语义记忆保存稳定事实与概念关系，适合作为领域知识；程序记忆保存可复用的步骤、工具用法与策略；工作记忆则是当前任务的短期状态，通常不持久化。分层后，不同类型可以使用不同的写入、检索与过期策略。\n\n' +
      '写入策略决定记忆质量。原始对话流噪音大，通常先抽取候选记忆，再按重要性、置信度与去重结果决定是否入库；对冲突信息保留时间戳与来源，必要时让新信息覆盖旧信息而不是简单拼接。召回时，除了语义相似度，还应考虑新近性、访问频次与来源可信度，避免久远但偶然相似的片段压过当前关键事实。遗忘机制可以通过时间衰减、容量上限或显式删除实现，既控制存储成本，也降低过时信息误导。\n\n' +
      '在上下文工程视角下，长期记忆是 Gather 阶段的重要候选源，但不能无限注入。系统需要把召回结果压缩成带来源的摘要，经过 Select 与 Compress 再进入当前上下文。对需要强可追溯性的任务，记忆条目应保留来源标识与写入时间，方便最终核查。记忆不是越多越好：高噪声记忆会稀释注意力，错误记忆则可能持续放大偏差，因此写入阈值、去重与可删除性同样是核心设计。',
    credibility: 0.91,
    tags: ['长期记忆', '记忆', 'episodic', 'semantic', 'procedural', 'working', '写入', '遗忘', '召回'],
  },
  {
    id: 'hybrid-retrieval',
    title: '混合检索：关键词与向量融合',
    url: `https://${DOMAIN}/context/hybrid-retrieval`,
    domain: DOMAIN,
    snippet:
      '混合检索把关键词匹配与语义向量召回融合，借助权重、重排和过滤兼顾精确术语命中与同义表达覆盖，提升上下文召回稳定性。',
    content:
      '单一检索方式各有盲区。关键词检索对术语、编号、专有名词和精确短语敏感，但难以处理同义改写与跨语言表达；向量检索擅长语义相似，却可能召回主题相近但关键实体不符的片段。混合检索把两路结果合并，常见做法是分别归一化得分后按权重融合，例如语义占较大权重、关键词补足精确命中，再通过去重、重排与阈值过滤得到最终上下文候选。\n\n' +
      '融合之外，检索质量还取决于切块、元数据与回退策略。切块过大容易把多个主题混在一起，过小则丢失上下文；保留标题、来源、时间与标签等元数据，可以在召回后按可信度与时效做过滤。对术语密集的领域，给关键词命中设置最低保障名额，可以避免向量分数淹没精确匹配。对于离线或小规模语料，基于分词与字段加权的关键词打分就足够稳定，并且完全可复现，适合作为网络不可用时的兜底路径。\n\n' +
      '检索结果最终要服务于上下文预算。召回数量增加会提升覆盖率，也会增加噪音与 Token 消耗，因此应把召回和上下文装填分开：先多路召回并去重，再按相关性、可信度与多样性选择有限条目，最后用短摘要或截断后的正文进入上下文。对 Deep Research 来说，不同子主题的查询应当产生有差异的来源集合，避免多个 Worker 反复拿到同一批文档，导致引用单一、交叉验证失效。',
    credibility: 0.89,
    tags: ['混合检索', 'RAG', '向量', '关键词', 'BM25', 'alpha', '重排', '召回', '检索'],
  },

  // ============================================================================
  // 主题三：多智能体编排与 Deep Research
  // ============================================================================
  {
    id: 'orchestrator-worker',
    title: 'Orchestrator-Worker 深度研究架构',
    url: `https://${DOMAIN}/research/orchestrator-worker`,
    domain: DOMAIN,
    snippet:
      'Orchestrator-Worker 把研究任务拆解、并发分派给隔离上下文的 Worker，再扇入结构化笔记与证据，由主控完成核查与报告合成。',
    content:
      'Orchestrator-Worker 是深度研究智能体的典型结构。Orchestrator 负责理解主题、拆解子问题、设定预算与总来源上限，并把子任务并发分派给 Worker；Worker 在各自隔离的上下文中检索来源、阅读正文、提炼结构化笔记，只把短摘要与来源标识回传主控。主控不直接接触每篇网页的全文，而是以笔记为单元做去重、预算检查、断言核查与最终写作，从而把上下文压力分散到多个局部窗口。\n\n' +
      '扇出与扇入需要硬上限保护。子主题数量受深度与最大子主题数约束，来源总数受全局最大来源数约束，单个 Worker 不能无限递归派生新 Worker；每个外部返回体还应受最大字符数截断，主控汇总前再做 Token 预算裁剪。没有这些熔断，研究循环可能在“继续搜索”与“继续总结”之间失控，成本和延迟都不可预测。硬上限也让离线测试可以稳定复现，不依赖网络与模型随机性。\n\n' +
      '该架构的收益不仅是并行提速，更是职责分离：Orchestrator 关注目标、预算与综合判断，Worker 关注局部证据与摘要，Maker-Checker 中的 Checker 则独立于生成过程检查引用与证据重叠。三者共享同一套来源与笔记契约，事件流记录每个阶段推进、来源发现、笔记写入、断言核查与最终报告，前端据此展示研究过程。清晰边界让系统可替换检索后端或模型，同时保持报告可追溯。',
    credibility: 0.95,
    tags: ['Orchestrator', 'Worker', 'Deep Research', '扇出', '扇入', '子主题', '深度研究', '上下文隔离', '硬上限'],
  },
  {
    id: 'context-isolation',
    title: '上下文隔离与子代理边界',
    url: `https://${DOMAIN}/research/context-isolation`,
    domain: DOMAIN,
    snippet:
      '上下文隔离让子代理在独立窗口中处理局部任务，只回传结构化摘要与来源引用，降低主控污染、泄露与注意力稀释。',
    content:
      '上下文隔离的核心思想是：不要让一个上下文窗口承担所有中间过程。主控只保留用户目标、计划、子任务状态与经过压缩的产物；每个子代理或 Worker 在自己的窗口中读取原始材料、执行搜索与推理，完成后返回预先约定格式的结果。原始网页、调试日志和冗长工具输出留在局部窗口，不会随着每轮对话反复回灌主控。\n\n' +
      '隔离带来的好处包括控制 Token 成本、降低提示注入与隐私泄露风险、减少无关信息对主控决策的干扰。但它也带来信息丢失与不一致风险：如果回传摘要缺少来源或限定条件，主控可能把局部结论误当成全局事实。因此，隔离协议必须规定回传结构，至少包含子任务标识、核心发现、来源 ID、置信度与未解决问题；高风险结论还应保留可回溯的原文片段或笔记，而不是只有一句转述。\n\n' +
      '在多智能体系统中，隔离还需要配合权限边界与失败处理。子代理不应默认继承主控的全部工具与密钥，而应按任务授予最小能力；子任务失败时要返回结构化错误，而不是把异常堆栈或空结果混入正常笔记。主控在扇入阶段要处理重复来源、缺失结果与预算超限，再决定是否补检索或降级。上下文隔离不是简单“多开几个 Agent”，而是通过契约化的输入输出边界，让并行工作既独立又可集成。',
    credibility: 0.92,
    tags: ['上下文隔离', '子代理', 'Worker', '笔记', '上下文工程', '主控', '扇入', '摘要'],
  },
  {
    id: 'maker-checker',
    title: 'Maker-Checker 独立核查',
    url: `https://${DOMAIN}/research/maker-checker`,
    domain: DOMAIN,
    snippet:
      'Maker-Checker 把生成与核查分离：Maker 提出断言与报告，Checker 独立检查引用是否存在、证据是否重叠，并给出可信度与状态。',
    content:
      'Maker-Checker 是一种把“产出”与“验收”拆开的控制模式。Maker 负责搜索、提炼和撰写，Checker 不参与生成，而是拿着断言、笔记与来源清单重新核对：断言引用的来源是否真实存在，引用编号或 sourceId 能否在来源列表中找到，断言中的关键词与笔记证据是否有足够重叠，是否存在明显矛盾或证据不足。这样做的目的，是避免生成者“自说自话”地给自己打高分。\n\n' +
      '核查输出应当是结构化的，而不是笼统的“看起来不错”。每条断言给出状态，例如有支持、部分支持、被反驳或未验证，同时给出 0 到 1 的置信度、支持来源 ID、矛盾来源 ID、证据片段与说明；汇总报告统计总数、支持数、矛盾数、未验证数与综合置信度。状态划分要保守：来源存在但关键词几乎不重叠，不应判为有支持；引用了不存在的来源，即使文本听起来合理，也应降级为未验证。\n\n' +
      'Checker 的独立性与可解释性同样重要。把核查结果以事件形式发出，并在最终报告中保留验证摘要，用户就能看到哪些结论证据充分、哪些仍需补充检索。对部分支持或未验证的断言，主控可以触发补充搜索，或在报告中使用更谨慎的措辞。需要强调的是，基于关键词重叠的离线核查只能作为第一道护栏，不能替代人工审稿或更强的语义推理，但它能稳定捕捉“无来源断言”和“引用造假”这类高发问题。',
    credibility: 0.94,
    tags: ['Maker-Checker', '核查', '验证', '断言', 'Claim', '置信度', '证据', '引用', '独立核查'],
  },
  {
    id: 'citation-trace',
    title: '引用追踪与来源核验',
    url: `https://${DOMAIN}/research/citation-trace`,
    domain: DOMAIN,
    snippet:
      '引用追踪要求每个关键断言绑定可解析的来源 ID 与参考文献条目，通过编号校验、可信度评估与交叉验证减少幻觉引用。',
    content:
      '引用追踪是研究型智能体可信度的基础。报告中的每个关键断言都应能回指到具体来源，来源列表则至少包含标题、网址、域名、摘要或正文片段与可信度。常见做法是在内部使用稳定的来源 ID（例如 S1、S2）绑定笔记与断言，在最终 Markdown 中映射为顺序引用编号 [1][2]，并在文末生成“参考文献”列表。编号映射必须集中维护，避免正文引用与文末条目错位。\n\n' +
      '来源核验不仅检查“链接是否存在”，还要检查证据是否真的支持断言。一个可操作的流程是：先解析断言中的引用标记并确认来源存在于来源表；再抽取断言关键词，与对应来源及笔记证据计算重叠度；对没有引用标记的断言，尝试从笔记中寻找候选来源；最后按证据强弱给出支持、部分支持、被反驳或未验证。对多个来源共同支持的断言，可以提高综合置信度；对只有单一低可信度来源的断言，应保留谨慎措辞。\n\n' +
      '在离线或网络受限环境中，来源元数据可能来自本地语料库，但核验逻辑应保持一致。源可信度可以作为置信度的调节因子，却不能替代证据重叠判断：高可信度来源若与断言毫无关键词交集，仍然不能算作支持。参考文献列表应只包含实际使用的来源，并在正文中至少出现一次引用；这样最终报告既便于读者复核，也便于自动化评估检查引用覆盖率与 hallucinated citation 比例。',
    credibility: 0.9,
    tags: ['引用', 'Citation', '来源', '证据', '[S1]', '可信度', '参考文献', '幻觉引用', '核验'],
  },
  {
    id: 'eval-rewards',
    title: 'Agent 评估与可验证奖励',
    url: `https://${DOMAIN}/research/eval-rewards`,
    domain: DOMAIN,
    snippet:
      'Agent 评估结合轨迹、可验证奖励与多维评分，关注任务是否完成、引用是否可核验、工具使用是否高效以及失败是否可恢复。',
    content:
      '评估智能体不能只看最终答案是否“像样”，还要观察到达答案的过程。轨迹评估记录每一步思考、工具调用、工具结果与耗时，用于检查是否出现无效循环、越权工具调用、遗漏关键步骤或错误恢复。对 Deep Research 而言，还应关注子主题覆盖度、来源数量与多样性、引用是否可解析、断言核查通过率，以及预算与截断事件是否在合理范围。\n\n' +
      '可验证奖励把主观判断拆成可计算规则，例如必须包含的关键事实、不得出现的禁止表述、期望调用的工具、最大步数与最大 Token。规则奖励适合自动化回归测试，但容易过拟合字面匹配，因此常与模型评分、人工抽检结合使用。多维评分需要明确权重与归一化方式，并保留每个维度的理由，避免总分掩盖致命缺陷，例如报告文字流畅却没有任何真实引用。\n\n' +
      '在深度研究系统中，Maker-Checker 的核查结果本身就是评估信号：未验证断言比例高，说明检索或提取不足；矛盾断言出现，说明来源冲突未被处理；引用不存在则直接触发失败。评估结果应反馈到下一轮计划，例如降低不可靠来源权重、补充检索子主题或收紧报告措辞。离线单元测试则用固定语料和确定性模板验证流程、上限与降级行为，把网络和模型随机性隔离在核心逻辑之外。',
    credibility: 0.9,
    tags: ['评估', '奖励', 'Reward', '轨迹', 'Trajectory', '评分', '基准', '可验证', '失败恢复'],
  },
  {
    id: 'research-synthesis',
    title: '研究报告合成与失败兜底',
    url: `https://${DOMAIN}/research/research-synthesis`,
    domain: DOMAIN,
    snippet:
      '报告合成把子主题笔记组织成摘要、章节与参考文献，并通过硬上限、离线回退和优雅降级保证研究流程在异常下仍可交付。',
    content:
      '研究合成的任务不是把笔记简单拼接，而是围绕主题重建论证结构：先写执行摘要，交代研究范围、来源规模与核查结论；再按子主题组织章节，每节引用相关笔记并用编号标注来源；最后生成参考文献列表与验证摘要。章节内容应优先保留带来源的事实与限定条件，避免把未验证的判断写成确定结论。Markdown 输出需要稳定的标题层级与引用格式，方便前端渲染和自动化检查。\n\n' +
      '失败兜底贯穿整个流程。子主题拆解可以由模型生成，但必须经过结构校验与数量上限裁剪，校验失败时回退到确定性模板；在线检索遇到超时、非 200 响应、解析异常或零结果时，应自动降级到离线语料并记录原因；某个 Worker 失败不应拖垮全部任务，主控收集其余结果继续合成。所有外部循环都要有硬上限：子主题数、来源总数、单篇字符数与上下文 Token 预算，防止递归派发或上下文无限膨胀。\n\n' +
      '可运维性依赖结构化事件与结果元数据。阶段事件让调用方知道当前处于拆解、检索、阅读、提取、核查还是合成，细粒度事件记录来源、笔记、断言核查与预算裁剪，最终结果附带笔记数、截断次数与预算裁剪报告。这样，离线测试可以断言阶段顺序与引用格式，线上运行可以定位是检索降级、截断过多还是核查失败。把降级路径设计成一等公民，深度研究智能体才能在真实网络与模型波动下保持可用。',
    credibility: 0.93,
    tags: ['合成', '报告', 'Markdown', '硬上限', '熔断', '降级', '失败兜底', '参考文献', 'Deep Research'],
  },
];

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'that',
  'the',
  'this',
  'to',
  'with',
  '的',
  '了',
  '和',
  '与',
  '及',
  '在',
  '是',
  '对',
  '为',
  '将',
  '把',
  '被',
  '中',
  '或',
  '而',
  '其',
  '等',
]);

function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFKC');
}

/**
 * 轻量中英文分词：英文按连续词切分，中文生成双字词并保留短整词。
 * 这种分词不依赖词典，适合离线检索与稳定打分。
 */
function extractQueryTokens(text: string): string[] {
  const normalized = normalizeText(text);
  const tokens: string[] = [];

  const asciiMatches = normalized.match(/[a-z0-9][a-z0-9+#._-]*/g) ?? [];
  for (const match of asciiMatches) {
    const token = match.replace(/[._-]+$/g, '');
    if (token.length >= 2 && !STOP_WORDS.has(token)) tokens.push(token);
  }

  const chineseRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of chineseRuns) {
    if (run.length === 1) continue;
    if (run.length <= 8 && !STOP_WORDS.has(run)) tokens.push(run);
    for (let index = 0; index < run.length - 1; index += 1) {
      const bigram = run.slice(index, index + 2);
      if (!STOP_WORDS.has(bigram)) tokens.push(bigram);
    }
  }

  return Array.from(new Set(tokens));
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found < 0) break;
    count += 1;
    cursor = found + needle.length;
  }
  return count;
}

function scoreDocument(
  doc: CorpusDocument,
  normalizedQuery: string,
  queryTokens: string[]
): number {
  const title = normalizeText(doc.title);
  const tags = normalizeText(doc.tags.join(' '));
  const snippet = normalizeText(doc.snippet);
  const content = normalizeText(doc.content);
  let score = 0;

  const phrase = normalizedQuery.trim();
  if (phrase.length >= 2) {
    if (title.includes(phrase)) score += 12;
    if (tags.includes(phrase)) score += 8;
    if (snippet.includes(phrase)) score += 4;
    if (content.includes(phrase)) score += 3;
  }

  for (const token of queryTokens) {
    let hit = false;
    if (title.includes(token)) {
      score += 6;
      hit = true;
    }
    if (tags.includes(token)) {
      score += 5;
      hit = true;
    }
    if (snippet.includes(token)) {
      score += 3;
      hit = true;
    }
    const occurrences = countOccurrences(content, token);
    if (occurrences > 0) {
      score += Math.min(3, occurrences) * 1.5;
      hit = true;
    }
    if (hit) score += 1;
  }

  return score;
}

/**
 * 在离线语料库中检索最相关文档。
 *
 * 打分综合考虑精确短语、标题、标签、摘要与正文出现次数；任何查询都会返回稳定的
 * top-N 结果：无关键词命中时按可信度与原始顺序兜底，保证流程不会因零召回而中断。
 */
export function searchOfflineCorpus(query: string, limit = 5): CorpusDocument[] {
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 5;
  const maxResults = Math.max(0, requested);
  if (maxResults === 0) return [];

  const normalizedQuery = normalizeText(String(query ?? ''));
  const queryTokens = extractQueryTokens(normalizedQuery);

  const ranked = CORPUS.map((doc, index) => ({
    doc,
    index,
    score: scoreDocument(doc, normalizedQuery, queryTokens),
  }));

  ranked.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    if (right.doc.credibility !== left.doc.credibility) {
      return right.doc.credibility - left.doc.credibility;
    }
    return left.index - right.index;
  });

  return ranked.slice(0, maxResults).map(({ doc }) => ({
    ...doc,
    tags: [...doc.tags],
  }));
}
