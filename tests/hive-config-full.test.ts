import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import {
  deepMerge, readJsonSafe, findRepoRoot, getBudgetWarning,
  resolveFallback, DEFAULT_CONFIG,
} from '../orchestrator/hive-config.js';
import type { HiveConfig, SubTask } from '../orchestrator/types.js';

describe('hive-config (extended)', () => {
  describe('deepMerge', () => {
    it('merges flat objects', () => {
      const result = deepMerge({ a: 1, b: 2 }, { b: 3, c: 4 });
      expect(result).toEqual({ a: 1, b: 3, c: 4 });
    });

    it('deep merges nested objects', () => {
      const result = deepMerge(
        { nested: { a: 1, b: 2 } },
        { nested: { b: 3, c: 4 } },
      );
      expect(result).toEqual({ nested: { a: 1, b: 3, c: 4 } });
    });

    it('overwrites arrays (no array merge)', () => {
      const result = deepMerge({ arr: [1, 2] }, { arr: [3] });
      expect(result).toEqual({ arr: [3] });
    });

    it('handles three sources', () => {
      const result = deepMerge({ a: 1 }, { b: 2 }, { c: 3 });
      expect(result).toEqual({ a: 1, b: 2, c: 3 });
    });

    it('skips undefined values', () => {
      const result = deepMerge({ a: 1 }, { a: undefined, b: 2 });
      expect(result).toEqual({ a: 1, b: 2 });
    });
  });

  describe('DEFAULT_CONFIG', () => {
    it('has all required fields', () => {
      expect(DEFAULT_CONFIG.orchestrator).toBeDefined();
      expect(DEFAULT_CONFIG.budget).toBeDefined();
      expect(DEFAULT_CONFIG.tiers).toBeDefined();
    });

    it('budget defaults are sensible', () => {
      expect(DEFAULT_CONFIG.budget.monthly_limit_usd).toBe(100);
      expect(DEFAULT_CONFIG.budget.block).toBe(false);
    });
  });

  describe('getBudgetWarning', () => {
    function makeConfig(overrides: Partial<HiveConfig['budget']> = {}): HiveConfig {
      return {
        ...DEFAULT_CONFIG,
        budget: { ...DEFAULT_CONFIG.budget, ...overrides },
      };
    }

    it('returns null when budget is healthy', () => {
      expect(getBudgetWarning(makeConfig())).toBeNull();
    });

    it('warns when near limit', () => {
      const warning = getBudgetWarning(makeConfig({ current_spent_usd: 85 }));
      expect(warning).toContain('Budget warning');
      expect(warning).toContain('15');
    });

    it('blocks when exhausted with block=true', () => {
      const warning = getBudgetWarning(makeConfig({
        current_spent_usd: 100, block: true,
      }));
      expect(warning).toContain('BLOCKED');
    });

    it('returns null when limit is 0', () => {
      expect(getBudgetWarning(makeConfig({ monthly_limit_usd: 0 }))).toBeNull();
    });
  });

  describe('resolveFallback', () => {
    const mockRegistry = {
      get: (model: string) => model === 'kimi-k2.5'
        ? { provider: 'xin' }
        : model === 'glm-5-turbo'
        ? { provider: 'bailian' }
        : undefined,
      rankModelsForTask: () => [
        { model: 'glm-5-turbo', final_score: 0.7, blocked_by: [] },
        { model: 'qwen3-max', final_score: 0.6, blocked_by: [] },
      ],
    } as any;

    const task: SubTask = {
      id: 'T1', description: 'test', category: 'api', complexity: 'medium',
      estimated_files: [], depends_on: [], assigned_model: 'kimi-k2.5',
      assignment_reason: '', discuss_threshold: 0.7,
    };

    it('picks alternate provider on rate_limit', () => {
      const result = resolveFallback('kimi-k2.5', 'rate_limit', task, DEFAULT_CONFIG, mockRegistry);
      expect(result).toBe('glm-5-turbo'); // different provider than kimi
    });

    it('returns non-claude model on quality_fail', () => {
      const result = resolveFallback('kimi-k2.5', 'quality_fail', task, DEFAULT_CONFIG, mockRegistry);
      // GPT fix: claude models filtered from fallback — picks from ranked list
      expect(result).toBe('glm-5-turbo');
    });

    it('returns fallback_worker when different from failed model', () => {
      const result = resolveFallback('qwen3-max', 'server_error', task, DEFAULT_CONFIG, {
        ...mockRegistry,
        get: () => ({ provider: 'bailian' }),
        rankModelsForTask: () => [],
      } as any);
      expect(result).toBe('glm-5-turbo');
    });

    it('returns known safe model when fallback_worker is the failed model', () => {
      const result = resolveFallback('glm-5-turbo', 'server_error', task, DEFAULT_CONFIG, {
        ...mockRegistry,
        get: (id: string) => id === 'kimi-for-coding' ? { provider: 'kimi' } : { provider: 'bailian' },
        rankModelsForTask: () => [],
      } as any);
      // GPT fix: claude models blocked — falls through to knownSafe list
      expect(result).toBe('kimi-for-coding');
    });

    it('selects different provider on rate_limit for provider-routing verification', () => {
      const registryWithProviders = {
        get: (model: string) => {
          const providerMap: Record<string, string> = {
            'kimi-k2.5': 'xin',
            'glm-5-turbo': 'bailian',
            'qwen3-max': 'aliyun',
          };
          return { provider: providerMap[model] || 'unknown' };
        },
        rankModelsForTask: () => [
          { model: 'glm-5-turbo', final_score: 0.8, blocked_by: [] },
          { model: 'qwen3-max', final_score: 0.7, blocked_by: [] },
        ],
      } as any;

      const result = resolveFallback('kimi-k2.5', 'rate_limit', task, DEFAULT_CONFIG, registryWithProviders);
      expect(result).toBe('glm-5-turbo');
      expect(registryWithProviders.get(result).provider).not.toBe('xin');
    });

    it('preserves provider diversity in fallback chain for routing resilience', () => {
      const diverseRegistry = {
        get: (model: string) => {
          const providers: Record<string, string> = {
            'kimi-k2.5': 'xin',
            'glm-5-turbo': 'bailian',
            'qwen3-max': 'aliyun',
            'deepseek-coder': 'deepseek',
          };
          return { provider: providers[model] || 'unknown' };
        },
        rankModelsForTask: () => [
          { model: 'glm-5-turbo', final_score: 0.75, blocked_by: [] },
          { model: 'qwen3-max', final_score: 0.7, blocked_by: [] },
          { model: 'deepseek-coder', final_score: 0.65, blocked_by: [] },
        ],
      } as any;

      const result1 = resolveFallback('kimi-k2.5', 'rate_limit', task, DEFAULT_CONFIG, diverseRegistry);
      expect(result1).toBe('glm-5-turbo');

      const task2: SubTask = {
        ...task,
        assigned_model: 'glm-5-turbo',
      };
      const result2 = resolveFallback('glm-5-turbo', 'server_error', task2, DEFAULT_CONFIG, diverseRegistry);
      expect(result2).toBe('qwen3-max');
      expect(diverseRegistry.get(result2).provider).not.toBe(diverseRegistry.get(result1).provider);
    });
  });

  describe('provider-routing verification profile', () => {
    it('fallback chain respects provider diversity constraints', () => {
      const multiProviderRegistry = {
        get: (model: string) => {
          const providerMap: Record<string, { provider: string; tier: string }> = {
            'kimi-k2.5': { provider: 'xin', tier: 'domestic' },
            'glm-5-turbo': { provider: 'bailian', tier: 'domestic' },
            'qwen3-max': { provider: 'aliyun', tier: 'domestic' },
          };
          return providerMap[model] || { provider: 'unknown', tier: 'unknown' };
        },
        rankModelsForTask: () => [
          { model: 'glm-5-turbo', final_score: 0.8, blocked_by: [] },
          { model: 'qwen3-max', final_score: 0.75, blocked_by: [] },
        ],
        getSpeedTier: () => 'balanced' as const,
      } as any;

      const baseTask: SubTask = {
        id: 'routing-test',
        description: 'Provider routing verification',
        category: 'api',
        complexity: 'medium',
        estimated_files: [],
        depends_on: [],
        assigned_model: 'kimi-k2.5',
        assignment_reason: 'provider-routing-test',
        discuss_threshold: 0.7,
      };

      const firstFallback = resolveFallback('kimi-k2.5', 'rate_limit', baseTask, DEFAULT_CONFIG, multiProviderRegistry);
      expect(firstFallback).toBeDefined();
      expect(firstFallback).not.toBe('kimi-k2.5');

      const secondTask: SubTask = {
        ...baseTask,
        assigned_model: firstFallback,
      };
      const secondFallback = resolveFallback(firstFallback, 'server_error', secondTask, DEFAULT_CONFIG, multiProviderRegistry);
      expect(secondFallback).toBeDefined();
      expect(secondFallback).not.toBe(firstFallback);
    });
  });
});
