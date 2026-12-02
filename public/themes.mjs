export const themes = {
  orange: ['Arancione', '#590b08'],
  blue: ['Blu', '#092750'],
  teal: ['Petrolio', '#082e33'],
  green: ['Verde', '#142f1a'],
  violet: ['Viola', '#2b174a'],
  rose: ['Rosa', '#4b1630'],
  graphite: ['Grafite', '#20242c'],
};

export function validTheme(value) {
  return typeof value === 'string' && Object.hasOwn(themes, value);
}
