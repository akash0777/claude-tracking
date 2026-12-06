"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import { DayPicker, type DateRange } from "react-day-picker";

type DateField = "from" | "to";

type DateRangePickerProps = {
  from: string;
  to: string;
  maxDate: string;
  onChange: (field: DateField, value: string) => void;
  className?: string;
};

function parseDate(value: string) {
  const [year, month, date] = value.split("-").map(Number);
  return new Date(year, month - 1, date, 12);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(parseDate(value));
}

function formatInputDate(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function startOfMonth(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), 1, 12);
}

export default function DateRangePicker({
  from,
  to,
  maxDate,
  onChange,
  className = "",
}: DateRangePickerProps) {
  const [activeField, setActiveField] = useState<DateField>("from");
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(parseDate(from)));
  const pickerRef = useRef<HTMLDivElement>(null);
  const fromButtonRef = useRef<HTMLButtonElement>(null);
  const toButtonRef = useRef<HTMLButtonElement>(null);
  const selectedRange: DateRange = { from: parseDate(from), to: parseDate(to) };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        (activeField === "from" ? fromButtonRef.current : toButtonRef.current)?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeField, open]);

  function toggleField(field: DateField) {
    if (open && activeField === field) {
      setOpen(false);
      return;
    }
    setActiveField(field);
    setMonth(startOfMonth(parseDate(field === "from" ? from : to)));
    setOpen(true);
  }

  function selectDate(date: Date) {
    onChange(activeField, formatInputDate(date));
    setOpen(false);
    (activeField === "from" ? fromButtonRef.current : toButtonRef.current)?.focus();
  }

  return (
    <div className={`date-range-picker ${className}`.trim()} ref={pickerRef}>
      <div className="date-range-picker-heading"><CalendarDays size={15} aria-hidden="true" /><span>Date range</span></div>
      <button
        ref={fromButtonRef}
        type="button"
        className={`date-range-trigger ${open && activeField === "from" ? "active" : ""}`}
        aria-label={`Choose start date, currently ${formatDate(from)}`}
        aria-expanded={open && activeField === "from"}
        aria-haspopup="dialog"
        onClick={() => toggleField("from")}
      >
        <span>From</span><strong>{formatDate(from)}</strong><ChevronDown size={14} aria-hidden="true" />
      </button>
      <span className="date-range-separator" aria-hidden="true">to</span>
      <button
        ref={toButtonRef}
        type="button"
        className={`date-range-trigger ${open && activeField === "to" ? "active" : ""}`}
        aria-label={`Choose end date, currently ${formatDate(to)}`}
        aria-expanded={open && activeField === "to"}
        aria-haspopup="dialog"
        onClick={() => toggleField("to")}
      >
        <span>To</span><strong>{formatDate(to)}</strong><ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && <div className="date-picker-popover">
        <DayPicker
          mode="range"
          selected={selectedRange}
          month={month}
          onMonthChange={setMonth}
          disabled={{ after: parseDate(maxDate) }}
          onDayClick={(date, modifiers) => {
            if (!modifiers.disabled) selectDate(date);
          }}
          autoFocus
          role="dialog"
          aria-label={`Choose ${activeField === "from" ? "start" : "end"} date`}
        />
        <div className="date-picker-popover-footer">
          <span>Select a {activeField === "from" ? "start" : "end"} date</span>
          <button type="button" onClick={() => selectDate(parseDate(maxDate))}>Today</button>
        </div>
      </div>}
    </div>
  );
}
