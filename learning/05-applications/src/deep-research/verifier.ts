/**
 * Maker-Checker 独立核查器。
 *
 * 该模块不参与检索与写作，只检查断言本身：
 * 1. 断言中出现的引用（[S1] / sourceId）是否能在来源表中解析；
 * 2. 断言关键词与对应来源、结构化笔记证据的重叠度；
 * 3. 保守地识别明显的反驳/否定错位；
 * 4. 输出逐条状态、置信度与汇总核查报告。
 */
import type {
  ClaimVerification,
  ResearchNoteItem,
  ResearchSource,
  ResearchVerificationReport,
} from '../types.js';

const SUPPORT_THRESHOLD = 0.25;
const PARTIAL_THRESHOLD = 0.08;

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

const NEGATION_PATTERN = /(不能|无法|不会|不支持|并非|不是|没有|尚未|不|没|无|非|未)/;
const POSITIVE_PATTERN = /(可以|能够|支持|已经|将会|必须|属于|提供)/;
const REPLACEMENT_PATTERN = /(取代|替代|淘汰|替换)/;
const COMPLEMENT_PATTERN = /(互补|并存|协同|并非替代|不是替代|不取代|不是取代|不能替代)/;

function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFKC');
}

function stripCitations(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\bS\d+\b/gi, ' ');
}

function tokenize(text: string): string[] {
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
    if (run.length <= 6 && !STOP_WORDS.has(run)) tokens.push(run);
    for (let index = 0; index < run.length - 1; index += 1) {
      const bigram = run.slice(index, index + 2);
      if (!STOP_WORDS.has(bigram)) tokens.push(bigram);
    }
  }

  return Array.from(new Set(tokens));
}

function tokenMatches(claimToken: string, evidenceTokens: Set<string>): boolean {
  if (evidenceTokens.has(claimToken)) return true;
  // 英文轻量词形兜底：protocol / protocols、agent / agents 可视为同词干
  if (/^[a-z0-9]+$/.test(claimToken) && claimToken.length >= 4) {
    for (const evidenceToken of evidenceTokens) {
      if (!/^[a-z0-9]+$/.test(evidenceToken) || evidenceToken.length < 4) continue;
      if (
        Math.abs(evidenceToken.length - claimToken.length) <= 2 &&
        (evidenceToken.startsWith(claimToken) || claimToken.startsWith(evidenceToken))
      ) {
        return true;
      }
    }
  }
  return false;
}

function computeOverlap(
  claimText: string,
  evidenceText: string
): { ratio: number; matched: number; total: number } {
  const claimTokens = tokenize(stripCitations(claimText));
  if (claimTokens.length === 0) return { ratio: 0, matched: 0, total: 0 };
  const evidenceTokens = new Set(tokenize(evidenceText));
  let matched = 0;
  for (const token of claimTokens) {
    if (tokenMatches(token, evidenceTokens)) matched += 1;
  }
  return { ratio: matched / claimTokens.length, matched, total: claimTokens.length };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveSourceReference(
  reference: string,
  sources: ResearchSource[]
): string | undefined {
  const lowered = reference.toLowerCase();
  const exact = sources.find((source) => source.id.toLowerCase() === lowered);
  if (exact) return exact.id;
  const indexed = /^S(\d+)$/i.exec(reference);
  if (indexed) {
    const index = Number(indexed[1]) - 1;
    return sources[index]?.id;
  }
  if (/^\d+$/.test(reference)) {
    const index = Number(reference) - 1;
    return sources[index]?.id;
  }
  return undefined;
}

interface ParsedCitations {
  hadCitations: boolean;
  validIds: string[];
  invalidTokens: string[];
}

function parseCitations(claim: string, sources: ResearchSource[]): ParsedCitations {
  const validIds = new Set<string>();
  const invalidTokens = new Set<string>();
  let sawCitation = false;

  const handleToken = (rawToken: string): void => {
    const token = rawToken.trim();
    if (!token) return;
    const lowered = token.toLowerCase();
    const isCitationLike =
      /^S\d+$/i.test(token) ||
      /^\d+$/.test(token) ||
      sources.some((source) => source.id.toLowerCase() === lowered);
    if (!isCitationLike) return;
    sawCitation = true;
    const resolved = resolveSourceReference(token, sources);
    if (resolved) validIds.add(resolved);
    else invalidTokens.add(token);
  };

  for (const match of claim.matchAll(/\[([^\]]+)\]/g)) {
    const inner = match[1] ?? '';
    const parts = inner.split(/[,，、;\s]+/).filter(Boolean);
    for (const part of parts) handleToken(part);
  }

  // 兼容 sourceId=S1 或“根据 S2”这类无方括号写法
  const withoutBrackets = claim.replace(/\[[^\]]*\]/g, ' ');
  for (const match of withoutBrackets.matchAll(/\bS\d+\b/gi)) {
    handleToken(match[0]);
  }

  return {
    hadCitations: sawCitation,
    validIds: [...validIds],
    invalidTokens: [...invalidTokens],
  };
}

interface SourceEvidence {
  sourceId: string;
  text: string;
  credibility: number;
  hasCounterpoint: boolean;
  notes: ResearchNoteItem[];
}

function buildEvidenceMap(
  notes: ResearchNoteItem[],
  sources: ResearchSource[]
): Map<string, SourceEvidence> {
  const map = new Map<string, SourceEvidence>();
  for (const source of sources) {
    map.set(source.id, {
      sourceId: source.id,
      text: [source.title, source.snippet ?? ''].join(' '),
      credibility: clamp(source.credibility ?? 0.5, 0, 1),
      hasCounterpoint: false,
      notes: [],
    });
  }

  for (const note of notes) {
    if (!note.sourceId) continue;
    const resolved = resolveSourceReference(note.sourceId, sources);
    if (!resolved) continue;
    const evidence = map.get(resolved);
    if (!evidence) continue;
    const noteText = [note.content, note.quote ?? ''].join(' ');
    evidence.text = `${evidence.text} ${noteText}`;
    evidence.notes.push(note);
    if (note.kind === 'counterpoint') evidence.hasCounterpoint = true;
  }

  return map;
}

function collectEvidenceExcerpts(
  ids: string[],
  evidenceMap: Map<string, SourceEvidence>
): string[] {
  const excerpts: string[] = [];
  for (const id of ids) {
    const evidence = evidenceMap.get(id);
    if (!evidence) continue;
    const bestNote = evidence.notes[0];
    const raw = bestNote ? bestNote.content : evidence.text;
    const excerpt = raw.replace(/\s+/g, ' ').trim();
    if (excerpt) excerpts.push(excerpt.length > 160 ? `${excerpt.slice(0, 160)}…` : excerpt);
    if (excerpts.length >= 2) break;
  }
  return excerpts;
}

function hasExplicitContradiction(
  claimCore: string,
  evidenceText: string,
  hasCounterpoint: boolean,
  ratio: number
): boolean {
  if (hasCounterpoint && ratio >= 0.2) return true;

  if (
    REPLACEMENT_PATTERN.test(claimCore) &&
    COMPLEMENT_PATTERN.test(evidenceText) &&
    ratio >= 0.25
  ) {
    return true;
  }

  const claimNegated = NEGATION_PATTERN.test(claimCore);
  const evidenceNegated = NEGATION_PATTERN.test(evidenceText);
  if (
    claimNegated &&
    !evidenceNegated &&
    POSITIVE_PATTERN.test(evidenceText) &&
    ratio >= 0.55
  ) {
    return true;
  }
  return false;
}

function buildUnverified(
  index: number,
  claim: string,
  confidence: number,
  note: string,
  evidence?: string[]
): ClaimVerification {
  return {
    id: `claim-${index + 1}`,
    claim,
    status: 'unverified',
    confidence: round2(clamp(confidence, 0, 0.25)),
    supportingSourceIds: [],
    ...(evidence && evidence.length > 0 ? { evidence } : {}),
    note,
  };
}

/**
 * 独立核查一组核心断言。
 *
 * 判定保守而可解释：只有引用可解析、关键词与证据有足够重叠才判 supported；
 * 引用不存在或证据不足判 unverified；引用部分失效或证据较弱判 partially_supported；
 * 仅在出现 counterpoint 笔记或明显替代/互补、否定/肯定错位时判 contradicted。
 */
export function verifyResearchClaims(
  claims: string[],
  notes: ResearchNoteItem[],
  sources: ResearchSource[]
): ResearchVerificationReport {
  const evidenceMap = buildEvidenceMap(notes, sources);
  const allEvidenceText = [...evidenceMap.values()].map((item) => item.text).join(' ');
  const verifications: ClaimVerification[] = [];

  for (let index = 0; index < claims.length; index += 1) {
    const claim = typeof claims[index] === 'string' ? claims[index]! : String(claims[index] ?? '');
    const claimCore = stripCitations(claim).trim();
    if (!claimCore || tokenize(claimCore).length === 0) {
      verifications.push(
        buildUnverified(index, claim, 0, '断言为空或缺少可核查关键词，无法验证')
      );
      continue;
    }

    const parsed = parseCitations(claim, sources);

    if (parsed.hadCitations) {
      const validIds = parsed.validIds;
      if (validIds.length === 0) {
        const globalOverlap = computeOverlap(claimCore, allEvidenceText);
        verifications.push(
          buildUnverified(
            index,
            claim,
            Math.min(0.15, globalOverlap.ratio * 0.2),
            parsed.invalidTokens.length > 0
              ? `引用来源不存在：${parsed.invalidTokens.join('、')}，断言无法核验`
              : '断言引用的来源无法解析，判定为未验证'
          )
        );
        continue;
      }

      const citedPoolText = validIds
        .map((id) => evidenceMap.get(id)?.text ?? '')
        .filter(Boolean)
        .join(' ');
      const overlap = computeOverlap(claimCore, citedPoolText);
      const globalOverlap = computeOverlap(claimCore, allEvidenceText);
      const counterpoint = validIds.some((id) => {
        const evidence = evidenceMap.get(id);
        if (!evidence) return false;
        return hasExplicitContradiction(
          claimCore,
          evidence.text,
          evidence.hasCounterpoint,
          computeOverlap(claimCore, evidence.text).ratio
        );
      });

      if (counterpoint) {
        const credibilities = validIds.map((id) => evidenceMap.get(id)?.credibility ?? 0.5);
        const averageCredibility =
          credibilities.reduce((sum, value) => sum + value, 0) / Math.max(1, credibilities.length);
        const confidence = clamp(0.55 + overlap.ratio * 0.25 + averageCredibility * 0.1, 0.5, 0.9);
        verifications.push({
          id: `claim-${index + 1}`,
          claim,
          status: 'contradicted',
          confidence: round2(confidence),
          supportingSourceIds: [],
          contradictingSourceIds: [...validIds],
          evidence: collectEvidenceExcerpts(validIds, evidenceMap),
          note: '核查证据与断言存在明显反驳或方向冲突',
        });
        continue;
      }

      if (overlap.ratio >= SUPPORT_THRESHOLD) {
        const supportingIds = validIds.filter((id) => {
          const evidence = evidenceMap.get(id);
          if (!evidence) return false;
          return computeOverlap(claimCore, evidence.text).ratio >= PARTIAL_THRESHOLD;
        });
        const sourceIdsForSupport = supportingIds.length > 0 ? supportingIds : validIds;
        const credibilities = sourceIdsForSupport.map(
          (id) => evidenceMap.get(id)?.credibility ?? 0.5
        );
        const averageCredibility =
          credibilities.reduce((sum, value) => sum + value, 0) / Math.max(1, credibilities.length);

        if (parsed.invalidTokens.length > 0) {
          const confidence = clamp(
            0.42 + overlap.ratio * 0.28 + averageCredibility * 0.1,
            0.35,
            0.65
          );
          verifications.push({
            id: `claim-${index + 1}`,
            claim,
            status: 'partially_supported',
            confidence: round2(confidence),
            supportingSourceIds: sourceIdsForSupport,
            evidence: collectEvidenceExcerpts(sourceIdsForSupport, evidenceMap),
            note: `有效来源支持该断言，但存在无法解析的引用：${parsed.invalidTokens.join('、')}`,
          });
          continue;
        }

        const confidence = clamp(
          0.58 + overlap.ratio * 0.28 + averageCredibility * 0.12,
          0.55,
          0.98
        );
        verifications.push({
          id: `claim-${index + 1}`,
          claim,
          status: 'supported',
          confidence: round2(confidence),
          supportingSourceIds: sourceIdsForSupport,
          evidence: collectEvidenceExcerpts(sourceIdsForSupport, evidenceMap),
          note: `引用来源存在，关键词与证据重叠度 ${(overlap.ratio * 100).toFixed(0)}%`,
        });
        continue;
      }

      if (overlap.ratio >= PARTIAL_THRESHOLD || globalOverlap.ratio >= SUPPORT_THRESHOLD) {
        const supportingIds = validIds.filter((id) => {
          const evidence = evidenceMap.get(id);
          if (!evidence) return false;
          return computeOverlap(claimCore, evidence.text).ratio >= PARTIAL_THRESHOLD;
        });
        const ids = supportingIds.length > 0 ? supportingIds : validIds;
        const confidence = clamp(0.3 + overlap.ratio * 0.25 + 0.05, 0.28, 0.58);
        verifications.push({
          id: `claim-${index + 1}`,
          claim,
          status: 'partially_supported',
          confidence: round2(confidence),
          supportingSourceIds: ids,
          evidence: collectEvidenceExcerpts(ids, evidenceMap),
          note: `引用来源存在，但证据重叠较弱（${(overlap.ratio * 100).toFixed(0)}%）`,
        });
        continue;
      }

      verifications.push(
        buildUnverified(
          index,
          claim,
          clamp(0.05 + overlap.ratio * 0.5, 0.02, 0.2),
          '引用来源存在，但关键词与来源证据几乎没有重叠'
        )
      );
      continue;
    }

    // 没有显式引用：从笔记证据反向寻找最匹配来源，但置信度略低于显式引用
    const scoredSources = sources
      .map((source) => {
        const evidence = evidenceMap.get(source.id);
        if (!evidence) return null;
        const overlap = computeOverlap(claimCore, evidence.text);
        return {
          sourceId: source.id,
          ratio: overlap.ratio,
          credibility: evidence.credibility,
          hasCounterpoint: evidence.hasCounterpoint,
          text: evidence.text,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const best = [...scoredSources].sort((left, right) => {
      if (right.ratio !== left.ratio) return right.ratio - left.ratio;
      return right.credibility - left.credibility;
    })[0];
    const bestRatio = best?.ratio ?? 0;

    const contradicted = scoredSources.some((item) =>
      hasExplicitContradiction(
        claimCore,
        item.text,
        item.hasCounterpoint,
        item.ratio
      )
    );
    if (contradicted) {
      const contradicting = scoredSources
        .filter((item) => item.ratio >= PARTIAL_THRESHOLD)
        .map((item) => item.sourceId);
      verifications.push({
        id: `claim-${index + 1}`,
        claim,
        status: 'contradicted',
        confidence: round2(clamp(0.5 + bestRatio * 0.25, 0.45, 0.85)),
        supportingSourceIds: [],
        contradictingSourceIds: contradicting.length > 0 ? [...new Set(contradicting)] : undefined,
        evidence: collectEvidenceExcerpts([...new Set(contradicting)], evidenceMap),
        note: '笔记证据与断言存在明显反驳或方向冲突',
      });
      continue;
    }

    if (bestRatio >= SUPPORT_THRESHOLD) {
      const supporting = scoredSources
        .filter((item) => item.ratio >= PARTIAL_THRESHOLD)
        .sort((left, right) => right.ratio - left.ratio)
        .map((item) => item.sourceId);
      const confidence = clamp(0.5 + bestRatio * 0.3 + (best?.credibility ?? 0.5) * 0.12, 0.48, 0.92);
      verifications.push({
        id: `claim-${index + 1}`,
        claim,
        status: 'supported',
        confidence: round2(confidence),
        supportingSourceIds: supporting.length > 0 ? supporting : [best!.sourceId],
        evidence: collectEvidenceExcerpts(
          supporting.length > 0 ? supporting : [best!.sourceId],
          evidenceMap
        ),
        note: `未显式引用，但笔记证据匹配度 ${(bestRatio * 100).toFixed(0)}%`,
      });
      continue;
    }

    if (bestRatio >= PARTIAL_THRESHOLD) {
      const supporting = scoredSources
        .filter((item) => item.ratio >= PARTIAL_THRESHOLD)
        .map((item) => item.sourceId);
      verifications.push({
        id: `claim-${index + 1}`,
        claim,
        status: 'partially_supported',
        confidence: round2(clamp(0.28 + bestRatio * 0.3, 0.25, 0.55)),
        supportingSourceIds: supporting,
        evidence: collectEvidenceExcerpts(supporting, evidenceMap),
        note: `笔记证据仅部分覆盖该断言（${(bestRatio * 100).toFixed(0)}%）`,
      });
      continue;
    }

    verifications.push(
      buildUnverified(
        index,
        claim,
        clamp(0.02 + bestRatio * 0.4, 0.02, 0.2),
        '未找到可解析的引用来源，笔记证据重叠不足'
      )
    );
  }

  const supportedClaims = verifications.filter((item) => item.status === 'supported').length;
  const contradictedClaims = verifications.filter((item) => item.status === 'contradicted').length;
  const unverifiedClaims = verifications.filter((item) => item.status === 'unverified').length;
  const overallConfidence =
    verifications.length === 0
      ? 0
      : Math.round(
          (verifications.reduce((sum, item) => sum + item.confidence, 0) /
            verifications.length) *
            1000
        ) / 1000;

  return {
    totalClaims: verifications.length,
    supportedClaims,
    contradictedClaims,
    unverifiedClaims,
    overallConfidence,
    claims: verifications,
    summary: `共核查 ${verifications.length} 条断言：支持 ${supportedClaims} 条，反驳 ${contradictedClaims} 条，未验证 ${unverifiedClaims} 条，综合置信度 ${(overallConfidence * 100).toFixed(0)}%。`,
  };
}
