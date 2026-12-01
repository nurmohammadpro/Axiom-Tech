"use client";

import { useState } from "react";
import { Calendar } from "lucide-react";
import { RANGE_PRESETS, resolveRange, type DateRange } from "@/lib/date-range";
import { FilterChips } from "@/components/ui/filter-chips";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

/** Preset chips + a custom from/to pair. Fully controlled by the parent's DateRange. */
export function DateRangePicker({
  value,
  onChange,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
}) {
  const [showCustom, setShowCustom] = useState(value.preset === "custom");
  const [from, setFrom] = useState(value.from ?? "");
  const [to, setTo] = useState(value.to ?? "");

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Calendar size={14} className="text-muted-foreground" />
      <FilterChips
        items={[
          ...RANGE_PRESETS.map((p) => ({ key: p.id, label: p.label })),
          { key: "custom", label: "Custom" },
        ]}
        active={value.preset}
        onChange={(k) => {
          if (k === "custom") {
            setShowCustom(true);
          } else {
            setShowCustom(false);
            onChange(resolveRange(k));
          }
        }}
      />

      {showCustom && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-8 w-auto px-2 py-1 text-xs"
          />
          <span className="text-xs text-muted-foreground">→</span>
          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-8 w-auto px-2 py-1 text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={() => onChange(resolveRange("custom", { from, to }))}
            className="px-2.5 py-1 text-xs"
          >
            Apply
          </Button>
        </div>
      )}

      <span className="ml-auto text-xs text-muted-foreground">
        Showing <span className="font-medium text-foreground">{value.label}</span>
      </span>
    </div>
  );
}
