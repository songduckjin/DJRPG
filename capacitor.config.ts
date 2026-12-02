import type { CapacitorConfig } from '@capacitor/cli';

// 원격 URL은 에뮬레이터 개발용이다. 배포 빌드는 dist의 로컬 자산을 사용한다.
const developmentUrl = process.env.DJRPG_ANDROID_DEV_URL;

const config: CapacitorConfig = {
  appId: 'com.songduckjin.djrpg',
  appName: 'DJRPG',
  webDir: 'dist',
  ...(developmentUrl ? { server: { url: developmentUrl, cleartext: false } } : {}),
};

export default config;
