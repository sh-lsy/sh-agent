import { describe, expect, it } from 'vitest';
import type { AppEvent, TownSnapshot, TownTickSummary } from '../types.js';
import { createCyberTown } from './town-engine.js';
import {
  PRESET_TOWN_EVENTS,
  TOWN_LOCATIONS,
  TOWN_RESIDENTS,
  formatTickTime,
} from './world.js';

function eventsOfType<T extends AppEvent['type']>(
  events: AppEvent[],
  type: T
): Extract<AppEvent, { type: T }>[] {
  return events.filter((event): event is Extract<AppEvent, { type: T }> => event.type === type);
}

async function collectGenerator<T>(
  generator: AsyncGenerator<AppEvent, T>
): Promise<{ events: AppEvent[]; result: T }> {
  const events: AppEvent[] = [];
  while (true) {
    const next = await generator.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

describe('赛博小镇世界数据与引擎初始化', () => {
  it('提供 6 个带坐标与邻接关系的地点、3 个预设事件与可读时钟', () => {
    expect(TOWN_LOCATIONS).toHaveLength(6);
    const locationIds = new Set(TOWN_LOCATIONS.map((location) => location.id));
    expect(locationIds).toEqual(new Set(['plaza', 'cafe', 'library', 'park', 'office', 'market']));

    for (const location of TOWN_LOCATIONS) {
      expect(location.name.length).toBeGreaterThan(0);
      expect(location.x).toBeGreaterThanOrEqual(10);
      expect(location.x).toBeLessThanOrEqual(90);
      expect(location.y).toBeGreaterThanOrEqual(10);
      expect(location.y).toBeLessThanOrEqual(90);
      expect(location.adjacent?.length ?? 0).toBeGreaterThan(0);
      for (const neighbor of location.adjacent ?? []) {
        expect(locationIds.has(neighbor)).toBe(true);
        const reverse = TOWN_LOCATIONS.find((item) => item.id === neighbor);
        expect(reverse?.adjacent).toContain(location.id);
      }
    }

    expect(PRESET_TOWN_EVENTS).toHaveLength(3);
    for (const event of PRESET_TOWN_EVENTS) {
      expect(event.id.length).toBeGreaterThan(0);
      expect(event.title.length).toBeGreaterThan(0);
      expect(event.description.length).toBeGreaterThan(0);
    }

    expect(formatTickTime(0)).toBe('08:00');
    expect(formatTickTime(1)).toBe('10:00');
    expect(formatTickTime(3)).toBe('14:00');
    expect(formatTickTime(8)).toBe('00:00');
  });

  it('初始化 4 位居民、4 张 A2A Agent Card 与独立种子记忆库', async () => {
    expect(TOWN_RESIDENTS).toHaveLength(4);
    expect(TOWN_RESIDENTS.map((resident) => resident.id)).toEqual([
      'lin-shen',
      'su-wan',
      'zhou-ming',
      'chen-che',
    ]);
    const locationIds = new Set(TOWN_LOCATIONS.map((location) => location.id));
    for (const resident of TOWN_RESIDENTS) {
      expect(resident.traits.length).toBeGreaterThan(0);
      expect(resident.hobbies?.length ?? 0).toBeGreaterThan(0);
      expect(resident.speakingStyle).toBeTruthy();
      expect(resident.bigFive).toBeDefined();
      expect(resident.dailyRoutine?.length ?? 0).toBeGreaterThanOrEqual(6);
      expect(resident.seedMemories.length).toBeGreaterThanOrEqual(4);
      for (const item of resident.dailyRoutine ?? []) {
        expect(locationIds.has(item.locationId)).toBe(true);
      }
    }

    const town = createCyberTown({ mode: 'offline' });
    const cards = town.getA2ACards();
    expect(cards).toHaveLength(4);
    expect(cards.map((card) => card.name)).toEqual(TOWN_RESIDENTS.map((resident) => resident.name));
    for (const card of cards) {
      expect(card.protocolVersion).toBe('1.0');
      expect(card.skills.length).toBeGreaterThanOrEqual(2);
      expect(card.skills.some((skill) => skill.id === 'town-dialogue')).toBe(true);
      expect(card.url).toContain('cyber-town.local');
    }

    for (const resident of TOWN_RESIDENTS) {
      const memories = await town.getResidentMemories(resident.id);
      expect(memories.length).toBeGreaterThanOrEqual(resident.seedMemories.length);
      expect(memories.some((memory) => memory.content === resident.seedMemories[0])).toBe(true);
    }
    expect(await town.getResidentMemories('not-exist')).toEqual([]);

    const snapshot = town.getSnapshot();
    expect(snapshot.tick).toBe(0);
    expect(snapshot.timeLabel).toBe('08:00');
    expect(snapshot.locations).toHaveLength(6);
    expect(snapshot.residents).toHaveLength(4);
    expect(snapshot.residents.every((resident) => resident.updatedAtTick === 0)).toBe(true);
  });
});

describe('赛博小镇社会时钟推进', () => {
  it('推进 3 个 Tick 产生移动、Top-3 记忆命中、A2A 对话与快照更新', async () => {
    const town = createCyberTown({ mode: 'offline' });
    const { events, result: finalSnapshot } = await collectGenerator(town.runTicks(3));

    const moves = eventsOfType(events, 'town_move');
    expect(moves.length).toBeGreaterThan(0);
    for (const move of moves) {
      expect(move.from).not.toBe(move.to);
      expect(move.tick).toBeGreaterThanOrEqual(1);
      expect(move.tick).toBeLessThanOrEqual(3);
    }

    const memoryHits = eventsOfType(events, 'town_memory_hit');
    expect(memoryHits).toHaveLength(12);
    for (const event of memoryHits) {
      expect(event.hits.length).toBeGreaterThan(0);
      expect(event.hits.length).toBeLessThanOrEqual(3);
      for (const hit of event.hits) {
        expect(hit.score).toBeGreaterThan(0);
        expect(hit.score).toBeLessThanOrEqual(1);
        expect(hit.content.length).toBeGreaterThan(0);
      }
      const scores = event.hits.map((hit) => hit.score);
      expect(scores).toEqual([...scores].sort((left, right) => right - left));
    }

    const dialogueEvents = eventsOfType(events, 'town_dialogue');
    expect(dialogueEvents.length).toBeGreaterThan(0);
    const residentIds = new Set(TOWN_RESIDENTS.map((resident) => resident.id));
    for (const { dialogue } of dialogueEvents) {
      expect(dialogue.speakerId).not.toBe(dialogue.listenerId);
      expect(residentIds.has(dialogue.speakerId)).toBe(true);
      expect(residentIds.has(dialogue.listenerId ?? '')).toBe(true);
      expect(dialogue.speakerName).toBeTruthy();
      expect(dialogue.listenerName).toBeTruthy();
      expect(dialogue.content.length).toBeGreaterThan(0);
      expect(dialogue.locationId).toBeTruthy();
      expect(dialogue.tick).toBeGreaterThanOrEqual(1);
      expect(dialogue.tick).toBeLessThanOrEqual(3);
    }

    const a2aTasks = eventsOfType(events, 'a2a_task');
    expect(a2aTasks.length).toBeGreaterThanOrEqual(dialogueEvents.length);
    expect(a2aTasks.every((task) => task.state === 'completed')).toBe(true);
    expect(a2aTasks.some((task) => task.summary.includes('已完成'))).toBe(true);

    const tickEvents = eventsOfType(events, 'town_tick');
    expect(tickEvents.map((event) => event.tick)).toEqual([1, 2, 3]);
    for (const tickEvent of tickEvents) {
      const dialogueCount = dialogueEvents.filter(
        (event) => event.dialogue.tick === tickEvent.tick
      ).length;
      expect(tickEvent.summary.dialogueCount).toBe(dialogueCount);
      expect(tickEvent.summary.timeLabel).toBe(formatTickTime(tickEvent.tick));
      expect(tickEvent.summary.highlight.length).toBeGreaterThan(0);
      expect(tickEvent.summary.activeResidentIds?.length ?? 0).toBeGreaterThan(0);
    }

    const snapshotEvents = eventsOfType(events, 'town_snapshot');
    expect(snapshotEvents).toHaveLength(3);
    expect(snapshotEvents.map((event) => event.snapshot.tick)).toEqual([1, 2, 3]);

    expect(finalSnapshot.tick).toBe(3);
    expect(finalSnapshot.timeLabel).toBe('14:00');
    expect(finalSnapshot.locations).toHaveLength(6);
    expect(finalSnapshot.residents).toHaveLength(4);
    expect(finalSnapshot.recentDialogues.length).toBeGreaterThan(0);
    expect(finalSnapshot.lastSummary?.tick).toBe(3);
    expect(finalSnapshot.injectedEvents).toEqual([]);

    const latest = town.getSnapshot();
    expect(latest.tick).toBe(3);
    expect(latest.timeLabel).toBe('14:00');
    expect(latest.lastSummary?.highlight).toBe(finalSnapshot.lastSummary?.highlight);
  });
});

describe('赛博小镇突发事件注入与记忆联动', () => {
  it('注入中央广场大雨后立即写入居民记忆，并在后续对话与改道行动中体现', async () => {
    const town = createCyberTown({ mode: 'offline' });
    const rain = PRESET_TOWN_EVENTS[0]!;
    const injected = town.injectEvent(rain);

    expect(injected.type).toBe('town_event_injected');
    if (injected.type !== 'town_event_injected') return;
    expect(injected.payload.id).toBe(rain.id);
    expect(injected.payload.tick).toBe(0);
    expect(injected.payload.createdAt).toBeGreaterThan(0);

    for (const resident of TOWN_RESIDENTS) {
      const hits = await town.getResidentMemories(resident.id, '中央广场突然下起大雨');
      expect(
        hits.some(
          (hit) => hit.content.includes('中央广场突然下起大雨') && hit.kind === 'episodic'
        )
      ).toBe(true);
    }

    const { events, result: snapshot } = await collectGenerator(town.runTicks(2));

    const memoryHits = eventsOfType(events, 'town_memory_hit');
    expect(
      memoryHits.some((event) =>
        event.hits.some((hit) => hit.content.includes('中央广场突然下起大雨'))
      )
    ).toBe(true);

    const dialogues = eventsOfType(events, 'town_dialogue');
    expect(dialogues.some((event) => event.dialogue.content.includes('雨'))).toBe(true);

    const movesAtTick2 = eventsOfType(events, 'town_move').filter((move) => move.tick === 2);
    expect(movesAtTick2.length).toBeGreaterThan(0);
    for (const move of movesAtTick2) {
      expect(['cafe', 'library', 'office']).toContain(move.to);
    }

    expect(snapshot.tick).toBe(2);
    expect(
      snapshot.residents.every(
        (resident) =>
          resident.locationId !== 'park' &&
          resident.locationId !== 'market' &&
          resident.locationId !== 'plaza'
      )
    ).toBe(true);
    expect(snapshot.residents.some((resident) => resident.activity.includes('雨'))).toBe(true);
    expect(snapshot.injectedEvents?.some((event) => event.id === rain.id)).toBe(true);
    expect(snapshot.lastSummary?.injectedEventIds ?? []).toContain(rain.id);
  });
});

describe('赛博小镇周期性反思', () => {
  it('每隔 2 个 Tick 为每位居民写入 importance 0.85 的 semantic 反思记忆', async () => {
    const town = createCyberTown({ mode: 'offline' });

    const firstTick = await collectGenerator(town.runTicks(1));
    expect(eventsOfType(firstTick.events, 'memory_save')).toHaveLength(0);
    for (const resident of TOWN_RESIDENTS) {
      const memories = await town.getResidentMemories(resident.id);
      expect(
        memories.some((memory) => memory.kind === 'semantic' && memory.importance === 0.85)
      ).toBe(false);
    }

    const { events } = await collectGenerator(town.runTicks(1));
    const reflectionSaves = eventsOfType(events, 'memory_save').filter(
      (event) => event.kind === 'semantic'
    );
    expect(reflectionSaves).toHaveLength(TOWN_RESIDENTS.length);

    for (const resident of TOWN_RESIDENTS) {
      const memories = await town.getResidentMemories(resident.id);
      const reflections = memories.filter(
        (memory) => memory.kind === 'semantic' && memory.importance === 0.85
      );
      expect(reflections.length).toBeGreaterThanOrEqual(1);
      expect(reflections[0]?.content).toContain('【反思】');
      expect(reflections[0]?.content).toContain(resident.name);
      expect(reflections[0]?.timestamp ?? 0).toBeGreaterThan(0);

      const hits = await town.getResidentMemories(resident.id, '反思');
      expect(
        hits.some((hit) => hit.kind === 'semantic' && hit.importance === 0.85)
      ).toBe(true);
    }

    const snapshot: TownSnapshot = town.getSnapshot();
    expect(snapshot.tick).toBe(2);
    expect(snapshot.lastSummary?.tick).toBe(2);
    expect(snapshot.lastSummary?.highlights?.some((line) => line.includes('反思'))).toBe(true);
    const summary: TownTickSummary | undefined = snapshot.lastSummary;
    expect(summary?.highlights?.some((line) => line.includes('反思'))).toBe(true);
  });
});
