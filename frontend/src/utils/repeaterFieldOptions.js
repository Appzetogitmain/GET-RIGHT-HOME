// Options for a repeater sub-field that should offer values the builder already
// typed in an earlier step instead of asking for them again.
//
// A template sub-field opts in with
//   optionsFrom: [{ field: 'towers', key: 'towerName' }, ...]
// and the options become every non-empty `key` across those repeaters, plus any
// static `options`. The row's current value is always kept so older listings
// whose value no longer matches an earlier step still show what they saved.
export const resolveSubFieldOptions = (subF, formData, currentValue) => {
  const sources = Array.isArray(subF?.optionsFrom) ? subF.optionsFrom : [];
  const derived = sources.flatMap(({ field, key }) => {
    const rows = Array.isArray(formData?.[field]) ? formData[field] : [];
    return rows.map((row) => String(row?.[key] ?? '').trim()).filter(Boolean);
  });

  const options = [...new Set([...(subF?.options || []), ...derived])];
  const current = currentValue === undefined || currentValue === null ? '' : String(currentValue);
  if (current && !options.includes(current)) options.push(current);
  return options;
};

// Placeholder for the empty <option>: tells the builder where the choices come
// from when that earlier step hasn't been filled yet.
export const subFieldEmptyLabel = (subF, options) => {
  if (options.length) return 'Select an option';
  return subF?.optionsFromHint || 'No options available';
};
