import { TIP_JAR_URL, tipJarUrl } from '../appInfo';

test('iOS never shows the external tip link (Apple wants In-App Purchase for tips outside the US)', () => {
  expect(tipJarUrl('ios')).toBeNull();
});

test('web and Android show the tip link only once a URL is set', () => {
  expect(tipJarUrl('web')).toBe(TIP_JAR_URL);
  expect(tipJarUrl('android')).toBe(TIP_JAR_URL);
  if (TIP_JAR_URL) expect(TIP_JAR_URL).toMatch(/^https:\/\//);
});
