import { Card } from './ui';
import { fmtGb, fmtMeasured, usageCaveat, type StemUsageResponse } from './settings/stem-budget';

export default function StemCacheUsageCard({ response, loading, unavailable }: {
  response?: StemUsageResponse;
  loading?: boolean;
  unavailable?: boolean;
}) {
  const usage = response?.usage;
  if (!usage) {
    return (
      <Card title="Stem cache usage" headingLevel={3}>
        <p className="text-sm text-muted">{loading ? 'Reading cache usage…' : unavailable ? 'Cache usage could not be read.' : 'Usage appears after the cache is measured.'}</p>
      </Card>
    );
  }

  const newStyleBytes = Math.min(usage.bytes, usage.pickWindowBytes ?? 0);
  const newStyleDirs = Math.min(usage.dirs, usage.pickWindowDirs ?? 0);
  const budget = response?.budgetBytes;
  const scale = Math.max(1, usage.bytes, budget ?? 0);
  const measured = fmtMeasured(usage.measuredAt);
  const categories = [
    { title: 'Legacy', bytes: usage.bytes - newStyleBytes, count: usage.dirs - newStyleDirs, unit: 'track caches', color: 'bg-ink' },
    { title: 'New Style', bytes: newStyleBytes, count: newStyleDirs, unit: 'stem windows', color: 'bg-vermilion' },
  ];

  return (
    <Card title="Stem cache usage" headingLevel={3}>
      <div className="grid gap-3 text-sm">
        <p className="tabular-nums">
          <strong>{fmtGb(usage.bytes)} used</strong>
          {budget != null && <span className="text-muted"> · {fmtGb(budget)} budget</span>}
          {budget != null && usage.bytes > budget && (
            <span className="text-destructive"> · {fmtGb(usage.bytes - budget)} over budget</span>
          )}
        </p>
        <div aria-hidden="true" className="relative flex h-3 overflow-hidden rounded bg-ink/10">
          {categories.map(category => (
            <div key={category.title} className={category.color} style={{ width: `${100 * category.bytes / scale}%` }} />
          ))}
          {budget != null && usage.bytes > budget && (
            <span className="absolute inset-y-0 border-l-2 border-bg" style={{ left: `${100 * budget / scale}%` }} />
          )}
        </div>
        <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
          {categories.map(category => (
            <div key={category.title} className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-medium"><span aria-hidden="true" className={`mr-2 inline-block size-2 rounded-sm ${category.color}`} />{category.title}</dt>
              <dd className="tabular-nums text-muted">{fmtGb(category.bytes)} · {category.count.toLocaleString('en-GB')} {category.unit}</dd>
            </div>
          ))}
        </dl>
        {measured && <p className="text-muted">Measured {measured}{usageCaveat(usage)}</p>}
      </div>
    </Card>
  );
}
