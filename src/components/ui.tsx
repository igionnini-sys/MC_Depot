/** Small UI primitives (replace Streamlit widgets). */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

interface PopPos {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

export function Help({ text }: { text: string }) {
  const { t } = useI18n();
  const popId = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<PopPos | null>(null);

  useEffect(() => {
    if (!pos) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setPos(null);
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPos(null);
        btnRef.current?.focus();
      }
    };
    const close = () => setPos(null);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [pos]);

  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (pos) {
      setPos(null);
      return;
    }
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(280, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left - 8, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < 160 && rect.top > spaceBelow;
    setPos(
      placeAbove
        ? { left, width, bottom: window.innerHeight - rect.top + 6 }
        : { left, width, top: rect.bottom + 6 },
    );
  };

  return (
    <span className="help">
      <button
        ref={btnRef}
        type="button"
        className="help-btn"
        aria-label={t('help_label')}
        aria-expanded={Boolean(pos)}
        aria-describedby={pos ? popId : undefined}
        onClick={toggle}
      >
        ?
      </button>
      {pos && typeof document !== 'undefined' && createPortal(
        <span
          ref={popRef}
          id={popId}
          className="help-pop"
          role="tooltip"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width }}
        >
          {text}
        </span>,
        document.body,
      )}
    </span>
  );
}

interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  help?: string;
  suffix?: string;
  compact?: boolean;
  full?: boolean;
}

/** Numeric input that lets the user type freely and clamps on blur. */
export function NumberField({ label, value, onChange, min, max, step = 1, decimals, help, suffix, compact, full }: NumberFieldProps) {
  const id = useId();
  const fmt = (v: number) => (decimals !== undefined ? v.toFixed(decimals) : String(v));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const parse = (s: string) => Number(s.replace(',', '.'));

  return (
    <div className={`field${compact ? ' compact' : ''}${full ? ' full' : ''}`}>
      <label htmlFor={id}>
        {label}
        {help && <Help text={help} />}
      </label>
      <div className={`input-wrap ${suffix ? 'has-suffix' : ''}`}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={text}
          onFocus={() => (focused.current = true)}
          onChange={(e) => {
            setText(e.target.value);
            const v = parse(e.target.value);
            const inRange = (min === undefined || v >= min) && (max === undefined || v <= max);
            if (e.target.value.trim() !== '' && Number.isFinite(v) && inRange) onChange(v);
          }}
          onBlur={() => {
            focused.current = false;
            const v = parse(text);
            const next = Number.isFinite(v) && text.trim() !== '' ? clamp(v) : value;
            onChange(next);
            setText(fmt(next));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const v = parse(text);
              const next = Number.isFinite(v) && text.trim() !== '' ? clamp(v) : value;
              onChange(next);
              setText(fmt(next));
              return;
            }
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            const next = clamp(+(value + (e.key === 'ArrowUp' ? step : -step)).toFixed(6));
            onChange(next);
            setText(fmt(next));
          }}
        />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
    </div>
  );
}

export function Switch({ label, checked, onChange, help }: { label: string; checked: boolean; onChange: (v: boolean) => void; help?: string }) {
  const id = useId();
  return (
    <div className="switch-row">
      <label className="switch" htmlFor={id}>
        <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="track" aria-hidden />
        <span className="switch-label">{label}</span>
      </label>
      {help && <Help text={help} />}
    </div>
  );
}

export function Select<T extends string | number>({
  label,
  help,
  value,
  options,
  onChange,
  full,
}: {
  label?: string;
  help?: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  full?: boolean;
}) {
  const id = useId();
  return (
    <div className={`field${full ? ' full' : ''}`}>
      {label && (
        <label htmlFor={id}>
          {label}
          {help && <Help text={help} />}
        </label>
      )}
      <select
        id={id}
        value={String(value)}
        onChange={(e) => {
          const opt = options.find((o) => String(o.value) === e.target.value);
          if (opt && !opt.disabled) onChange(opt.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: ReactNode; ariaLabel?: string; title?: string }[];
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % options.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + options.length) % options.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = options.length - 1;
    else return;
    e.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.ariaLabel}
          title={o.title}
          tabIndex={o.value === value ? 0 : -1}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs({ tabs }: { tabs: { id: string; label: string; content: () => ReactNode }[] }) {
  const baseId = useId();
  const [active, setActive] = useState(tabs[0]?.id);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    setActive(tabs[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div className="tabs">
      <div className="tab-list" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { refs.current[i] = el; }}
            id={`${baseId}-tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={t.id === current.id}
            aria-controls={`${baseId}-panel-${t.id}`}
            tabIndex={t.id === current.id ? 0 : -1}
            onClick={() => setActive(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        id={`${baseId}-panel-${current.id}`}
        className="tab-panel"
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${current.id}`}
      >
        {current.content()}
      </div>
    </div>
  );
}

export type Tone = 'info' | 'success' | 'warning' | 'danger';
const toneIcon: Record<Tone, string> = { info: 'i', success: '✓', warning: '!', danger: '!' };

export function Alert({ tone = 'info', title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`alert ${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <span className="alert-icon" aria-hidden>{toneIcon[tone]}</span>
      <div>
        {title && <strong>{title}</strong>}
        {title && children ? ' ' : null}
        {children}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, help, tone }: { label: string; value: ReactNode; sub?: ReactNode; help?: string; tone?: Tone }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="stat-label">
        {label}
        {help && <Help text={help} />}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="stat-grid">{children}</div>;
}

export function Collapsible({ title, children, defaultOpen = false, className = '' }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string }) {
  return (
    <details className={`collapsible ${className}`.trim()} open={defaultOpen}>
      <summary>{title}</summary>
      <div className="collapsible-body">{children}</div>
    </details>
  );
}

export function DataTable({ columns, rows, numeric }: { columns: string[]; rows: ReactNode[][]; numeric?: boolean[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{columns.map((c, i) => <th key={i} className={numeric?.[i] ? 'num' : ''}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={numeric?.[j] ? 'num' : ''}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ title, open, onClose, closeLabel, children }: { title: string; open: boolean; onClose: () => void; closeLabel: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal"
      onClose={onClose}
      onCancel={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <header className="card-head">
        <h2>{title}</h2>
        <button type="button" className="btn ghost" onClick={onClose}>{closeLabel}</button>
      </header>
      <div className="modal-body">{open && children}</div>
    </dialog>
  );
}
