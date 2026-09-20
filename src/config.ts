import type { Config } from './types.js';

export const defaults: Config = {
  maxPages: 6, concurrency: 2, timeoutMs: 20000, settleMs: 650,
  maxElements: 2500, maxScrollHeight: 14000, maxCandidates: 300,
  viewports: [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'mobile', width: 390, height: 844 }],
  include: [], exclude: [], ignoreSelectors: [], disabledRules: [],
  alignmentTolerance: 4, minTouchTarget: 44, axe: true, sitemap: true,
};

export function validateConfig(input: unknown): Config {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Configuration must be an object');
  const data = input as Record<string, unknown>;
  for (const key of Object.keys(data)) if (!(key in defaults)) throw new Error(`Unknown configuration key: ${key}`);
  const config = { ...defaults, ...data } as Config;
  const limits: Record<string, [number, number]> = {
    maxPages: [1, 30], concurrency: [1, 4], timeoutMs: [1000, 60000], settleMs: [0, 10000],
    maxElements: [100, 10000], maxScrollHeight: [1000, 30000], maxCandidates: [10, 2000],
    alignmentTolerance: [1, 20], minTouchTarget: [24, 60],
  };
  for (const [key, [min, max]] of Object.entries(limits)) {
    const value = data[key] ?? defaults[key as keyof Config];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error(`${key} must be an integer in ${min}..${max}`);
  }
  for (const key of ['include', 'exclude', 'ignoreSelectors', 'disabledRules'] as const) {
    if (!Array.isArray(config[key]) || config[key].some(x => typeof x !== 'string' || x.length > 500)) throw new Error(`${key} must be an array of strings (max 500 characters each)`);
  }
  for (const key of ['axe', 'sitemap'] as const) if (typeof config[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  if (!Array.isArray(config.viewports) || config.viewports.length < 1 || config.viewports.length > 6) throw new Error('Provide 1..6 viewports');
  const names = new Set<string>();
  for (const v of config.viewports) {
    if (!v || typeof v.name !== 'string' || !/^[a-z0-9-]{1,30}$/.test(v.name) || names.has(v.name)) throw new Error('Viewport names must be unique lowercase slugs');
    if (!Number.isInteger(v.width) || !Number.isInteger(v.height) || v.width < 320 || v.width > 2560 || v.height < 400 || v.height > 1800) throw new Error('Viewport width must be 320..2560, height 400..1800');
    names.add(v.name);
  }
  return config;
}

export function targetUrl(value: string): string {
  const url = new URL(value.includes('://') ? value : `https://${value}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) URL without credentials');
  url.hash = '';
  return url.href;
}
