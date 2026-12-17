export function percent(value: number) {
  return (100 * value).toFixed(2).replace('.', ',') + '\u202f%';
}

export function softmax(value: number) {
  if (value > 0 && value < 0.0001) return '< 0,01\u202f%';
  if (value < 1 && value > 0.9999) return '> 99,99\u202f%';
  return percent(value);
}

export function millis(value: number) {
  return value.toFixed(1).replace('.', ',') + '\u202fms';
}
