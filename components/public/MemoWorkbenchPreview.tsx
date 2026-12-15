import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Database, FileText } from 'lucide-react';
import { cn } from '../../lib/utils';

type RegionFilter = 'All' | 'North America' | 'Europe' | 'APAC';

interface BenchRow {
  month: string;
  region: Exclude<RegionFilter, 'All'>;
  queries: number;
  memos: number;
  latencyMs: number;
}

const BENCH_DATASET: BenchRow[] = [
  { month: 'Sep', region: 'North America', queries: 410, memos: 64, latencyMs: 18 },
  { month: 'Sep', region: 'Europe', queries: 280, memos: 42, latencyMs: 22 },
  { month: 'Sep', region: 'APAC', queries: 195, memos: 31, latencyMs: 25 },
  { month: 'Oct', region: 'North America', queries: 465, memos: 71, latencyMs: 16 },
  { month: 'Oct', region: 'Europe', queries: 330, memos: 51, latencyMs: 19 },
  { month: 'Oct', region: 'APAC', queries: 245, memos: 39, latencyMs: 21 },
  { month: 'Nov', region: 'North America', queries: 520, memos: 84, latencyMs: 15 },
  { month: 'Nov', region: 'Europe', queries: 390, memos: 58, latencyMs: 18 },
  { month: 'Nov', region: 'APAC', queries: 310, memos: 48, latencyMs: 19 },
  { month: 'Dec', region: 'North America', queries: 610, memos: 96, latencyMs: 14 },
  { month: 'Dec', region: 'Europe', queries: 440, memos: 66, latencyMs: 17 },
  { month: 'Dec', region: 'APAC', queries: 375, memos: 57, latencyMs: 18 },
];

const REGIONS: RegionFilter[] = ['All', 'North America', 'Europe', 'APAC'];

export function MemoWorkbenchPreview() {
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('All');
  const reduceMotion = useReducedMotion();

  const chartData = useMemo(() => {
    const rows =
      regionFilter === 'All'
        ? BENCH_DATASET
        : BENCH_DATASET.filter((row) => row.region === regionFilter);

    const byMonth = new Map<
      string,
      { month: string; queries: number; memos: number; latencyTotal: number; count: number }
    >();

    for (const row of rows) {
      const existing = byMonth.get(row.month) || {
        month: row.month,
        queries: 0,
        memos: 0,
        latencyTotal: 0,
        count: 0,
      };
      existing.queries += row.queries;
      existing.memos += row.memos;
      existing.latencyTotal += row.latencyMs;
      existing.count += 1;
      byMonth.set(row.month, existing);
    }

    return Array.from(byMonth.values()).map((entry) => ({
      month: entry.month,
      queries: entry.queries,
      memos: entry.memos,
      avgLatency: Math.round(entry.latencyTotal / entry.count),
    }));
  }, [regionFilter]);

  const summary = useMemo(() => {
    const totalQueries = chartData.reduce((sum, r) => sum + r.queries, 0);
    const avgLatency = chartData.length
      ? Math.round(chartData.reduce((sum, r) => sum + r.avgLatency, 0) / chartData.length)
      : 0;
    return { totalQueries, avgLatency };
  }, [chartData]);

  return (
    <div className="relative">
      {/* Subtle theme-tinted ambient backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-6 -top-6 -bottom-4 rounded-[2rem] bg-gradient-to-b from-primary/5 via-primary/3 to-transparent blur-2xl opacity-70"
      />

      <div className="relative rounded-[calc(var(--radius-box)+4px)] border border-base-300 bg-base-100 shadow-lg overflow-hidden">
        {/* Minimal document window bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-base-300 bg-base-200/75">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[#ff726c]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#f7bf50]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#52c77f]" />
            </div>
            <span className="inline-flex items-center gap-2 sm:ml-2 text-xs sm:text-[13px] font-mono text-base-content/85">
              <FileText size={15} aria-hidden="true" className="text-primary" />
              query_report.md
            </span>
          </div>

          {/* Interactive $region cross-filter */}
          <div
            role="group"
            aria-label="Filter preview by region"
            className="flex flex-wrap items-center gap-1"
          >
            <span className="text-xs font-mono text-base-content/60 mr-1 hidden sm:inline">
              $region
            </span>
            {REGIONS.map((region) => {
              const active = regionFilter === region;
              return (
                <button
                  key={region}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRegionFilter(region)}
                  className={cn(
                    'relative px-1.5 sm:px-3 py-2 sm:py-1.5 rounded-field text-xs sm:text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer',
                    active
                      ? 'text-primary font-semibold'
                      : 'text-base-content/70 hover:text-base-content',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId={reduceMotion ? undefined : 'hero-region-pill'}
                      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                      className="absolute inset-0 rounded-field bg-primary/14 border border-primary/30"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{region}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Wide 2-column memo body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-base-300">
          {/* Left: SQL Cell + Inline Metrics */}
          <div className="lg:col-span-5 min-w-0 p-4 sm:p-6 flex flex-col justify-between gap-4 bg-base-200/25">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs font-mono text-base-content/65">
                <span className="inline-flex items-center gap-1.5">
                  <Database size={15} className="text-primary" aria-hidden="true" />
                  <span>SQL · monthly_runs</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-success">
                  <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden="true" />
                  <span>DuckDB-WASM</span>
                </span>
              </div>

              <div className="rounded-box border border-base-300 bg-base-100 overflow-hidden">
                <pre className="p-3.5 text-xs sm:text-[13px] font-mono overflow-x-auto text-base-content leading-relaxed">
                  <code>
                    <span className="text-primary">SELECT</span> month, SUM(queries) AS queries,{'\n'}
                    {'       '}SUM(memos) AS memos,{'\n'}
                    {'       '}ROUND(AVG(latency_ms)) AS avg_ms{'\n'}
                    <span className="text-primary">FROM</span> read_parquet(&apos;runs.parquet&apos;){'\n'}
                    {regionFilter === 'All' ? (
                      <span className="text-base-content/60">-- All regions</span>
                    ) : (
                      <>
                        <span className="text-primary">WHERE</span> region ={' '}
                        <span className="text-secondary font-semibold">&apos;{regionFilter}&apos;</span>
                      </>
                    )}{'\n'}
                    <span className="text-primary">GROUP BY</span> month <span className="text-primary">ORDER BY</span> month;
                  </code>
                </pre>
              </div>
            </div>

            {/* Two clean summary figures */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="rounded-box border border-base-300 bg-base-100 px-3.5 py-2.5">
                <div className="text-xs font-mono text-base-content/65">Queries</div>
                <motion.div
                  key={`q-${regionFilter}`}
                  initial={reduceMotion ? false : { opacity: 0.4, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                  className="text-xl font-bold tabular-nums text-base-content mt-0.5"
                >
                  {summary.totalQueries.toLocaleString()}
                </motion.div>
              </div>

              <div className="rounded-box border border-base-300 bg-base-100 px-3.5 py-2.5">
                <div className="text-xs font-mono text-base-content/65">Avg WASM</div>
                <motion.div
                  key={`l-${regionFilter}`}
                  initial={reduceMotion ? false : { opacity: 0.4, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                  className="text-xl font-bold tabular-nums text-primary mt-0.5"
                >
                  {summary.avgLatency} ms
                </motion.div>
              </div>
            </div>
          </div>

          {/* Right: Linked BI Visualization */}
          <div className="lg:col-span-7 min-w-0 p-4 sm:p-6 flex flex-col justify-between gap-3 bg-base-100">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-base-content">
                <BarChart3 size={17} className="text-primary" aria-hidden="true" />
                <span>Monthly query volume</span>
              </span>
              <div className="flex items-center gap-3 text-xs font-mono text-base-content/65">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-xs bg-primary" aria-hidden="true" />
                  <span>Queries</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-xs bg-secondary" aria-hidden="true" />
                  <span>Memos</span>
                </span>
              </div>
            </div>

            <div className="h-52 sm:h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} vertical={false} />
                  <XAxis
                    dataKey="month"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.7 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.7 }}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--color-base-200)', opacity: 0.5 }}
                    contentStyle={{
                      backgroundColor: 'var(--color-base-200)',
                      borderColor: 'var(--color-base-300)',
                      borderRadius: '0.5rem',
                      color: 'var(--color-base-content)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="queries"
                    name="Queries"
                    fill="var(--color-primary)"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={!reduceMotion}
                    animationDuration={260}
                  />
                  <Bar
                    dataKey="memos"
                    name="Memos"
                    fill="var(--color-secondary)"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={!reduceMotion}
                    animationDuration={260}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
