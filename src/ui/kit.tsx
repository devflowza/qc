'use client';

/**
 * Small building blocks shared by every screen: fields, dialogs, toasts,
 * status chips and the data-loading hook.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '@/platform/api';
import { ApiFailure, type Query } from '@/platform/api-types';
import { STATUS } from '@/domain/constants';

// ---------------------------------------------------------------- fields

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode;
};

export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId();
  const describedBy = error ? `${id}-e` : hint ? `${id}-h` : undefined;
  return (
    <div className={className ? `field ${className}` : 'field'}>
      <label htmlFor={id}>{label}</label>
      <div className="control">{children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}</div>
      {hint && !error ? (
        <div className="hint" id={`${id}-h`}>
          {hint}
        </div>
      ) : null}
      {error ? (
        <div className="field-error" id={`${id}-e`}>
          {error}
        </div>
      ) : null}
    </div>
  );
}

type TextProps = {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
  autoComplete?: string;
  list?: string[];
  step?: string;
  min?: string;
  maxLength?: number;
  name?: string;
};

export function TextField(props: TextProps) {
  const listId = useId();
  const { label, hint, error, className, onChange, list, ...input } = props;
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(field) => (
        <>
          <input
            {...field}
            {...input}
            list={list?.length ? listId : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
          {list?.length ? (
            <datalist id={listId}>
              {list.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </Field>
  );
}

type Option = string | readonly [value: string, label: string];

export function SelectField(props: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  error?: string;
  className?: string;
  name?: string;
}) {
  const { label, hint, error, className, options, placeholder, onChange, value, ...select } = props;
  const pairs = options.map((o) => (typeof o === 'string' ? ([o, o] as const) : o));
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(field) => (
        <select {...field} {...select} value={value} onChange={(event) => onChange(event.target.value)}>
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {/* Keep a stored value selectable even when it has left the list. */}
          {value && !pairs.some(([v]) => v === value) ? <option value={value}>{value}</option> : null}
          {pairs.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function TextAreaField(props: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  error?: string;
  className?: string;
  rows?: number;
  name?: string;
  placeholder?: string;
}) {
  const { label, hint, error, className, onChange, ...area } = props;
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(field) => <textarea {...field} {...area} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  );
}

export function Check(props: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

// ---------------------------------------------------------------- status

export function Chip({ tone, children }: { tone?: 'pass' | 'fail' | 'warn' | 'plum'; children: ReactNode }) {
  return <span className={`chip${tone ? ` ${tone}` : ''}`}>{children}</span>;
}

/** Tone of a measurement result as the prototype colours it. */
export function statusTone(status: string): 'pass' | 'fail' | 'warn' | undefined {
  if (status === STATUS.within) return 'pass';
  if (status === STATUS.outside) return 'fail';
  if (status === STATUS.pending || status === STATUS.unavailable || status === STATUS.hot) return 'warn';
  return undefined;
}

export function decisionTone(decision: string): 'pass' | 'fail' | 'warn' | 'plum' | undefined {
  if (decision === 'Prime') return 'pass';
  if (decision === 'Hold') return 'warn';
  if (decision === 'Non Prime') return 'fail';
  return decision ? 'plum' : undefined;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="error-box" role="alert">
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return (
    <p className="muted" role="status">
      {what}…
    </p>
  );
}

// ---------------------------------------------------------------- dialogs

export function Dialog(props: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  large?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={props.large ? 'large' : undefined}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
    >
      <div className="dialog-head">
        <h3>{props.title}</h3>
        <button type="button" className="ghost" onClick={props.onClose} aria-label="Close dialog" title="Close">
          ✕
        </button>
      </div>
      <div className="dialog-body">{props.children}</div>
      {props.footer ? <div className="dialog-foot">{props.footer}</div> : null}
    </dialog>
  );
}

type Confirm = { title: string; message: ReactNode; action: string; danger?: boolean };
type Toast = { id: number; text: string; bad?: boolean };

const FeedbackContext = createContext<{
  confirm: (options: Confirm) => Promise<boolean>;
  toast: (text: string, bad?: boolean) => void;
} | null>(null);

/** In-page confirmations and messages (no browser alert or confirm boxes). */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<(Confirm & { resolve: (ok: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  const confirm = useCallback(
    (options: Confirm) => new Promise<boolean>((resolve) => setPending({ ...options, resolve })),
    [],
  );
  const toast = useCallback((text: string, bad = false) => {
    const id = (counter.current += 1);
    setToasts((list) => [...list.slice(-3), { id, text, bad }]);
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), bad ? 9000 : 5000);
  }, []);
  const value = useMemo(() => ({ confirm, toast }), [confirm, toast]);

  const answer = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {pending ? (
        <Dialog
          title={pending.title}
          onClose={() => answer(false)}
          footer={
            <>
              <button type="button" onClick={() => answer(false)}>
                Cancel
              </button>
              <button type="button" className={pending.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
                {pending.action}
              </button>
            </>
          }
        >
          <div>{pending.message}</div>
        </Dialog>
      ) : null}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`} role={t.bad ? 'alert' : 'status'}>
            {t.text}
          </div>
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) throw new Error('FeedbackProvider is missing');
  return context;
}

// ---------------------------------------------------------------- data

export type Loaded<T> = {
  data: T | undefined;
  error: Error | null;
  loading: boolean;
  reload: () => void;
  /** Replaces the loaded value without asking the server again. */
  set: (value: T) => void;
};

/** Loads a GET resource and reloads it when the path or query changes. */
export function useLoad<T>(path: string | null, query?: Query): Loaded<T> {
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(query ?? {});
  // What is wanted now; the state remembers which request its answer belongs to.
  const request = path === null ? null : `${path}?${key}#${tick}`;
  const [state, setState] = useState<{ request: string | null; data?: T; error: Error | null }>({ request: null, error: null });
  useEffect(() => {
    if (path === null || request === null) return;
    let live = true;
    api
      .get<T>(path, JSON.parse(key))
      .then((data) => live && setState({ request, data, error: null }))
      .catch((error: Error) => live && setState((s) => ({ request, data: s.data, error })));
    return () => {
      live = false;
    };
  }, [path, key, request]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const set = useCallback((data: T) => setState((s) => ({ request: s.request, data, error: null })), []);
  // While a new answer is on its way the previous data stays on screen.
  const loading = request !== null && state.request !== request;
  return { data: state.data, error: loading ? null : state.error, loading, reload, set };
}

/** Runs a save, tracking progress and the error to show next to the form. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiFailure | Error | null>(null);
  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(String(caught)));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

/** Field name an API error points at, if any. */
export const fieldOf = (error: unknown): string | undefined => (error instanceof ApiFailure ? error.field : undefined);

export const dashIfEmpty = (value: unknown): string =>
  value === '' || value === null || value === undefined ? '—' : String(value);
