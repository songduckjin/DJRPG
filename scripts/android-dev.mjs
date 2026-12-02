import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const env = { ...process.env, DJRPG_ANDROID_DEV_URL: 'https://djrpg.pages.dev' };
if (process.platform === 'win32') {
  env.ANDROID_HOME ||= join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
  env.JAVA_HOME ||= 'C:\\Program Files\\Android\\Android Studio\\jbr';
}

const adb = join(env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const devices = spawnSync(adb, ['devices'], { env, encoding: 'utf8' });
if (devices.error) throw devices.error;
const targets = [...devices.stdout.matchAll(/^(emulator-\d+)\s+device$/gm)].map(match => match[1]);
if (targets.length !== 1) throw new Error('실행 중인 Android 에뮬레이터가 정확히 하나 필요합니다. Device Manager에서 DJRPG_Pixel_7을 켜세요.');

for (const args of [['exec', 'cap', 'sync', 'android'], ['exec', 'cap', 'run', 'android', '--target', targets[0]]]) {
  const command = process.platform === 'win32' ? 'cmd.exe' : 'pnpm';
  const commandArgs = process.platform === 'win32' ? ['/d', '/s', '/c', `pnpm ${args.join(' ')}`] : args;
  const result = spawnSync(command, commandArgs, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
