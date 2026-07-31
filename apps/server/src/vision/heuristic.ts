import type { ActivityCategory, StoredAnalysis } from '@lucid/shared';
import { hostMatchesPattern, redactSecrets, truncate } from '@lucid/shared';

import type { AnalyzerInput, AnalyzerResult, ScreenAnalyzer } from './types.ts';

interface Rule {
  hosts: readonly string[];
  category: ActivityCategory;
  label: string;
}

/**
 * Host-to-category rules, checked in order. Coarse by design — this analyser is
 * the no-API-key fallback, so its job is to keep the timeline useful rather than
 * to be right about nuance. It never looks at the screenshot.
 */
const RULES: readonly Rule[] = [
  { hosts: ['github.com', '*.github.com', 'gitlab.com', 'bitbucket.org'], category: 'code_review', label: 'Working in a code repository' },
  { hosts: ['stackoverflow.com', '*.stackexchange.com'], category: 'research', label: 'Looking up a programming question' },
  { hosts: ['localhost', '127.0.0.1', '*.vercel.app', '*.netlify.app'], category: 'coding', label: 'Testing a local or preview build' },
  { hosts: ['*.atlassian.net', 'linear.app', 'trello.com', 'asana.com', '*.monday.com'], category: 'project_management', label: 'Managing tasks' },
  { hosts: ['mail.google.com', 'outlook.office.com', 'outlook.live.com', '*.slack.com', 'teams.microsoft.com', 'discord.com'], category: 'communication', label: 'Messaging or email' },
  { hosts: ['docs.google.com', '*.notion.so', 'notion.so', '*.confluence.com', 'readthedocs.io', '*.readthedocs.io', 'developer.mozilla.org'], category: 'documentation', label: 'Reading or writing documentation' },
  { hosts: ['figma.com', '*.figma.com', 'dribbble.com', 'behance.net'], category: 'design', label: 'Working on design' },
  { hosts: ['youtube.com', '*.youtube.com', 'netflix.com', 'twitch.tv', 'spotify.com', 'open.spotify.com'], category: 'media', label: 'Watching or listening to media' },
  { hosts: ['x.com', 'twitter.com', 'reddit.com', '*.reddit.com', 'linkedin.com', 'instagram.com', 'facebook.com'], category: 'social', label: 'Browsing social media' },
  { hosts: ['amazon.com', '*.amazon.com', 'flipkart.com', 'ebay.com', 'etsy.com'], category: 'shopping', label: 'Shopping' },
  { hosts: ['coursera.org', 'udemy.com', 'khanacademy.org', 'leetcode.com', 'edx.org'], category: 'learning', label: 'Studying' },
  { hosts: ['colab.research.google.com', 'kaggle.com', '*.tableau.com', 'metabase.com'], category: 'data_analysis', label: 'Analysing data' },
  { hosts: ['chatgpt.com', 'claude.ai', 'gemini.google.com', 'perplexity.ai'], category: 'research', label: 'Working with an AI assistant' },
  { hosts: ['google.com', 'www.google.com', 'duckduckgo.com', 'bing.com'], category: 'research', label: 'Searching the web' },
];

function classify(host: string): Rule | undefined {
  return RULES.find((rule) => rule.hosts.some((pattern) => hostMatchesPattern(host, pattern)));
}

/**
 * Metadata-only analyser. Runs when ANTHROPIC_API_KEY is unset so that installing
 * the extension still produces a working timeline; rows are tagged
 * `source: 'heuristic'` and the dashboard labels them as not AI-generated.
 */
export class HeuristicAnalyzer implements ScreenAnalyzer {
  readonly provider = 'heuristic' as const;
  readonly model = null;

  async analyze(input: AnalyzerInput): Promise<AnalyzerResult> {
    const startedAt = Date.now();
    const rule = classify(input.host);
    const cleanTitle = redactSecrets(input.title).text;

    const analysis: StoredAnalysis = {
      source: 'heuristic',
      model: null,
      summary: truncate(
        cleanTitle
          ? `${rule?.label ?? 'Browsing'} — ${cleanTitle}${input.host ? ` (${input.host})` : ''}`
          : `${rule?.label ?? 'Browsing'}${input.host ? ` on ${input.host}` : ''}`,
        600,
      ),
      activity: truncate(rule?.label ?? 'Browsing the web', 120),
      category: rule?.category ?? 'other',
      appOrSite: truncate(input.host, 120),
      topics: cleanTitle ? [truncate(cleanTitle, 60)] : [],
      focusLevel: 'browsing',
      // Without looking at pixels there is no basis to claim a screen is safe, so
      // this analyser never asserts either way; the host blocklist in the
      // extension is what actually prevents sensitive captures.
      containsSensitiveContent: false,
      sensitiveReason: null,
      // Low but non-zero: the host mapping is usually right, the label is a guess.
      confidence: rule ? 0.4 : 0.15,
      redacted: cleanTitle !== input.title,
    };

    return { analysis, skipReason: null, latencyMs: Date.now() - startedAt };
  }
}
