'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

export interface SearchSelectOption {
  value: string;
  label: string;
}

export function SearchSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'בחירה או חיפוש',
  required = false,
  emptyLabel = 'אין תוצאות',
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  placeholder?: string;
  required?: boolean;
  emptyLabel?: string;
  disabled?: boolean;
}) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipOpenRef = useRef(false);
  const selected = options.find((option) => option.value === value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const typed = query.trim();
    if (!typed) {
      return options;
    }
    return options.filter((option) => option.label.includes(typed));
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) {
        return;
      }
      close();
    }
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(required && !value ? 'צריך לבחור מהרשימה' : '');
  }, [required, value]);

  function close() {
    setOpen(false);
    setQuery('');
  }

  function choose(next: string) {
    skipOpenRef.current = true;
    onChange(next);
    close();
    inputRef.current?.focus();
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActive((current) => Math.min(current + 1, Math.max(filtered.length - 1, 0)));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.max(current - 1, 0));
      return;
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault();
      const option = filtered[active];
      if (option) {
        choose(option.value);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  const shown = open ? query : (selected?.label ?? '');

  return (
    <div className={`search-select${open ? ' open' : ''}`} ref={rootRef}>
      <input
        ref={inputRef}
        id={fieldId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? `${fieldId}-opt-${filtered[active].value}` : undefined}
        autoComplete="off"
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        value={shown}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          if (value) {
            onChange('');
          }
        }}
        onFocus={() => {
          if (skipOpenRef.current) {
            skipOpenRef.current = false;
            return;
          }
          setOpen(true);
          setQuery('');
        }}
        onClick={() => {
          setOpen(true);
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && rootRef.current?.contains(next)) {
            return;
          }
          close();
        }}
        onKeyDown={onKey}
      />
      <span className="search-select-caret" aria-hidden="true" />
      {open ? (
        <ul className="search-select-list" id={listId} role="listbox">
          {filtered.length === 0 ? (
            <li className="search-select-empty">{emptyLabel}</li>
          ) : (
            filtered.map((option, index) => (
              <li key={option.value} role="presentation">
                <button
                  type="button"
                  id={`${fieldId}-opt-${option.value}`}
                  role="option"
                  aria-selected={option.value === value}
                  className={index === active ? 'active' : undefined}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option.value)}
                >
                  {option.label}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
