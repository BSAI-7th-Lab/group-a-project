import React from 'react';
import type {OrderItem, StationType} from '../types/swarm.ts';

export type KdsHeaderFilterId = 'all' | 'grill' | 'fryer' | 'cold_prep' | 'beverage';
export type KdsStationFilterValue = KdsHeaderFilterId | StationType;

export const KDS_HEADER_FILTERS: {id: KdsHeaderFilterId; label: string}[] = [
  {id: 'all', label: 'All Stations'},
  {id: 'grill', label: 'Grill'},
  {id: 'fryer', label: 'Fryer'},
  {id: 'cold_prep', label: 'Cold Prep'},
  {id: 'beverage', label: 'Beverage'},
];

const COLD_PREP_ITEM_IDS = new Set([
  'starter-burrata',
  'starter-tartare',
  'dessert-tiramisu',
]);

export function matchesKdsStationFilter(
  item: OrderItem,
  filter: KdsStationFilterValue,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'grill') return item.station === 'grill';
  if (filter === 'fryer') return item.station === 'fryer';
  if (filter === 'cold_prep') return COLD_PREP_ITEM_IDS.has(item.menuItemId);
  if (filter === 'beverage') {
    return (
      item.menuItemId.startsWith('drink-') ||
      (item.station === 'bar' && !COLD_PREP_ITEM_IDS.has(item.menuItemId))
    );
  }
  return item.station === filter;
}

interface KdsStationFilterProps {
  value: KdsStationFilterValue;
  onChange: (next: KdsStationFilterValue) => void;
  activeItems: OrderItem[];
}

export const KdsStationFilter: React.FC<KdsStationFilterProps> = ({
  value,
  onChange,
  activeItems,
}) => {
  return (
    <div
      role="group"
      aria-label="Filter kitchen tickets by station"
      className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1"
    >
      {KDS_HEADER_FILTERS.map((option) => {
        const active = value === option.id;
        const count =
          option.id === 'all'
            ? activeItems.length
            : activeItems.filter((item) => matchesKdsStationFilter(item, option.id)).length;

        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.id)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <span>{option.label}</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                active ? 'text-slate-600' : 'text-slate-500'
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
};
