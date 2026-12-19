const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Merges `source` into a copy of `target`. Nested objects are merged
// recursively; arrays and other values from `source` replace the target's.
// Neither input is modified.
export function deepMerge(target, source) {
  const result = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}
