import { describe, expect, it } from 'vitest';
import { createInMemoryStore } from './in-memory-store.js';

const user = (content: string) => ({ role: 'user' as const, content });
const assistant = (content: string) => ({ role: 'assistant' as const, content });
const system = (content: string) => ({ role: 'system' as const, content });

describe('createInMemoryStore：基础读写', () => {
  it('初始为空，addMessage / addMessages 累加，size 与内容一致', async () => {
    const store = createInMemoryStore();
    expect(await store.size()).toBe(0);

    await store.addMessage(user('你好'));
    await store.addMessages([assistant('你好，我是助手'), user('再问一句')]);

    expect(await store.size()).toBe(3);
    expect(await store.getMessages()).toEqual([user('你好'), assistant('你好，我是助手'), user('再问一句')]);
  });

  it('getMessages 返回浅拷贝：外部 push / splice 不影响内部状态', async () => {
    const store = createInMemoryStore();
    await store.addMessage(user('第一条'));

    const snapshot = await store.getMessages();
    snapshot.push(user('外部塞进来的'));
    snapshot.splice(0, 1);

    expect(await store.size()).toBe(1);
    expect(await store.getMessages()).toEqual([user('第一条')]);
  });

  it('clear 清空全部历史', async () => {
    const store = createInMemoryStore();
    await store.addMessages([user('a'), assistant('b')]);
    await store.clear();
    expect(await store.size()).toBe(0);
    expect(await store.getMessages()).toEqual([]);
  });
});

describe('createInMemoryStore：滑窗裁剪', () => {
  it('首条是 system 时优先保留 system，裁掉其余最旧消息', async () => {
    const store = createInMemoryStore({ maxMessages: 3 });
    await store.addMessages([system('你是助手'), user('u1'), assistant('a1'), user('u2'), assistant('a2')]);

    expect(await store.getMessages()).toEqual([system('你是助手'), user('u2'), assistant('a2')]);
  });

  it('无 system 消息时直接保留最新 maxMessages 条', async () => {
    const store = createInMemoryStore({ maxMessages: 2 });
    await store.addMessages([user('u1'), assistant('a1'), user('u2'), assistant('a2')]);

    expect(await store.getMessages()).toEqual([user('u2'), assistant('a2')]);
  });

  it('maxMessages 为 1 且首条是 system 时只保留 system', async () => {
    const store = createInMemoryStore({ maxMessages: 1 });
    await store.addMessages([system('sys'), user('u1'), assistant('a1')]);
    expect(await store.getMessages()).toEqual([system('sys')]);
  });

  it('addMessage 单条追加同样触发裁剪', async () => {
    const store = createInMemoryStore({ maxMessages: 2 });
    await store.addMessage(system('sys'));
    await store.addMessage(user('u1'));
    await store.addMessage(user('u2'));

    expect(await store.getMessages()).toEqual([system('sys'), user('u2')]);
  });

  it('未配置上限时永不裁剪', async () => {
    const store = createInMemoryStore();
    const batch = Array.from({ length: 50 }, (_, i) => user(`m${i}`));
    await store.addMessages(batch);
    expect(await store.size()).toBe(50);
  });

  it('非法上限（0 / 负数）视为未配置，避免滑窗退化成永远为空', async () => {
    const store = createInMemoryStore({ maxMessages: 0 });
    await store.addMessages([user('a'), user('b')]);
    expect(await store.size()).toBe(2);
  });
});
