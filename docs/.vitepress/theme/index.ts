import DefaultTheme from 'vitepress/theme';
import { h } from 'vue';
import type { App } from 'vue';

import './styles/tokens.css';
import './styles/component.css';

// 布局偏好的客户端兜底：dev 态是纯客户端壳，类在首绘前就位不会闪；
// build 态另有 config.mts head 内联脚本负责 SSR 首绘前恢复（需重启 dev server 才生效）。
// tsconfig 的 lib 不含 DOM（learning 侧是 Node 代码），这里用结构化类型访问浏览器全局。
const browserGlobal = globalThis as {
  document?: { documentElement: { classList: { add: (...cls: string[]) => void } } };
  localStorage?: { getItem: (key: string) => string | null };
};
if (browserGlobal.document) {
  browserGlobal.document.documentElement.classList.add('sh-wide');
  try {
    if (browserGlobal.localStorage?.getItem('sh-sidebar-collapsed') === '1') {
      browserGlobal.document.documentElement.classList.add('sh-collapsed');
    }
  } catch {
    // 忽略隐私模式等持久化不可用场景
  }
}

import AgentLoopLab from './components/AgentLoopLab.vue';
import AgentAnatomy from './components/AgentAnatomy.vue';
import TradeoffCurve from './components/TradeoffCurve.vue';
import FigureBox from './components/FigureBox.vue';
import QuizCard from './components/QuizCard.vue';
import ProtocolStack from './components/ProtocolStack.vue';
import HarnessDiagram from './components/HarnessDiagram.vue';
import PathCompare from './components/PathCompare.vue';
import WorkflowVsAgent from './components/WorkflowVsAgent.vue';
import ContextBudget from './components/ContextBudget.vue';
import EnvironmentMap from './components/EnvironmentMap.vue';
import EventFlow from './components/EventFlow.vue';
import SidebarToggle from './components/SidebarToggle.vue';
import ParadigmSpectrum from './components/ParadigmSpectrum.vue';
import ReActFlowDiagram from './components/ReActFlowDiagram.vue';
import PlanSolveDiagram from './components/PlanSolveDiagram.vue';
import ReflectionLoopDiagram from './components/ReflectionLoopDiagram.vue';
import ParadigmSelector from './components/ParadigmSelector.vue';
import ParadigmLab from './components/ParadigmLab.vue';
import OrchestrationPrimitivesMap from './components/OrchestrationPrimitivesMap.vue';
import PluginLifecycleFlow from './components/PluginLifecycleFlow.vue';
import ToolRegistryPipeline from './components/ToolRegistryPipeline.vue';
import StrategySlotArchitecture from './components/StrategySlotArchitecture.vue';
import FrameworkLab from './components/FrameworkLab.vue';
import MemoryWindowDiagram from './components/MemoryWindowDiagram.vue';
import PluginOrderDiagram from './components/PluginOrderDiagram.vue';
import HybridMemoryDiagram from './components/HybridMemoryDiagram.vue';
import ContextTrimPipeline from './components/ContextTrimPipeline.vue';
import ToolTruncationDemo from './components/ToolTruncationDemo.vue';
import McpArchitectureDiagram from './components/McpArchitectureDiagram.vue';
import A2ATaskLifecycle from './components/A2ATaskLifecycle.vue';
import EvalRewardBreakdown from './components/EvalRewardBreakdown.vue';
import InfraLab from './components/InfraLab.vue';
import TravelGraphDiagram from './components/TravelGraphDiagram.vue';
import TravelLab from './components/TravelLab.vue';
import ResearchIsolationDiagram from './components/ResearchIsolationDiagram.vue';
import ResearchLab from './components/ResearchLab.vue';
import TownCognitiveLoopDiagram from './components/TownCognitiveLoopDiagram.vue';
import CyberTownLab from './components/CyberTownLab.vue';
import AgentSelectionTree from './components/AgentSelectionTree.vue';

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      'nav-bar-content-before': () => h(SidebarToggle),
    }),
  enhanceApp({ app }: { app: App }) {
    app.component('AgentLoopLab', AgentLoopLab);
    app.component('AgentAnatomy', AgentAnatomy);
    app.component('TradeoffCurve', TradeoffCurve);
    app.component('FigureBox', FigureBox);
    app.component('QuizCard', QuizCard);
    app.component('ProtocolStack', ProtocolStack);
    app.component('HarnessDiagram', HarnessDiagram);
    app.component('PathCompare', PathCompare);
    app.component('WorkflowVsAgent', WorkflowVsAgent);
    app.component('ContextBudget', ContextBudget);
    app.component('EnvironmentMap', EnvironmentMap);
    app.component('EventFlow', EventFlow);
    app.component('ParadigmSpectrum', ParadigmSpectrum);
    app.component('ReActFlowDiagram', ReActFlowDiagram);
    app.component('PlanSolveDiagram', PlanSolveDiagram);
    app.component('ReflectionLoopDiagram', ReflectionLoopDiagram);
    app.component('ParadigmSelector', ParadigmSelector);
    app.component('ParadigmLab', ParadigmLab);
    app.component('OrchestrationPrimitivesMap', OrchestrationPrimitivesMap);
    app.component('PluginLifecycleFlow', PluginLifecycleFlow);
    app.component('ToolRegistryPipeline', ToolRegistryPipeline);
    app.component('StrategySlotArchitecture', StrategySlotArchitecture);
    app.component('FrameworkLab', FrameworkLab);
    app.component('MemoryWindowDiagram', MemoryWindowDiagram);
    app.component('PluginOrderDiagram', PluginOrderDiagram);
    app.component('HybridMemoryDiagram', HybridMemoryDiagram);
    app.component('ContextTrimPipeline', ContextTrimPipeline);
    app.component('ToolTruncationDemo', ToolTruncationDemo);
    app.component('McpArchitectureDiagram', McpArchitectureDiagram);
    app.component('A2ATaskLifecycle', A2ATaskLifecycle);
    app.component('EvalRewardBreakdown', EvalRewardBreakdown);
    app.component('InfraLab', InfraLab);
    app.component('TravelGraphDiagram', TravelGraphDiagram);
    app.component('TravelLab', TravelLab);
    app.component('ResearchIsolationDiagram', ResearchIsolationDiagram);
    app.component('ResearchLab', ResearchLab);
    app.component('TownCognitiveLoopDiagram', TownCognitiveLoopDiagram);
    app.component('CyberTownLab', CyberTownLab);
    app.component('AgentSelectionTree', AgentSelectionTree);
  },
};
