import { existsSync } from 'node:fs';

if (
  process.env.CI === 'true' ||
  process.env.HUSKY === '0' ||
  process.env.NODE_ENV === 'production' ||
  !existsSync('.git')
) {
  process.exit(0);
}

try {
  const { default: husky } = await import('husky');
  const result = husky();
  if (result) {
    console.log(result);
  }
} catch (error) {
  console.error('Failed to configure Husky hooks:', error);
  process.exit(1);
}
