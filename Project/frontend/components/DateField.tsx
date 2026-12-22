'use client';

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { formatDate, jerusalemToday, toIsoDate } from '../lib/format';

const weekdays = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

function partsFromIso(value: string): [string, string, string] {
  const shown = formatDate(value);
  if (!value || shown === '—') {
    return ['', '', ''];
  }
  const [day = '', month = '', year = ''] = shown.split('/');
  return [day, month, year];
}

function digits(value: string, max: number): string {
  return value.replace(/\D/g, '').slice(0, max);
}

function monthTitle(year: number, month: number): string {
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

export function DateField({
  id,
  value,
  onChange,
  min,
  max,
  required = false,
  ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  ariaLabel?: string;
}) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLInputElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);
  const insideRef = useRef(false);
  const emittedRef = useRef(value);
  const initial = partsFromIso(value);
  const [day, setDay] = useState(initial[0]);
  const [month, setMonth] = useState(initial[1]);
  const [year, setYear] = useState(initial[2]);
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const [cursor, setCursor] = useState(() => cursorFrom(value || jerusalemToday()));
  const [popup, setPopup] = useState<{ top: number; left: number; width: number } | null>(null);

  const issue = dateIssue(day, month, year, { min, max, required });

  useEffect(() => {
    if (insideRef.current || value === emittedRef.current) {
      return;
    }
    emittedRef.current = value;
    const [nextDay, nextMonth, nextYear] = partsFromIso(value);
    setDay(nextDay);
    setMonth(nextMonth);
    setYear(nextYear);
  }, [value]);

  useEffect(() => {
    dayRef.current?.setCustomValidity(issue ?? '');
  }, [issue]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function place() {
      const rect = controlRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const width = Math.min(320, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const estimated = 340;
      const top = rect.bottom + estimated > window.innerHeight && rect.top > estimated ? rect.top - estimated - 8 : rect.bottom + 8;
      setPopup({ top, left, width });
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        (rootRef.current?.contains(event.target) || popoverRef.current?.contains(event.target))
      ) {
        return;
      }
      setOpen(false);
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function publish(nextDay: string, nextMonth: string, nextYear: string) {
    if (!nextDay && !nextMonth && !nextYear) {
      if (value) {
        emittedRef.current = '';
        onChange('');
      }
      return;
    }
    const iso = toIsoDate(`${nextDay}/${nextMonth}/${nextYear}`);
    if (!iso || (min && iso < min) || (max && iso > max)) {
      return;
    }
    if (iso !== value) {
      emittedRef.current = iso;
      onChange(iso);
    }
  }

  function changeDay(raw: string) {
    let next = digits(raw, 2);
    if (next.length === 1 && Number(next) > 3) {
      next = `0${next}`;
    }
    setDay(next);
    publish(next, month, year);
    if (next.length === 2) {
      monthRef.current?.focus();
    }
  }

  function changeMonth(raw: string) {
    let next = digits(raw, 2);
    if (next.length === 1 && Number(next) > 1) {
      next = `0${next}`;
    }
    setMonth(next);
    publish(day, next, year);
    if (next.length === 2) {
      yearRef.current?.focus();
    }
  }

  function changeYear(raw: string) {
    const next = digits(raw, 4);
    setYear(next);
    publish(day, month, next);
  }

  function onPartKey(event: KeyboardEvent<HTMLInputElement>, part: 'month' | 'year') {
    if (event.key !== 'Backspace' || event.currentTarget.value) {
      return;
    }
    (part === 'month' ? dayRef : monthRef).current?.focus();
  }

  function finish(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (next instanceof Node && (rootRef.current?.contains(next) || popoverRef.current?.contains(next))) {
      return;
    }
    insideRef.current = false;
    setTouched(true);
    const nextDay = day ? day.padStart(2, '0') : '';
    const nextMonth = month ? month.padStart(2, '0') : '';
    setDay(nextDay);
    setMonth(nextMonth);
    publish(nextDay, nextMonth, year);
  }

  function choose(dayNumber: number) {
    const iso = toIsoDate(
      `${cursor.year}-${String(cursor.month).padStart(2, '0')}-${String(dayNumber).padStart(2, '0')}`,
    );
    if (!iso || (min && iso < min) || (max && iso > max)) {
      return;
    }
    const [nextYear, nextMonth, nextDay] = iso.split('-');
    setYear(nextYear ?? '');
    setMonth(nextMonth ?? '');
    setDay(nextDay ?? '');
    if (iso !== value) {
      emittedRef.current = iso;
      onChange(iso);
    }
    setTouched(true);
    setOpen(false);
  }

  function applyIso(iso: string) {
    const [nextYear, nextMonth, nextDay] = iso.split('-');
    setYear(nextYear ?? '');
    setMonth(nextMonth ?? '');
    setDay(nextDay ?? '');
    if (iso !== value) {
      emittedRef.current = iso;
      onChange(iso);
    }
    setTouched(true);
    setOpen(false);
  }

  const selected = toIsoDate(`${day}/${month}/${year}`);
  const today = jerusalemToday();
  const firstWeekday = new Date(Date.UTC(cursor.year, cursor.month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(cursor.year, cursor.month, 0)).getUTCDate();
  const showIssue = touched && issue;

  return (
    <div className="date-field" ref={rootRef} onFocus={() => { insideRef.current = true; }} onBlur={finish}>
      <div
        className={`date-control${showIssue ? ' invalid' : ''}${open ? ' open' : ''}`}
        ref={controlRef}
        role="group"
        aria-label={ariaLabel}
      >
        <input
          ref={dayRef}
          id={fieldId}
          inputMode="numeric"
          autoComplete="off"
          placeholder="יום"
          aria-label="יום"
          value={day}
          onChange={(event) => changeDay(event.target.value)}
        />
        <span aria-hidden="true">/</span>
        <input
          ref={monthRef}
          inputMode="numeric"
          autoComplete="off"
          placeholder="חודש"
          aria-label="חודש"
          value={month}
          onChange={(event) => changeMonth(event.target.value)}
          onKeyDown={(event) => onPartKey(event, 'month')}
        />
        <span aria-hidden="true">/</span>
        <input
          ref={yearRef}
          className="date-year"
          inputMode="numeric"
          autoComplete="off"
          placeholder="שנה"
          aria-label="שנה"
          value={year}
          onChange={(event) => changeYear(event.target.value)}
          onKeyDown={(event) => onPartKey(event, 'year')}
        />
        <button
          type="button"
          className="date-cal-btn"
          aria-label="פתיחת לוח שנה"
          aria-expanded={open}
          onClick={() => {
            setCursor(cursorFrom(selected || value || today));
            setOpen((current) => !current);
          }}
        >
          <CalendarIcon />
        </button>
      </div>
      {showIssue ? <p className="error">{issue}</p> : null}
      {open && popup ? createPortal(
        <div ref={popoverRef} className="date-popover" role="dialog" aria-label="לוח שנה" style={{ top: popup.top, left: popup.left, width: popup.width }}>
          <div className="date-cal-head">
            <button type="button" className="date-prev" aria-label="חודש קודם" onClick={() => shiftCursor(setCursor, -1)}>
              <Chevron />
            </button>
            <strong>{monthTitle(cursor.year, cursor.month)}</strong>
            <button type="button" className="date-next" aria-label="חודש הבא" onClick={() => shiftCursor(setCursor, 1)}>
              <Chevron />
            </button>
          </div>
          <div className="date-grid">
            {weekdays.map((label) => (
              <span key={label} className="date-dow">
                {label}
              </span>
            ))}
            {Array.from({ length: firstWeekday }, (_, index) => (
              <span key={`pad-${index}`} />
            ))}
            {Array.from({ length: days }, (_, index) => {
              const dayNumber = index + 1;
              const iso = `${cursor.year}-${String(cursor.month).padStart(2, '0')}-${String(dayNumber).padStart(2, '0')}`;
              const disabled = (min != null && iso < min) || (max != null && iso > max);
              const isSelected = iso === selected;
              const isToday = iso === today;
              return (
                <button
                  key={iso}
                  type="button"
                  className={`${isSelected ? 'selected' : ''}${isToday ? ' today' : ''}`}
                  disabled={disabled}
                  aria-pressed={isSelected}
                  onClick={() => choose(dayNumber)}
                >
                  {dayNumber}
                </button>
              );
            })}
          </div>
          <div className="date-cal-foot">
            {!required ? (
              <button
                type="button"
                onClick={() => {
                  setDay('');
                  setMonth('');
                  setYear('');
                  if (value) {
                    emittedRef.current = '';
                    onChange('');
                  }
                  setOpen(false);
                }}
              >
                ניקוי
              </button>
            ) : (
              <span />
            )}
            <button type="button" disabled={(min != null && today < min) || (max != null && today > max)} onClick={() => applyIso(today)}>
              היום
            </button>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

function cursorFrom(iso: string): { year: number; month: number } {
  const [year, month] = (toIsoDate(iso) ?? jerusalemToday()).split('-').map(Number);
  return { year: year ?? 2026, month: month ?? 1 };
}

function shiftCursor(setCursor: (value: { year: number; month: number } | ((current: { year: number; month: number }) => { year: number; month: number })) => void, delta: number) {
  setCursor((current) => {
    const date = new Date(Date.UTC(current.year, current.month - 1 + delta, 1));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
  });
}

function dateIssue(
  day: string,
  month: string,
  year: string,
  bounds: { min?: string; max?: string; required: boolean },
): string | null {
  if (!day && !month && !year) {
    return bounds.required ? 'צריך תאריך' : null;
  }
  const iso = toIsoDate(`${day}/${month}/${year}`);
  if (!iso) {
    return 'הפורמט הוא יום/חודש/שנה';
  }
  if ((bounds.min && iso < bounds.min) || (bounds.max && iso > bounds.max)) {
    return 'התאריך מחוץ לטווח';
  }
  return null;
}

function CalendarIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 3.5v3M16 3.5v3M3.5 10h17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M14 6l-6 6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
