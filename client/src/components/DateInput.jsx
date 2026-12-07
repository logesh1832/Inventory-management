import { forwardRef, useEffect, useRef, useState } from 'react';

const formatToDisplay = (iso) => {
  if (!iso) return '';
  const parts = String(iso).slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const parseDisplayToISO = (display) => {
  const match = display.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const dd = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  const yyyy = parseInt(match[3], 10);
  if (yyyy < 1900 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const dt = new Date(yyyy, mm - 1, dd);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return null;
  return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
};

const formatTypedDate = (raw, prev) => {
  const cleaned = raw.replace(/[^\d/]/g, '');
  if (cleaned.length < prev.length) {
    return cleaned.slice(0, 10);
  }
  const parts = cleaned.split('/');
  if (parts.length === 1) {
    const d = parts[0];
    return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2, 4)}${d.length > 4 ? `/${d.slice(4, 8)}` : ''}` : d;
  }
  if (parts.length === 2) {
    const [day, rest] = parts;
    if (rest.length > 2) {
      return `${day.slice(0, 2)}/${rest.slice(0, 2)}/${rest.slice(2, 6)}`;
    }
    return `${day.slice(0, 2)}/${rest}`;
  }
  const [day, month, year] = parts;
  return `${day.slice(0, 2)}/${month.slice(0, 2)}/${year.slice(0, 4)}`;
};

// Compute the remaining placeholder suffix (e.g. "12" -> "/mm/yyyy", "12/0" -> "m/yyyy")
const getMaskSuffix = (typed) => {
  if (!typed) return 'dd/mm/yyyy';
  const parts = typed.split('/');
  if (parts.length === 1) {
    return `${'dd'.slice(parts[0].length)}/mm/yyyy`;
  }
  if (parts.length === 2) {
    return `${'mm'.slice(parts[1].length)}/yyyy`;
  }
  return 'yyyy'.slice(parts[2].length);
};

/**
 * Custom date input that always displays and accepts dd/mm/yyyy regardless of OS locale.
 * Replaces dd/mm/yyyy letters one by one as the user types without overlap, and keeps
 * a native calendar picker popup on the calendar icon.
 */
const DateInput = forwardRef(function DateInput({ value, onChange, onBlur, className = '', style, ...rest }, ref) {
  const [text, setText] = useState(() => formatToDisplay(value));
  const pickerRef = useRef(null);

  useEffect(() => {
    setText(formatToDisplay(value));
  }, [value]);

  const emitChange = (nextValue) => {
    onChange?.({ target: { value: nextValue, name: rest.name } });
  };

  const handleTextChange = (e) => {
    const next = formatTypedDate(e.target.value, text);
    setText(next);

    if (!next.trim()) {
      if (value) emitChange('');
      return;
    }

    const iso = parseDisplayToISO(next);
    if (iso && iso !== value) {
      emitChange(iso);
    }
  };

  const handleBlur = (e) => {
    if (!text.trim()) {
      if (value) emitChange('');
    } else {
      const iso = parseDisplayToISO(text);
      if (iso) {
        setText(formatToDisplay(iso));
        if (iso !== value) emitChange(iso);
      } else {
        setText(formatToDisplay(value));
      }
    }
    onBlur?.(e);
  };

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        // Fallback below if browser blocks showPicker
      }
    }
    el.focus();
    el.click();
  };

  const maskSuffix = getMaskSuffix(text);
  const leftPadClass = className.includes('px-2.5') ? 'pl-2.5' : 'pl-3';

  return (
    <div className="relative inline-block w-full">
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        value={text}
        maxLength={10}
        className={`${className} text-sm pr-9`}
        style={{ color: 'transparent', caretColor: '#111827', ...style }}
        {...rest}
        onChange={handleTextChange}
        onBlur={handleBlur}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 flex items-center border border-transparent ${leftPadClass} pr-9 text-sm whitespace-pre overflow-hidden`}
      >
        <span className="text-gray-800">{text}</span>
        {maskSuffix && <span className="text-gray-400">{maskSuffix}</span>}
      </div>
      <button
        type="button"
        tabIndex={-1}
        onClick={openPicker}
        aria-label="Open calendar"
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 cursor-pointer"
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value || ''}
        onChange={(e) => emitChange(e.target.value)}
        className="sr-only pointer-events-none"
      />
    </div>
  );
});

export default DateInput;
