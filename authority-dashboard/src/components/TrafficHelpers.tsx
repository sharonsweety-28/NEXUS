import type { TrafficLevel } from '../shared/types.ts';

export function getTrafficColor(level: TrafficLevel): string {
  switch (level) {
    case 'FREE_FLOW':
      return '#10B981';
    case 'MODERATE':
      return '#EAB308';
    case 'HEAVY':
      return '#F97316';
    case 'SEVERE':
      return '#EF4444';
  }
}

export function getTrafficTextClass(level: TrafficLevel): string {
  switch (level) {
    case 'FREE_FLOW':
      return 'text-emerald-400';
    case 'MODERATE':
      return 'text-yellow-400';
    case 'HEAVY':
      return 'text-orange-400';
    case 'SEVERE':
      return 'text-red-400';
  }
}

export function formatTrafficLabel(level: TrafficLevel): string {
  switch (level) {
    case 'FREE_FLOW':
      return 'Free Flow';
    case 'MODERATE':
      return 'Moderate';
    case 'HEAVY':
      return 'Heavy';
    case 'SEVERE':
      return 'Severe';
  }
}

export function TrafficStatusInline({ level }: { level: TrafficLevel }) {
  const color = getTrafficColor(level);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
      <span
        className="inline-block w-2 h-2 rounded-xs shrink-0"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
      <span className={getTrafficTextClass(level)}>{formatTrafficLabel(level)}</span>
    </span>
  );
}

export function formatUtcTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}
