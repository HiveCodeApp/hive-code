import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ComponentPropsWithRef,
  type Ref,
  type RefObject,
} from 'react';

// A browser can deliver input while React has temporarily paused event
// delegation to capture a view transition. Listen on the editor itself so
// an entire paste or a final keystroke cannot be visible only in the DOM.
export function useDraftInput<T extends HTMLElement>(ref: RefObject<T | null>, change: (el: T) => void) {
  const changed = useEffectEvent(change);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    const input = () => changed(field);
    field.addEventListener('input', input);
    return () => field.removeEventListener('input', input);
  }, [ref]);
}

// A document transition can commit an older snapshot between two input events.
// Let the browser keep the live text and caret. Synchronize only when the draft
// itself changes (thread switch, dictation, preset, send or explicit clear).
// Use only the value setter. Changing defaultValue on an untouched field
// also changes its live DOM value without updating React's change tracker.
// A first Ctrl+A / Delete could then look like no change and revive the draft.
function useDraftField<T extends HTMLTextAreaElement | HTMLInputElement>(
  value: string,
  onValue: (value: string) => void,
  ref?: Ref<T>,
) {
  const element = useRef<T>(null);
  useImperativeHandle(ref, () => element.current!, []);
  useDraftInput(element, (field) => onValue(field.value));
  useLayoutEffect(() => {
    const field = element.current;
    if (field && field.value !== value) field.value = value;
  }, [value]);
  return element;
}
type Props<K extends 'textarea' | 'input'> = Omit<
  ComponentPropsWithRef<K>,
  'value' | 'defaultValue' | 'onChange' | 'onInput'
> & {
  value: string;
  onValue: (value: string) => void;
};
export function DraftTextarea({ value, onValue, ref, ...props }: Props<'textarea'>) {
  const field = useDraftField<HTMLTextAreaElement>(value, onValue, ref);
  return <textarea {...props} ref={field} />;
}

export function DraftInput({ value, onValue, ref, ...props }: Props<'input'>) {
  const field = useDraftField<HTMLInputElement>(value, onValue, ref);
  return <input {...props} ref={field} />;
}
