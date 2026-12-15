import {
  GRAPH_END,
  type GraphEnd,
  type GraphNodeFn,
  type GraphRouterFn,
  type StateGraphStep,
} from '../types.js';

export interface StateGraphOptions<TState> {
  /** 合并节点返回的局部状态，默认浅合并（返回对象覆盖同名字段） */
  reducer?: (prev: TState, patch: Partial<TState>) => TState;
}

export interface CompiledStateGraph<TState> {
  /** 以初始状态开始执行；每经过一个节点 yield 一步快照 */
  run(initialState: TState, options?: { maxSteps?: number }): AsyncGenerator<StateGraphStep<TState>>;
  /** 静态视图：节点名与出口，便于文档/调试直接打印拓扑 */
  toJSON(): { entry: string | undefined; nodes: Record<string, string[]> };
}

export interface StateGraph<TState> {
  addNode(name: string, fn: GraphNodeFn<TState>): this;
  addEdge(from: string, to: string | GraphEnd): this;
  addConditionalEdge(from: string, router: GraphRouterFn<TState>): this;
  setEntryPoint(name: string): this;
  compile(options?: StateGraphOptions<TState>): CompiledStateGraph<TState>;
}

const DEFAULT_MAX_STEPS = 20;

/**
 * 极简状态图（LangGraph 心智的最小 TS 实现）。
 *
 * 两个刻意的取舍：
 * 1. 节点只返回局部状态，合并策略显式传入——隐式的深合并是这类框架最难 debug 的地方；
 * 2. 同步状态机 + 异步节点，编译期就固定拓扑，运行期不可增删节点，
 *    这样「图」始终可以静态分析（toJSON 打印、循环检测）。
 */
export function createStateGraph<TState>(): StateGraph<TState> {
  const nodes = new Map<string, GraphNodeFn<TState>>();
  const edges = new Map<string, string | GraphEnd>();
  const routers = new Map<string, GraphRouterFn<TState>>();
  let entry: string | undefined;

  return {
    addNode(name, fn) {
      nodes.set(name, fn);
      return this;
    },
    addEdge(from, to) {
      edges.set(from, to);
      return this;
    },
    addConditionalEdge(from, router) {
      routers.set(from, router);
      return this;
    },
    setEntryPoint(name) {
      entry = name;
      return this;
    },

    compile(compileOptions: StateGraphOptions<TState> = {}) {
      const reducer =
        compileOptions.reducer ??
        ((prev: TState, patch: Partial<TState>) => ({ ...prev, ...patch }) as TState);

      // 编译期校验：缺入口、缺节点、出口未定义，都应该在 run 之前暴露
      if (!entry) throw new Error('【StateGraph 编译失败】未设置入口点，请先调用 setEntryPoint()。');
      if (!nodes.has(entry)) throw new Error(`【StateGraph 编译失败】入口节点 "${entry}" 未注册。`);
      for (const [from, to] of edges) {
        if (!nodes.has(from)) throw new Error(`【StateGraph 编译失败】边起点节点 "${from}" 未注册。`);
        if (to !== GRAPH_END && !nodes.has(to)) throw new Error(`【StateGraph 编译失败】边终点节点 "${to}" 未注册。`);
      }
      for (const from of routers.keys()) {
        if (!nodes.has(from)) throw new Error(`【StateGraph 编译失败】条件边起点节点 "${from}" 未注册。`);
      }

      async function* run(
        initialState: TState,
        runOptions: { maxSteps?: number } = {}
      ): AsyncGenerator<StateGraphStep<TState>> {
        const maxSteps = Math.max(1, Math.floor(runOptions.maxSteps ?? DEFAULT_MAX_STEPS));
        let state = initialState;
        let current: string | GraphEnd = entry as string;
        let step = 0;

        while (current !== GRAPH_END) {
          if (step >= maxSteps) {
            throw new Error(
              `【StateGraph 死循环保护】执行 ${maxSteps} 步仍未到达 ${GRAPH_END}，已在节点 "${current}" 处终止。` +
                '请检查条件边是否能在有限步内收敛，或显式调大 maxSteps。'
            );
          }

          const node = nodes.get(current);
          if (!node) {
            throw new Error(`【StateGraph 运行错误】节点 "${current}" 未注册。`);
          }

          const patch = await node(state);
          state = patch ? reducer(state, patch) : state;
          step += 1;
          yield { step, node: current, state };

          // 条件边优先于静态边：同一节点同时定义两者时，路由规则更具体
          const router = routers.get(current);
          if (router) {
            current = router(state);
            continue;
          }
          current = edges.get(current) ?? GRAPH_END;
        }
      }

      return {
        run,
        toJSON() {
          const view: Record<string, string[]> = {};
          for (const name of nodes.keys()) {
            if (routers.has(name)) view[name] = ['<conditional>'];
            else view[name] = [edges.get(name) ?? GRAPH_END];
          }
          return { entry, nodes: view };
        },
      };
    },
  };
}
