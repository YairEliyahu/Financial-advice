'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { labels } from '../../shared/labels';
import type { DealClientOption } from '../lib/endpoints';

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function DealClientFilter({
  clients,
  selectedIds,
  onChange,
}: {
  clients: DealClientOption[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const fieldId = useId();
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipOpenRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const selected = selectedIds
    .map((id) => clients.find((client) => client.id === id))
    .filter((client): client is DealClientOption => client != null);

  const suggestions = useMemo(() => {
    const typed = normalizeName(query);
    return clients.filter((client) => {
      if (selectedIds.includes(client.id)) return false;
      if (!typed) return true;
      return normalizeName(client.fullName).includes(typed);
    });
  }, [clients, query, selectedIds]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    }
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  function add(id: string) {
    if (!selectedIds.includes(id)) onChange([...selectedIds, id]);
    skipOpenRef.current = true;
    setQuery('');
    setOpen(false);
    inputRef.current?.focus();
  }

  function remove(id: string) {
    onChange(selectedIds.filter((item) => item !== id));
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(current + 1, Math.max(suggestions.length - 1, 0)));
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
      const option = suggestions[active];
      if (option) add(option.id);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
    if (event.key === 'Backspace' && query === '' && selectedIds.length > 0) {
      remove(selectedIds[selectedIds.length - 1]!);
    }
  }

  return (
    <div className="deal-client-filter" ref={rootRef}>
      <label htmlFor={fieldId}>{labels.dealCard.searchClients}</label>
      <div className="deal-client-filter-box">
        {selected.map((client) => (
          <span key={client.id} className="deal-client-chip">
            {client.fullName}
            <button
              type="button"
              className="deal-client-chip-remove"
              aria-label={`${labels.dealCard.removeClient} ${client.fullName}`}
              onClick={() => remove(client.id)}
            >
              ×
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={fieldId}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder={labels.dealCard.searchClients}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (skipOpenRef.current) {
              skipOpenRef.current = false;
              return;
            }
            setOpen(true);
          }}
          onKeyDown={onKey}
        />
        {selectedIds.length > 0 ? (
          <button className="btn btn-ghost deal-client-clear" type="button" onClick={() => onChange([])}>
            {labels.dealCard.clearClients}
          </button>
        ) : null}
      </div>
      {open ? (
        <ul className="search-select-list deal-client-suggestions" id={listId} role="listbox">
          {suggestions.length === 0 ? (
            <li className="search-select-empty">אין תוצאות</li>
          ) : (
            suggestions.map((client, index) => (
              <li key={client.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className={index === active ? 'active' : undefined}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => add(client.id)}
                >
                  {client.fullName}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
